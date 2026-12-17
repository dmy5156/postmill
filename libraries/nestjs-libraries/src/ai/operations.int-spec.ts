import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, inject, it, vi, afterEach } from 'vitest';
import { getTestPrisma } from '../testing/test-db';
import { PrismaService } from '../database/prisma/prisma.service';
import { OperationsRepository } from '../database/prisma/subscriptions/operations.repository';
import { DeletionService } from '../database/prisma/users/deletion.service';
import { cleanTarget, drainCleanup } from '../database/prisma/retention/workspace-cleanup';
import { PaidAiAccess, assertAi } from './paid-access';
import { AiWallet, MANAGED_MODEL } from './ai-wallet';

afterEach(() => {
  vi.unstubAllEnvs();
});
it('audits adjustments atomically, rejects replay and cuts off managed spend', async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  vi.stubEnv('CREATORKIT_ADMIN_OPENAI_KEY', 'fixture');
  vi.stubEnv('CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS', '100');
  vi.stubEnv(
    'CREATORKIT_WALLET_POLICY',
    JSON.stringify({
      version: 'ops-test',
      grants: { TEAM: 100 },
      orgCap: 100,
      globalCap: 1000000,
      prices: { [MANAGED_MODEL]: { input: 12, output: 500, fixed: 0 } },
    }),
  );
  const db = getTestPrisma(inject('dbUrl')) as PrismaService;
  try {
    const { id } = await db.organization.create({ data: { name: 'operations' } });
    await db.subscription.create({
      data: {
        organizationId: id,
        subscriptionTier: 'TEAM',
        totalChannels: 5,
        verifiedAt: new Date(),
        coverageStatus: 'active',
        paidThrough: new Date(Date.now() + 86400000),
      },
    });
    await db.aIMediaJob.create({
      data: {
        organizationId: id,
        status: 'failed',
        provider: 'fixture',
        operation: 'image',
        inputJson: 'test-secret',
        error: 'test-secret',
      },
    });
    const ops = new OperationsRepository(db);
    const op = {
      requestId: crypto.randomUUID(),
      action: 'credit',
      reason: 'billing-correction',
      amount: 20,
    } as const;
    await ops.apply(id, 'operator', op);
    await expect(ops.apply(id, 'operator', op)).rejects.toMatchObject({ status: 409 });
    await expect(
      ops.apply(id, 'operator', { ...op, requestId: crypto.randomUUID(), amount: -21 }),
    ).rejects.toMatchObject({ status: 409 });
    const view = await ops.inspect(id);
    expect(view.usage.purchased).toBe(20);
    expect(view.history).toHaveLength(1);
    expect(view.history[0]).toMatchObject({
      userId: 'operator',
      action: 'credit',
      details: expect.stringContaining('billing-correction'),
    });
    expect(JSON.stringify(view)).not.toContain('test-secret');
    await ops.apply(id, 'operator', {
      action: 'approve-price',
      target: 'ops-test',
      reason: 'reconciliation',
      requestId: crypto.randomUUID(),
    });
    vi.stubEnv('CREATORKIT_AI_SHUTDOWN', 'true');
    await new PaidAiAccess(db).worker(id, 'index', async () => {
      await expect(assertAi(id)).rejects.toMatchObject({ status: 403 });
    });
    vi.stubEnv('CREATORKIT_AI_SHUTDOWN', 'false');
    const approved = process.env.CREATORKIT_WALLET_POLICY!;
    vi.stubEnv('CREATORKIT_WALLET_POLICY', approved.replace('ops-test', 'ops-next'));
    await new PaidAiAccess(db).worker(id, 'index', async () => {
      await expect(
        new AiWallet(db).reserve(id, crypto.randomUUID(), MANAGED_MODEL),
      ).rejects.toMatchObject({ status: 409 });
    });
    vi.stubEnv('CREATORKIT_WALLET_POLICY', approved);
    await ops.apply(id, 'operator', {
      ...op,
      action: 'cap',
      requestId: crypto.randomUUID(),
      amount: 0,
    });
    const access = new PaidAiAccess(db);
    await access.worker(id, 'index', async () => {
      await expect(
        new AiWallet(db).reserve(id, crypto.randomUUID(), MANAGED_MODEL),
      ).rejects.toMatchObject({ status: 429 });
      await ops.apply(id, 'operator', {
        action: 'pause',
        reason: 'incident',
        requestId: crypto.randomUUID(),
      });
      await expect(assertAi(id)).rejects.toMatchObject({ status: 403 });
    });
  } finally {
    await db.$disconnect();
  }
});

