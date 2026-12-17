'use client';

import React, { useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@postmill-ai/helpers/utils/custom.fetch';
import { useUser } from '@postmill-ai/frontend/components/layout/user.context';
import { usePermissions } from '@postmill-ai/frontend/components/layout/use-permissions';
import { useT } from '@postmill-ai/react/translation/get.transation.service.client';
import { Button } from '@postmill-ai/react/form/button';

type Gateway = {
  hasKey: boolean;
  canFallback: boolean;
  consent: boolean;
  revision?: string;
  wallet: null | {
    cycle: string;
    enabled: boolean;
    included: number;
    purchased: number;
    models: { model: string; maximum: number; available: boolean }[];
  };
};

const path = '/settings/ai/gateway';

export function ManagedAccessCard() {
  const user = useUser();
  const { isOwner, hasPermission } = usePermissions();
  const fetch = useFetch();
  const t = useT();
  const { mutate } = useSWRConfig();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const eligible = user?.saasMode && user.paidCoverage && hasPermission('settings', 'read');
  const {
    data,
    error,
    mutate: reload,
  } = useSWR<Gateway>(
    eligible ? [path, user.orgId] : null,
    async () => {
      const response = await fetch(path);
      if (!response.ok) throw new Error('Wallet unavailable');
      return response.json();
    },
    { refreshInterval: 30000, shouldRetryOnError: false },
  );
  if (!eligible) return null;
  const wallet = data?.wallet;
  const change = async (remove: boolean) => {
    if (
      remove &&
      !window.confirm(
        t(
          'managed_remove_confirm',
          'Remove the OpenAI key? If no other key remains, future AI requests may spend workspace credits.',
        ),
      )
    )
      return;
    setSaving(true);
    setFailed(false);
    try {
      const response = remove
        ? await fetch('/settings/ai/config/openai', { method: 'DELETE' })
        : await fetch(path + '/fallback', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: !data?.consent, revision: data?.revision }),
          });
      if (!response.ok) throw new Error();
      await Promise.all([reload(), mutate('org-ai-config'), mutate('/settings/ai/config')]);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-newTableBorder bg-newBgColorInner p-4 text-sm text-textColor">
      <h2 className="font-semibold">{t('managed_credits', 'Workspace AI credits')}</h2>
      {error ? (
        <p role="alert">{t('managed_load_error', 'Could not load the credit balance.')}</p>
      ) : !data ? (
        <p>{t('loading', 'Loading')}</p>
      ) : (
        <>
          <p>
            {data.hasKey
              ? t(
                  'managed_customer',
                  'Your saved provider key takes priority. Successful requests use no workspace credits.',
                )
              : t(
                  'managed_default',
                  'Without a saved key, AI uses workspace credits when available.',
                )}
          </p>
          {wallet && (
            <>
              <dl className="flex flex-wrap gap-6">
                <div>
                  <dt>
                    {t('managed_included', 'Included credits remaining')} · {wallet.cycle} UTC
                  </dt>
                  <dd className="text-xl font-semibold">{wallet.included}</dd>
                </div>
                <div>
                  <dt>{t('managed_purchased', 'Purchased credits')}</dt>
                  <dd className="text-xl font-semibold">{wallet.purchased}</dd>
                </div>
              </dl>
              <p>
                {t(
                  'managed_max',
                  'Maximum credits held per request. We return unused credits after confirmed usage. An agent can make up to eight managed calls per run.',
                )}
              </p>
              <ul>
                {wallet.models.map((item) => (
                  <li
                    key={item.model}
                    className="flex justify-between gap-3 border-t border-newTableBorder py-2"
                  >
                    <span>{item.model}</span>
                    <span>
                      {item.maximum}
                      {!item.available && <> · {t('managed_unavailable', 'Unavailable')}</>}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!wallet?.enabled && <p>{t('managed_paused', 'Managed AI is currently unavailable.')}</p>}
          {data.canFallback && (
            <>
              <p>
                {t(
                  'managed_consent_detail',
                  'Paid fallback applies only when OpenAI rejects your API key before a gpt-4.1-mini chat request. It spends workspace credits. Timeouts never trigger a switch.',
                )}
              </p>
              <p>
                {data.consent
                  ? t('managed_on', 'Paid fallback is on')
                  : t('managed_off', 'Paid fallback is off')}
              </p>
              {isOwner && hasPermission('settings', 'update') && (
                <div className="flex flex-wrap gap-3">
                  <Button
                    type="button"
                    disabled={saving || (!data.consent && !wallet?.enabled)}
                    onClick={() => change(false)}
                  >
                    {data.consent
                      ? t('managed_disable', 'Turn off paid fallback')
                      : t('managed_enable', 'Allow paid fallback')}
                  </Button>
                  <Button type="button" disabled={saving} onClick={() => change(true)}>
                    {t('managed_remove', 'Remove OpenAI key')}
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
      {failed && (
        <p role="alert">
          {t('managed_save_error', 'Could not update the AI settings. Refresh and try again.')}
        </p>
      )}
    </section>
  );
}
