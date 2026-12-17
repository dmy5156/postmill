import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, inject, it, vi } from 'vitest';
import { getTestPrisma } from '../testing/test-db';
import { PrismaRepository, PrismaService } from '../database/prisma/prisma.service';
import { PaymentEventRepository } from '../database/prisma/subscriptions/payment-event.repository';
import { RazorpayPaymentsAdapter } from '../../../providers/razorpay/src/v1/payments.adapter';
import { PaymentsService } from './payments.service';

let db: PrismaService;
let service: PaymentsService;
let org: string;
let sub: any;
let link: any;
const uid = () => randomUUID().replaceAll('-', '');
const through = () => Math.floor(Date.now() / 1000) + 86400;
const payment = (amount = 14900) => ({
  id: 'pay_' + uid(),
  order_id: 'order_' + uid(),
  currency: 'INR',
  amount,
  status: 'captured',
});
const requests = vi.fn(async (url: string | URL, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? '{}'));
  const path = new URL(url).pathname;
  if (path === '/v1/plans/plan_starter')
    return Response.json({
      id: 'plan_starter',
      period: 'monthly',
      interval: 1,
      item: { amount: 14900, currency: 'INR' },
    });
  if (path === '/v1/subscriptions') {
    sub = {
      ...body,
      id: 'sub_' + uid(),
      current_end: through(),
      status: 'active',
      short_url: 'https://rzp.io/i/start',
    };
    return Response.json(sub);
  }
  if (path === '/v1/payment_links') {
    link = {
      ...body,
      id: 'plink_' + uid(),
      amount_paid: body.amount,
      status: 'paid',
      short_url: 'https://rzp.io/i/topup',
    };
    return Response.json(link);
  }
  if (path.endsWith('/cancel')) return Response.json({ ...sub, status: 'cancelled' });
  if (path.endsWith('/refund'))
    return Response.json({
      payment_id: path.split('/')[3],
      amount: body.amount,
      currency: 'INR',
      status: 'processed',
    });
  throw new Error('Unexpected vendor request');
});

