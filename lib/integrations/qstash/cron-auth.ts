import { redisManager } from '@/lib/redis/manager';
import { Receiver } from '@upstash/qstash';
import { timingSafeEqual } from 'node:crypto';

import { isVerifiedQStashRequest } from './utils';

/** Constant-time string comparison; false when either side is missing. */
function safeEqual(provided: string | null | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Payload of a QStash signature JWT (already verified when this is read). */
function decodeJwtPayload(jwt: string): { sub?: string; jti?: string; exp?: number } | null {
  const [, payload] = jwt.split('.');
  if (!payload) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function pathnameOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Verifies a QStash `upstash-signature` for THIS endpoint, once.
 * - Signature checked with the current/next signing keys (body included).
 * - The JWT subject must be this route's path, so a signature issued for one
 *   endpoint can't be replayed against another (host is not compared, so the
 *   same check works behind proxies/aliases).
 * - Each signed message (JWT id) is accepted only once while it is valid.
 */
async function hasValidQStashSignature(request: Request, signature: string): Promise<boolean> {
  const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
  const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY;
  if (!currentSigningKey || !nextSigningKey) {
    console.warn(
      '⚠️ QStash signature received but QSTASH_CURRENT_SIGNING_KEY / QSTASH_NEXT_SIGNING_KEY are not set; rejecting',
    );
    return false;
  }

  try {
    // Read a copy of the body when possible (the jobs don't read it, but a
    // clone keeps it available to them either way).
    const body =
      typeof request.clone === 'function' ? await request.clone().text() : await request.text();
    const receiver = new Receiver({ currentSigningKey, nextSigningKey });
    if (!(await receiver.verify({ signature, body }))) return false;
  } catch (error) {
    console.warn('QStash signature rejected:', error instanceof Error ? error.message : error);
    return false;
  }

  const claims = decodeJwtPayload(signature);
  const signedPath = pathnameOf(claims?.sub);
  const requestPath = pathnameOf(request.url);
  if (!signedPath || signedPath !== requestPath) {
    console.warn('QStash signature was issued for another endpoint:', {
      signedPath,
      requestPath,
    });
    return false;
  }

  if (claims?.jti) {
    const ttlSeconds = Math.max(60, (claims.exp ?? 0) - Math.floor(Date.now() / 1000) + 60);
    try {
      const firstUse = await redisManager.setNx(`qstash:jti:${claims.jti}`, '1', ttlSeconds);
      if (!firstUse) {
        console.warn('QStash signature replay rejected:', { jti: claims.jti, requestPath });
        return false;
      }
    } catch (error) {
      // Replay protection is best effort; the signature itself is valid.
      console.error('QStash replay check unavailable:', error);
    }
  }

  return true;
}

export type CronAuthOptions = {
  /**
   * Also accept the legacy `x-cron-secret` header (CRON_SECRET). Off by
   * default; only enable it for jobs that accepted it before and don't move
   * money.
   */
  allowLegacyCronSecret?: boolean;
};

/**
 * Authorizes a request to a scheduled job (/api/cron/*).
 *
 * Accepted:
 * 1. `x-api-key` equal to CRON_API_KEY (QStash schedules send it).
 * 2. The internal verification token added by the /api/qstash forwarder
 *    (HMAC with the signing key, see `isVerifiedQStashRequest`).
 * 3. A QStash `upstash-signature` verified for this endpoint (see above).
 * 4. Only when `allowLegacyCronSecret`: `x-cron-secret` equal to CRON_SECRET.
 * 5. Production emergency fallback: ENABLE_CRON_FALLBACK=true and
 *    `x-api-key` equal to CRON_FALLBACK_TOKEN.
 *
 * A user agent or the mere presence of a signature header is never enough:
 * both are trivial to spoof, and some of these jobs move money.
 */
export async function isAuthorizedCronRequest(
  request: Request,
  { allowLegacyCronSecret = false }: CronAuthOptions = {},
): Promise<boolean> {
  const headers = request.headers;

  if (safeEqual(headers.get('x-api-key'), process.env.CRON_API_KEY)) return true;

  if (headers.get('x-internal-qstash-verification') && (await isVerifiedQStashRequest(headers))) {
    return true;
  }

  const signature = headers.get('upstash-signature');
  if (signature && (await hasValidQStashSignature(request, signature))) return true;

  if (allowLegacyCronSecret && safeEqual(headers.get('x-cron-secret'), process.env.CRON_SECRET)) {
    return true;
  }

  if (
    process.env.NODE_ENV === 'production' &&
    process.env.ENABLE_CRON_FALLBACK === 'true' &&
    safeEqual(headers.get('x-api-key'), process.env.CRON_FALLBACK_TOKEN)
  ) {
    console.warn('⚠️ Cron request authorized via emergency fallback token');
    return true;
  }

  return false;
}
