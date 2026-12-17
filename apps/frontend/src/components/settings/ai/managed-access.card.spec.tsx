import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ManagedAccessCard } from './managed-access.card';

const request = vi.fn();
let paid = true;
let owner = true;
let swrKey: unknown;
vi.mock('@postmill-ai/frontend/components/layout/user.context', () => ({
  useUser: () => ({ saasMode: true, paidCoverage: paid, orgId: 'workspace' }),
}));
vi.mock('@postmill-ai/frontend/components/layout/use-permissions', () => ({
  usePermissions: () => ({ isOwner: owner, hasPermission: () => true }),
}));
vi.mock('@postmill-ai/helpers/utils/custom.fetch', () => ({ useFetch: () => request }));
vi.mock('@postmill-ai/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
vi.mock('@postmill-ai/react/form/button', () => ({ Button: 'button' }));
vi.mock('swr', () => ({
  useSWRConfig: () => ({ mutate: vi.fn() }),
  default: (key: unknown) => {
    swrKey = key;
    return {
      mutate: vi.fn(),
      data: {
        consent: false, revision: 'current',
        canFallback: true,
        hasKey: true,
        wallet: {
          cycle: '2026-12',
          included: 88,
          purchased: 22,
          enabled: true,
          models: [{ model: 'gpt-4.1-mini', maximum: 14, available: true }],
        },
      },
    };
  },
}));

beforeEach(() => {
  owner = true;
  paid = true;
  request.mockReset().mockResolvedValue({ ok: true });
});

it('does not fetch or display a cached wallet after expiry', () => {
  paid = false;
  const { container } = render(<ManagedAccessCard />);
  expect(swrKey).toBeNull();
  expect(container.childElementCount).toBe(0);
});

it('shows balances and maximum cost without offering members a paid switch', () => {
  owner = false;
  render(<ManagedAccessCard />);
  for (const label of ['88', '22', '14', 'gpt-4.1-mini'])
    expect(screen.getByText(label)).toBeDefined();
  expect(screen.queryByRole('button')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it('requires an explicit owner click before saving consent', async () => {
  render(<ManagedAccessCard />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Allow paid fallback' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/settings/ai/gateway/fallback',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ enabled: true, revision: 'current' }) }),
    ),
  );
});
