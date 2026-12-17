import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
import {
  PaymentsCheckoutRequest,
  InrItem,
  InrEvent,
  PaymentsCapability,
  PaymentsCapabilityFlags,
  PaymentsWebhookInput,
  PaymentsWebhookVerificationError,
  ProviderModule,
  SafeFetchPort,
  WebhookReceipt,
} from '@postmill-ai/provider-kernel';
import { metadata } from './metadata';

const positive = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const validId = (v: unknown, prefix: string): v is string =>
  typeof v === 'string' && v.startsWith(prefix + '_') && /^[a-z]+_[a-zA-Z0-9]+$/.test(v);
function check(ok: unknown): asserts ok {
  if (!ok) throw new PaymentsWebhookVerificationError();
}

export class RazorpayPaymentsAdapter implements PaymentsCapability {
  readonly name = 'razorpay';
  readonly requiredEnvKeys = [
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
    'RAZORPAY_INR_CATALOG',
  ];
  readonly capabilities: PaymentsCapabilityFlags = {
    checkoutMode: 'hosted',
    portal: false,
    proration: false,
    addons: false,
    refunds: true,
    promoCodes: false,
    trials: false,
    cardCheck: false,
    chargesHistory: true,
    periodEndCancel: false,
    planChange: false,
  };
  constructor(private readonly send: SafeFetchPort) {}
  isConfigured() {
    return this.requiredEnvKeys.every((key) => !!process.env[key]?.trim());
  }
  publicConfig() {
    return {
      providerId: this.name,
      checkoutMode: this.capabilities.checkoutMode,
      capabilities: this.capabilities,
    };
  }

  inrCatalog(): InrItem[] {
    const invalid = () => new Error('Invalid Razorpay INR catalog');
    let rows;
    try {
      rows = JSON.parse(process.env.RAZORPAY_INR_CATALOG || '');
    } catch {
      throw invalid();
    }
    if (!Array.isArray(rows)) throw invalid();
    const seen = new Set<string>();
    return rows.map((row) => {
      if (
        !row ||
        typeof row.sku !== 'string' ||
        !/^[A-Za-z0-9_-]{1,50}$/.test(row.sku) ||
        seen.has(row.sku) ||
        !positive(row.paise)
      )
        throw invalid();
      const { sku, paise, credits, tier, period, planId, cycles } = row;
      seen.add(sku);
      if (positive(credits) && tier === undefined && !planId) return { sku, paise, credits };
      if (
        credits !== undefined ||
        !['STARTER', 'PRO', 'TEAM', 'AGENCY'].includes(tier) ||
        !['MONTHLY', 'YEARLY'].includes(period) ||
        !validId(planId, 'plan') ||
        !positive(cycles) ||
        seen.has(tier + ':' + period) ||
        seen.has('plan:' + planId)
      )
        throw invalid();
      seen.add(tier + ':' + period);
      seen.add('plan:' + planId);
      return { sku, paise, tier, period, planId, cycles };
    });
  }