it('erases one workspace and its index, preserving other memberships and retrying cleanup', async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  vi.stubEnv('STORAGE_PROVIDER', 'local');
  const root = await mkdtemp(join(tmpdir(), 'cleanup-fixture-'));
  vi.stubEnv('UPLOAD_DIRECTORY', root);
  const db = getTestPrisma(inject('dbUrl')) as PrismaService;
  try {
    const user = await db.user.create({
      data: { email: crypto.randomUUID() + '@example.org', providerName: 'LOCAL' },
    });
    const org = async () => (await db.organization.create({ data: { name: 'test' } })).id;
    const a = await org(),
      b = await org();
    for (const id of [a, b]) {
      await mkdir(join(root, id));
      await writeFile(join(root, id, 'media'), 'fixture');
    }
    await db.userOrganization.createMany({
      data: [a, b].map((organizationId) => ({ organizationId, userId: user.id })),
    });
    await db.aIContentIndex.createMany({
      data: [a, b].map((organizationId) => ({
        organizationId,
        sourceType: 'test',
        sourceId: 'x',
        chunkIndex: 0,
        contentHash: 'abc',
      })),
    });
    await new DeletionService(db, { create: vi.fn() } as any).deleteOrganization(a);
    expect(
      await db.userOrganization.findMany({
        where: { userId: user.id },
        select: { organizationId: true },
      }),
    ).toEqual([{ organizationId: b }]);
    expect(await db.aIContentIndex.count({ where: { organizationId: a } })).toBe(0);
    expect(await db.aIContentIndex.count({ where: { organizationId: b } })).toBe(1);
    const where = { organizationId: a };
    const report = await new OperationsRepository(db).inspect(a);
    expect(report.cleanup[0]).toEqual({
      kind: 'storage',
      attempts: 0,
      nextAttempt: expect.any(Date),
    });
    const job = await db.workspaceCleanup.findFirstOrThrow({ where });
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new Error('storage offline'))
      .mockImplementation(cleanTarget);
    const scope = {
      organization: db.organization,
      workspaceCleanup: {
        findMany: () => db.workspaceCleanup.findMany({ where }),
        deleteMany: db.workspaceCleanup.deleteMany,
        updateMany: db.workspaceCleanup.updateMany,
      },
    } as any;
    await drainCleanup(scope, execute);
    expect(await db.workspaceCleanup.findUnique({ where: { id: job.id } })).toMatchObject({
      attempts: 1,
    });
    await drainCleanup(scope, execute);
    expect(await db.workspaceCleanup.count({ where })).toBe(0);
    await expect(stat(join(root, a, 'media'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await stat(join(root, b, 'media'))).isFile()).toBe(true);
    await rm(root, { recursive: true, force: true });
  } finally {
    await db.$disconnect();
  }
});

it('revokes one membership and its API keys without affecting another workspace', async () => {
  const db = getTestPrisma(inject('dbUrl')) as PrismaService;
  try {
    const user = await db.user.create({
      data: { email: crypto.randomUUID() + '@example.org', providerName: 'LOCAL' },
    });
    const create = async () => {
      const org = await db.organization.create({ data: { name: 'ops-member' } });
      const role = await db.appRole.create({
        data: { name: 'editor', key: 'editor', organizationId: org.id },
      });
      const member = await db.userOrganization.create({
        data: { userId: user.id, organizationId: org.id, roleId: role.id },
      });
      const key = await db.apiKey.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          name: 'test',
          hashedKey: crypto.randomUUID(),
          prefix: 'fixture',
        },
      });
      return { org, member, key };
    };
    const a = await create(),
      b = await create();
    const repo = new OperationsRepository(db);
    const op = {
      requestId: crypto.randomUUID(),
      reason: 'incident',
      action: 'revoke',
      target: a.member.id,
    } as const;
    await expect(repo.apply(b.org.id, 'operator', op)).rejects.toMatchObject({ status: 404 });
    await repo.apply(a.org.id, 'operator', op);
    for (const { member, key } of [a, b]) {
      const revoked = member.id === a.member.id;
      expect(
        (await db.userOrganization.findUniqueOrThrow({ where: { id: member.id } })).disabled,
      ).toBe(revoked);
      expect(!!(await db.apiKey.findUniqueOrThrow({ where: { id: key.id } })).revokedAt).toBe(
        revoked,
      );
    }
  } finally {
    await db.$disconnect();
  }
});
