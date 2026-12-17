import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { saasMode } from '@postmill-ai/helpers/billing/payments.env';
import { Operation, OperationsRepository } from './operations.repository';
import { PaymentsService } from '../../../payments/payments.service';

@Injectable()
export class OperationsService {
  constructor(
    private readonly repo: OperationsRepository,
    private readonly payments: PaymentsService,
  ) {}

  usage(org: string) {
    return this.repo.usage(org);
  }

  inspect(org: string) {
    return this.repo.inspect(org);
  }

  async apply(org: string, actor: string, op: Operation) {
    if (!saasMode()) throw new ForbiddenException();
    if (op.action === 'refund') {
      const charges = await this.payments.getCharges(org);
      if (!charges.some((c) => c.id === op.target && !c.refunded)) throw new NotFoundException();
      // Persist intent before external I/O. Never repeat on an ambiguous response.
      await this.repo.apply(org, actor, op);
      return this.payments.refundCharges(org, [op.target!]);
    }
    return this.repo.apply(org, actor, op);
  }
}
