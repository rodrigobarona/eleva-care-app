import { db } from '@/drizzle/db';
import { MeetingTable } from '@/drizzle/schema';
import { stripe } from '@/lib/integrations/stripe';
import { and, eq, isNull, notInArray, or } from 'drizzle-orm';
import type Stripe from 'stripe';

type Meeting = typeof MeetingTable.$inferSelect;

export type MultibancoVoucher = {
  entity: string;
  reference: string;
  /** In cents. */
  amount: number;
  currency: string;
  expiresAt: Date | null;
  hostedVoucherUrl: string | null;
};

/**
 * What the booking success page shows. Built only from our database and
 * Stripe, never from the URL alone: a page reached by a guessable link
 * (`startTime`) never shows the meeting link or the guest's email.
 */
export type BookingOutcome =
  | {
      kind: 'confirmed';
      meeting: Meeting;
      /** Reached with a secret (checkout or meeting id): may show private details. */
      trusted: boolean;
      /** Gross amount paid in cents; null for a free session. */
      amountPaid: number | null;
      receiptUrl: string | null;
      /** The session has already ended (no join link or calendar buttons). */
      isPast: boolean;
    }
  | {
      /** Multibanco: booked, waiting for the voucher to be paid. */
      kind: 'awaitingPayment';
      startTime: Date | null;
      timezone: string | null;
      voucher: MultibancoVoucher | null;
    }
  | {
      /** Paid; the booking is still being created by the webhook. */
      kind: 'finalizing';
      startTime: Date | null;
      timezone: string | null;
    }
  | { kind: 'notPaid'; checkoutUrl: string | null }
  | { kind: 'expired' }
  | { kind: 'failed' }
  | { kind: 'notFound' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;

/** A booking that still holds its slot (not failed or refunded). */
const activeMeeting = or(
  isNull(MeetingTable.stripePaymentStatus),
  notInArray(MeetingTable.stripePaymentStatus, ['failed', 'refunded']),
);

export async function resolveBookingOutcome({
  eventId,
  meetingId,
  sessionId,
  startTime,
}: {
  eventId: string;
  meetingId?: string;
  sessionId?: string;
  startTime?: string;
}): Promise<BookingOutcome> {
  if (meetingId) {
    if (!UUID.test(meetingId)) return { kind: 'notFound' };
    const meeting = await db.query.MeetingTable.findFirst({
      where: and(eq(MeetingTable.id, meetingId), eq(MeetingTable.eventId, eventId)),
    });
    return meeting ? outcomeForMeeting(meeting, true) : { kind: 'notFound' };
  }

  if (sessionId) {
    if (!CHECKOUT_SESSION_ID.test(sessionId)) return { kind: 'notFound' };
    const meeting = await db.query.MeetingTable.findFirst({
      where: and(eq(MeetingTable.stripeSessionId, sessionId), eq(MeetingTable.eventId, eventId)),
    });
    return meeting ? outcomeForMeeting(meeting, true) : outcomeForSession(sessionId, eventId);
  }

  // Older free-booking links: public details only.
  if (startTime) {
    const start = new Date(startTime);
    if (Number.isNaN(start.getTime())) return { kind: 'notFound' };
    const meeting = await db.query.MeetingTable.findFirst({
      where: and(
        eq(MeetingTable.eventId, eventId),
        eq(MeetingTable.startTime, start),
        activeMeeting,
      ),
    });
    return meeting ? outcomeForMeeting(meeting, false) : { kind: 'notFound' };
  }

  return { kind: 'notFound' };
}

async function outcomeForMeeting(meeting: Meeting, trusted: boolean): Promise<BookingOutcome> {
  const status = meeting.stripePaymentStatus;

  if (status === 'failed' || status === 'refunded') return { kind: 'failed' };

  // Free sessions have no checkout and are confirmed when created.
  const isFree = !meeting.stripeSessionId && !meeting.stripePaymentIntentId;
  if (status === 'succeeded' || isFree) {
    return {
      kind: 'confirmed',
      meeting,
      trusted,
      amountPaid: isFree ? null : (meeting.stripeAmount ?? null),
      isPast: meeting.endTime.getTime() < Date.now(),
      receiptUrl:
        trusted && meeting.stripePaymentIntentId
          ? await receiptUrlFor(meeting.stripePaymentIntentId)
          : null,
    };
  }

  // Pending: a Multibanco voucher waiting to be paid (or a payment the
  // webhook hasn't confirmed yet).
  const paymentIntent =
    trusted && meeting.stripePaymentIntentId
      ? await retrievePaymentIntent(meeting.stripePaymentIntentId)
      : null;

  if (paymentIntent?.status === 'succeeded' || paymentIntent?.status === 'processing') {
    return { kind: 'finalizing', startTime: meeting.startTime, timezone: meeting.timezone };
  }
  if (paymentIntent?.status === 'canceled') return { kind: 'failed' };

  return {
    kind: 'awaitingPayment',
    startTime: meeting.startTime,
    timezone: meeting.timezone,
    voucher: paymentIntent ? voucherFrom(paymentIntent) : null,
  };
}

async function outcomeForSession(sessionId: string, eventId: string): Promise<BookingOutcome> {
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['payment_intent'],
    });
  } catch (error) {
    console.error('Booking success: could not load checkout', {
      sessionId,
      error: error instanceof Error ? error.message : error,
    });
    return { kind: 'notFound' };
  }

  const booking = parseMeetingMetadata(session.metadata?.meeting);
  if (!booking || booking.eventId !== eventId) return { kind: 'notFound' };

  if (session.status === 'open') return { kind: 'notPaid', checkoutUrl: session.url };
  if (session.status === 'expired') return { kind: 'expired' };

  if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
    return { kind: 'finalizing', startTime: booking.startTime, timezone: booking.timezone };
  }

  const paymentIntent = typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const voucher = paymentIntent ? voucherFrom(paymentIntent) : null;
  if (!voucher && paymentIntent?.status === 'processing') {
    return { kind: 'finalizing', startTime: booking.startTime, timezone: booking.timezone };
  }
  return {
    kind: 'awaitingPayment',
    startTime: booking.startTime,
    timezone: booking.timezone,
    voucher,
  };
}

