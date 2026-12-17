import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const template = readFileSync(
  new URL('../.env.local.example', import.meta.url),
  'utf8',
);
const defaults = parseEnv(template);
const secrets = ['JWT_SECRET', 'ENCRYPTION_KEY'];

export function initialize(path) {
  if (!existsSync(path)) {
    let text = template;
    for (const key of secrets) {
      text = text.replace(
        key + '=\n',
        key + '=' + randomBytes(32).toString('hex') + '\n',
      );
    }
    writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
  }
  return parseEnv(readFileSync(path, 'utf8'));
}

export function validate(env) {
  for (const key of [
    'DATABASE_URL',
    'REDIS_URL',
    'EMAIL_PROVIDER',
    'EMAIL_SMTP_HOST',
    'EMAIL_SMTP_PORT',
    'FRONTEND_URL',
    'NEXT_PUBLIC_BACKEND_URL',
    'BACKEND_INTERNAL_URL',
    'CREATORKIT_SAAS',
  ]) {
    if (env[key] !== defaults[key])
      throw Error('Expected local ' + key + ' from .env.local.example');
  }
  for (const key of secrets) {
    if (!/^[0-9a-f]{64}$/i.test(env[key] || ''))
      throw Error('Expected 32 random hex bytes for ' + key);
  }
  if (env.JWT_SECRET === env.ENCRYPTION_KEY)
    throw Error('Use independent secrets');
  if (!['true', 'false'].includes(env.USE_INNGEST))
    throw Error('Invalid USE_INNGEST');
  if (
    env.USE_INNGEST === 'true' &&
    (env.INNGEST_DEV !== '1' ||
      env.INNGEST_BASE_URL !== defaults.INNGEST_BASE_URL)
  ) {
    throw Error('Use the local Inngest server');
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.chdir(root);
  if (process.env.NODE_ENV === 'production')
    throw Error('Use a development shell');
  const version = readFileSync('package.json', 'utf8');
  const pin = JSON.parse(version).packageManager.split('@')[1];
  if (process.versions.node.split('.')[0] !== '24') throw Error('Use Node 24');
  if (execFileSync('pnpm', ['--version'], { encoding: 'utf8' }).trim() !== pin)
    throw Error('Activate pnpm ' + pin + ' with Corepack');
  if (existsSync('.env.dev.local'))
    throw Error(
      'Review backend overrides in .env.dev.local before using dev:local',
    );
  const env = initialize('.env');
  for (const key of Object.keys(defaults)) {
    if (process.env[key] !== undefined && process.env[key] !== env[key])
      throw Error('Conflicting shell override for ' + key);
  }
  validate(env);
  const run = (cmd, ...args) =>
    execFileSync(cmd, args, {
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: env.DATABASE_URL },
    });
  const compose = ['compose', '-f', 'docker/docker-compose.dev.yaml'];
  if (env.USE_INNGEST === 'true') compose.push('--profile', 'jobs');
  run('docker', ...compose, 'config', '--quiet');
  run('docker', 'info', '--format', '{{.ServerVersion}}');
  if (process.argv.includes('--check')) {
    console.log('Local configuration and prerequisites passed');
  } else {
    run('pnpm', 'install', '--frozen-lockfile');
    run('docker', ...compose, 'up', '-d', '--wait');
    run('pnpm', 'run', 'prisma-migrate-deploy');
    run('pnpm', 'run', 'dev:minimal');
  }
}
