import { afterEach, expect, it, vi } from 'vitest';
import { OperationsService } from './operations.service';
vi.mock('../../../payments/payments.service', () => ({ PaymentsService: class {} }));
afterEach(() => {
  vi.unstubAllEnvs();
});
it('requires a scoped charge and durable intent before the refund request', async () => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
  const repo = { apply: vi.fn() };
  const payments = {
    getCharges: vi.fn().mockResolvedValue([{ id: 'pay_a', refunded: false }]),
    refundCharges: vi.fn(),
  };
  const service = new OperationsService(repo as any, payments as any);
  const action = {
    requestId: crypto.randomUUID(),
    reason: 'customer-request',
    action: 'refund',
    target: 'pay_a',
  } as const;
  await expect(
    service.apply('a', 'operator', { ...action, target: 'pay_b' }),
  ).rejects.toMatchObject({ status: 404 });
  expect(repo.apply).not.toHaveBeenCalled();
  repo.apply.mockRejectedValueOnce(new Error('audit failed'));
  await expect(service.apply('a', 'operator', action)).rejects.toThrow('audit failed');
  expect(payments.refundCharges).not.toHaveBeenCalled();
  await service.apply('a', 'operator', action);
  expect(payments.refundCharges).toHaveBeenCalledWith('a', ['pay_a']);
});
