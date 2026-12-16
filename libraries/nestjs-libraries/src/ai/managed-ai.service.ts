import { HttpException, Injectable } from '@nestjs/common';
import { saasMode } from '@postmill-ai/helpers/billing/payments.env';
import { PrismaService } from '../database/prisma/prisma.service';
import { AiAccessDenied, assertAi } from './paid-access';

export const MANAGED_MODEL = 'gpt-4.1-mini';
export const MANAGED_IMAGE = 'gpt-image-1-mini';
export const MANAGED_EMBEDDING = 'text-embedding-3-small';
const usageType = 'managed_ai_request';

function limit() {
  const cap = Number(process.env.CREATORKIT_ADMIN_AI_MONTHLY_REQUESTS);
  return saasMode() && process.env.CREATORKIT_ADMIN_OPENAI_KEY?.trim() &&
    Number.isSafeInteger(cap) && cap > 0 ? cap : 0;
}

const savedKey = (organizationId: string) => ({
  where: { organizationId, credentials: { not: null } },
  select: { id: true },
});

@Injectable()
export class ManagedAiService {
  constructor(private readonly db: PrismaService) {}

  async available(orgId: string) {
    if (!limit()) return false;
    try {
      await assertAi(orgId);
    } catch (error) {
      if (error instanceof AiAccessDenied) return false;
      throw error;
    }
    return !(await this.db.aIOrgProviderConfig.findFirst(savedKey(orgId)));
  }

  // Serialize reservations across processes. Count retries and ambiguous failures
  // as attempts, and never hold the database lock during a network call.
  private async reserve(orgId: string) {
    await assertAi(orgId);
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`;
      const cap = limit();
      if (!cap || await tx.aIOrgProviderConfig.findFirst(savedKey(orgId))) {
        throw new HttpException('Managed AI unavailable', 403);
      }
      const start = new Date();
      start.setUTCDate(1);
      start.setUTCHours(0, 0, 0, 0);
      const usage = { organizationId: orgId, type: usageType };
      const used = await tx.credits.count({
        where: { ...usage, createdAt: { gte: start } },
      });
      if (used >= cap) throw new HttpException('Monthly AI limit reached', 429);
      await tx.credits.create({ data: { ...usage, credits: 1 } });
    });
  }

  // Only this transport sees the secret. Never forward SDK headers or redirects.
  transport(orgId: string): typeof globalThis.fetch {
    return async (input, init) => {
      const request = new Request(input, init);
      const denied = () => new HttpException('Unsupported managed AI request', 400);
      const raw = await request.text();
      if (request.method !== 'POST' || raw.length > 131072) throw denied();
      const body = JSON.parse(raw);
      if (!body || (body.n !== undefined && body.n !== 1)) throw denied();
      switch (request.url) {
        case 'https://api.openai.com/v1/chat/completions':
          if (body.model !== MANAGED_MODEL) throw denied();
          body.max_completion_tokens = Math.min(2048, body.max_completion_tokens ?? body.max_tokens ?? 2048);
          delete body.max_tokens;
          break;
        case 'https://api.openai.com/v1/images/generations':
          if (body.model !== MANAGED_IMAGE) throw denied();
          body.quality = 'low';
          break;
        case 'https://api.openai.com/v1/embeddings':
          if (body.model !== MANAGED_EMBEDDING) throw denied();
          break;
        default:
          throw denied();
      }
      await this.reserve(orgId);
      const key = process.env.CREATORKIT_ADMIN_OPENAI_KEY?.trim();
      if (!key) throw denied();
      const response = await globalThis.fetch(request.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: request.signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new HttpException('Managed AI provider unavailable', 502);
      }
      return response;
    };
  }
}
