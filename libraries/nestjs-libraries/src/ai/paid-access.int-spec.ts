import { expect, inject, it, vi } from 'vitest';
import { getTestPrisma } from '../testing/test-db';
import { PrismaService } from '../database/prisma/prisma.service';
import { PaidAiAccess, assertAi } from './paid-access';
import { ToolFirewallService } from './governance/tool-firewall.service';

it('rechecks actual role assignments and paid periods between tool calls and queued execution', async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  const db = getTestPrisma(inject('dbUrl'));
  try {
    const access = new PaidAiAccess(db as PrismaService);
    const { id } = await db.organization.create({
      data: { name: 'paid access' },
    });
    const user = await db.user.create({
      data: {
        email: crypto.randomUUID() + '@example.org',
        providerName: 'LOCAL',
      },
    });
    const role = await db.appRole.create({
      data: {
        organizationId: id,
        name: 'Writer',
        key: 'writer',
        permissions: {
          create: {
            permission: {
              connectOrCreate: {
                where: {
                  resource_action: { resource: 'posts', action: 'create' },
                },
                create: { resource: 'posts', action: 'create' },
              },
            },
          },
        },
      },
    });
    const membership = await db.userOrganization.create({
      data: {
        userId: user.id,
        organizationId: id,
        roleId: role.id,
      },
    });
    const provider = vi.fn(async () => 'created');
    const tool = new ToolFirewallService().wrap('compose', {
      execute: provider,
    });
    const run = () =>
      access.member(id, user.id, 'posts:create', () => tool.execute());
    await expect(run()).rejects.toMatchObject({ status: 402 });
    expect(provider).not.toHaveBeenCalled();
    await db.subscription.create({
      data: {
        organizationId: id,
        subscriptionTier: 'TEAM',
        totalChannels: 5,
        verifiedAt: new Date(),
        coverageStatus: 'active',
        paidThrough: new Date(Date.now() + 60000),
      },
    });
    await expect(
      access.member(id, user.id, 'media:create', () => tool.execute()),
    ).rejects.toMatchObject({ status: 403 });
    await access.member(id, user.id, 'posts:create', async () => {
      await expect(tool.execute()).resolves.toBe('created');
      await db.userOrganization.update({
        where: { id: membership.id },
        data: { disabled: true },
      });
      await expect(tool.execute()).rejects.toMatchObject({ status: 403 });
    });
    const queued = () =>
      access.worker(id, 'index', async () => {
        await assertAi(id, 'index');
        await provider();
      });
    await db.subscription.update({
      where: { organizationId: id },
      data: { paidThrough: new Date(0) },
    });
    await expect(queued()).rejects.toMatchObject({ status: 402 });
    expect(provider).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllEnvs();
    await db.$disconnect();
  }
});
