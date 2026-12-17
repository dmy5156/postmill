import { afterEach, beforeEach, expect, inject, it, vi } from 'vitest';
import { getTestPrisma } from '../testing/test-db';
import { PrismaService } from '../database/prisma/prisma.service';
import { AiWallet, MANAGED_MODEL, MANAGED_IMAGE, MANAGED_EMBEDDING } from './ai-wallet';
import { ManagedAiService } from './managed-ai.service';
import { PaidAiAccess } from './paid-access';

let db: PrismaService;
let wallet: AiWallet;
let access: PaidAiAccess;
const uid = () => crypto.randomUUID();

function configure(grant = 13, orgCap = 100, globalCap = 100000000) {
  vi.stubEnv(
    'CREATORKIT_WALLET_POLICY',
    JSON.stringify({
      version: 'wallet-test-v2',
      grants: { TEAM: grant },
      orgCap,
      globalCap,
      prices: { [MANAGED_MODEL]: { input: 12, output: 500, fixed: 0 } },
    }),
  );
}

async function workspace() {
  const { id } = await db.organization.create({ data: { name: 'wallet' } });
  await db.subscription.create({
    data: {
      organizationId: id,
      subscriptionTier: 'TEAM',
      totalChannels: 5,
      verifiedAt: new Date(),
      coverageStatus: 'active',
      paidThrough: new Date(Date.now() + 90 * 86400000),
    },
  });
  return id;
}

beforeEach(() => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  vi.stubEnv('CREATORKIT_ADMIN_OPENAI_KEY', 'test-only');
  vi.stubEnv('CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS', '100');
  configure();
  db = getTestPrisma(inject('dbUrl')) as PrismaService;
  wallet = new AiWallet(db);
  access = new PaidAiAccess(db);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await db.$disconnect();
});

it('conserves included and purchased credits under races, duplicate invoices and rollover', async () => {
  const id = await workspace();
  const payment = uid();
  await Promise.all([wallet.purchase(id, payment, 1), wallet.purchase(id, payment, 1)]);
  await access.worker(id, 'index', async () => {
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => wallet.reserve(id, uid(), MANAGED_MODEL)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected' && r.reason.status === 402)).toHaveLength(
      2,
    );
    expect(await wallet.balance(id)).toEqual({ included: 0, purchased: 0, exposure: 14 });
    const [held] = await new AiWallet(db).pending(id);
    const invoice = uid();
    const complete = () => wallet.settle(id, held.id, invoice, { input: 100000, output: 200 });
    await Promise.all([complete(), complete()]);
    expect(await wallet.balance(id)).toEqual({ included: 11, purchased: 1, exposure: 2 });
    await expect(wallet.reserve(id, held.requestId, MANAGED_MODEL)).rejects.toMatchObject({
      status: 409,
    });
    await wallet.purchase(id, uid(), 2);
    const delayed = await wallet.reserve(id, uid(), MANAGED_MODEL);
    const next = new Date();
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 1);
    vi.setSystemTime(next);
    const balances = await Promise.all([wallet.balance(id), wallet.balance(id)]);
    expect(balances[0]).toEqual({ included: 13, purchased: 0, exposure: 0 });
    expect(balances[1]).toEqual(balances[0]);
    expect(await db.aiWalletEntry.count({ where: { organizationId: id, kind: 'grant' } })).toBe(2);
    await new AiWallet(db).settle(id, delayed.id, uid(), { input: 50, output: 1 });
    expect(await wallet.balance(id)).toEqual({ included: 13, purchased: 3, exposure: 0 });
    const totals = await db.aiWalletEntry.aggregate({
      where: { organizationId: id },
      _sum: { included: true, purchased: true, exposure: true },
    });
    expect(totals._sum).toEqual({ included: 23, purchased: 3, exposure: 3 });
  });
});

it('atomically limits exposure across workspaces and releases only confirmed unbilled holds', async () => {
  vi.setSystemTime(new Date('2096-01-10T00:00:00Z'));
  const ids = await Promise.all([workspace(), workspace()]);
  const cycle = new Date().toISOString().slice(0, 7);
  const used = await db.aiWalletEntry.aggregate({ where: { cycle }, _sum: { exposure: true } });
  configure(100, 100, (used._sum.exposure ?? 0) + 14);
  const reserve = (id: string) =>
    access.worker(id, 'index', () => wallet.reserve(id, uid(), MANAGED_MODEL));
  const outcomes = await Promise.allSettled(ids.map(reserve));
  expect(outcomes.filter((r) => r.status === 'rejected' && r.reason.status === 429)).toHaveLength(
    1,
  );
  const id = ids[outcomes.findIndex((r) => r.status === 'fulfilled')];
  const [hold] = await wallet.pending(id);
  await expect(
    wallet.settle(
      ids.find((other) => other !== id)!,
      hold.id,
      uid(),
      'unbilled',
    ),
  ).rejects.toThrow();
  configure(100, 14);
  await expect(reserve(id)).rejects.toMatchObject({ status: 429 });
  await wallet.settle(id, hold.id, uid(), 'unbilled');
  await expect(reserve(id)).resolves.toMatchObject({ included: 14 });
});

