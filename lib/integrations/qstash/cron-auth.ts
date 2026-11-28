import { Receiver } from '@upstash/qstash';
import { timingSafeEqual } from 'node:crypto';

/** Constant-time string comparison; false when either side is missing. */
function safeEqual(provided: string | null | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Authorizes a request to a scheduled job (/api/cron/*).
 *
 * Accepted, in order:
 * 1. `x-api-key` equal to CRON_API_KEY (QStash schedules send it), or the
 *    legacy `x-cron-secret` equal to CRON_SECRET.
 * 2. A valid QStash `upstash-signature` (JWT signed with our current or next
 *    signing key, covering the request body).
 * 3. Emergency fallback: ENABLE_CRON_FALLBACK=true and `x-api-key` equal to
 *    CRON_FALLBACK_TOKEN.
 *
 * Header presence or a user agent alone is never enough: both are trivial to
 * spoof, and some of these jobs move money.
 */
export async function isAuthorizedCronRequest(request: Request): Promise<boolean> {
  const headers = request.headers;

  if (safeEqual(headers.get('x-api-key'), process.env.CRON_API_KEY)) return true;
  if (safeEqual(headers.get('x-cron-secret'), process.env.CRON_SECRET)) return true;

  const signature = headers.get('upstash-signature');
  const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
  const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY;
  if (signature && currentSigningKey && nextSigningKey) {
    try {
      // Read a copy of the body when possible (the jobs don't read it, but a
      // clone keeps it available to them either way).
      const body =
        typeof request.clone === 'function' ? await request.clone().text() : await request.text();
      const receiver = new Receiver({ currentSigningKey, nextSigningKey });
      if (await receiver.verify({ signature, body })) return true;
    } catch (error) {
      console.warn('QStash signature rejected:', error instanceof Error ? error.message : error);
    }
  }

  if (
    process.env.ENABLE_CRON_FALLBACK === 'true' &&
    safeEqual(headers.get('x-api-key'), process.env.CRON_FALLBACK_TOKEN)
  ) {
    console.warn('⚠️ Cron request authorized via emergency fallback token');
    return true;
  }

  return false;
}
