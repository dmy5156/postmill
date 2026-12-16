import { afterEach, expect, it, vi } from 'vitest';
import { baselineTier, entitled, hasPaidCoverage, verifiedCoverage } from './coverage';

const now = new Date('2026-01-01');
const expiresAt = new Date('2026-02-01');
const state = { status: 'active', providerSubscriptionRef: 'sub', isTrialing: false, expiresAt };
const team = { subscriptionTier: 'TEAM', ...verifiedCoverage(state, now) };
afterEach(() => { vi.unstubAllEnvs(); });

it('starts new SaaS workspaces on FREE and preserves self-host rows', () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  expect(baselineTier()).toBe('FREE');
  const legacy = { subscriptionTier: 'AGENCY' };
  expect(entitled(legacy)).toBeNull();
  vi.stubEnv('CREATORKIT_SAAS', 'false');
  expect(entitled(legacy)).toBe(legacy);
});

it.each(['pending', 'failed', 'refunded', 'trialing', 'unverified'])('rejects %s', coverageStatus => {
  expect(hasPaidCoverage({ ...team, coverageStatus }, now)).toBe(false);
});

it('requires verified non-trial renewal past the expiry boundary', () => {
  expect(hasPaidCoverage(team, expiresAt)).toBe(false);
  expect(hasPaidCoverage({ ...team, ...verifiedCoverage({ ...state, expiresAt: new Date('2026-03-01') }, expiresAt) }, expiresAt)).toBe(true);
  expect(hasPaidCoverage({ ...team, ...verifiedCoverage({ ...state, isTrialing: true }, now) }, now)).toBe(false);
  expect(hasPaidCoverage({ ...team, verifiedAt: null }, now)).toBe(false);
  expect(hasPaidCoverage({ ...team, paidThrough: null }, now)).toBe(false);
});

it('honors cancellation only through the paid interval', () => {
  const cancelled = { ...team, coverageStatus: 'cancelled', cancelAt: expiresAt };
  expect(hasPaidCoverage(cancelled, now)).toBe(true);
  expect(hasPaidCoverage(cancelled, expiresAt)).toBe(false);
  expect(hasPaidCoverage({ ...cancelled, cancelAt: now }, now)).toBe(false);
});