function parseMeetingMetadata(
  value: string | undefined,
): { eventId: string; startTime: Date | null; timezone: string | null } | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as { id?: string; start?: string; timezone?: string };
    if (!parsed.id) return null;
    const start = parsed.start ? new Date(parsed.start) : null;
    return {
      eventId: parsed.id,
      startTime: start && !Number.isNaN(start.getTime()) ? start : null,
      timezone: parsed.timezone || null,
    };
  } catch {
    return null;
  }
}

function voucherFrom(paymentIntent: Stripe.PaymentIntent): MultibancoVoucher | null {
  const details =
    paymentIntent.next_action?.type === 'multibanco_display_details'
      ? paymentIntent.next_action.multibanco_display_details
      : null;
  if (!details?.entity || !details.reference) return null;
  return {
    entity: details.entity,
    reference: details.reference,
    amount: paymentIntent.amount,
    currency: paymentIntent.currency,
    expiresAt: details.expires_at ? new Date(details.expires_at * 1000) : null,
    hostedVoucherUrl: details.hosted_voucher_url ?? null,
  };
}

async function retrievePaymentIntent(id: string): Promise<Stripe.PaymentIntent | null> {
  try {
    return await stripe.paymentIntents.retrieve(id);
  } catch (error) {
    console.error('Booking success: could not load payment', {
      paymentIntentId: id,
      error: error instanceof Error ? error.message : error,
    });
    return null;
  }
}

async function receiptUrlFor(paymentIntentId: string): Promise<string | null> {
  try {
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge'],
    });
    const charge = paymentIntent.latest_charge;
    return typeof charge === 'object' && charge ? (charge.receipt_url ?? null) : null;
  } catch {
    // The receipt link is a nice-to-have; the page works without it.
    return null;
  }
}
