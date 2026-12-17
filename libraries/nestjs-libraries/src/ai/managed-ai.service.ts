import { HttpException, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma/prisma.service';
import { AiAccessDenied, assertAi } from './paid-access';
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
    return !(await this.db.aIOrgProviderConfig.findFirst(savedKey(orgId)));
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
      const hold = await wallet.reserve(orgId, operation, body.model, fingerprint);
      const key = process.env.CREATORKIT_ADMIN_OPENAI_KEY?.trim();
      if (!key) throw denied();
      const response = await globalThis.fetch(request.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + key,
          'X-Client-Request-Id': hold.id,
        },
        body: payload,
        redirect: 'error',
        signal: request.signal,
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
