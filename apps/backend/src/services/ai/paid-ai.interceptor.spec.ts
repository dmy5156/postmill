import 'reflect-metadata';
import { AiModerateController } from '../../api/routes/ai-moderate.controller';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { defer, firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  assertAi,
  PaidAiAccess,
} from '@postmill-ai/nestjs-libraries/ai/paid-access';
import { RequirePermission } from '../auth/rbac/require-permission.decorator';
import { PaidAiInterceptor, PaidAi } from './paid-ai.interceptor';

class Example {
  @PaidAi()
  @RequirePermission('media', 'create')
  generate() {}
  readSaved() {}
}

function setup(coverageStatus: string, member = true) {
  const membership = vi
    .fn()
    .mockResolvedValue(member ? { id: 'membership' } : null);
  const db = {
    userOrganization: { findFirst: membership },
    subscription: {
      findUnique: vi.fn().mockResolvedValue({
        subscriptionTier: 'TEAM',
        coverageStatus,
        verifiedAt: new Date(),
        paidThrough: new Date(Date.now() + 60000),
      }),
    },
  };
  const policy = new PaidAiAccess(db as any);
  const interceptor = new PaidAiInterceptor(policy, new Reflector());
  const provider = vi.fn().mockResolvedValue('generated');
  const execute = (
    handler: Function = Example.prototype.generate,
    target = 'org',
  ) => {
    const ctx = {
      getHandler: () => handler,
      getClass: () => Example,
      switchToHttp: () => ({
        getRequest: () => ({ org: { id: 'org' }, user: { id: 'actor' } }),
      }),
    } as unknown as ExecutionContext;
    return firstValueFrom(
      interceptor.intercept(ctx, {
        handle: () =>
          defer(async () => {
            if (handler === Example.prototype.readSaved) return 'saved';
            await assertAi(target);
            return provider();
          }),
      }),
    );
  };
  return { execute, provider, membership };
}

beforeEach(() => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(['unverified', 'trialing', 'pending', 'failed', 'refunded'])(
  'blocks %s before dispatch',
  async (status) => {
    const { execute, provider } = setup(status);
    await expect(execute()).rejects.toMatchObject({
      response: { code: 'AI_UPGRADE_REQUIRED' },
    });
    await expect(execute(Example.prototype.readSaved)).resolves.toBe('saved');
    expect(provider).not.toHaveBeenCalled();
  },
);

it('rejects paid callers without permission and conflicting model tenants', async () => {
  const denied = setup('active', false);
  await expect(denied.execute()).rejects.toMatchObject({ status: 403 });
  expect(denied.provider).not.toHaveBeenCalled();
  const paid = setup('active');
  await expect(paid.execute(undefined, 'other')).rejects.toMatchObject({
    status: 403,
  });
  expect(paid.provider).not.toHaveBeenCalled();
  await expect(paid.execute()).resolves.toBe('generated');
  expect(
    paid.membership.mock.calls[0][0].where.roleRef.permissions.some.permission
      .resource,
  ).toBe('media');
});

it('keeps self-host execution independent of SaaS checks', async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'false');
  const { execute, membership } = setup('unverified');
  await expect(execute()).resolves.toBe('generated');
  expect(membership).not.toHaveBeenCalled();
});

it('blocks a direct moderation request before the controller runs', async () => {
  const { execute, provider } = setup('unverified');
  await expect(
    execute(AiModerateController.prototype.moderate),
  ).rejects.toMatchObject({ status: 402 });
  expect(provider).not.toHaveBeenCalled();
});
