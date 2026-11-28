/**
 * What to do when a PAID checkout could not become a booking.
 *
 * - Transient failures (database/Google hiccups) are retried: the webhook
 *   throws, Stripe redelivers it with backoff.
 * - Everything else (slot taken, event gone, invalid data), and transient
 *   failures that keep failing past the retry window, are refunded in full so
 *   the client is never charged without a session.
 */
const TRANSIENT_FAILURE_CODES = new Set([
  'UNEXPECTED_ERROR',
  'CREATION_ERROR',
  'AVAILABILITY_UNAVAILABLE',
]);

/** Stop retrying and refund once the checkout is this old. */
export const PAID_BOOKING_RETRY_WINDOW_HOURS = 6;

export function decidePaidBookingFailure({
  code,
  checkoutCreatedAt,
  now,
}: {
  code: string | undefined;
  checkoutCreatedAt: Date;
  now: Date;
}): 'retry' | 'refund' {
  if (!code || !TRANSIENT_FAILURE_CODES.has(code)) return 'refund';
  const ageHours = (now.getTime() - checkoutCreatedAt.getTime()) / (60 * 60 * 1000);
  return ageHours < PAID_BOOKING_RETRY_WINDOW_HOURS ? 'retry' : 'refund';
}
