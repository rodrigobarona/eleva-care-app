import { EXPERT_CANCELLATION_REFUND_SOURCE } from '@/lib/constants/cancellations';
import { stripe } from '@/lib/integrations/stripe';
import type Stripe from 'stripe';

/**
 * Refunds for bookings that could not become a session (calendar conflict,
 * blocked date, double booking).
 *
 * Bookings are Stripe destination charges: at payment time Stripe moves the
 * expert's share to their Connect account and keeps Eleva's application fee.
 * A plain refund would be paid entirely from Eleva's balance while the expert
 * kept their share, so by default we undo both:
 * - `reverse_transfer` takes the expert's share back from their account;
 * - `refund_application_fee` gives up Eleva's fee for that booking.
 *
 * If Stripe can't take the share back (e.g. the expert's balance is too low or
 * their account is restricted), the client is still refunded from Eleva's
 * balance and the failure is logged for follow-up: the client must never be
 * left without their money because of an expert-side problem.
 */
export const UNFULFILLED_BOOKING_REFUND_PARAMS = {
  reverse_transfer: true,
  refund_application_fee: true,
} as const satisfies Partial<Stripe.RefundCreateParams>;

export type UnfulfilledBookingRefundResult = {
  refund: Stripe.Refund;
  /** The charge was already fully refunded; no new refund was created. */
  alreadyRefunded: boolean;
  /** False when Eleva had to cover the refund because the reversal failed. */
  reversedExpertShare: boolean;
};

/** Refund states that mean the money is (being) returned to the client. */
const LIVE_REFUND_STATUSES = new Set(['succeeded', 'pending', 'requires_action']);

/**
 * Returns the most recent live refund when the PaymentIntent's charge is
 * already fully refunded, or being refunded (e.g. a Multibanco refund waiting
 * for the client's bank details), or null when money is still owed.
 */
export async function findFullRefund(paymentIntentId: string): Promise<Stripe.Refund | null> {
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ['latest_charge'],
  });
  const charge = paymentIntent.latest_charge;
  if (!charge || typeof charge === 'string') return null;

  const refunds = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
  const live = refunds.data.filter((refund) => LIVE_REFUND_STATUSES.has(refund.status ?? ''));
  const refundedTotal = live.reduce((sum, refund) => sum + refund.amount, 0);

  if (charge.refunded || refundedTotal >= charge.amount) {
    return live[0] ?? refunds.data[0] ?? null;
  }
  return null;
}

/**
 * True for a request Stripe understood and refused (HTTP 4xx
 * `invalid_request_error`), excluding idempotency conflicts. Read structurally
 * so it works with any Stripe SDK error instance.
 */
export function isRejectedRequest(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { type, rawType } = error as { type?: unknown; rawType?: unknown };
  return (
    rawType === 'invalid_request_error' ||
    type === 'invalid_request_error' ||
    type === 'StripeInvalidRequestError'
  );
}

/** Stripe error code, read structurally (works for any Stripe SDK error). */
export function stripeErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Fully refunds a booking payment that could not become a session.
 *
 * - Already fully refunded → returns the existing refund (safe on retries).
 * - Otherwise refunds whatever is still unrefunded, reversing the expert
 *   transfer and the platform fee.
 * - If that fails for any other reason, refunds from Eleva's balance instead.
 *
 * Throws only when both refund attempts fail, so the webhook can be retried.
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
}): Promise<UnfulfilledBookingRefundResult> {
  const existing = await findFullRefund(paymentIntentId);
  if (existing) {
    console.log(`ℹ️ PaymentIntent ${paymentIntentId} is already fully refunded (${existing.id})`);
    return { refund: existing, alreadyRefunded: true, reversedExpertShare: true };
  }

  try {
    const refund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        reason,
        ...UNFULFILLED_BOOKING_REFUND_PARAMS,
        ...(metadata ? { metadata } : {}),
      },
      { idempotencyKey },
    );
    return { refund, alreadyRefunded: false, reversedExpertShare: true };
  } catch (error) {
    if (stripeErrorCode(error) === 'charge_already_refunded') {
      const refund = await findFullRefund(paymentIntentId);
      if (refund) return { refund, alreadyRefunded: true, reversedExpertShare: true };
    }

    // Only a request Stripe rejected (e.g. the expert's balance can't cover the
    // reversal, or their account is restricted) falls back to Eleva paying.
    // Network, rate-limit, API and idempotency errors are rethrown so the
    // webhook retries the reversal instead of letting the expert keep the share.
    if (!isRejectedRequest(error)) throw error;

    console.error(
      `🚨 Could not reverse the expert share for ${paymentIntentId}; refunding the client from Eleva's balance instead. Recover the expert share manually.`,
      {
        error: error instanceof Error ? error.message : error,
        code: stripeErrorCode(error),
      },
    );

    const refund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        reason,
        metadata: { ...(metadata ?? {}), expert_share_reversal: 'failed_platform_covered' },
      },
      { idempotencyKey: `${idempotencyKey}:platform` },
    );
    return { refund, alreadyRefunded: false, reversedExpertShare: false };
  }
}

export type BookingConflictType =
  | 'expert_blocked_date'
  | 'time_range_overlap'
  | 'minimum_notice_violation'
  | 'unknown_conflict';

/**
 * Full refund for a late (Multibanco) payment whose slot is no longer
 * available. Customer-first policy v3.0: 100% back, no fees for the client.
 */
export function refundConflictingBooking({
  paymentIntent,
  reason,
  conflictType,
}: {
  paymentIntent: Pick<Stripe.PaymentIntent, 'id' | 'amount'>;
  reason: string;
  conflictType: BookingConflictType;
}) {
  return refundUnfulfilledBooking({
    paymentIntentId: paymentIntent.id,
    reason: 'requested_by_customer',
    // The key covers the whole request, so it includes everything that can
    // change the request between webhook retries (the conflict type drives
    // `reason`). A second refund is still impossible: the charge is checked
    // for an existing full refund first.
    idempotencyKey: `conflict-refund:${paymentIntent.id}:${conflictType}`,
    metadata: {
      reason,
      conflict_type: conflictType,
      original_amount: paymentIntent.amount.toString(),
      refund_percentage: '100',
      policy_version: '3.0',
    },
  });
}

/**
 * Refund an expert chose when cancelling a session or a pack. Takes back the
 * same part of the expert's share and of Eleva's fee. Unlike the refunds
 * above, nothing falls back to Eleva paying: if Stripe refuses (e.g. the
 * expert's account can't cover the reversal) the error reaches the expert
 * and an admin, and nothing is cancelled.
 *
 * `idempotencyKey` must identify this exact refund (record and amount), so a
 * retried click returns the same refund instead of a second one.
 */
export function refundForCancellation({
  paymentIntentId,
  amount,
  idempotencyKey,
  metadata,
}: {
  paymentIntentId: string;
  amount: number;
  idempotencyKey: string;
  metadata: Record<string, string>;
}): Promise<Stripe.Refund> {
  return stripe.refunds.create(
    {
      payment_intent: paymentIntentId,
      amount,
      reason: 'requested_by_customer',
      ...UNFULFILLED_BOOKING_REFUND_PARAMS,
      metadata: { ...metadata, source: EXPERT_CANCELLATION_REFUND_SOURCE },
    },
    { idempotencyKey },
  );
}

/** Full refund for a paid checkout whose slot was taken by someone else. */
export function refundDoubleBooking(paymentIntentId: string) {
  return refundUnfulfilledBooking({
    paymentIntentId,
    reason: 'duplicate',
    idempotencyKey: `double-booking-refund:${paymentIntentId}`,
  });
}
