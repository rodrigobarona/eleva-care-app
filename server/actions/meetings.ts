'use server';

import { db } from '@/drizzle/db';
import { meetingActionSchema } from '@/schema/meetings';
import { createMeetingRecord } from '@/server/meetings';
import type { z } from 'zod';

/**
 * Public server action used by the booking form to book a FREE event.
 *
 * Anything exported from a 'use server' module can be called directly from a
 * browser, so this action must never trust payment data from the caller:
 * - Stripe fields (payment intent, session, status, amounts) are dropped.
 * - Paid events are refused; they are booked only by the Stripe webhook after
 *   payment, which calls {@link createMeetingRecord} directly.
 */
export async function createMeeting(unsafeData: z.infer<typeof meetingActionSchema>) {
  const parsed = meetingActionSchema.safeParse(unsafeData);
  if (!parsed.success) return { error: true, code: 'VALIDATION_ERROR' };

  // Drop every payment field: only the Stripe webhook may set them.
  const data = { ...parsed.data };
  delete data.stripePaymentIntentId;
  delete data.stripeSessionId;
  delete data.stripePaymentStatus;
  delete data.stripeAmount;
  delete data.stripeApplicationFeeAmount;
  delete data.listAmount;
  delete data.discountCode;

  let event: { price: number } | undefined;
  try {
    event = await db.query.EventTable.findFirst({
      where: ({ id, clerkUserId }, { and, eq }) =>
        and(eq(id, data.eventId), eq(clerkUserId, data.clerkUserId)),
      columns: { price: true },
    });
  } catch (error) {
    console.error('❌ Failed to load event for booking:', {
      eventId: data.eventId,
      error: error instanceof Error ? error.message : error,
    });
    return { error: true, code: 'UNEXPECTED_ERROR' };
  }

  if (!event) return { error: true, code: 'EVENT_NOT_FOUND' };

  if (event.price > 0) {
    console.warn('🚫 Refused direct booking of a paid event without payment:', {
      eventId: data.eventId,
      clerkUserId: data.clerkUserId,
    });
    return {
      error: true,
      code: 'PAYMENT_REQUIRED',
      message: 'This session requires payment. Please complete the checkout to book it.',
    };
  }

  return createMeetingRecord(data);
}
