import { MeetingTable } from '@/drizzle/schema';
import { and, isNull, notInArray, or } from 'drizzle-orm';

/** Payment states that mean the booking is off (its slot is free again). */
export const SLOT_RELEASING_PAYMENT_STATUSES = ['failed', 'refunded'] as const;

type MeetingPaymentStatus = (typeof MeetingTable.$inferSelect)['stripePaymentStatus'];

/**
 * A booking that still holds its slot: not cancelled by the expert, and its
 * payment didn't fail and wasn't refunded in full. Free bookings (no payment
 * status), open vouchers and paid bookings hold it. A session cancelled with
 * a partial refund (or none) keeps `succeeded`, so the cancellation is
 * checked on its own.
 */
export function meetingHoldsSlot() {
  return and(
    isNull(MeetingTable.cancelledAt),
    or(
      isNull(MeetingTable.stripePaymentStatus),
      notInArray(MeetingTable.stripePaymentStatus, [...SLOT_RELEASING_PAYMENT_STATUSES]),
    ),
  );
}

/** Same rule as {@link meetingHoldsSlot}, for a row already loaded. */
export function isMeetingHappening(meeting: {
  cancelledAt: Date | null;
  stripePaymentStatus: MeetingPaymentStatus;
}): boolean {
  if (meeting.cancelledAt) return false;
  return !(SLOT_RELEASING_PAYMENT_STATUSES as readonly string[]).includes(
    meeting.stripePaymentStatus ?? '',
  );
}
