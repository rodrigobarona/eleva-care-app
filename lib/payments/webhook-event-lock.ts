import { redisManager } from '@/lib/redis/manager';
import { randomUUID } from 'node:crypto';

/**
 * Longer than the webhooks' maximum run time (`maxDuration` = 120s on both
 * Stripe routes), so a lock can't expire while its delivery is still running.
 */
export const STRIPE_EVENT_LOCK_TTL_SECONDS = 180;

const lockKey = (eventId: string) => `stripe:event-lock:${eventId}`;

/**
 * Claims a Stripe event for processing so two deliveries of the same event
 * (Stripe redelivers, or retries while the first is still running) can't run
 * at the same time. Returns an ownership token, or null when another delivery
 * holds the claim.
 *
 * Cross-instance protection needs Redis: if Redis is unavailable the manager
 * falls back to a per-instance store (and a thrown error lets processing go
 * ahead). The processed-events table still dedupes completed events.
 */
export async function claimStripeEvent(eventId: string): Promise<string | null> {
  const token = randomUUID();
  try {
    const claimed = await redisManager.setNx(
      lockKey(eventId),
      token,
      STRIPE_EVENT_LOCK_TTL_SECONDS,
    );
    return claimed ? token : null;
  } catch (error) {
    console.warn('⚠️ Stripe event lock unavailable, processing anyway:', { eventId, error });
    return token;
  }
}

/**
 * Releases the claim, only if this delivery still owns it (a lock that expired
 * and was re-claimed by another delivery is left alone).
 */
export async function releaseStripeEvent(eventId: string, token: string): Promise<void> {
  try {
    if ((await redisManager.get(lockKey(eventId))) === token) {
      await redisManager.del(lockKey(eventId));
    }
  } catch (error) {
    console.warn('⚠️ Could not release Stripe event lock (expires on its own):', {
      eventId,
      error,
    });
  }
}
