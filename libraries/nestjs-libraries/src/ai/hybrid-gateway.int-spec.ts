import { afterEach, beforeEach, expect, inject, it, vi } from 'vitest';
import { getTestPrisma } from '../testing/test-db';
import { PrismaRepository, PrismaService } from '../database/prisma/prisma.service';
import { OrgAiSettingsRepository } from '../database/prisma/ai-settings/org-ai-settings.repository';
import { OrgAiSettingsService } from '../database/prisma/ai-settings/org-ai-settings.service';
import { EncryptionService } from '../encryption/encryption.service';
import { OpenAIAdapter } from '../../../providers/openai/src/v1/ai.adapter';
import { AIModelProvider } from './ai-model.provider';
import { ManagedAiService, MANAGED_MODEL } from './managed-ai.service';
import { PaidAiAccess } from './paid-access';
import { BudgetService } from './governance/budget.service';

let db: PrismaService;
let access: PaidAiAccess;
let id: string;
let models: AIModelProvider;
let settings: OrgAiSettingsService;
let repo: OrgAiSettingsRepository;
const encryption = new EncryptionService();
const network = vi.fn();
const admin = 'admin-test-secret';
const customer = 'customer-test-secret';
const success = () =>
  Response.json({
    id: crypto.randomUUID(),
    model: MANAGED_MODEL,
    created: 123,
    choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
const rejected = () =>
  Response.json({ error: { code: 'invalid_api_key', message: customer } }, { status: 401 });
const saved = (allowManagedFallback = false) =>
  db.aIOrgProviderConfig.create({
    data: {
      organizationId: id,
      identifier: 'openai',
      enabled: true,
      isActive: true,
      allowManagedFallback,
      credentials: encryption.encrypt(JSON.stringify({ apiKey: customer })),
      defaultModel: MANAGED_MODEL,
    },
  });
async function model() {
  const config = await models.resolveConfigForScope('agent', id);
  expect(config).toBeTruthy();
  expect(JSON.stringify(config)).not.toContain(admin);
  expect(JSON.stringify(config)).not.toContain(customer);
  return config!.adapter.createLanguageModel(config!.creds, config!.modelId);
}
const generate = (handle: any) =>
  handle.doGenerate({
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
    maxOutputTokens: 9999,
  });

beforeEach(async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  vi.stubEnv('CREATORKIT_MANAGED_AI_DISABLED', 'false');
  vi.stubEnv('CREATORKIT_ADMIN_OPENAI_KEY', admin);
  vi.stubEnv('CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS', '100');
  vi.stubEnv(
    'CREATORKIT_WALLET_POLICY',
    JSON.stringify({
      version: 'gateway-v1',
      grants: { TEAM: 100 },
      orgCap: 100,
      globalCap: 100000000,
      prices: { [MANAGED_MODEL]: { input: 12, output: 500, fixed: 0 } },
    }),
  );
  vi.stubGlobal(
    'fetch',
    network.mockReset().mockImplementation(async () => success()),
  );
  db = getTestPrisma(inject('dbUrl')) as PrismaService;
  access = new PaidAiAccess(db);
  id = (await db.organization.create({ data: { name: 'gateway' } })).id;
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
  repo = new OrgAiSettingsRepository(new PrismaRepository(db));
  const adapter = new OpenAIAdapter();
  const resolution = { resolveAI: () => adapter, invalidate: vi.fn() };
  settings = Object.assign(Object.create(OrgAiSettingsService.prototype), {
    _repository: repo,
    _encryption: encryption,
    _resolution: resolution,
    _budget: Object.assign(Object.create(BudgetService.prototype), { walletDb: db }),
  });
  models = Object.assign(Object.create(AIModelProvider.prototype), {
    managedAi: new ManagedAiService(db),
    _orgAiSettings: settings,
    _aiSettingsManager: { getSettings: async () => null },
    _ensureTelemetryConfigured: vi.fn(),
    _resolution: resolution,
    _logger: { warn: vi.fn() },
    _routeModel: (_scope: string, _id: string, name: string) => name,
    _defaultsResolution: { resolve: async () => null },
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await db.$disconnect();
});

it('uses encrypted customer credentials without any managed reservation and redacts failures', async () => {
  const row = await saved();
  expect(row.credentials).not.toContain(customer);
  await access.worker(id, 'index', async () => {
    const handle = await model();
    await generate(handle);
    expect(network.mock.calls[0][1].headers.get('authorization')).toBe('Bearer ' + customer);
    network.mockResolvedValueOnce(rejected());
    await expect(generate(handle)).rejects.toThrow('Customer provider rejected');
    expect(network).toHaveBeenCalledTimes(2);
    expect(await db.aiWalletReservation.count({ where: { organizationId: id } })).toBe(0);
    const summary = await settings.gateway(id);
    expect(JSON.stringify(summary)).not.toContain(customer);
    expect(JSON.stringify(summary)).not.toContain(admin);
    expect(summary.wallet?.models[0]).toMatchObject({ maximum: 14, available: true });
  });
});

it('switches only on an opted-in native rejection and rechecks consent on existing handles', async () => {
  const row = await saved(true);
  await access.worker(id, 'index', async () => {
    const handle = await model();
    network.mockResolvedValueOnce(rejected());
    await generate(handle);
    expect(network).toHaveBeenCalledTimes(2);
    const [url, init] = network.mock.calls[1];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer ' + admin);
    expect(JSON.parse(init.body).max_completion_tokens).toBe(2048);
    expect((await settings.gateway(id)).wallet?.included).toBe(99);
    await db.aIOrgProviderConfig.update({
      where: { id: row.id },
      data: { allowManagedFallback: false },
    });
    await expect(generate(handle)).rejects.toThrow();
    expect(network).toHaveBeenCalledTimes(2);
  });
});

it('never switches on uncertain failures, timeouts or unrelated 401s', async () => {
  await saved(true);
  await access.worker(id, 'index', async () => {
    const handle = await model();
    network.mockRejectedValueOnce(new Error(customer));
    await expect(generate(handle)).rejects.toThrow('outcome unknown');
    network.mockResolvedValueOnce(Response.json({ error: { code: 'unknown' } }, { status: 401 }));
    await expect(generate(handle)).rejects.toThrow('Customer provider rejected');
    expect(network).toHaveBeenCalledTimes(2);
    expect(await db.aiWalletReservation.count({ where: { organizationId: id } })).toBe(0);
  });
});

it('bounds managed runs across adapter instances and enforces cutoff on existing handles', async () => {
  await access.worker(id, 'index', async () => {
    const handle = await model();
    for (let i = 0; i < 8; i++) await generate(handle);
    await expect(generate(await model())).rejects.toThrow('step limit');
    expect(network).toHaveBeenCalledTimes(8);
  });
  await access.worker(id, 'index', async () => {
    const handle = await model();
    vi.stubEnv('CREATORKIT_MANAGED_AI_DISABLED', 'true');
    await expect(generate(handle)).rejects.toThrow();
    expect((await settings.gateway(id)).wallet?.enabled).toBe(false);
    expect(network).toHaveBeenCalledTimes(8);
  });
});

it('requires the system owner to opt in, clears consent on key rotation and permits removal', async () => {
  await saved();
  const user = await db.user.create({
    data: { email: crypto.randomUUID() + '@example.org', providerName: 'LOCAL' },
  });
  const role = await db.appRole.create({
    data: {
      organizationId: id,
      key: 'owner',
      name: 'Custom role',
      permissions: {
        create: {
          permission: {
            connectOrCreate: {
              where: { resource_action: { resource: 'settings', action: 'update' } },
              create: { resource: 'settings', action: 'update' },
            },
          },
        },
      },
    },
  });
  await db.userOrganization.create({
    data: { userId: user.id, organizationId: id, roleId: role.id },
  });
  await access.member(id, user.id, 'settings:update', async () => {
    const revision = (await settings.gateway(id)).revision!;
    await expect(settings.setManagedFallback(id, true, revision)).rejects.toMatchObject({ status: 403 });
    await db.appRole.update({
      where: { id: role.id },
      data: { organizationId: null, isSystem: true },
    });
    await expect(settings.setManagedFallback(id, true, revision)).resolves.toEqual({ consent: true });
    await repo.upsert(id, 'openai', {
      credentials: encryption.encrypt(JSON.stringify({ apiKey: 'replacement' })),
      enabled: true,
    });
    expect((await settings.gateway(id)).consent).toBe(false);
    await expect(settings.setManagedFallback(id, true, revision)).rejects.toMatchObject({ status: 400 });
    await settings.delete(id, 'openai');
    expect((await settings.gateway(id)).hasKey).toBe(false);
    await generate(await model());
    expect(network.mock.calls[0][1].headers.Authorization).toBe('Bearer ' + admin);
  });
});

it('excludes custom endpoints and blocks dispatch after coverage expires', async () => {
  const row = await saved(true);
  await access.worker(id, 'index', async () => {
    const handle = await model();
    await db.aIOrgProviderConfig.update({
      where: { id: row.id },
      data: {
        credentials: encryption.encrypt(
          JSON.stringify({ apiKey: customer, baseURL: 'https://example.org/v1' }),
        ),
      },
    });
    expect(await settings.nativeOpenAI(id)).toBeNull();
    await expect(generate(handle)).rejects.toThrow();
    await db.subscription.update({
      where: { organizationId: id },
      data: { paidThrough: new Date(0) },
    });
    await expect(settings.gateway(id)).rejects.toMatchObject({ status: 402 });
    await expect(generate(handle)).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
  });
});

it('does not dispatch managed traffic when the maximum exceeds the remaining credits', async () => {
  vi.stubEnv(
    'CREATORKIT_WALLET_POLICY',
    process.env.CREATORKIT_WALLET_POLICY!.replace('"TEAM":100', '"TEAM":1'),
  );
  await access.worker(id, 'index', async () => {
    expect((await settings.gateway(id)).wallet?.models[0]?.available).toBe(false);
    expect(await models.resolveConfigForScope('agent', id)).toBeNull();
    await saved(true);
    network.mockResolvedValueOnce(rejected());
    await expect(generate(await model())).rejects.toThrow('Insufficient credits');
    expect(network).toHaveBeenCalledTimes(1);
    expect(await db.aiWalletReservation.count({ where: { organizationId: id } })).toBe(0);
  });
});
