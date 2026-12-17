import type { Prisma, WorkspaceCleanup } from '@prisma/client';
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, basename } from 'node:path';
import { getPlatformStorageConfig } from '@postmill-ai/helpers/storage/platform-storage';

const spool = () =>
  resolve(process.env.ORG_PORTABILITY_SPOOL_DIR || resolve(tmpdir(), 'postmill-org-archives'));
const root = () => resolve(process.env.UPLOAD_DIRECTORY || './uploads');
function storageFingerprint() {
  const config = getPlatformStorageConfig();
  const location =
    config.provider === 'local' ? root() : [config.bucket, config.region, config.endpoint];
  return createHash('sha256')
    .update(JSON.stringify([root(), location]))
    .digest('hex');
}

export async function stageCleanup(tx: Prisma.TransactionClient, organizationId: string) {
  const where = { organizationId };
  const select = { id: true };
  const tasks = [{ organizationId, kind: 'storage', target: storageFingerprint() }];
  const settings = await tx.aISystemSettings.findUnique({
    where: { id: 'singleton' },
    select: { ragSettings: true, updatedAt: true },
  });
  if (
    settings?.ragSettings &&
    ['pgvector-remote', 'pinecone', 'qdrant'].includes(
      JSON.parse(settings.ragSettings)?.vectorStore,
    )
  ) {
    tasks.push({ organizationId, kind: 'vectors', target: settings.updatedAt.toISOString() });
  }
  const add = (kind: string, rows: { id: string }[]) => {
    for (const { id } of rows) tasks.push({ organizationId, kind, target: id });
  };
  add(
    'render',
    await tx.aIMediaJob.findMany({
      where: { ...where, status: { in: ['pending', 'processing'] } },
      select,
    }),
  );
  if (['true', '1'].includes(process.env.USE_INNGEST ?? '')) {
    add('post', await tx.post.findMany({ where: { ...where, state: 'QUEUE' }, select }));
    add('integration', await tx.integration.findMany({ where, select }));
    add('autopost', await tx.autoPost.findMany({ where, select }));
  }
  for (const job of await tx.orgPortabilityJob.findMany({ where, select: { spoolPath: true } })) {
    if (job.spoolPath && resolve(job.spoolPath) === resolve(spool(), basename(job.spoolPath)))
      tasks.push({ organizationId, kind: 'archive', target: basename(job.spoolPath) });
  }
  await tx.workspaceCleanup.createMany({ data: tasks, skipDuplicates: true });
  await tx.inrCheckout.updateMany({ where, data: { url: null, openOrg: null, closed: true } });
}

export async function cleanTarget({ organizationId, kind, target }: WorkspaceCleanup) {
  if (!/^[\w-]+$/.test(organizationId)) throw new Error('Invalid workspace');
  if (kind === 'storage') {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(organizationId))
      throw new Error('Review legacy namespace');
    if (target !== storageFingerprint()) throw new Error('Storage location changed');
    const config = getPlatformStorageConfig();
    if (config.provider === 's3') {
      const { S3Client, ListObjectsV2Command, DeleteObjectsCommand } =
        await import('@aws-sdk/client-s3');
      const { endpoint, region, bucket, accessKeyId, secretAccessKey } = config;
      const client = new S3Client({
        endpoint,
        region,
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: !!endpoint,
      });
      try {
        const Prefix = organizationId + '/';
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix, MaxKeys: 500 }),
        );
        const Objects = (page.Contents ?? []).map(({ Key }) => {
          if (!Key?.startsWith(Prefix)) throw new Error('Unexpected storage key');
          return { Key };
        });
        if (Objects.length) {
          const result = await client.send(
            new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects } }),
          );
          if (result.Errors?.length || page.IsTruncated) throw new Error('More objects remain');
        }
      } finally {
        client.destroy();
      }
    }
    await rm(resolve(root(), organizationId), { recursive: true, force: true });
    return;
  }
  if (kind === 'archive' && /^[\w-]+\.zip$/.test(target)) {
    await rm(resolve(spool(), target), { force: true });
    return;
  }
  if (!/^[\w-]+$/.test(target)) throw new Error('Invalid target');
  if (kind === 'render') {
    const { ioRedis } = await import('../../../redis/redis.service');
    await ioRedis.del(
      ...['payload', 'progress', 'claim'].map((k) => 'video-render:' + k + ':' + target),
    );
    return;
  }
  const { inngest, isInngestEnabled } = await import('../../../inngest/inngest.client');
  if (!isInngestEnabled()) throw new Error('Queue offline');
  if (kind === 'post') await inngest.send({ name: 'post/cancel', data: { postId: target } });
  else if (kind === 'integration')
    await inngest.send({
      name: 'integration/refresh-token/cancel',
      data: { integrationId: target },
    });
  else if (kind === 'autopost')
    await inngest.send({ name: 'autopost/cancel', data: { id: target } });
  else throw new Error('Unknown cleanup type');
}

export async function drainCleanup(db: Prisma.TransactionClient, run = cleanTarget) {
  const due = await db.workspaceCleanup.findMany({
    where: { nextAttempt: { lte: new Date() } },
    take: 100,
    orderBy: { nextAttempt: 'asc' },
  });
  let done = 0;
  for (const task of due) {
    const where = { id: task.id, nextAttempt: task.nextAttempt };
    try {
      if (
        await db.organization.findUnique({
          where: { id: task.organizationId },
          select: { id: true },
        })
      )
        throw new Error('Active workspace');
      await run(task);
      done += (await db.workspaceCleanup.deleteMany({ where })).count;
    } catch {
      await db.workspaceCleanup.updateMany({
        where,
        data: {
          attempts: { increment: 1 },
          nextAttempt: new Date(Date.now() + 60000 * 2 ** Math.min(10, task.attempts)),
        },
      });
    }
  }
  return done;
}
