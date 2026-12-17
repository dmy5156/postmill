import { it, expect, vi } from 'vitest';
import { safeFetch } from '../../dtos/webhooks/safe.fetch';
import { QdrantVectorStoreAdapter } from './qdrant.adapter';
import { PineconeVectorStoreAdapter } from './pinecone.adapter';
import { RemotePgVectorStoreAdapter } from './remote-pgvector.adapter';
vi.mock('../../dtos/webhooks/safe.fetch', () => ({ safeFetch: vi.fn() }));
vi.mock('pg', () => ({ escapeIdentifier: (s: string) => '"' + s + '"' }));

it('deletes only matching vector metadata and propagates remote outages', async () => {
  const send = vi.mocked(safeFetch);
  const q = new QdrantVectorStoreAdapter({
    url: 'https://q.example',
    collectionName: 'test',
    dimension: 3,
  });
  send.mockResolvedValueOnce(Response.json({ result: { status: 'completed' } }));
  await q.eraseWorkspace('a');
  expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({
    filter: { must: [{ key: 'organizationId', match: { value: 'a' } }] },
  });
  const p = new PineconeVectorStoreAdapter({
    host: 'https://p.example',
    apiKey: 'fixture',
    dimension: 3,
  });
  send.mockResolvedValueOnce(Response.json({}));
  await p.eraseWorkspace('a');
  expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toEqual({
    filter: { organizationId: { $eq: 'a' } },
  });
  for (const adapter of [q, p]) {
    send.mockResolvedValueOnce(new Response('', { status: 503 }));
    await expect(adapter.eraseWorkspace('a')).rejects.toThrow();
    await expect(adapter.eraseWorkspace('')).rejects.toThrow();
  }
});

it('parameterizes remote pgvector deletion and keeps failures retryable', async () => {
  const pg = new RemotePgVectorStoreAdapter({ connectionString: 'fixture', dimension: 3 });
  const query = vi.fn().mockRejectedValueOnce(new Error('offline'));
  vi.spyOn(pg as any, '_getPool').mockResolvedValue({ query });
  await expect(pg.eraseWorkspace('a')).rejects.toThrow('offline');
  expect(query).toHaveBeenCalledWith(expect.stringContaining('WHERE "organizationId" = $1'), ['a']);
});
