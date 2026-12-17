import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  statSync,
  unlinkSync,
  rmdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseEnv } from 'node:util';
import { initialize, validate } from '../tools/local-dev.mjs';

test('local initialization preserves private keys and rejects unsafe targets', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'creator-local-'));
  const path = join(dir, '.env');
  const env = initialize(path);
  t.after(() => {
    unlinkSync(path);
    rmdirSync(dir);
  });
  validate(env);
  assert.equal(statSync(path).mode & 0o077, 0);
  assert.deepEqual(initialize(path), env);
  assert.throws(() =>
    validate({ ...env, DATABASE_URL: 'postgresql://remote/db' }),
  );
  assert.throws(() => validate({ ...env, EMAIL_SMTP_HOST: 'example.org' }));
  assert.throws(() => validate({ ...env, ENCRYPTION_KEY: env.JWT_SECRET }));
  validate({ ...env, USE_INNGEST: 'true' });
  assert.throws(() =>
    validate({ ...env, USE_INNGEST: 'true', INNGEST_DEV: '0' }),
  );
});

test('database examples agree with the development service', () => {
  const compose = readFileSync(
    new URL('../docker/docker-compose.dev.yaml', import.meta.url),
    'utf8',
  );
  for (const file of ['.env.example', '.env.local.example']) {
    const { DATABASE_URL } = parseEnv(
      readFileSync(new URL('../' + file, import.meta.url), 'utf8'),
    );
    const url = new URL(DATABASE_URL);
    for (const [key, value] of Object.entries({
      USER: url.username,
      PASSWORD: url.password,
      DB: url.pathname.slice(1),
    })) {
      assert.ok(
        compose.split('\n').includes('      POSTGRES_' + key + ': ' + value),
      );
    }
  }
});
