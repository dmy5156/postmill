'use client';

import { UsagePanel } from './usage-panel';
import React, { useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@postmill-ai/helpers/utils/custom.fetch';
import { usePermissions } from '@postmill-ai/frontend/components/layout/use-permissions';
import { useT } from '@postmill-ai/react/translation/get.transation.service.client';
import { Button } from '@postmill-ai/react/form/button';
import { useBillingConfig } from './use-billing-config';

const format = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const money = (paise: number) => format.format(paise / 100);
type Receipt = {
  id: string;
  amount: number;
  amount_refunded: number;
  description: string;
  created: number;
};

export function InrBilling() {
  const t = useT();
  const fetch = useFetch();
  const { data, mutate, error } = useBillingConfig();
  const config = data?.inr;
  const canManage = usePermissions().hasPermission('billing', 'manage');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const receipts = useSWR<Receipt[]>(
    canManage && config ? '/billing/charges' : null,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Receipts unavailable');
      return response.json();
    },
    { revalidateOnFocus: true },
  );

  async function submit(sku?: string) {
    if (!canManage || busy) return;
    if (
      !sku &&
      !window.confirm(
        t(
          'inr_stop_confirm',
          'Stop future renewals? Your paid access continues through the current period.',
        ),
      )
    )
      return;
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(sku ? '/billing/inr' : '/billing/cancel-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sku }),
      });
      if (!response.ok) throw new Error();
      if (sku) {
        const { url } = await response.json();
        window.location.assign(url);
      } else await mutate();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (!config)
    return (
      <p>
        {error || data ? t('inr_unavailable', 'INR billing unavailable') : t('loading', 'Loading')}
      </p>
    );
  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-6 text-textColor">
      <h1 className="text-2xl font-semibold">{t('billing', 'Billing')} · INR</h1>
      <UsagePanel inr />
      <p>
        {t(
          'inr_hosted',
          'Complete payment on Razorpay. Access updates after payment verification. Return here and refresh to check your status.',
        )}
      </p>
      {(config.paid || config.renewing) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-newTableBorder bg-newBgColorInner p-4">
          {config.paid && (
            <strong>
              {config.tier} · {t('inr_paid_until', 'Paid through')}{' '}
              {config.end && new Date(config.end).toLocaleDateString('en-IN')}
            </strong>
          )}
          {canManage && config.renewing && (
            <Button type="button" disabled={busy} onClick={() => submit()}>
              {t('inr_cancel', 'Stop renewal')}
            </Button>
          )}
        </div>
      )}
      {!canManage && <p>{t('inr_admin', 'Ask a billing administrator to manage purchases.')}</p>}
      {failed && (
        <p role="alert">
          {t(
            'inr_check',
            'Could not confirm the request. Check your billing status before trying again.',
          )}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {config.catalog
          .filter((item) => (item.credits ? config.paid : !config.paid && !config.renewing))
          .map((item) => (
            <article
              className="flex flex-col gap-3 rounded-lg border border-newTableBorder bg-newBgColorInner p-5"
              key={item.sku}
            >
              <h2 className="font-semibold">
                {item.credits ? (
                  <>
                    {item.credits} {t('inr_credits', 'AI credits')}
                  </>
                ) : (
                  item.tier
                )}
              </h2>
              <strong className="text-xl">{money(item.paise)}</strong>
              {item.credits ? (
                <p>{t('inr_once', 'One-time purchase')}</p>
              ) : (
                <p>
                  {item.period === 'MONTHLY' ? t('inr_month', 'Monthly') : t('inr_year', 'Yearly')}{' '}
                  · {item.cycles} {t('inr_cycles', 'billing cycles')}
                </p>
              )}
              {canManage && (
                <Button type="button" disabled={busy} onClick={() => submit(item.sku)}>
                  {t('inr_checkout', 'Continue to Razorpay')}
                </Button>
              )}
            </article>
          ))}
      </div>
      {canManage && (
        <>
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">{t('inr_receipts', 'Payment receipts')}</h2>
            <Button type="button" onClick={() => Promise.all([mutate(), receipts.mutate()])}>
              {t('refresh', 'Refresh')}
            </Button>
          </div>
          {receipts.error && (
            <p role="alert">{t('inr_receipt_error', 'Unable to load receipts.')}</p>
          )}
          {receipts.data?.length === 0 && <p>{t('inr_empty', 'No verified payments yet.')}</p>}
          {receipts.data?.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap justify-between gap-3 border-t border-newTableBorder py-3"
            >
              <span>
                {new Date(r.created * 1000).toLocaleDateString('en-IN')} · {r.description} · {r.id}
              </span>
              <span>
                {money(r.amount)}
                {r.amount_refunded > 0 && (
                  <>
                    {' '}
                    · {t('inr_refunded', 'Refunded')} {money(r.amount_refunded)}
                  </>
                )}
              </span>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
