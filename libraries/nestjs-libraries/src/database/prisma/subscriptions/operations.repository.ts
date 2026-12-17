import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { policy } from '../../../ai/ai-wallet';
import { hasPaidCoverage } from './coverage';

export const actions = [
  'credit',
  'cap',
  'pause',
  'resume',
  'revoke',
  'disable-provider',
  'refund',
  'support',
  'approve-price',
  'follow-prices',
] as const;
export const reasons = [
  'billing-correction',
  'incident',
  'customer-request',
  'abuse',
  'reconciliation',
] as const;
export type Operation = {
  requestId: string;
  action: (typeof actions)[number];
  reason: (typeof reasons)[number];
  target?: string;
  amount?: number;
};

@Injectable()
export class OperationsRepository {
  constructor(private readonly db: PrismaService) {}

  async usage(organizationId: string) {
    const cycle = new Date().toISOString().slice(0, 7);
    const where = { organizationId, cycle };
    const current = await this.db.aiWalletEntry.aggregate({
      where,
      _sum: { included: true, exposure: true },
    });
    const purchased = await this.db.aiWalletEntry.aggregate({
      where: { organizationId },
      _sum: { purchased: true },
    });
    const pending = await this.db.aiWalletReservation.count({ where: { ...where, usage: null } });
    const settled = await this.db.aiWalletUsage.aggregate({
      where: { reservation: where },
      _sum: { charged: true },
    });
    return {
      cycle,
      included: current._sum.included ?? 0,
      purchased: purchased._sum.purchased ?? 0,
      charged: settled._sum.charged ?? 0,
      pending,
      exposure: current._sum.exposure ?? 0,
    };
  }

  async inspect(organizationId: string) {
    const where = { organizationId };
    const plan = await this.db.subscription.findUnique({
      where,
      select: {
        subscriptionTier: true,
        coverageStatus: true,
        provider: true,
        paidThrough: true,
        managedCreditCap: true,
        approvedPriceVersion: true,
        aiPaused: true,
      },
    });
    const members = await this.db.userOrganization.findMany({
      where,
      select: { id: true, disabled: true, roleRef: { select: { key: true } } },
    });
    const providers = await this.db.aIOrgProviderConfig.findMany({
      where,
      select: { id: true, identifier: true, enabled: true, isActive: true, version: true },
    });
    const failures = await this.db.aIMediaJob.findMany({
      where: { ...where, status: 'failed' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, provider: true, createdAt: true },
    });
    const history = await this.db.auditLog.findMany({
      where: { ...where, entity: 'operator' },
      take: 50,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userId: true,
        action: true,
        entityId: true,
        details: true,
        createdAt: true,
      },
    });
    const cleanup = await this.db.workspaceCleanup.findMany({
      where,
      take: 100,
      orderBy: { nextAttempt: 'asc' },
      select: { kind: true, attempts: true, nextAttempt: true },
    });
    const configuration = policy();
    return {
      plan,
      members,
      providers,
      failures,
      history,
      cleanup,
      usage: await this.usage(organizationId),
      shutdown: process.env.CREATORKIT_AI_SHUTDOWN === 'true',
      policy: configuration && {
        version: configuration.version,
        orgCap: configuration.orgCap,
        globalCap: configuration.globalCap,
      },
    };
  }

  apply(organizationId: string, userId: string, op: Operation) {
    const { action, amount, target, reason, requestId } = op;
    if (!userId || !actions.includes(action) || !reasons.includes(reason))
      throw new BadRequestException();
    const targeted = ['revoke', 'disable-provider', 'refund', 'approve-price'].includes(action);
    if (targeted !== !!target || (target !== undefined && !/^[\w.-]{1,128}$/.test(target)))
      throw new BadRequestException();
    if (
      ['credit', 'cap'].includes(action) !== (amount !== undefined) ||
      (amount !== undefined && (!Number.isSafeInteger(amount) || Math.abs(amount) > 1000000))
    )
      throw new BadRequestException();
    const where = { organizationId };
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(70120407)`;
        const id = 'ops:' + requestId;
        if (await tx.auditLog.findUnique({ where: { id } }))
          throw new ConflictException('Already submitted');
        if (
          !(await tx.organization.findUnique({
            where: { id: organizationId },
            select: { id: true },
          }))
        )
          throw new NotFoundException();
        if (action === 'credit') {
          const sub = await tx.subscription.findUnique({ where });
          if (!amount || !sub || !hasPaidCoverage(sub)) throw new BadRequestException();
          const balance = await tx.aiWalletEntry.aggregate({ where, _sum: { purchased: true } });
          if (amount < 0 && (balance._sum.purchased ?? 0) + amount < 0)
            throw new ConflictException('Insufficient purchased credits');
          await tx.aiWalletEntry.create({
            data: {
              event: id,
              organizationId,
              cycle: new Date().toISOString().slice(0, 7),
              version: 'operator-v1',
              kind: 'adjustment',
              included: 0,
              purchased: amount,
              exposure: 0,
            },
          });
        } else if (action === 'cap' || action === 'pause' || action === 'resume') {
          if (amount !== undefined && amount < 0) throw new BadRequestException();
          await tx.subscription.update({
            where,
            data:
              action === 'cap' ? { managedCreditCap: amount } : { aiPaused: action === 'pause' },
          });
        } else if (action === 'approve-price' || action === 'follow-prices') {
          if (action === 'approve-price' && target !== policy()?.version)
            throw new ConflictException('Price version changed');
          await tx.subscription.update({ where, data: { approvedPriceVersion: target ?? null } });
        } else if (action === 'revoke') {
          const member = await tx.userOrganization.findFirst({
            where: { ...where, id: target },
            select: { userId: true },
          });
          if (!member) throw new NotFoundException();
          const changed = await tx.userOrganization.updateMany({
            where: { ...where, id: target, disabled: false, roleRef: { key: { not: 'owner' } } },
            data: { disabled: true },
          });
          if (!changed.count) throw new ConflictException('Member unavailable or protected');
          const scope = { ...where, userId: member.userId };
          await tx.apiKey.updateMany({
            where: { ...scope, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          await tx.oAuthAuthorization.deleteMany({ where: scope });
          await tx.federationGrant.deleteMany({ where: scope });
        } else if (action === 'disable-provider') {
          const changed = await tx.aIOrgProviderConfig.updateMany({
            where: { ...where, id: target },
            data: { enabled: false, isActive: false, allowManagedFallback: false },
          });
          if (!changed.count) throw new NotFoundException();
          await tx.subscription.update({ where, data: { aiPaused: true } });
        }
        await tx.auditLog.create({
          data: {
            id,
            organizationId,
            userId,
            entity: 'operator',
            action,
            entityId: target,
            details: JSON.stringify({ reason, amount }),
          },
        });
        return { id };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
