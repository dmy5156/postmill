// @vitest-environment jsdom
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { UsagePanel } from './usage-panel';

const state = vi.hoisted(() => ({ manage: true }));
vi.mock('@postmill-ai/frontend/components/layout/user.context', () => ({
  useUser: () => ({ orgId: 'a', saasMode: true }),
}));
vi.mock('@postmill-ai/frontend/components/layout/use-permissions', () => ({
  usePermissions: () => ({ hasPermission: () => state.manage }),
}));
vi.mock('@postmill-ai/helpers/utils/custom.fetch', () => ({ useFetch: () => vi.fn() }));
vi.mock('@postmill-ai/react/translation/get.transation.service.client', () => ({
  useT: () => (_: string, f: string) => f,
}));
vi.mock('swr', () => ({
  default: (key: string[]) => ({
    data:
      key?.[0] === 'usage'
        ? { cycle: '2026-12', charged: 42, pending: 1, included: 8, purchased: 10 }
        : [
            {
              id: 'one',
              created: 1,
              amount: 14900,
              currency: 'usd',
              invoice_pdf: 'https://billing.example/invoice',
            },
            {
              id: 'two',
              created: 1,
              amount: 100,
              currency: 'usd',
              receipt_url: 'javascript:unsafe',
            },
          ],
  }),
}));
afterEach(() => {
  cleanup();
  state.manage = true;
});
it('exports usage and links only secure documents', () => {
  render(<UsagePanel />);
  screen.getByText('42');
  expect(screen.getByText('Invoice PDF').getAttribute('href')).toBe(
    'https://billing.example/invoice',
  );
  expect(screen.queryByText('Receipt')).toBeNull();
  expect(
    decodeURIComponent(screen.getByText('Download usage CSV').getAttribute('href')!),
  ).toContain('2026-12,42,1,8,10');
});
it('hides customer billing from unauthorized members', () => {
  state.manage = false;
  expect(render(<UsagePanel />).container.textContent).toBe('');
});
