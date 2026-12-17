import { HttpException, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma/prisma.service';
import { AiAccessDenied, assertAi, countManagedCall } from './paid-access';
import {
  AiWallet,
  MANAGED_MODEL,
  MANAGED_IMAGE,
  MANAGED_EMBEDDING,
  requestLimit,
  savedKey,
} from './ai-wallet';
export { MANAGED_MODEL, MANAGED_IMAGE, MANAGED_EMBEDDING };

@Injectable()
export class ManagedAiService {
  constructor(private readonly db: PrismaService) {}

  async available(orgId: string) {
    if (!requestLimit()) return false;
    try {
      await assertAi(orgId);
    } catch (error) {
      if (error instanceof AiAccessDenied) return false;
      throw error;
    }
    if (await this.db.aIOrgProviderConfig.findFirst(savedKey(orgId))) return false;
    const preview = await new AiWallet(this.db).preview(orgId);
    return !!preview?.models.some((item) => item.model === MANAGED_MODEL && item.available);
  }

  // Forward the stream unchanged. Cancellation, parser failure or missing
  // terminal usage leaves the hold for invoice reconciliation.
  private meterStream(response: Response, settle: (value: any) => Promise<void>) {
    if (!response.body) return response;
    let buffer = '';
    let finalUsage: unknown;
    let done = false;
    const decoder = new TextDecoder();
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        async transform(chunk, controller) {
          buffer += decoder.decode(chunk, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop()!;
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') {
              if (!done && finalUsage) await settle(finalUsage);
              done = true;
            } else {
              const event = JSON.parse(data);
              if (event.usage) finalUsage = event;
            }
          }
          controller.enqueue(chunk);
        },
      }),
    );
    return new Response(stream, { status: response.status, headers: response.headers });
  }

  // Native OpenAI only. Never accept tenant URLs, provider error text, or a
  // client-supplied assertion that a previous attempt was not billed.
  customerTransport(
    orgId: string,
    binding: {
      id: string;
      updatedAt: Date;
      apiKey: string;
      allowed: boolean;
    },
  ): typeof globalThis.fetch {
    return async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (
        request.method !== 'POST' ||
        url.origin !== 'https://api.openai.com' ||
        !url.pathname.startsWith('/v1/')
      )
        throw new HttpException('Invalid OpenAI endpoint', 400);
      await assertAi(orgId);
      const current = await this.db.aIOrgProviderConfig.findFirst({
        where: {
          organizationId: orgId,
          id: binding.id,
          updatedAt: binding.updatedAt,
          identifier: 'openai',
          version: 'v1',
          enabled: true,
          isActive: true,
        },
        select: { allowManagedFallback: true },
      });
      if (!current) throw new HttpException('Provider settings changed', 409);
      const payload = await request.text();
      const headers = new Headers(request.headers);
      headers.set('Authorization', 'Bearer ' + binding.apiKey);
      const response = await globalThis
        .fetch(url.href, {
          method: 'POST',
          headers,
          body: payload,
          redirect: 'error',
          signal: request.signal,
        })
        .catch(() => {
          throw new HttpException('Customer provider outcome unknown', 502);
        });
      if (response.ok) return response;
      if (
        response.status === 401 &&
        current.allowManagedFallback &&
        binding.allowed &&
        url.href === 'https://api.openai.com/v1/chat/completions' &&
        JSON.parse(payload).model === MANAGED_MODEL
      ) {
        const error = await response.json().catch(() => null);
        if (error?.error?.code === 'invalid_api_key') {
          return this.platform(orgId, { id: binding.id, updatedAt: binding.updatedAt })(url.href, {
            method: 'POST',
            body: payload,
            signal: request.signal,
            headers: request.headers,
          });
        }
      }
      throw new HttpException('Customer provider rejected the request', response.status);
    };
  }

  transport(orgId: string) {
    return this.platform(orgId);
  }

  // Only this transport sees the secret. Never forward SDK headers or redirects.
  private platform(
    orgId: string,
    rejected?: { id: string; updatedAt: Date },
  ): typeof globalThis.fetch {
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
          body.max_completion_tokens = Math.min(
            2048,
            body.max_completion_tokens ?? body.max_tokens ?? 2048,
          );
          if (!Number.isSafeInteger(body.max_completion_tokens) || body.max_completion_tokens < 1)
            throw denied();
          if (body.stream) body.stream_options = { include_usage: true };
          delete body.max_tokens;
          break;
        case 'https://api.openai.com/v1/images/generations':
          if (body.model !== MANAGED_IMAGE) throw denied();
          if (body.stream) throw denied();
          body.size = '1024x1024';
          body.quality = 'low';
          break;
        case 'https://api.openai.com/v1/embeddings':
          if (body.model !== MANAGED_EMBEDDING) throw denied();
          break;
        default:
          throw denied();
      }
      const wallet = new AiWallet(this.db);
      const payload = JSON.stringify(body);
      const fingerprint = createHash('sha256').update(payload).digest('hex');
      const operation = request.headers.get('idempotency-key') || randomUUID();
      await assertAi(orgId);
      countManagedCall(orgId);
      const hold = await wallet.reserve(orgId, operation, body.model, fingerprint, rejected);
      const key = process.env.CREATORKIT_ADMIN_OPENAI_KEY?.trim();
      if (!key || !requestLimit()) throw denied();
      const response = await globalThis
        .fetch(request.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + key,
            'X-Client-Request-Id': hold.id,
          },
          body: payload,
          redirect: 'error',
          signal: request.signal,
        })
        .catch(() => {
          throw new HttpException('Managed provider timeout or unknown outcome', 502);
        });
      if (!response.ok) {
        await response.body?.cancel();
        throw new HttpException('Managed AI provider unavailable', 502);
      }
      const settle = async (value: any) => {
        const evidence = response.headers.get('x-request-id') || value?.id || hold.id;
        if (body.model === MANAGED_IMAGE) {
          if (value?.data?.length === 1)
            await wallet.settle(orgId, hold.id, evidence, { input: 0, output: 0 });
          return;
        }
        const input = value?.usage?.prompt_tokens;
        const output = body.model === MANAGED_EMBEDDING ? 0 : value?.usage?.completion_tokens;
        if (Number.isSafeInteger(input) && Number.isSafeInteger(output))
          await wallet.settle(orgId, hold.id, evidence, { input, output });
      };
      if (body.stream) return this.meterStream(response, settle);
      await settle(await response.clone().json());
      return response;
    };
  }
}