beforeEach(async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'fixture-only');
  vi.stubEnv('RAZORPAY_KEY_ID', 'test');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'private');
  vi.stubEnv(
    'RAZORPAY_INR_CATALOG',
    JSON.stringify([
      {
        sku: 'starter',
        tier: 'STARTER',
        period: 'MONTHLY',
        paise: 14900,
        planId: 'plan_starter',
        cycles: 12,
      },
      { sku: 'credits', credits: 100, paise: 10000 },
    ]),
  );
  requests.mockClear();
  db = getTestPrisma(inject('dbUrl')) as PrismaService;
  org = (await db.organization.create({ data: { name: 'INR test' } })).id;
  const adapter = new RazorpayPaymentsAdapter(requests);
  const events = new PaymentEventRepository(new PrismaRepository(db), new PrismaRepository(db));
  service = new PaymentsService(
    { getSubscription: () => subscription() } as any,
    { getOrgById: (id: string) => db.organization.findUnique({ where: { id } }) } as any,
    {} as any,
    {} as any,
    events,
    {} as any,
    {} as any,
    {
      defaultWebProvider: () => 'razorpay',
      defaultNativeProvider: () => null,
      tryResolve: () => adapter,
      resolve: () => adapter,
      publicConfig: () => adapter.publicConfig(),
    } as any,
  );
});
afterEach(async () => {
  await db.$disconnect();
  vi.unstubAllEnvs();
});
const subscription = () => db.subscription.findUnique({ where: { organizationId: org } });
function deliver(event: string, entities: Record<string, unknown>, key = 'fixture-only') {
  const payload = Object.fromEntries(
    Object.entries(entities).map(([name, entity]) => [name, { entity }]),
  );
  const raw = Buffer.from(JSON.stringify({ entity: 'event', event, payload }));
  return service.handleWebhook(
    'razorpay',
    raw,
    { 'x-razorpay-signature': createHmac('sha256', key).update(raw).digest('hex') },
    {},
  );
}
async function activate() {
  await service.startInr(org, 'starter');
  const p = payment();
  await deliver('subscription.charged', { subscription: sub, payment: p });
  return p;
}
it('rejects forged, misbound, wrong-value and wrong-currency payments and ignores failures', async () => {
  await expect(service.startInr(org, 'credits')).rejects.toThrow();
  await expect(service.startInr(org, 'bogus')).rejects.toThrow();
  expect(requests).not.toHaveBeenCalled();
  expect(await service.startInr(org, 'starter')).toEqual({ url: 'https://rzp.io/i/start' });
  const p = payment();
  const charge = { subscription: sub, payment: p };
  await expect(deliver('subscription.charged', charge, 'forged')).rejects.toMatchObject({
    status: 401,
  });
  await expect(
    deliver('subscription.charged', {
      ...charge,
      subscription: { ...sub, notes: { ...sub.notes, orgId: uid() } },
    }),
  ).rejects.toThrow();
  await expect(
    deliver('subscription.charged', { ...charge, payment: { ...p, currency: 'USD' } }),
  ).rejects.toThrow();
  await expect(
    deliver('subscription.charged', { ...charge, payment: payment(149) }),
  ).rejects.toThrow();
  await deliver('payment.failed', { payment: { ...p, status: 'failed' } });
  expect(await subscription()).toBeNull();
  await Promise.all([
    deliver('subscription.charged', charge),
    deliver('subscription.charged', charge),
  ]);
  expect(await subscription()).toMatchObject({
    subscriptionTier: 'STARTER',
    coverageStatus: 'active',
    provider: 'razorpay',
  });
  expect(await service.getCharges(org)).toMatchObject([{ amount: 14900, currency: 'inr' }]);
});
it('keeps the newest paid period across stale renewals, failures, refunds and cancellation', async () => {
  const p = await activate();
  const end = sub.current_end + 86400;
  await deliver('subscription.charged', {
    subscription: { ...sub, current_end: end },
    payment: payment(),
  });
  await deliver('subscription.charged', { subscription: sub, payment: payment() });
  await deliver('payment.failed', { payment: payment() });
  await deliver('refund.processed', {
    payment: p,
    refund: {
      payment_id: p.id,
      id: 'rfnd_' + uid(),
      currency: 'INR',
      amount: 14900,
      status: 'processed',
    },
  });
  expect(await subscription()).toMatchObject({
    paidThrough: new Date(end * 1000),
    coverageStatus: 'active',
  });
  await service.cancelSubscription(org);
  await deliver('subscription.cancelled', { subscription: sub });
  expect(await subscription()).toMatchObject({
    coverageStatus: 'cancelled',
    cancelAt: new Date(end * 1000),
  });
});
it('grants a top-up once and reverses cumulative partial refunds without touching plan access', async () => {
  await activate();
  await service.startInr(org, 'credits');
  const p = payment(10000);
  const paid = { payment: p, payment_link: { ...link, order_id: p.order_id } };
  await expect(
    deliver('payment_link.paid', { ...paid, payment: { ...p, order_id: 'order_fake' } }),
  ).rejects.toThrow();
  await Promise.all([deliver('payment_link.paid', paid), deliver('payment_link.paid', paid)]);
  await deliver('payment_link.paid', { ...paid, payment: { ...p, description: 'redelivery' } });
  const balance = async () =>
    (
      await db.aiWalletEntry.aggregate({
        where: { organizationId: org },
        _sum: { purchased: true },
      })
    )._sum.purchased;
  expect(await balance()).toBe(100);
  const refund = {
    payment_id: p.id,
    id: 'rfnd_' + uid(),
    currency: 'INR',
    amount: 2550,
    status: 'processed',
  };
  await deliver('refund.processed', { payment: p, refund });
  await deliver('refund.processed', { payment: p, refund: { ...refund, description: 'replayed' } });
  expect(await balance()).toBe(75);
  expect(await service.refundCharges(org, ['pay_foreign', p.id])).toEqual({
    refunded: [p.id],
    failed: ['pay_foreign'],
  });
  await deliver('refund.processed', {
    payment: p,
    refund: { ...refund, id: 'rfnd_' + uid(), amount: 7450 },
  });
  expect(await balance()).toBe(0);
  expect((await subscription())?.coverageStatus).toBe('active');
});

it('rejects plan drift before locking a subscription checkout', async () => {
  requests.mockResolvedValueOnce(
    Response.json({
      id: 'plan_starter',
      period: 'monthly',
      interval: 1,
      item: { amount: 149, currency: 'INR' },
    }),
  );
  await expect(service.startInr(org, 'starter')).rejects.toThrow('differs');
  expect(await db.inrCheckout.count({ where: { organizationId: org } })).toBe(0);
  await activate();
});
