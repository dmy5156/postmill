import { expect, inject, it, vi } from 'vitest';
import { getTestPrisma } from '@postmill-ai/nestjs-libraries/testing/test-db';
import { PrismaRepository, PrismaService, PrismaTransaction } from '../prisma.service';
import { OrganizationRepository } from '../organizations/organization.repository';
import { quotaWrite } from './quota';

it('serializes two competing FREE storage writes and permits a verified upgrade', async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  const client = getTestPrisma(inject('dbUrl'));
  try {
    const db = client as PrismaService;
    const organizations = new OrganizationRepository(
      new PrismaRepository(db), new PrismaRepository(db), new PrismaRepository(db),
      new PrismaRepository(db), new PrismaRepository(db), new PrismaTransaction(db)
    );
    const { id } = await organizations.createOrgAndUser({
      company: 'quota race', email: crypto.randomUUID() + '@example.org', provider: 'LOCAL',
    } as Parameters<OrganizationRepository['createOrgAndUser']>[0], false, '127.0.0.1', 'test');
    expect(await client.organization.findUnique({
      where: { id }, include: { subscription: true },
    })).toMatchObject({ allowTrial: false, isTrailing: false, subscription: null });
    const write = () => client.$transaction(tx => quotaWrite(tx, id, 'storage_gb', db =>
      db.file.create({ data: { organizationId: id, name: 'asset', path: 'asset', fileSize: 70_000_000 } })
    ));
    const results = await Promise.allSettled([write(), write()]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 402 } });
    expect(await client.file.count({ where: { organizationId: id } })).toBe(1);
    await client.subscription.create({ data: {
      organizationId: id, subscriptionTier: 'TEAM', totalChannels: 5,
      verifiedAt: new Date(), coverageStatus: 'active', paidThrough: new Date(Date.now() + 60000),
    } });
    await write();
    expect(await client.file.count({ where: { organizationId: id } })).toBe(2);
  } finally {
    vi.unstubAllEnvs();
    await client.$disconnect();
  }
});
