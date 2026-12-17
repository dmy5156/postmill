import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertPublishScope, credentialRole, currentChannel, matchesInvite } from './tenant';
import { issueSupportGrant, readSupportGrant, SUPPORT_TTL_MS } from './support-grant';

describe('tenant boundaries', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('binds support to the named admin, membership, workspace and deadline', () => {
    vi.stubEnv('JWT_SECRET', 'support-unit-test');
    vi.useFakeTimers();
    const { token } = issueSupportGrant('admin', 'membership', 'org-b');
    expect(readSupportGrant(token, 'admin')).toMatchObject({ membership: 'membership', workspace: 'org-b' });
    expect(readSupportGrant(token, 'other')).toBeNull();
    expect(readSupportGrant(token + 'x', 'admin')).toBeNull();
    expect(readSupportGrant('membership', 'admin')).toBeNull();
    vi.advanceTimersByTime(SUPPORT_TTL_MS);
    expect(readSupportGrant(token, 'admin')).toBeNull();
  });

  it('uses only the current membership of the credential workspace', () => {
    const key = {
      organizationId: 'b', organization: { id: 'b' },
      user: { activated: true, organizations: [
        { organizationId: 'a', roleRef: {key:'owner'}, disabled: false },
        { organizationId: 'b', roleRef: {key:'viewer'}, disabled: false },
      ]},
    };
    expect(credentialRole(key)).toBe('viewer');
    key.user.organizations[1].disabled = true;
    expect(credentialRole(key)).toBeNull();
    key.user.organizations.pop();
    expect(credentialRole(key)).toBeNull();
    expect(credentialRole(null)).toBeNull();
  });

  it('binds addressed invites and preserves generic links', () => {
    expect(matchesInvite({email:'A@company.test'}, 'a@company.test')).toBe(true);
    expect(matchesInvite({email:'a@company.test'}, 'b@company.test')).toBe(false);
    expect(matchesInvite({}, 'b@company.test')).toBe(true);
  });

  it('rejects mixed scheduled batches', () => {
    const channel = {id:'c', organizationId:'a'};
    const post = { integrationId:'c', organizationId:'a' };
    expect(() => assertPublishScope(channel, [post])).not.toThrow();
    expect(() => assertPublishScope(channel, [post, {...post, organizationId:'b'}])).toThrow();
    expect(() => assertPublishScope(channel, [{...post, integrationId:'d'}])).toThrow();
  });

  it('requires a fresh live channel even with a cached token', async () => {
    const channel = {id:'c', organizationId:'a', disabled:false, deletedAt:null};
    const queued = {...channel, token:'stale'};
    for (const row of [null, {...channel, refreshNeeded:true}, {...channel, disabled:true}, {...channel, deletedAt:new Date()},
      {...channel, organizationId:'b'}, {...channel, id:'d'}]) {
      const load = vi.fn().mockResolvedValue(row);
      await expect(currentChannel(queued, load)).rejects.toThrow('Channel unavailable');
      expect(load).toHaveBeenCalledWith('a', 'c');
    }
    expect(await currentChannel(queued, async () => channel)).toBe(channel);
  });
});
