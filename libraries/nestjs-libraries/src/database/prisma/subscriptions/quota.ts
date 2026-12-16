import { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import dayjs from 'dayjs';
import { saasMode } from '@postmill-ai/helpers/billing/payments.env';
import type { PrismaRepository } from '../prisma.service';
import { entitled } from './coverage';
import { mergeEffectiveLimits } from './effective.limits';
import { pricing } from './pricing';

type Dimension = 'posts_per_month' | 'channel' | 'team_members' | 'storage_gb'
  | 'brand_kits' | 'competitors' | 'webhooks' | 'video_exports';

// Serialize competing writers on a stable row even for workspaces without a
// subscription. Count the actual result so retries and replacements are not
// charged twice. An over-limit write rolls back with the transaction.
export async function quotaWrite<T>(
  tx: Prisma.TransactionClient, organizationId: string, dimension: Dimension,
  write: (tx: Prisma.TransactionClient) => Promise<T>
) {
  if (!saasMode()) return write(tx);
  const [org] = await tx.$queryRaw<{ createdAt: Date }[]>`
    SELECT "createdAt" FROM "Organization" WHERE id = ${organizationId} FOR UPDATE
  `;
  if (!org) throw new HttpException('Workspace unavailable', 404);
  const sub = entitled(await tx.subscription.findUnique({ where: { organizationId } }));
  const limits = mergeEffectiveLimits(pricing[sub?.subscriptionTier ?? 'FREE'], sub);
  const result = await write(tx);
  let used: number;
  switch (dimension) {
    case 'brand_kits':
      used = await tx.aIBrandProfile.count({ where: { organizationId } });
      break;
    case 'webhooks':
      used = await tx.webhooks.count({ where: { organizationId, deletedAt: null } });
      break;
    case 'competitors':
      used = await tx.watchedAccount.count({ where: { organizationId, deletedAt: null } });
      break;
    case 'video_exports': {
      let start = dayjs(sub?.createdAt ?? org.createdAt);
      const now = dayjs();
      while (!start.add(1, 'month').isAfter(now)) start = start.add(1, 'month');
      const createdAt = { gte: start.toDate() };
      const billed = await tx.credits.aggregate({
        where: { organizationId, type: 'video_export', createdAt }, _sum: { credits: true },
      });
      const pending = await tx.aIMediaJob.count({ where: {
        organizationId, createdAt, creditType: 'video_export',
        OR: [
          { status: { notIn: ['completed', 'failed', 'processing'] } },
          { status: 'processing', updatedAt: { gte: now.subtract(24, 'hour').toDate() } },
        ],
      } });
      used = (billed._sum.credits ?? 0) + pending;
      break;
    }
    case 'channel':
      used = await tx.integration.count({ where: { organizationId, disabled: false, deletedAt: null } });
      break;
    case 'team_members':
      used = await tx.userOrganization.count({ where: { organizationId, disabled: false } });
      break;
    case 'posts_per_month': {
      const start = dayjs(sub?.createdAt ?? org.createdAt);
      const from = start.add(dayjs().diff(start, 'month'), 'month').toDate();
      used = await tx.post.count({ where: {
        organizationId, deletedAt: null, publishDate: { gte: from },
        state: { in: ['QUEUE', 'PUBLISHING', 'PUBLISHED'] },
      } });
      break;
    }
    case 'storage_gb': {
      if (limits.byo_storage && await tx.storageProviderConfig.findFirst({
        where: { organizationId, mounted: true, type: { not: 'LOCAL' } },
      })) return result;
      const files = await tx.file.aggregate({
        where: { organizationId, deletedAt: null }, _sum: { fileSize: true },
      });
      used = (files._sum.fileSize ?? 0) / 1024 ** 3;
      break;
    }
  }
  if (used > limits[dimension]) throw new HttpException('Plan limit exceeded', 402);
  return result;
}

export function limitedWrite<K extends keyof Prisma.TransactionClient, T>(
  repo: PrismaRepository<K>, org: string, dimension: Dimension,
  write: (db: Pick<Prisma.TransactionClient, K>) => Promise<T>
) {
  if (!saasMode()) return write(repo.model);
  return repo.transaction(tx => quotaWrite(tx, org, dimension, write));
}
