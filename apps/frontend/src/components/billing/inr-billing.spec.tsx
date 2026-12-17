// @vitest-environment jsdom
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InrBilling } from './inr-billing';
vi.mock('./usage-panel',()=>({UsagePanel:()=>null}));

const state = vi.hoisted(() => ({ paid: false, manage: true, request: vi.fn() }));
vi.mock('swr', () => ({ default: () => ({ data: [], mutate: vi.fn() }) }));
vi.mock('./use-billing-config', () => ({
  useBillingConfig: () => ({
    data: {
      inr: {
        paid: state.paid,
        catalog: [
          { sku: 'starter', tier: 'STARTER', paise: 14900, period: 'MONTHLY', cycles: 12 },
          { sku: 'pack', credits: 100, paise: 10000 },
        ],
      },
    },
  }),
}));
vi.mock('@postmill-ai/frontend/components/layout/use-permissions', () => ({
  usePermissions: () => ({ hasPermission: () => state.manage }),
}));
vi.mock('@postmill-ai/helpers/utils/custom.fetch', () => ({ useFetch: () => state.request }));
vi.mock('@postmill-ai/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, f: string) => f,
}));
vi.mock('@postmill-ai/react/form/button', () => ({ Button: 'button' }));
afterEach(() => {
  cleanup();
  state.paid = false;
  state.manage = true;
});
it('shows INR and submits just the SKU without granting access on failure', async () => {
  state.request.mockResolvedValueOnce({ ok: false });
  render(<InrBilling />);
  screen.getByText('₹149.00');
  expect(screen.queryByText('100 AI credits')).toBeNull();
  fireEvent.click(screen.getByText('Continue to Razorpay'));
  await screen.findByRole('alert');
  expect(state.request).toHaveBeenCalledWith(
    '/billing/inr',
    expect.objectContaining({ body: '{"sku":"starter"}' }),
  );
});
it('shows packs to paid organizations', () => {
  state.paid = true;
  render(<InrBilling />);
  screen.getByText('100 AI credits');
  expect(screen.queryByText('STARTER')).toBeNull();
});
it('hides checkout and receipts from non-managers', () => {
  state.manage = false;
  render(<InrBilling />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText('Payment receipts')).toBeNull();
});
