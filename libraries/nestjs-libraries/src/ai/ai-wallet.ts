import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { Prisma, AiWalletPrice } from '@prisma/client';
import { PrismaService } from '../database/prisma/prisma.service';
import { hasPaidCoverage } from '../database/prisma/subscriptions/coverage';
import { assertAi } from './paid-access';
import { saasMode } from '@postmill-ai/helpers/billing/payments.env';

export const MANAGED_MODEL = 'gpt-4.1-mini';
export const MANAGED_IMAGE = 'gpt-image-1-mini';
export const MANAGED_EMBEDDING = 'text-embedding-3-small';

type Tx = Prisma.TransactionClient;
type Policy = {
  version: string;
  grants: Record<string, number>;
  orgCap: number;
  globalCap: number;
  prices: Record<string, { input: number; output: number; fixed: number }>;
};

function integer(n: number, min = 0) {
  return Number.isSafeInteger(n) && n >= min && n <= 2147483647;
}

export function policy(): Policy | null {
  try {
    const p: Policy = JSON.parse(process.env.CREATORKIT_WALLET_POLICY || '');
    if (
      typeof p.version !== 'string' ||
      !p.version.trim() ||
      !integer(p.orgCap, 1) ||
      !integer(p.globalCap, 1) ||
      !p.grants ||
      !p.prices
    )
      return null;
    return p;
  } catch {
    return null;
  }
}

export function requestLimit() {
  const cap = Number(process.env.CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS);
  return saasMode() &&
    process.env.CREATORKIT_MANAGED_AI_DISABLED !== 'true' &&
    process.env.CREATORKIT_ADMIN_OPENAI_KEY?.trim() &&
    integer(cap, 1) &&
    policy()?.prices[MANAGED_MODEL]
    ? cap
    : 0;
}

export const savedKey = (organizationId: string) => ({
  where: { organizationId, credentials: { not: null } },
  select: { id: true },
});

function cost(price: AiWalletPrice, input: number, output: number) {
  if (!integer(input) || !integer(output) || input > 1048576 || output > 2048)
    throw new HttpException('Invalid usage', 400);
  return price.fixed + Math.ceil((input * price.input + output * price.output) / 1_000_000);
}

function quote(price: AiWalletPrice) {
  const { model, input, output, fixed } = price;
  if (integer(input) && integer(output) && integer(fixed)) {
    if (model === MANAGED_IMAGE && fixed && !input && !output) return fixed;
    if (model === MANAGED_MODEL && input && output && !fixed) return cost(price, 1048576, 2048);
    if (model === MANAGED_EMBEDDING && input && !output && !fixed) return cost(price, 300000, 0);
  }
  throw new HttpException('Model pricing unavailable', 503);
}

const month = () => new Date().toISOString().slice(0, 7);

// Balances are projections of immutable deltas. Only purchased credits roll over.
// All writers acquire the same transaction lock before reading any projection.
// READ COMMITTED gives waiters a fresh snapshot after the previous commit.
export class AiWallet {
  constructor(private readonly db: PrismaService) {}

