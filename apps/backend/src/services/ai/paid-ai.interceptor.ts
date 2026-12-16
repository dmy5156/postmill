import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { saasMode } from '@postmill-ai/helpers/billing/payments.env';
import {
  AiAccessDenied,
  assertAi,
  PaidAiAccess,
} from '@postmill-ai/nestjs-libraries/ai/paid-access';
import {
  REQUIRE_PERMISSION_KEY,
  RequirePermissionMetadata,
} from '../auth/rbac/require-permission.decorator';

const AI_ACTION = Symbol('paid-ai');
const AI_STATUS = Symbol('ai-status');
// Discovery may return saved configuration even without paid access. The
// service must check coverage before any live provider lookup.
export const AiStatus = (permission: string) =>
  SetMetadata(AI_STATUS, permission);
export const PaidAi = (permission = 'posts:create') =>
  SetMetadata(AI_ACTION, permission);

@Injectable()
export class PaidAiInterceptor implements NestInterceptor {
  constructor(
    private readonly access: PaidAiAccess,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const handler = context.getHandler();
    const status = this.reflector.get<string>(AI_STATUS, handler);
    const fallback = this.reflector.get<string>(AI_ACTION, handler) ?? status;
    if (!fallback || !saasMode()) return next.handle();
    const metadata =
      this.reflector.getAllAndOverride<RequirePermissionMetadata>(
        REQUIRE_PERMISSION_KEY,
        [handler, context.getClass()],
      );
    const permission = metadata
      ? metadata.resource + ':' + metadata.action
      : fallback;
    const req = context.switchToHttp().getRequest();
    const orgId = req.org?.id ?? req.orgId;
    if (!orgId || !req.user?.id || (req.orgId && req.orgId !== orgId))
      throw new AiAccessDenied();
    return new Observable((observer) =>
      this.access.member(orgId, req.user.id, permission, () => {
        if (status) return next.handle().subscribe(observer);
        void assertAi(orgId)
          .then(() => {
            if (!observer.closed)
              observer.add(next.handle().subscribe(observer));
          })
          .catch((error) => observer.error(error));
      }),
    );
  }
}
