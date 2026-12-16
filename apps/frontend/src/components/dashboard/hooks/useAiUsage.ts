'use client';

import { useUser } from '@postmill-ai/frontend/components/layout/user.context';
import { useFetch } from '@postmill-ai/helpers/utils/custom.fetch';
import { useCallback } from 'react';
import useSWR from 'swr';
import { createFetchError } from '../dashboard.utils';

export interface AiBudget {
  monthlyCap: number | null;
  dailyCap: number | null;
  remainingMonthly: number | null;
  remainingDaily: number | null;
}

export interface AiUsageScopeRow {
  scope: string;
  _sum?: { costUsd?: number };
}

export interface AiUsageProviderRow {
  provider: string;
  monthlySpendUsd: number;
  dailySpendUsd: number;
  monthlyCap: number | null;
  dailyCap: number | null;
  remainingMonthly: number | null;
  remainingDaily: number | null;
}

export interface AiUsageResponse {
  byScope: AiUsageScopeRow[];
  byProvider: AiUsageProviderRow[];
  totalSpendUsd: number;
  monthlySpendUsd: number;
  dailySpendUsd: number;
  budget: AiBudget | null;
}

export const useAiUsage = () => {
  const fetch = useFetch();
  const user = useUser();
  const locked = !!user?.saasMode && !user.paidCoverage;
  const load = useCallback(
    async (url: string): Promise<AiUsageResponse> => {
      const res = await fetch(url);
      if (!res.ok) {
        throw createFetchError('ai_usage_fetch_failed', 'Failed to load AI usage');
      }
      return res.json();
    },
    [fetch]
  );
  return useSWR<AiUsageResponse>(locked ? null : '/ai/usage', load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  });
};