  private write<T>(fn: (tx: Tx) => Promise<T>) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(70120407)`;
        return fn(tx);
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async project(tx: Tx, organizationId: string, cycle: string) {
    const current = await tx.aiWalletEntry.aggregate({
      where: { organizationId, cycle },
      _sum: { included: true, exposure: true },
    });
    const lifetime = await tx.aiWalletEntry.aggregate({
      where: { organizationId },
      _sum: { purchased: true },
    });
    return {
      included: current._sum.included ?? 0,
      purchased: lifetime._sum.purchased ?? 0,
      exposure: current._sum.exposure ?? 0,
    };
  }

  // One entitlement per organization and UTC month, even across plan changes.
  private async grant(tx: Tx, organizationId: string, cycle: string, p: Policy) {
    const sub = await tx.subscription.findUnique({ where: { organizationId } });
    if (!sub || !hasPaidCoverage(sub)) throw new HttpException('Paid plan required', 402);
    if (sub.aiPaused) throw new HttpException('AI paused', 403);
    if (sub.approvedPriceVersion && sub.approvedPriceVersion !== p.version)
      throw new HttpException('Price approval required', 409);
    const included = p.grants[sub.subscriptionTier];
    if (!integer(included)) throw new HttpException('Grant unavailable', 503);
    await tx.aiWalletEntry.createMany({
      skipDuplicates: true,
      data: [
        {
          event: 'grant:' + organizationId + ':' + cycle,
          organizationId,
          cycle,
          version: p.version,
          kind: 'grant',
          included,
          purchased: 0,
          exposure: 0,
        },
      ],
    });
    return Math.min(p.orgCap, sub.managedCreditCap ?? p.orgCap);
  }

  async preview(organizationId: string) {
    await assertAi(organizationId);
    const policyData = policy();
    if (!policyData || !saasMode()) return null;
    const { version, prices } = policyData;
    return this.write(async (tx) => {
      const cycle = month();
      const cap = await this.grant(tx, organizationId, cycle, policyData);
      const balance = await this.project(tx, organizationId, cycle);
      const global = await tx.aiWalletEntry.aggregate({
        where: { cycle },
        _sum: { exposure: true },
      });
      const attempts = await tx.credits.count({
        where: {
          organizationId,
          type: 'managed_ai_request',
          createdAt: { gte: new Date(cycle + '-01T00:00:00Z') },
        },
      });
      const enabled = attempts < requestLimit();
      const remaining = Math.min(
        balance.included + balance.purchased,
        cap - balance.exposure,
        policyData.globalCap - (global._sum.exposure ?? 0),
      );
      const models = [MANAGED_MODEL, MANAGED_IMAGE, MANAGED_EMBEDDING]
        .filter((model) => prices[model])
        .map((model) => {
          const { input, output, fixed } = prices[model];
          const maximum = quote({ version, model, input, output, fixed });
          return { model, maximum, available: enabled && maximum <= remaining };
        });
      return { ...balance, enabled, cycle, models };
    });
  }

  async balance(organizationId: string) {
    await assertAi(organizationId);
    return this.write(async (tx) => {
      const cycle = month();
      const p = policy();
      if (!saasMode() || !p) throw new HttpException('Wallet unavailable', 503);
      await this.grant(tx, organizationId, cycle, p);
      return this.project(tx, organizationId, cycle);
    });
  }

  // Internal only. The billing consumer must verify the payment before calling.
  purchase(organizationId: string, paymentId: string, credits: number) {
    return this.write(async (tx) => {
      if (!paymentId.trim() || !integer(credits, 1))
        throw new HttpException('Invalid purchase', 400);
      const existing = await tx.aiWalletPurchase.findUnique({ where: { paymentId } });
      if (existing) {
        if (existing.organizationId !== organizationId || existing.credits !== credits)
          throw new HttpException('Payment conflict', 409);
        return existing;
      }
      await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
      const purchase = await tx.aiWalletPurchase.create({
        data: { organizationId, paymentId, credits },
      });
      await tx.aiWalletEntry.create({
        data: {
          event: 'purchase:' + paymentId,
          organizationId,
          cycle: month(),
          version: 'payment',
          kind: 'purchase',
          purchased: credits,
          included: 0,
          exposure: 0,
        },
      });
      return purchase;
    });
  }

  async reserve(
    organizationId: string,
    requestId: string,
    model: string,
    fingerprint = requestId,
    rejected?: { id: string; updatedAt: Date },
  ) {
    await assertAi(organizationId);
    const reserved = await this.write(async (tx) => {
      const p = policy();
      const limit = requestLimit();
      const eligible =
        rejected && model === MANAGED_MODEL
          ? await tx.aIOrgProviderConfig.findFirst({
              where: {
                id: rejected.id,
                updatedAt: rejected.updatedAt,
                organizationId,
                identifier: 'openai',
                version: 'v1',
                enabled: true,
                isActive: true,
                credentials: { not: null },
                allowManagedFallback: true,
              },
              select: { id: true },
            })
          : !rejected && !(await tx.aIOrgProviderConfig.findFirst(savedKey(organizationId)));
      if (!p || !limit || !eligible) throw new HttpException('Managed AI unavailable', 403);
      const cycle = month();
      if (!requestId || requestId.length > 256) throw new HttpException('Invalid request ID', 400);
      const prior = await tx.aiWalletReservation.findFirst({
        where: { organizationId, OR: [{ requestId }, { fingerprint, usage: null }] },
      });
      if (prior) {
        // Commit the retry audit before returning a conflict. No second debit or dispatch.
        await tx.aiWalletEntry.create({
          data: {
            event: 'retry:' + prior.id + ':' + randomUUID(),
            organizationId,
            cycle,
            version: prior.version,
            kind: 'retry',
            included: 0,
            purchased: 0,
            exposure: 0,
          },
        });
        return null;
      }
      const usage = { organizationId, type: 'managed_ai_request' };
      const attempts = await tx.credits.count({
        where: { ...usage, createdAt: { gte: new Date(cycle + '-01T00:00:00Z') } },
      });
      if (attempts >= limit) throw new HttpException('Monthly AI limit reached', 429);
      const version = p.version;
      const rates = p.prices[model];
      if (!rates) throw new HttpException('Missing model price', 503);
      const { input, output, fixed } = rates;
      const maximum = quote({ model, version, input, output, fixed });
      await tx.aiWalletPrice.createMany({
        skipDuplicates: true,
        data: [{ model, version, input, output, fixed }],
      });
      const price = await tx.aiWalletPrice.findUniqueOrThrow({
        where: { version_model: { version, model } },
      });
      if (price.input !== input || price.output !== output || price.fixed !== fixed)
        throw new HttpException('Price version conflict', 409);

      const cap = await this.grant(tx, organizationId, cycle, p);
      const balance = await this.project(tx, organizationId, cycle);
      const global = await tx.aiWalletEntry.aggregate({
        where: { cycle },
        _sum: { exposure: true },
      });
      if (
        balance.exposure + maximum > cap ||
        (global._sum.exposure ?? 0) + maximum > p.globalCap
      )
        throw new HttpException('Monthly spending limit reached', 429);
      const included = Math.min(balance.included, maximum);
      const purchased = maximum - included;
      if (purchased > balance.purchased) throw new HttpException('Insufficient credits', 402);
      const hold = await tx.aiWalletReservation.create({
        data: {
          organizationId,
          cycle,
          version,
          model,
          requestId,
          fingerprint,
          included,
          purchased,
        },
      });
      await tx.aiWalletEntry.create({
        data: {
          event: 'hold:' + hold.id,
          organizationId,
          cycle,
          version,
          kind: 'hold',
          included: -included,
          purchased: -purchased,
          exposure: maximum,
        },
      });
      await tx.credits.create({ data: { ...usage, credits: 1 } });
      return hold;
    });
    if (!reserved) throw new HttpException('Request already reserved', 409);
    return reserved;
  }

  // A missing usage row is a durable pending hold. Only trusted provider
  // evidence can settle it, including after expiry, rollover or a restart.
  settle(
    organizationId: string,
    id: string,
    evidence: string,
    usage: { input: number; output: number } | 'unbilled',
  ) {
    return this.write(async (tx) => {
      const hold = await tx.aiWalletReservation.findFirstOrThrow({
        where: { id, organizationId },
        include: { price: true, usage: true },
      });
      const { cycle, version, included, purchased, price } = hold;
      const { input, output } = usage === 'unbilled' ? { input: 0, output: 0 } : usage;
      const charged = usage === 'unbilled' ? 0 : cost(price, input, output);
      if (!evidence.trim() || charged > included + purchased || (usage !== 'unbilled' && !charged))
        throw new HttpException('Usage requires review', 409);
      if (hold.usage) {
        const old = hold.usage;
        if (
          old.evidence !== evidence ||
          old.input !== input ||
          old.output !== output ||
          old.charged !== charged
        )
          throw new HttpException('Settlement conflict', 409);
        return old;
      }
      const result = await tx.aiWalletUsage.create({
        data: { reservationId: id, evidence, input, output, charged },
      });
      await tx.aiWalletEntry.create({
        data: {
          event: 'settle:' + id,
          organizationId,
          cycle,
          version,
          kind: charged ? 'settle' : 'release',
          included: Math.max(0, included - charged),
          purchased: purchased - Math.max(0, charged - included),
          exposure: charged - included - purchased,
        },
      });
      return result;
    });
  }

  pending(organizationId: string) {
    return this.db.aiWalletReservation.findMany({
      where: { organizationId, usage: null },
      orderBy: { createdAt: 'asc' },
    });
  }
}
