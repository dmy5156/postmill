import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { privateDownload } from './private-download';

const base = 'https://private.example/files';
const file = { organizationId: 'a', deletedAt: null, path: base + '/a/2026/12/01/abc.mp4' };

beforeEach(() => {
  vi.stubEnv('STORAGE_PROVIDER', 's3');
  vi.stubEnv('S3_ENDPOINT', 'https://fixture.r2.cloudflarestorage.com');
  vi.stubEnv('S3_REGION', 'auto');
  vi.stubEnv('S3_PUBLIC_URL', base);
  vi.stubEnv('S3_BUCKET', 'creator');
  vi.stubEnv('S3_ACCESS_KEY_ID', 'fixture');
  vi.stubEnv('S3_SECRET_ACCESS_KEY', 'fixture-secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('signs a five-minute private attachment for the R2 API without exposing the secret', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  const link = await privateDownload('a', file);
  const url = new URL(link.url);
  expect(url.origin).toBe('https://fixture.r2.cloudflarestorage.com');
  expect(url.pathname).toBe('/creator/a/2026/12/01/abc.mp4');
  expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
  expect(url.searchParams.get('X-Amz-Date')).toBe('20261201T120000Z');
  expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
  expect(url.searchParams.get('response-content-disposition')).toBe('attachment');
  expect(link.url).not.toContain('fixture-secret');
  vi.setSystemTime(new Date('2026-12-01T12:05:01Z'));
  expect((await privateDownload('a', file)).url).not.toEqual(link.url);
});

it('refuses deleted, missing, foreign or noncanonical media even with an owned row', async () => {
  for (const row of [
    null,
    { ...file, deletedAt: new Date() },
    { ...file, organizationId: 'b' },
    ...[
      'b/2026/12/01/abc.mp4',
      'a/../b/abc.mp4',
      'a/2026/12/01/%2fabc.mp4',
      'a/2026/12/01/abc.mp4?query',
    ].map((key) => ({ ...file, path: base + '/' + key })),
    { ...file, path: file.path.replace('private.example', 'other.example') },
  ]) {
    await expect(privateDownload('a', row)).rejects.toMatchObject({ status: 404 });
  }
  vi.stubEnv('STORAGE_PROVIDER', 'local');
  await expect(privateDownload('a', file)).rejects.toMatchObject({ status: 404 });
});