  private async api(path: string, body?: object) {
    const token = Buffer.from(
      process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET,
    ).toString('base64');
    const response = await this.send('https://api.razorpay.com/v1/' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      headers: { Authorization: 'Basic ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error('Razorpay request failed (' + response.status + ')');
    return (await response.json()) as any;
  }

  async validateInr(item: InrItem) {
    if ('planId' in item) {
      const live = await this.api('plans/' + item.planId);
      if (
        live.id !== item.planId ||
        live.item?.currency !== 'INR' ||
        live.item.amount !== item.paise ||
        live.period !== item.period.toLowerCase() ||
        live.interval !== 1
      )
        throw new Error('Razorpay plan differs from catalog');
    }
  }

  async hostedInr(orgId: string, checkout: string, item: InrItem) {
    const notes = { orgId, checkout };
    const plan = 'planId' in item;
    const result = plan
      ? await this.api('subscriptions', {
          plan_id: item.planId,
          total_count: item.cycles,
          quantity: 1,
          notes,
        })
      : await this.api('payment_links', {
          amount: item.paise,
          currency: 'INR',
          accept_partial: false,
          reference_id: checkout,
          description: item.credits + ' workspace AI credits',
          notes,
        });
    const url = new URL(result.short_url);
    if (
      !validId(result.id, plan ? 'sub' : 'plink') ||
      url.protocol !== 'https:' ||
      !['rzp.io', 'rzp.io.in', 'razorpay.com', 'pages.razorpay.com'].includes(url.hostname)
    )
      throw new Error('Invalid Razorpay checkout');
    return { vendorId: result.id, url: url.href };
  }

  async ensureCustomer(input: { existingRef: string | null }) {
    return input.existingRef;
  }

  async createCheckout(request: PaymentsCheckoutRequest) {
    const item = this.inrCatalog().find(
      (i) => 'tier' in i && i.tier === request.plan.tier && i.period === request.period,
    );
    const amount =
      request.period === 'MONTHLY' ? request.plan.monthlyCents : request.plan.yearlyCents;
    if (!item || request.plan.currency.toLowerCase() !== 'inr' || amount !== item.paise)
      throw new Error('INR catalog mismatch');
    await this.validateInr(item);
    const result = await this.hostedInr(request.orgId, request.identifier, item);
    return { kind: 'redirect' as const, ...result };
  }

  // Only signed captures can change access, even after a successful redirect.
  async checkoutStatus() {
    return 'unknown' as const;
  }

  async setCancelAtPeriodEnd(ref: string, cancel: boolean | 'toggle') {
    if (cancel === false || !validId(ref, 'sub')) throw new Error('Invalid cancellation');
    const sub = await this.api('subscriptions/' + ref);
    if (sub.id !== ref || !Number.isSafeInteger(sub.current_end)) throw new Error('Unknown period');
    await this.cancelNow(ref);
    return {
      cancelAt: new Date(sub.current_end * 1000),
      cancelAtPeriodEnd: false,
      canceledNow: false,
    };
  }

  async listCharges(ref: string) {
    if (!validId(ref, 'sub')) throw new Error('Invalid subscription');
    const invoices = await this.api('invoices?subscription_id=' + ref);
    const paid = invoices.items.filter(
      (i: any) => i.subscription_id === ref && i.status === 'paid' && validId(i.payment_id, 'pay'),
    );
    return Promise.all(
      paid.map(async (i: any) => {
        const payment = await this.api('payments/' + i.payment_id);
        if (
          payment.id !== i.payment_id ||
          payment.order_id !== i.order_id ||
          payment.currency !== 'INR' ||
          !positive(payment.amount)
        )
          throw new Error('Invoice mismatch');
        return {
          id: i.payment_id as string,
          amountCents: payment.amount as number,
          currency: 'inr',
          createdAt: new Date(i.paid_at * 1000),
          refunded: payment.amount_refunded === payment.amount,
          amountRefundedCents: Number(payment.amount_refunded || 0),
        };
      }),
    );
  }

  async refund(ref: string, ids: string[]) {
    const charges = await this.listCharges(ref);
    const refunded: string[] = [],
      failed: string[] = [];
    for (const id of new Set(ids)) {
      const charge = charges.find((c) => c.id === id);
      if (!charge || charge.refunded) {
        failed.push(id);
        continue;
      }
      try {
        await this.refundInr(id, charge.amountCents - charge.amountRefundedCents);
        refunded.push(id);
      } catch {
        failed.push(id);
      }
    }
    return { refunded, failed };
  }

  async cancelNow(ref: string) {
    if (!validId(ref, 'sub')) throw new Error('Invalid subscription');
    const result = await this.api('subscriptions/' + ref + '/cancel', {
      cancel_at_cycle_end: false,
    });
    if (result.id !== ref || result.status !== 'cancelled') throw new Error('Cancellation pending');
  }

  async refundInr(payment: string, paise: number) {
    if (!validId(payment, 'pay') || !positive(paise)) throw new Error('Invalid refund');
    const result = await this.api('payments/' + payment + '/refund', {
      amount: paise,
      speed: 'normal',
    });
    if (
      result.payment_id !== payment ||
      result.amount !== paise ||
      result.currency !== 'INR' ||
      !['pending', 'processed'].includes(result.status)
    )
      throw new Error('Refund not accepted');
  }

  async receiveWebhook({ rawBody, headers }: PaymentsWebhookInput): Promise<WebhookReceipt> {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = headers['x-razorpay-signature'];
    check(
      secret &&
        typeof signature === 'string' &&
        /^[0-9a-f]{64}$/i.test(signature) &&
        rawBody.length,
    );
    check(
      timingSafeEqual(
        createHmac('sha256', secret).update(rawBody).digest(),
        Buffer.from(signature, 'hex'),
      ),
    );
    let body;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new PaymentsWebhookVerificationError();
    }
    check(body?.entity === 'event' && typeof body.event === 'string' && body.payload);
    const events: InrEvent[] = [];
    const p = body.payload.payment?.entity;
    const sub = body.payload.subscription?.entity;
    const link = body.payload.payment_link?.entity;
    const refund = body.payload.refund?.entity;
    const type = 'inr.payment';
    if (body.event === 'subscription.charged' || body.event === 'payment_link.paid') {
      const recurring = body.event === 'subscription.charged';
      const source = recurring ? sub : link;
      check(
        validId(source?.id, recurring ? 'sub' : 'plink') &&
          typeof source.notes?.orgId === 'string' && source.notes.orgId &&
          typeof source.notes?.checkout === 'string' && source.notes.checkout,
      );
      check(
        validId(p?.id, 'pay') &&
          validId(p.order_id, 'order') &&
          p.currency === 'INR' &&
          p.status === 'captured' &&
          positive(p.amount),
      );
      if (recurring) {
        check(
          validId(sub.plan_id, 'plan') &&
            sub.quantity === 1 &&
            Number.isSafeInteger(sub.current_end) &&
            sub.current_end > 0 &&
            ['active', 'completed'].includes(sub.status),
        );
      } else {
        check(
          link.status === 'paid' &&
            link.currency === 'INR' &&
            link.amount === p.amount &&
            link.amount_paid === p.amount &&
            link.order_id === p.order_id &&
            link.reference_id === link.notes.checkout,
        );
      }
      events.push({
        type,
        action: 'capture',
        customerRef: source.id,
        orgIdHint: source.notes.orgId,
        checkout: source.notes.checkout,
        payment: p.id,
        order: p.order_id,
        paise: p.amount,
        ...(recurring ? { planId: sub.plan_id, through: sub.current_end } : {}),
      });
    } else if (body.event === 'refund.processed') {
      check(
        validId(refund?.id, 'rfnd') &&
          refund.status === 'processed' &&
          refund.currency === 'INR' &&
          positive(refund.amount) &&
          validId(p?.id, 'pay') &&
          p.id === refund.payment_id &&
          p.currency === 'INR' &&
          validId(p.order_id, 'order'),
      );
      events.push({
        type,
        action: 'refund',
        customerRef: p.id,
        payment: p.id,
        order: p.order_id,
        refund: refund.id,
        paise: refund.amount,
      });
    } else if (
      ['subscription.cancelled', 'subscription.completed', 'subscription.expired'].includes(
        body.event,
      )
    ) {
      check(validId(sub?.id, 'sub') && sub.notes?.orgId && sub.notes?.checkout);
      events.push({
        type,
        action: 'close',
        customerRef: sub.id,
        checkout: sub.notes.checkout,
        orgIdHint: sub.notes.orgId,
      });
    }
    // The event header is not part of the signature. Also deduplicate business IDs in PostgreSQL.
    return {
      eventId: 'rzp:' + createHash('sha256').update(rawBody).digest('hex'),
      eventType: body.event,
      events,
    };
  }
}
const adapter = new RazorpayPaymentsAdapter(async () => {
  throw new Error('Metadata only');
});
export const razorpayPaymentsModule: ProviderModule<any, any> = {
  metadata,
  manifest: {
    domain: 'payments',
    providerId: adapter.name,
    version: 'v1',
    displayName: 'Razorpay',
    status: 'active',
    credentialFields: [],
    capabilities: adapter.capabilities,
    platformConnect: 'env',
    docsUrl: 'https://razorpay.com/docs/',
    webhookInstructions: 'Configure /payments/webhooks/razorpay with a dedicated signing secret.',
  },
  create: (ctx) => new RazorpayPaymentsAdapter(ctx.fetch),
};
