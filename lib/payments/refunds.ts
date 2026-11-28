import { stripe } from '@/lib/integrations/stripe';
import type Stripe from 'stripe';

/**
 * Refund parameters for a booking that could not happen (conflict, double
 * booking, failed meeting creation).
 *
 * Bookings are Stripe destination charges: at payment time Stripe moves the
 * expert's share to their Connect account and keeps Eleva's application fee.
 * A plain refund would be paid entirely from Eleva's balance while the expert
 * kept their share. For a session that never takes place we undo both:
 * - `reverse_transfer` takes the expert's share back from their account;
 * - `refund_application_fee` gives up Eleva's fee for that booking.
 * Eleva only absorbs Stripe's own processing cost.
 */
export const UNFULFILLED_BOOKING_REFUND_PARAMS = {
  reverse_transfer: true,
  refund_application_fee: true,
} as const satisfies Partial<Stripe.RefundCreateParams>;

/**
 * Fully refunds a booking payment that could not become a session, reversing
 * the expert transfer and the platform fee (see above). Idempotent per
 * `idempotencyKey`, so webhook retries never create a second refund.
 */
export async function refundUnfulfilledBooking({
  paymentIntentId,
  reason,
  metadata,
  idempotencyKey,
}: {
  paymentIntentId: string;
  reason: Stripe.RefundCreateParams.Reason;
  metadata?: Stripe.MetadataParam;
  idempotencyKey: string;
}): Promise<Stripe.Refund> {
  return stripe.refunds.create(
    {
      payment_intent: paymentIntentId,
      reason,
      ...UNFULFILLED_BOOKING_REFUND_PARAMS,
      ...(metadata ? { metadata } : {}),
    },
    { idempotencyKey },
  );
}
