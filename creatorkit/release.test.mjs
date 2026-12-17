import test from 'node:test';
import assert from 'node:assert/strict';
import { settings } from '../deploy/staging/release.mjs';

const sha = 'a'.repeat(40);
const input = {
  STAGE_COMMIT: sha, STAGE_HOST: 'staging.example.org', STAGE_SOURCE_DIR: '/tmp/offers',
  STAGE_DIGEST: 'b'.repeat(64), JWT_SECRET: '1'.repeat(64), ENCRYPTION_KEY: '2'.repeat(64),
  STAGE_DB_PASSWORD: '3'.repeat(64), STAGE_REDIS_PASSWORD: '4'.repeat(64),
  INNGEST_EVENT_KEY: 'e'.repeat(32), INNGEST_SIGNING_KEY: 's'.repeat(32),
  ...Object.fromEntries(['NAME','COMPANY','SUPPORT','TERMS','PRIVACY','DOCS']
    .map(k => ['NEXT_PUBLIC_BRAND_' + k, 'fixture'])),
};

test('source offer follows the checkout and staging domain', () => {
  assert.equal(settings(input,sha).NEXT_PUBLIC_BRAND_SOURCE,
    'https://staging.example.org/source/' + sha + '.tar.gz');
});
for (const [key,value] of Object.entries({
  STAGE_HOST:'example.org', STAGE_COMMIT:'f'.repeat(40), STAGE_DIGEST:'latest',
  JWT_SECRET:'', STAGE_REDIS_PASSWORD:input.STAGE_DB_PASSWORD, INNGEST_EVENT_KEY:'',
  STAGE_SOURCE_DIR:'./source',
})) test('reject invalid ' + key, () => assert.throws(() => settings({...input,[key]:value},sha)));
