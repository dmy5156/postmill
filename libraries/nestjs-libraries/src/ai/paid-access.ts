import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpException, Injectable } from '@nestjs/common';
import { saasMode } from '@postmill-ai/helpers/billing/payments.env';
import { PrismaService } from '../database/prisma/prisma.service';
import { hasPaidCoverage } from '../database/prisma/subscriptions/coverage';
import { pricing } from '../database/prisma/subscriptions/pricing';

type Job = 'index' | 'autopost' | 'digest' | 'classification';
type Feature = 'ai' | 'mcp' | Job;
type Actor = { userId: string; permission: string };
type Scope = {
  managedCalls: number;
  orgId: string;
  feature: Feature;
  actor?: Actor;
  verify: (required?: string) => Promise<void>;
};
const scopes = new AsyncLocalStorage<Scope>();

export class AiAccessDenied extends HttpException {
  constructor(upgrade = false) {
    const statusCode = upgrade ? 402 : 403;
    super(
      {
        statusCode,
        code: upgrade ? 'AI_UPGRADE_REQUIRED' : 'AI_FORBIDDEN',
        message: upgrade
          ? 'AI requires an active paid plan.'
          : 'AI access denied.',
      },
      statusCode,
    );
  }
}

// Never cache membership or payment facts. Long-running streams, queued work
// and model handles may outlive the permission that created them.
export async function assertAi(orgId: string | undefined, feature?: Feature) {
  if (!saasMode()) return;
  const scope = scopes.getStore();
  if (
    !scope ||
    !orgId ||
    scope.orgId !== orgId ||
    (feature && scope.feature !== feature && !scope.actor)
  )
    throw new AiAccessDenied();
  await scope.verify();
}

const toolPermissions = new Map([
  ['generateImageTool', 'media:create'],
  ['generateVideoTool', 'media:create'],
  ['mediaStudioGenerate', 'media:create'],
  ['listMediaModels', 'media:read'],
  ['generatePostContent', 'posts:create'],
  ['runGenerator', 'posts:create'],
  ['runContentPipeline', 'posts:create'],
  ['brandMemoryReindex', 'ai-config:update'],
  ['brandMemorySearch', 'brands:read'],
  ['ragSearch', 'brands:read'],
]);

export async function assertToolAccess(name: string) {
  await assertCurrentAi();
  const scope = scopes.getStore();
  const required = toolPermissions.get(name);
  if (required && scope) {
    if (!scope.actor && !required.endsWith(':read')) throw new AiAccessDenied();
    if (scope.actor && required !== scope.actor.permission)
      await scope.verify(required);
  }
}

// A single request or queued job can resolve multiple adapters and tools.
export function countManagedCall(orgId: string) {
  const scope = scopes.getStore();
  if (!scope || scope.orgId !== orgId) throw new AiAccessDenied();
  if (++scope.managedCalls > 8) throw new HttpException('Managed AI step limit reached', 429);
}

export function queuedActor() {
  return scopes.getStore()?.actor;
}

export async function assertCurrentAi() {
  const scope = scopes.getStore();
  await assertAi(scope?.orgId, scope?.feature === 'digest' ? 'digest' : 'ai');
}

@Injectable()
export class PaidAiAccess {
  constructor(private readonly db: PrismaService) {}

  member<T>(
    orgId: string,
    userId: string,
    permission: string,
    run: () => T,
    feature: 'ai' | 'mcp' = 'ai',
  ): T {
    return this.bind(orgId, feature, run, { userId, permission });
  }

  worker<T>(orgId: string, feature: Job, run: () => T): T {
    // Never elevate an existing request into a service identity.
    if (scopes.getStore()) return run();
    return this.bind(orgId, feature, run);
  }

  private bind<T>(
    orgId: string,
    feature: Feature,
    run: () => T,
    actor?: Actor,
  ): T {
    if (!saasMode()) return run();
    const verify = async (required?: string) => {
      if (process.env.CREATORKIT_AI_SHUTDOWN === 'true') throw new AiAccessDenied();
      if (actor) {
        const [resource, action] = (required ?? actor.permission).split(':');
        if (!actor.userId || !resource || !action) throw new AiAccessDenied();
        const membership = await this.db.userOrganization.findFirst({
          where: {
            organizationId: orgId,
            userId: actor.userId,
            disabled: false,
            user: { activated: true },
            roleRef: {
              OR: [
                { organizationId: orgId },
                { organizationId: null, isSystem: true },
              ],
              permissions: {
                some: {
                  permission: { resource, action: { in: [action, 'manage'] } },
                },
              },
            },
          },
          select: { id: true },
        });
        if (!membership) throw new AiAccessDenied();
      } else if (
        !['index', 'autopost', 'digest', 'classification'].includes(feature)
      ) {
        throw new AiAccessDenied();
      }
      const sub = await this.db.subscription.findUnique({
        where: { organizationId: orgId },
      });
      if (!sub || !hasPaidCoverage(sub)) throw new AiAccessDenied(true);
      if (sub.aiPaused) throw new AiAccessDenied();
      if (feature === 'mcp' && !pricing[sub.subscriptionTier]?.mcp)
        throw new AiAccessDenied();
    };
    return scopes.run({ managedCalls: 0, orgId, actor, feature, verify }, run);
  }
}
