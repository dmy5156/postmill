'use client';

import React from 'react';
import useSWR from 'swr';
import { useFetch } from '@postmill-ai/helpers/utils/custom.fetch';
import { useUser } from '@postmill-ai/frontend/components/layout/user.context';
import { usePermissions } from '@postmill-ai/frontend/components/layout/use-permissions';
import { useT } from '@postmill-ai/react/translation/get.transation.service.client';

type Usage = {
  cycle: string;
  charged: number;
  pending: number;
  included: number;
  purchased: number;
};
type Charge = {
  id: string;
  created: number;
  currency: string;
  amount: number;
  amount_refunded: number;
  invoice_pdf?: string;
  receipt_url?: string;
};

export function UsagePanel({ inr = false }: { inr?: boolean }) {
  const user = useUser();
  const t = useT();
  const fetch = useFetch();
  const canRead =
    usePermissions().hasPermission('billing', 'manage') && user?.saasMode && user.orgId;
  async function load(url: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Billing unavailable');
    return response.json();
  }
  const usage = useSWR<Usage>(canRead ? ['usage', canRead] : null, () => load('/billing/usage'));
  const charges = useSWR<Charge[]>(canRead && !inr ? ['invoices', canRead] : null, () =>
    load('/billing/charges'),
  );
  if (!canRead) return null;
  const u = usage.data;
  const csv =
    u &&
    [
      'cycle,charged,pending_requests,included_balance,purchased_balance',
      [u.cycle, u.charged, u.pending, u.included, u.purchased].join(','),
    ].join('\n');
  return (
    <section className="rounded-lg border border-newTableBorder bg-newBgColorInner p-5">
      <h2 className="font-semibold">
        {t('managed_usage', 'Managed AI credits')} {u?.cycle}
      </h2>
      {usage.error ? (
        <p role="alert">{t('usage_failed', 'Unable to load usage')}</p>
      ) : !u ? (
        <p>{t('loading', 'Loading')}</p>
      ) : (
        <>
          <dl className="my-4 grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              [t('credits_spent', 'Credits used'), u.charged],
              [t('pending_requests', 'Pending requests'), u.pending],
              [t('included_balance', 'Included balance'), u.included],
              [t('purchased_balance', 'Purchased balance'), u.purchased],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm text-newTableText">{label}</dt>
                <dd className="text-xl font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <a
            className="underline"
            download="usage.csv"
            href={'data:text/csv;charset=utf-8,' + encodeURIComponent(csv!)}
          >
            {t('download_usage', 'Download usage CSV')}
          </a>
        </>
      )}
      {!inr && (
        <details className="mt-4">
          <summary className="cursor-pointer">
            {t('billing_documents', 'Invoices and receipts')}
          </summary>
          {charges.error ? (
            <p role="alert">{t('invoices_failed', 'Unable to load invoices')}</p>
          ) : charges.data?.length === 0 ? (
            <p>{t('invoices_empty', 'No payments available')}</p>
          ) : (
            charges.data?.map((c) => {
              const url = c.invoice_pdf || c.receipt_url;
              const format = (amount: number) =>
                new Intl.NumberFormat(undefined, {
                  style: 'currency',
                  currency: c.currency,
                }).format(amount / 100);
              return (
                <div
                  key={c.id}
                  className="flex flex-wrap justify-between gap-3 border-t border-newTableBorder py-3"
                >
                  <span>
                    {new Date(c.created * 1000).toLocaleDateString()} · {format(c.amount)}{' '}
                    {c.amount_refunded > 0 && (
                      <>
                        {' '}
                        · {t('refunded', 'Refunded')} {format(c.amount_refunded)}
                      </>
                    )}
                  </span>
                  {url && /^https:\/\//i.test(url) ? (
                    <a href={url} target="_blank" rel="noreferrer" className="underline">
                      {c.invoice_pdf ? t('invoice_pdf', 'Invoice PDF') : t('receipt', 'Receipt')}
                    </a>
                  ) : (
                    <span>{c.id}</span>
                  )}
                </div>
              );
            })
          )}
        </details>
      )}
    </section>
  );
}
