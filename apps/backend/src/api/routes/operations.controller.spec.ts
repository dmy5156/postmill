import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { OperationsController, UsageController } from './operations.controller';
import { SuperAdminGuard } from '../../services/auth/rbac/super-admin.guard';
vi.mock('@postmill-ai/nestjs-libraries/database/prisma/subscriptions/operations.service', () => ({
  OperationsService: class {},
}));
describe('platform boundary', () => {
  it('denies workspace owners and requires the platform guard', () => {
    const service = { inspect: vi.fn(), apply: vi.fn() };
    const controller = new OperationsController(service as any);
    const owner = { role: 'owner', isSuperAdmin: false } as any;
    expect(Reflect.getMetadata('__guards__', OperationsController)).toContain(SuperAdminGuard);
    expect(() => controller.inspect(owner, 'another')).toThrow();
    expect(() => controller.apply(owner, 'another', {} as any)).toThrow();
    expect(service.inspect).not.toHaveBeenCalled();
    expect(service.apply).not.toHaveBeenCalled();
  });
  it('uses the authenticated actor and scopes customer reports to the session', () => {
    const service = { apply: vi.fn(), usage: vi.fn() };
    new OperationsController(service as any).apply(
      { isSuperAdmin: true, id: 'operator' } as any,
      'workspace',
      {} as any,
    );
    expect(service.apply).toHaveBeenCalledWith('workspace', 'operator', {});
    new UsageController(service as any).usage({ id: 'own' } as any);
    expect(service.usage).toHaveBeenCalledWith('own');
    expect(Reflect.getMetadata('require_permission', UsageController.prototype.usage)).toEqual({
      resource: 'billing',
      action: 'manage',
    });
  });
});