it('retains interrupted streams across restart, blocks replay and meters complete SSE once', async () => {
  configure(100);
  const id = await workspace();
  const data = 'data: {"usage":{"prompt_tokens":1000,"completion_tokens":200}}\n\n';
  const network = vi
    .fn()
    .mockResolvedValueOnce(new Response(data))
    .mockResolvedValueOnce(new Response(data + 'data: [DONE]\n\n'));
  vi.stubGlobal('fetch', network);
  const send = () =>
    new ManagedAiService(db).transport(id)('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: MANAGED_MODEL, stream: true }),
    });
  await access.worker(id, 'index', async () => {
    expect(await (await send()).text()).toEqual(data);
    await expect(send()).rejects.toMatchObject({ status: 409 });
    const [hold] = await new AiWallet(db).pending(id);
    expect(await wallet.balance(id)).toMatchObject({ exposure: 14 });
    await wallet.settle(id, hold.id, uid(), 'unbilled');
    await (await send()).text();
    expect(await wallet.pending(id)).toEqual([]);
    expect(await wallet.balance(id)).toEqual({ exposure: 1, included: 99, purchased: 0 });
    expect(network).toHaveBeenCalledTimes(2);
  });
});

it('audits timeout retries and uses the original price for a delayed provider invoice', async () => {
  configure(100);
  const id = await workspace();
  const network = vi.fn().mockRejectedValue(new Error('timeout'));
  vi.stubGlobal('fetch', network);
  const send = new ManagedAiService(db).transport(id);
  const url = 'https://api.openai.com/v1/chat/completions';
  const opts = { method: 'POST', body: JSON.stringify({ model: MANAGED_MODEL }) };
  await access.worker(id, 'index', async () => {
    await expect(send(url, opts)).rejects.toThrow('timeout');
    await expect(send(url, opts)).rejects.toMatchObject({ status: 409 });
    expect(network).toHaveBeenCalledTimes(1);
    expect(await db.aiWalletEntry.count({ where: { organizationId: id, kind: 'retry' } })).toBe(1);
    const [hold] = await wallet.pending(id);
    const policy = JSON.parse(process.env.CREATORKIT_WALLET_POLICY!);
    policy.prices[MANAGED_MODEL].input = 24;
    vi.stubEnv('CREATORKIT_WALLET_POLICY', JSON.stringify(policy));
    await expect(wallet.reserve(id, uid(), MANAGED_MODEL)).rejects.toMatchObject({ status: 409 });
    policy.version = 'wallet-test-v3';
    vi.stubEnv('CREATORKIT_WALLET_POLICY', JSON.stringify(policy));
    const invoice = await wallet.settle(id, hold.id, uid(), { input: 10000, output: 0 });
    expect(invoice.charged).toBe(1);
    expect(await wallet.balance(id)).toMatchObject({ included: 99, exposure: 1 });
    expect(await wallet.reserve(id, uid(), MANAGED_MODEL)).toMatchObject({ included: 27 });
  });
});

it('charges a fixed image price and refunds unused embedding tokens', async () => {
  const id = await workspace();
  const p = JSON.parse(process.env.CREATORKIT_WALLET_POLICY!);
  p.prices[MANAGED_EMBEDDING] = { input: 10, output: 0, fixed: 0 };
  p.prices[MANAGED_IMAGE] = { input: 0, output: 0, fixed: 5 };
  vi.stubEnv('CREATORKIT_WALLET_POLICY', JSON.stringify(p));
  const network = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [{}] }))
    .mockResolvedValueOnce(Response.json({ usage: { prompt_tokens: 50 } }));
  vi.stubGlobal('fetch', network);
  await access.worker(id, 'index', async () => {
    const send = new ManagedAiService(db).transport(id);
    await send('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      body: JSON.stringify({ model: MANAGED_IMAGE }),
    });
    await send('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      body: JSON.stringify({ model: MANAGED_EMBEDDING }),
    });
    expect(await wallet.balance(id)).toEqual({ included: 7, purchased: 0, exposure: 6 });
  });
});
