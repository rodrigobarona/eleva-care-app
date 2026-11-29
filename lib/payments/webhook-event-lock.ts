import { redisManager } from '@/lib/redis/manager';

/** Long enough for the slowest webhook (calendar + emails), short enough to recover. */
const LOCK_TTL_SECONDS = 5 * 60;

const lockKey = (eventId: string) => `stripe:event-lock:${eventId}`;

/**
 * Claims a Stripe event for processing so two deliveries of the same event
 * (Stripe redelivers, or retries while the first is still running) can't run
 * at the same time. Returns false when another delivery holds the claim.
 *
 * Best effort: if the lock store fails, processing goes ahead (the
 * processed-events table still dedupes completed events).
 */
export async function claimStripeEvent(eventId: string): Promise<boolean> {
  try {
    return await redisManager.setNx(lockKey(eventId), '1', LOCK_TTL_SECONDS);
  } catch (error) {
    console.warn('⚠️ Stripe event lock unavailable, processing anyway:', { eventId, error });
    return true;
  }
}

/** Releases the claim after processing (success or failure). */
export async function releaseStripeEvent(eventId: string): Promise<void> {
  try {
    await redisManager.del(lockKey(eventId));
  } catch (error) {
    console.warn('⚠️ Could not release Stripe event lock (expires on its own):', {
      eventId,
      error,
    });
  }
}
