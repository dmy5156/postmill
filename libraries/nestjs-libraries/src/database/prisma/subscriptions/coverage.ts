import { saasMode } from '@postmill-ai/helpers/billing/payments.env';

type Coverage = {
  subscriptionTier: string;
  verifiedAt?: Date | null;
  paidThrough?: Date | null;
  coverageStatus?: string;
  deletedAt?: Date | null;
  cancelAt?: Date | null;
  gracePeriodEnd?: Date | null;
  isLifetime?: boolean;
};

export function hasPaidCoverage(row: Coverage | null | undefined, now = new Date()): boolean {
  if (!row || row.deletedAt || !['STARTER', 'PRO', 'TEAM', 'AGENCY'].includes(row.subscriptionTier)) return false;
  if (!row.verifiedAt || !(row.verifiedAt <= now)) return false;
  if (row.coverageStatus !== 'active' && row.coverageStatus !== 'cancelled') return false;
  if (row.gracePeriodEnd || (row.cancelAt && !(row.cancelAt > now))) return false;
  if (row.isLifetime && row.coverageStatus === 'active') return true;
  return !!row.paidThrough && row.paidThrough > now;
}

// Keep raw provider records available for reconciliation even when access has expired.
export function entitled<T extends Coverage>(row: T | null | undefined): T | null {
  return saasMode() && !hasPaidCoverage(row) ? null : row ?? null;
}

export function baselineTier() {
  return saasMode() ? 'FREE' : 'STARTER';
}

export function verifiedCoverage(state: {
  status: string; isTrialing: boolean; providerSubscriptionRef: string;
  expiresAt?: Date | null; cancelAt?: Date | null;
}, now = new Date()) {
  const live = state.status === 'active' && !state.isTrialing && !!state.providerSubscriptionRef &&
    !!state.expiresAt && state.expiresAt > now;
  return {
    coverageStatus: live ? (state.cancelAt ? 'cancelled' : 'active') : 'unverified',
    verifiedAt: live ? now : null,
    paidThrough: live ? state.expiresAt : null,
    coverageRef: state.providerSubscriptionRef || null,
  };
}
