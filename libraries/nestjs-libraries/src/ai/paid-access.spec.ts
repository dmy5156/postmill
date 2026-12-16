import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PaidAiAccess, assertAi, assertToolAccess } from './paid-access';
import { AIModelProvider } from './ai-model.provider';
import { RagService } from './governance/rag.service';
import { AiMediaService } from './governance/media.service';
import { OrgAiSettingsService } from '../database/prisma/ai-settings/org-ai-settings.service';
import { OrgMediaProviderSettingsService } from '../database/prisma/media-providers/org-media-provider-settings.service';
import { MediaStudioService } from '../media/studio/media-studio.service';
import { HeyGenService } from '../media/heygen/heygen.service';
import { DeepgramService } from '../media/deepgram/deepgram.service';
import { ReplicateRunnerService } from '../media/replicate-studio/replicate-runner.service';

beforeEach(() => {
  vi.stubEnv('CREATORKIT_SAAS', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const orgId = 'workspace';
const options = { orgId };
const cases: [string, object, string, ...unknown[]][] = [
  [
    'text',
    AIModelProvider.prototype,
    'generateText',
    'utility',
    'prompt',
    options,
  ],
  [
    'structured',
    AIModelProvider.prototype,
    'generateObject',
    'utility',
    'prompt',
    {},
    options,
  ],
  ['explicit model', AIModelProvider.prototype, 'generateTextWithModel', orgId],
  [
    'classification',
    AIModelProvider.prototype,
    'generateObjectWithModel',
    orgId,
  ],
  ['agent', AIModelProvider.prototype, 'languageModel', 'agent', orgId],
  ['automation', AIModelProvider.prototype, 'langchainModel', 'utility', orgId],
  ['image fallback', AIModelProvider.prototype, 'imageModel', 'utility', orgId],
  ['embedding', AIModelProvider.prototype, 'embeddingModel', 'utility', orgId],
  ['BYOK', OrgAiSettingsService.prototype, 'testConnection', orgId, 'test', {}],
  [
    'media token',
    OrgMediaProviderSettingsService.prototype,
    'testConnection',
    orgId,
    'test',
    {},
  ],
  ['index', RagService.prototype, 'indexContent', { organizationId: orgId }],
  ['retrieval', RagService.prototype, 'search', { organizationId: orgId }],
  ['backfill', RagService.prototype, 'backfill', orgId],
  ['queued indexing', RagService.prototype, '_doIndex', orgId],
  ['catalog', MediaStudioService.prototype, 'listModels', orgId],
  ['studio', MediaStudioService.prototype, 'generate', orgId],
  ['voice', AiMediaService.prototype, 'textToSpeech', 'prompt', options],
  [
    'speech',
    AiMediaService.prototype,
    'speechToText',
    Buffer.alloc(0),
    options,
  ],
  ['transcription', DeepgramService.prototype, 'transcribe', orgId],
  ['image', AiMediaService.prototype, 'generateImageResult', 'prompt', options],
  ['voice catalog', AiMediaService.prototype, 'listVoices', orgId],
  [
    'pinned voice',
    AiMediaService.prototype,
    'textToSpeech',
    'text',
    { orgId, provider: 'test' },
  ],
  ['audio', AiMediaService.prototype, 'generateAudio', 'prompt', options],
  ['avatar', AiMediaService.prototype, 'generateAvatar', 'prompt', options],
  ['avatar video', HeyGenService.prototype, 'createAvatarVideo', orgId],
  ['talking photo', HeyGenService.prototype, 'createTalkingPhotoVideo', orgId],
  ['studio TTS', HeyGenService.prototype, 'textToSpeech', orgId],
  ['video translation', HeyGenService.prototype, 'translateVideo', orgId],
  ['video', AiMediaService.prototype, 'generateVideo', 'prompt', options],
  ['prediction', ReplicateRunnerService.prototype, 'runSync', orgId],
  ['async prediction', ReplicateRunnerService.prototype, 'runAsync', orgId],
];

it.each(cases)(
  'blocks FREE %s before provider resolution or fallback',
  async (_, prototype, method, ...args) => {
    const provider = vi.fn(() => {
      throw new Error('unexpected provider access');
    });
    // Use actual service methods, including internal delegation. Trap all injected
    // dependencies so a new dispatch before the check fails this test.
    const service = new Proxy(Object.create(prototype), {
      get: (target, key) =>
        key in target
          ? target[key]
          : new Proxy(provider, { get: () => provider }),
    });
    const access = new PaidAiAccess({
      userOrganization: { findFirst: async () => ({ id: 'member' }) },
      subscription: { findUnique: async () => null },
    } as any);
    await expect(
      access.member(orgId, 'actor', 'posts:create', () =>
        service[method](...args),
      ),
    ).rejects.toMatchObject({ status: 402 });
    expect(provider).not.toHaveBeenCalled();
  },
);

it('refuses unscoped execution and separates MCP eligibility from paid status', async () => {
  await expect(assertAi(orgId)).rejects.toMatchObject({ status: 403 });
  const access = new PaidAiAccess({
    userOrganization: { findFirst: async () => ({ id: 'member' }) },
    subscription: {
      findUnique: async () => ({
        subscriptionTier: 'STARTER',
        coverageStatus: 'active',
        verifiedAt: new Date(),
        paidThrough: new Date(Date.now() + 60000),
      }),
    },
  } as any);
  await expect(
    access.member(
      orgId,
      'actor',
      'posts:read',
      () => assertToolAccess('generateImageTool'),
      'mcp',
    ),
  ).rejects.toMatchObject({ status: 403 });
});

it('drops a queued RAG job after expiry without embedding or retrying', async () => {
  const paidThrough = new Date(Date.now() + 60000);
  const paidAi = new PaidAiAccess({
    subscription: {
      findUnique: async () => ({
        subscriptionTier: 'TEAM',
        verifiedAt: new Date(),
        coverageStatus: 'active',
        paidThrough,
      }),
    },
  } as any);
  await paidAi.worker(orgId, 'index', () => assertAi(orgId));
  const item = JSON.stringify({
    organizationId: orgId,
    sourceType: 'post',
    sourceId: 'p',
    chunks: ['test'],
  });
  const embeddingModel = vi.fn();
  const lpush = vi.fn();
  const lrem = vi.fn();
  const worker = Object.assign(Object.create(RagService.prototype), {
    paidAi,
    _workerRunning: true,
    _logger: { error: vi.fn() },
    _aiModelProvider: { embeddingModel },
    _workerRedis: {
      lrem,
      lpush,
      brpoplpush: async () => {
        worker._workerRunning = false;
        paidThrough.setTime(0);
        return item;
      },
    },
  });
  await worker._runWorker();
  expect(lrem).toHaveBeenCalledTimes(1);
  expect(lpush).not.toHaveBeenCalled();
  expect(embeddingModel).not.toHaveBeenCalled();
});
