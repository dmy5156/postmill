import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { InrEvent, InrItem } from '@postmill-ai/provider-kernel';
import { PrismaRepository } from '../prisma.service';
import { hasPaidCoverage } from './coverage';
import { pricing } from './pricing';

const provider = 'razorpay';
const mismatch = () => new BadRequestException('Razorpay checkout mismatch');

export class InrRepository {
  constructor(private readonly db: PrismaRepository<'paymentEvent'>) {}

  async isOpen(openOrg: string, vendorId: string) {
    return this.db.transaction(
      async (tx) => !!(await tx.inrCheckout.findFirst({ where: { openOrg, vendorId } })),
    );
  }

  async begin(organizationId: string, item: InrItem) {
    return this.db.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        include: { subscription: true },
      });
      const sub = org.subscription;
      if (org.paymentProvider && org.paymentProvider !== provider) throw mismatch();
      if (sub && sub.subscriptionTier !== 'FREE' && (sub.provider !== provider || sub.isLifetime))
        throw mismatch();
      if ('credits' in item) {
        if (!hasPaidCoverage(sub)) throw new BadRequestException('Paid subscription required');
      } else {
        if (hasPaidCoverage(sub)) throw new ConflictException('Subscription already active');
        const existing = await tx.inrCheckout.findUnique({ where: { openOrg: organizationId } });
        if (existing) {
          if (
            existing.sku !== item.sku ||
            existing.paise !== item.paise ||
            existing.planId !== item.planId ||
            existing.tier !== item.tier ||
            existing.period !== item.period ||
            !existing.url ||
            existing.closed
          )
            throw new ConflictException('Resolve the existing checkout first');
          return existing;
        }
      }
      return tx.inrCheckout.create({
        data: {
          organizationId,
          sku: item.sku,
          paise: item.paise,
          ...('credits' in item
            ? { credits: item.credits }
            : {
                credits: 0,
                openOrg: organizationId,
                tier: item.tier,
                period: item.period,
                planId: item.planId,
              }),
        },
      });
    });
  }

  attach(id: string, result: { vendorId: string; url: string }) {
    return this.db.transaction((tx) => tx.inrCheckout.update({ where: { id }, data: result }));
  }

  list(organizationId: string) {
    return this.db.transaction((tx) =>
      tx.inrReceipt.findMany({
        where: { checkout: { organizationId } },
        include: { checkout: true },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  async stop(organizationId: string, vendorId: string) {
    return this.db.transaction(async (tx) => {
      const checkout = await tx.inrCheckout.findFirstOrThrow({
        where: { organizationId, vendorId },
      });
      return this.close(tx, checkout.id, organizationId, vendorId);
    });
  }

  private async close(
    tx: Prisma.TransactionClient,
    id: string,
    organizationId: string,
    ref: string,
  ) {
    await tx.inrCheckout.update({
      where: { id },
      data: { closed: true, openOrg: null, url: null },
    });
    const sub = await tx.subscription.findUnique({ where: { organizationId } });
    if (sub?.provider === provider && sub.coverageRef === ref && sub.coverageStatus === 'active') {
      await tx.subscription.update({
        where: { organizationId },
        data: { cancelAt: sub.paidThrough, coverageStatus: 'cancelled' },
      });
    }
    return sub?.paidThrough ?? null;
  }

  // Serialize with wallet writers. The delivery record is secondary to unique
  // payment, order and refund IDs committed with the entitlement changes.
  apply(event: InrEvent) {
    return this.db.transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(70120407)`;
      if (event.action === 'refund') {
        const receipt = await tx.inrReceipt.findUniqueOrThrow({
          where: { paymentId: event.payment },
          include: { checkout: true },
        });
        const { organizationId, paise, credits, vendorId } = receipt.checkout;
        if (receipt.orderId !== event.order) throw mismatch();
        const recorded = await tx.paymentEvent.createMany({
          data: [
            {
              id: 'rzp-refund:' + event.refund,
              type: 'refund.processed',
              provider,
            },
          ],
          skipDuplicates: true,
        });
        if (!recorded.count) return;
        const refunded = receipt.refunded + event.paise;
        if (refunded > paise) throw mismatch();
        await tx.inrReceipt.update({ where: { paymentId: event.payment }, data: { refunded } });
        if (credits) {
          // Use cumulative rounding so splitting a refund cannot create credits.
          const reversal = (n: number) => Number((BigInt(credits) * BigInt(n)) / BigInt(paise));
          await tx.aiWalletEntry.create({
            data: {
              organizationId,
              event: 'refund:razorpay:' + event.refund,
              kind: 'refund',
              version: 'payment',
              purchased: reversal(receipt.refunded) - reversal(refunded),
              included: 0,
              exposure: 0,
              cycle: new Date().toISOString().slice(0, 7),
            },
          });
        } else if (refunded === paise) {
          await tx.subscription.updateMany({
            where: {
              organizationId,
              provider,
              coverageRef: vendorId,
              paidThrough: receipt.paidThrough,
            },
            data: { coverageStatus: 'refunded' },
          });
        }
        return;
      }

      const order = await tx.inrCheckout.findUniqueOrThrow({ where: { id: event.checkout } });
      const { organizationId, vendorId, tier } = order;
      if (!vendorId || vendorId !== event.customerRef || organizationId !== event.orgIdHint)
        throw mismatch();
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        include: { subscription: true },
      });
      if (org.paymentProvider && org.paymentProvider !== provider) throw mismatch();
      if (event.action === 'close') {
        if (!tier) throw mismatch();
        await this.close(tx, order.id, organizationId, vendorId);
        return;
      }
      if (event.paise !== order.paise || (event.planId ?? null) !== order.planId) throw mismatch();
      const existing = await tx.inrReceipt.findUnique({ where: { paymentId: event.payment } });
      if (existing) {
        if (existing.checkoutId !== order.id || existing.orderId !== event.order) throw mismatch();
        return;
      }
      const paidThrough = event.through ? new Date(event.through * 1000) : null;
      await tx.inrReceipt.create({
        data: {
          checkoutId: order.id,
          paymentId: event.payment,
          orderId: event.order,
          paidThrough,
        },
      });
      const current = org.subscription;
      if (!tier) {
        if (order.closed || !hasPaidCoverage(current) || current?.provider !== provider)
          throw mismatch();
        await tx.inrCheckout.update({ where: { id: order.id }, data: { closed: true, url: null } });
        const paymentId = 'razorpay:' + event.payment;
        await tx.aiWalletPurchase.create({
          data: { paymentId, organizationId, credits: order.credits },
        });
        await tx.aiWalletEntry.create({
          data: {
            organizationId,
            event: 'purchase:' + paymentId,
            kind: 'purchase',
            version: 'payment',
            purchased: order.credits,
            included: 0,
            exposure: 0,
            cycle: new Date().toISOString().slice(0, 7),
          },
        });
        return;
      }
      if (!paidThrough || !order.period || tier === 'FREE') throw mismatch();
      if (
        current &&
        current.subscriptionTier !== 'FREE' &&
        (current.provider !== provider || current.isLifetime)
      )
        throw mismatch();
      if (current?.paidThrough && current.paidThrough >= paidThrough) return;
      if (
        paidThrough <= new Date() ||
        (order.closed && org.paymentId && org.paymentId !== vendorId)
      )
        return;
      if (org.paymentId && org.paymentId !== vendorId && hasPaidCoverage(current)) throw mismatch();
      await tx.organization.update({
        where: { id: organizationId },
        data: { paymentId: vendorId, paymentProvider: provider, allowTrial: false },
      });
      const data = {
        subscriptionTier: tier,
        period: order.period,
        provider,
        totalChannels: pricing[tier].channel,
        paidThrough,
        verifiedAt: new Date(),
        coverageRef: vendorId,
        identifier: order.id,
        coverageStatus: order.closed ? 'cancelled' : 'active',
        cancelAt: order.closed ? paidThrough : null,
        deletedAt: null,
        gracePeriodEnd: null,
      };
      await tx.subscription.upsert({
        where: { organizationId },
        create: { organizationId, ...data },
        update: data,
      });
      await tx.inrCheckout.update({ where: { id: order.id }, data: { url: null } });
    });
  }
}
