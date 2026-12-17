import { AIModelProvider } from './ai-model.provider';
import { expect, inject, it, vi } from 'vitest';
import { getTestPrisma } from '../testing/test-db';
import { PrismaService } from '../database/prisma/prisma.service';
import { PaidAiAccess } from './paid-access';
import { ManagedAiService, MANAGED_MODEL } from './managed-ai.service';

it('limits paid keyless workspaces and rechecks credentials on existing handles', async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  vi.stubEnv('CREATORKIT_ADMIN_OPENAI_KEY', 'test-only');
  vi.stubEnv('CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS', '1');
  vi.stubEnv(
    'CREATORKIT_WALLET_POLICY',
    JSON.stringify({
      version: 'test-v2',
      grants: { TEAM: 200 },
      orgCap: 200,
      globalCap: 1000000,
      prices: { [MANAGED_MODEL]: { input: 12, output: 500, fixed: 0 } },
    }),
  );
  const network = vi.fn(
    async () =>
      new Response(JSON.stringify({ usage: { prompt_tokens: 100, completion_tokens: 5 } })),
  );
  vi.stubGlobal('fetch', network);
  const db = getTestPrisma(inject('dbUrl'));
  try {
    const access = new PaidAiAccess(db as PrismaService);
    const service = new ManagedAiService(db as PrismaService);
    const { id } = await db.organization.create({ data: { name: 'managed' } });
    const send = service.transport(id);
    const url = 'https://api.openai.com/v1/chat/completions';
    const opts = { method: 'POST', body: JSON.stringify({ model: MANAGED_MODEL }) };
    await access.worker(id, 'index', async () => {
      expect(await service.available(id)).toBe(false);
      await expect(send(url, opts)).rejects.toMatchObject({ status: 402 });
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
      vi.stubEnv('CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS', '0');
      expect(await service.available(id)).toBe(false);
      vi.stubEnv('CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS', '1');
      expect(await service.available(id)).toBe(true);
      const models: AIModelProvider = Object.assign(Object.create(AIModelProvider.prototype), {
        managedAi: service,
        _aiSettingsManager: { getSettings: async () => null },
        _ensureTelemetryConfigured: vi.fn(),
        _resolveAI: () => ({
          bindTransport: ({ fetch }: { fetch: typeof globalThis.fetch }) => ({ transport: fetch }),
        }),
      });
      const config = await models.resolveConfigForScope('agent', id);
      expect(config).toMatchObject({ managed: true, providerId: 'openai', modelId: MANAGED_MODEL });
      expect(JSON.stringify(config)).not.toContain('test-only');
      await expect(send('https://example.org', opts)).rejects.toMatchObject({ status: 400 });
      await expect(send(url, { ...opts, body: '{}' })).rejects.toMatchObject({ status: 400 });
      expect(network).not.toHaveBeenCalled();
      const results = await Promise.allSettled([
        config!.adapter.transport(url, opts),
        send(url, { ...opts, body: JSON.stringify({ model: MANAGED_MODEL, temperature: 0 }) }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results).toContainEqual(
        expect.objectContaining({
          status: 'rejected',
          reason: expect.objectContaining({ status: 429 }),
        }),
      );
      expect(network).toHaveBeenCalledWith(
        url,
        expect.objectContaining({
          redirect: 'error',
          headers: expect.objectContaining({ Authorization: 'Bearer test-only' }),
        }),
      );
      await db.aIOrgProviderConfig.create({
        data: { organizationId: id, identifier: 'openai', credentials: 'saved' },
      });
      expect(await service.available(id)).toBe(false);
      await expect(send(url, opts)).rejects.toMatchObject({ status: 403 });
      expect(network).toHaveBeenCalledTimes(1);
    });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await db.$disconnect();
  }
});
