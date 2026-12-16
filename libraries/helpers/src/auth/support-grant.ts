import { createHmac, timingSafeEqual } from 'node:crypto';

export const SUPPORT_TTL_MS = 15 * 60_000;

function signature(body: string) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('Missing session secret');
  return createHmac('sha256', secret).update('support-v1:' + body).digest('base64url');
}

export function issueSupportGrant(actor: string, membership: string, workspace: string) {
  const expires = Date.now() + SUPPORT_TTL_MS;
  const body = Buffer.from(JSON.stringify({ actor, membership, workspace, expires })).toString('base64url');
  return { token: body + '.' + signature(body), expires };
}

export function readSupportGrant(token: string, actor: string) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const [body, mac, ...extra] = token.split('.');
  if (!body || !mac || extra.length) return null;
  const expected = Buffer.from(signature(body));
  const actual = Buffer.from(mac);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const grant = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (grant.actor !== actor || grant.expires <= Date.now()) return null;
  return grant as { membership: string; workspace: string; expires: number };
}
