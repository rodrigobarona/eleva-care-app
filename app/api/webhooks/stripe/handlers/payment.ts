import { db } from '@/drizzle/db';
import {
  BlockedDatesTable,
  EventTable,
  MeetingTable,
  PackPurchaseTable,
  PaymentTransferTable,
  ScheduleTable,
  schedulingSettings,
  SlotReservationTable,
  UserTable,
} from '@/drizzle/schema';
import { formatEmailAmount, normalizeLocale } from '@/emails/utils/i18n';
import { EXPERT_CANCELLATION_REFUND_SOURCE } from '@/lib/constants/cancellations';
import {
  NOTIFICATION_TYPE_ACCOUNT_UPDATE,
  NOTIFICATION_TYPE_SECURITY_ALERT,
} from '@/lib/constants/notifications';
import {
  PAYMENT_TRANSFER_STATUS_APPROVED,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
  PAYMENT_TRANSFER_STATUS_DISPUTED,
  PAYMENT_TRANSFER_STATUS_FAILED,
  PAYMENT_TRANSFER_STATUS_PAID_OUT,
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUS_READY,
  PAYMENT_TRANSFER_STATUS_REFUNDED,
} from '@/lib/constants/payment-transfers';
import { resolveExpertLocale } from '@/lib/i18n/expert-locale';
import { getIntlLocale } from '@/lib/i18n/utils';
import { triggerWorkflow } from '@/lib/integrations/email';
import { emailDateParts } from '@/lib/integrations/email/dates';
import { stripe, withRetry } from '@/lib/integrations/stripe';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import { createUserNotification } from '@/lib/notifications/core';
import { PAID_BOOKING_RETRY_WINDOW_HOURS } from '@/lib/payments/booking-failure';
import { guestNotesFromMetadata } from '@/lib/payments/booking-notes';
import {
  parsePaymentMetadata,
  reportDiscountOverpayment,
  shareAfterRefunds,
} from '@/lib/payments/expert-share';
import { resolveMarketplaceAmounts } from '@/lib/payments/marketplace-amounts';
import { syncRefundedAmounts } from '@/lib/payments/refund-sync';
import {
  type BookingConflictType,
  findFullRefund,
  refundConflictingBooking,
  refundUnfulfilledBooking,
} from '@/lib/payments/refunds';
import { recordReleasedShare } from '@/lib/payments/release-share';
import { redisManager } from '@/lib/redis/manager';
import { findBlockedDateConflict } from '@/lib/utils/blocked-dates';
import { extractLocaleFromPaymentIntent, toBookingLocale } from '@/lib/utils/locale';
import { logAuditEvent } from '@/lib/utils/server/audit';
import { recordClientRefund } from '@/server/client-billing-details';
import {
  getLocalizedEventName,
  inviteEventName,
  localizeEventName,
} from '@/server/localized-content';
import { and, eq, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import Stripe from 'stripe';

/** Payout rows whose amount follows a partial refund (not refunded, failed or disputed). */
const PRORATABLE_TRANSFER_STATUSES = new Set<string>([
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUS_READY,
  PAYMENT_TRANSFER_STATUS_APPROVED,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
  PAYMENT_TRANSFER_STATUS_PAID_OUT,
]);

// Helper function to parse metadata safely
function parseMetadata<T>(json: string | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch (error) {
    console.error('Failed to parse metadata:', error);
    return fallback;
  }
}

/**
 * Map a Stripe payment-method id to a human-readable label suitable for the
 * "Payment Method:" row in `PaymentConfirmationEmail`. Accepts either:
 *   - a single id string from `Charge.payment_method_details.type` (the
 *     method that was actually captured — preferred), or
 *   - the `payment_method_types` array from a PaymentIntent (lists every
 *     method the PI was eligible for, used as a fallback when the charge
 *     hasn't been retrieved yet).
 *
 * Returns the original Stripe id title-cased when no friendly mapping
 * exists, or `undefined` when the input is empty (template hides the row).
 */
function friendlyPaymentMethod(type: string | string[] | null | undefined): string | undefined {
  if (!type) return undefined;
  const primary = Array.isArray(type) ? type[0] : type;
  if (!primary) return undefined;
  const labels: Record<string, string> = {
    card: 'Card',
    multibanco: 'Multibanco',
    mb_way: 'MB WAY',
    link: 'Link',
    klarna: 'Klarna',
    revolut_pay: 'Revolut Pay',
    sepa_debit: 'SEPA Debit',
    bancontact: 'Bancontact',
    ideal: 'iDEAL',
    sofort: 'Sofort',
    giropay: 'Giropay',
    eps: 'EPS',
    p24: 'Przelewy24',
    apple_pay: 'Apple Pay',
    google_pay: 'Google Pay',
  };
  return labels[primary] ?? primary.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Body of the expert's "payment received" email (rendered verbatim by the
 * marketplace-event template), in the expert's language.
 */
export function paymentReceivedMessage({
  locale,
  amount,
  clientName,
  serviceName,
  sessionDate,
}: {
  locale: string;
  /** Already formatted with its currency (formatEmailAmount). */
  amount: string;
  clientName?: string | null;
  serviceName?: string | null;
  sessionDate: string;
}): string {
  const client = clientName?.trim();
  const service = serviceName?.trim();
  switch (normalizeLocale(locale)) {
    case 'pt':
      return `Recebeu um pagamento de ${amount} pela sessão${service ? ` "${service}"` : ''}${client ? ` com ${client}` : ''} (${sessionDate}).`;
    case 'br':
      return `Você recebeu um pagamento de ${amount} pela sessão${service ? ` "${service}"` : ''}${client ? ` com ${client}` : ''} (${sessionDate}).`;
    case 'es':
      return `Has recibido un pago de ${amount} por la sesión${service ? ` "${service}"` : ''}${client ? ` con ${client}` : ''} (${sessionDate}).`;
    default:
      return `You received a payment of ${amount} for the session${service ? ` "${service}"` : ''}${client ? ` with ${client}` : ''} (${sessionDate}).`;
  }
}

/**
 * Body of the client's "payment failed" email, in their language. Stripe's
 * reason is English, so it is only shown in the English copy.
 */
export function paymentFailedMessage(locale: string, reason?: string | null): string {
  switch (normalizeLocale(locale)) {
    case 'pt':
      return 'Não foi possível concluir o seu pagamento, por isso a marcação foi cancelada. Pode voltar a marcar com outro método de pagamento.';
    case 'br':
      return 'Não foi possível concluir o seu pagamento, por isso o agendamento foi cancelado. Você pode agendar novamente com outra forma de pagamento.';
    case 'es':
      return 'No se pudo completar tu pago, así que la reserva se ha cancelado. Puedes volver a reservar con otro método de pago.';
    default:
      return `Your payment could not be completed${reason ? ` (${reason})` : ''}, so the booking was cancelled. You can book again with another payment method.`;
  }
}

// Note: notifyExpertOfPaymentSuccess was removed - it incorrectly used user-lifecycle
// workflow with eventType: 'welcome', sending welcome emails instead of payment notifications.
// Expert payment notifications are now handled by marketplace-universal workflow.

/**
 * Notify expert about failed payment
 */
async function notifyExpertOfPaymentFailure(
  transfer: { expertClerkUserId: string },
  paymentIntentId: string,
  lastPaymentError: string,
  meetingDetails?: {
    guestName: string | null;
    eventId: string;
    startTime: Date;
  },
) {
  let message = `A payment for one of your sessions (PI: ${paymentIntentId}) has failed. Reason: ${lastPaymentError}. The client may need to update their payment method or rebook.`;

  if (meetingDetails) {
    message = `Payment for your session with ${meetingDetails.guestName || 'guest'} for event ID ${meetingDetails.eventId} scheduled at ${meetingDetails.startTime.toISOString()} has failed. Reason: ${lastPaymentError}. The meeting has been canceled and the guest notified. They may attempt to rebook.`;
  }

  await createUserNotification({
    userId: transfer.expertClerkUserId,
    type: NOTIFICATION_TYPE_ACCOUNT_UPDATE,
    data: {
      userName: 'Expert',
      title: 'Important: Session Payment Failed & Canceled',
      message,
      actionUrl: '/account/payments',
    },
  });
}

/**
 * Notify expert about payment refund
 */
async function notifyExpertOfPaymentRefund(transfer: { expertClerkUserId: string }) {
  // Best effort: the status change is already saved; a failed notification
  // must not fail the webhook (a retry would skip it anyway).
  try {
    await createUserNotification({
      userId: transfer.expertClerkUserId,
      type: NOTIFICATION_TYPE_ACCOUNT_UPDATE,
      data: {
        userName: 'Expert',
        title: 'Payment Refunded',
        message: 'A payment has been refunded for one of your sessions.',
        actionUrl: '/account/payments',
      },
    });
  } catch (notifyError) {
    console.error('Failed to notify the expert of a payment refund:', notifyError);
  }
}

/**
 * Notify expert about payment dispute
 */
async function notifyExpertOfPaymentDispute(transfer: { expertClerkUserId: string }) {
  // Best effort: the status change is already saved; a failed notification
  // must not fail the webhook (a retry would skip it anyway).
  try {
    await createUserNotification({
      userId: transfer.expertClerkUserId,
      type: NOTIFICATION_TYPE_SECURITY_ALERT,
      data: {
        userName: 'Expert',
        title: 'Payment Dispute Opened',
        message:
          'A payment dispute has been opened for one of your sessions. We will contact you with more information.',
        actionUrl: '/account/payments',
      },
    });
  } catch (notifyError) {
    console.error('Failed to notify the expert of a payment dispute:', notifyError);
  }
}

/**
 * Releases a calendar creation claim to allow retries.
 *
 * Called when calendar creation fails partway through, allowing
 * subsequent webhook retries to attempt creation again.
 *
 * @param meetingId - The meeting ID to release the claim for
 */
async function releaseClaim(meetingId: string): Promise<void> {
  try {
    await db
      .update(MeetingTable)
      .set({
        calendarCreationClaimed: false,
        updatedAt: new Date(),
      })
      .where(eq(MeetingTable.id, meetingId));
    console.log(`🔓 Released calendar creation claim for meeting ${meetingId}`);
  } catch (releaseError) {
    console.error(`❌ Failed to release claim for meeting ${meetingId}:`, releaseError);
    // Log but don't throw - claim will timeout naturally if release fails
  }
}

/**
 * Creates a deferred calendar event for meetings that were created with pending payment
 * (e.g., Multibanco payments) and finalizes them when payment succeeds.
 *
 * This function is called ONLY after payment confirmation to ensure calendar events
 * are never created for unpaid bookings.
 *
 * @param meeting - The meeting record from the database
 * @param meeting.id - Unique meeting identifier
 * @param meeting.eventId - Reference to the event type
 * @param meeting.clerkUserId - Expert's Clerk user ID (for calendar access)
 * @param meeting.guestName - Patient/guest name
 * @param meeting.guestEmail - Patient/guest email (receives calendar invite)
 * @param meeting.startTime - Appointment start time
 * @param meeting.guestNotes - Optional notes from the guest
 * @param meeting.timezone - Timezone for the appointment
 * @param paymentIntent - The Stripe PaymentIntent that triggered this call
 *
 * @returns {Promise<void>} Resolves when calendar event is created and meeting is updated
 *
 * @example
 * ```typescript
 * await createDeferredCalendarEvent(
 *   {
 *     id: 'meeting-123',
 *     eventId: 'event-456',
 *     clerkUserId: 'user_abc',
 *     guestName: 'John Doe',
 *     guestEmail: 'john@example.com',
 *     startTime: new Date('2026-01-25T10:00:00Z'),
 *     guestNotes: 'First consultation',
 *     timezone: 'Europe/Lisbon',
 *   },
 *   paymentIntent,
 * );
 * ```
 *
 * @remarks
 * - Does NOT throw on failure - calendar errors are logged but don't fail the webhook
 * - Cleans up any slot reservations after successful calendar creation
 * - Updates the meeting record with the Google Meet URL
 * - Triggers the expert "New Booking" notification via
 *   {@link triggerExpertAppointmentConfirmation} once the meeting URL is set.
 *   For deferred-payment methods this is the FIRST point at which the expert
 *   is told about the booking — see plan: fix_fake_email_content_bug, Phase 3.
 */
async function createDeferredCalendarEvent(
  meeting: {
    id: string;
    eventId: string;
    clerkUserId: string;
    guestName: string;
    guestEmail: string;
    guestPhone?: string | null;
    startTime: Date;
    guestNotes: string | null;
    timezone: string;
    /** The client's language stored on the meeting (null on older rows). */
    locale?: string | null;
  },
  paymentIntent: Stripe.PaymentIntent,
) {
  try {
    console.log(`📅 Creating deferred calendar event for meeting ${meeting.id}...`);
    const clientLocale =
      toBookingLocale(meeting.locale) ?? extractLocaleFromPaymentIntent(paymentIntent);

    // 🔒 IDEMPOTENCY CLAIM: Atomically claim the meeting to prevent duplicate calendar events
    // This protects against concurrent webhook retries creating multiple Google Calendar events
    const claimResult = await db
      .update(MeetingTable)
      .set({
        calendarCreationClaimed: true,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(MeetingTable.id, meeting.id),
          isNull(MeetingTable.meetingUrl), // Only claim if no URL exists yet
          eq(MeetingTable.calendarCreationClaimed, false), // Only claim if not already claimed
        ),
      )
      .returning({ id: MeetingTable.id });

    if (claimResult.length === 0) {
      console.log(
        `⏭️ Skipping calendar creation for meeting ${meeting.id}: already claimed or has URL`,
      );
      return; // Another process is handling this or it's already done
    }

    console.log(`🔒 Claimed calendar creation for meeting ${meeting.id}`);

    // Get the event details for calendar creation. We also load the related
    // user (the expert) so we can notify them after the calendar event is
    // created — that's the correct moment to email the expert about a deferred
    // (Multibanco) booking, NOT at checkout.session.completed.
    const event = await db.query.EventTable.findFirst({
      where: eq(EventTable.id, meeting.eventId),
      with: { user: true },
    });

    if (!event) {
      console.error(`❌ Event ${meeting.eventId} not found for deferred calendar creation`);
      // Release the claim on failure so retries can proceed
      await releaseClaim(meeting.id);
      return;
    }

    // Dynamic import to avoid circular dependency with calendar service
    const { createCalendarEvent } = await import('@/server/googleCalendar');

    console.log('🚀 Calling createCalendarEvent for deferred booking:', {
      meetingId: meeting.id,
      clerkUserId: meeting.clerkUserId,
      guestEmail: meeting.guestEmail,
      timezone: meeting.timezone,
    });

    let calendarEvent;
    try {
      calendarEvent = await createCalendarEvent({
        clerkUserId: meeting.clerkUserId,
        guestName: meeting.guestName,
        guestEmail: meeting.guestEmail,
        guestPhone: meeting.guestPhone,
        startTime: meeting.startTime,
        guestNotes: meeting.guestNotes || undefined,
        durationInMinutes: event.durationInMinutes,
        // Invite in English; the client's confirmation email in their language.
        eventName: await inviteEventName(event),
        clientEventName: await localizeEventName(event, clientLocale),
        timezone: meeting.timezone,
        locale: clientLocale,
      });
    } catch (createError) {
      console.error(`❌ Calendar creation failed for meeting ${meeting.id}:`, createError);
      // Release the claim on failure so retries can proceed
      await releaseClaim(meeting.id);
      throw createError; // Re-throw to be caught by outer try-catch
    }

    const meetingUrl = calendarEvent.conferenceData?.entryPoints?.[0]?.uri ?? null;
    const googleCalendarEventId = calendarEvent.id ?? null;

    // Update meeting with the new URL and mark claim as completed
    if (meetingUrl) {
      await db
        .update(MeetingTable)
        .set({
          meetingUrl: meetingUrl,
          googleCalendarEventId,
          calendarCreationClaimed: true, // Keep claimed to prevent re-processing
          updatedAt: new Date(),
        })
        .where(eq(MeetingTable.id, meeting.id));

      console.log(`✅ Calendar event created and meeting URL updated for meeting ${meeting.id}`);
    } else {
      console.warn(
        `⚠️ Calendar event created but no meeting URL extracted for meeting ${meeting.id}`,
      );
      // Still mark as completed since we successfully created the event
      await db
        .update(MeetingTable)
        .set({
          googleCalendarEventId,
          calendarCreationClaimed: true,
          updatedAt: new Date(),
        })
        .where(eq(MeetingTable.id, meeting.id));
    }

    // Now that the meeting is fully real (calendar event created, meetingUrl
    // populated for paid bookings), notify the expert. For deferred-payment
    // methods this is the FIRST time the expert hears about the booking — by
    // design. See the JSDoc on `triggerExpertAppointmentConfirmation` and the
    // expert-spam incident write-up in
    // docs/02-core-systems/notifications/08-email-render-contract.md.
    //
    // The notification has its own try/catch so a Novu outage cannot
    // re-trigger the outer "Failed to create deferred calendar event" error
    // path — at this point the calendar event has succeeded and the meeting
    // is real; only the courtesy email is at risk.
    try {
      const { triggerExpertAppointmentConfirmation } = await import('@/server/meetings');
      await triggerExpertAppointmentConfirmation({
        meetingId: meeting.id,
        clerkUserId: meeting.clerkUserId,
        guestName: meeting.guestName,
        guestEmail: meeting.guestEmail,
        guestPhone: meeting.guestPhone,
        guestNotes: meeting.guestNotes,
        guestTimezone: meeting.timezone,
        startTime: meeting.startTime,
        meetingUrl,
        event: {
          name: event.name,
          translations: event.translations,
          durationInMinutes: event.durationInMinutes,
          user: event.user,
        },
      });
    } catch (notificationError) {
      console.error(`⚠️ Failed to notify expert for meeting ${meeting.id}:`, notificationError);
      // Don't rethrow — calendar event already succeeded.
    }

    // Clean up slot reservation if it exists.
    // Critical: orphaned rows cause the cron job to send false cancellation emails.
    try {
      await db
        .delete(SlotReservationTable)
        .where(eq(SlotReservationTable.stripePaymentIntentId, paymentIntent.id));
      console.log(`🧹 Cleaned up slot reservation for payment intent ${paymentIntent.id}`);
    } catch (cleanupError) {
      console.warn('⚠️ First attempt to clean up slot reservation failed, retrying:', {
        paymentIntentId: paymentIntent.id,
        meetingId: meeting.id,
        error: cleanupError instanceof Error ? cleanupError.message : cleanupError,
      });
      try {
        await db
          .delete(SlotReservationTable)
          .where(eq(SlotReservationTable.stripePaymentIntentId, paymentIntent.id));
      } catch (retryError) {
        console.error(
          '❌ Slot reservation cleanup failed after retry (cron guard will prevent false emails):',
          {
            paymentIntentId: paymentIntent.id,
            meetingId: meeting.id,
            error: retryError instanceof Error ? retryError.message : retryError,
          },
        );
      }
    }
  } catch (calendarError) {
    console.error(`❌ Failed to create deferred calendar event for meeting ${meeting.id}:`, {
      error: calendarError instanceof Error ? calendarError.message : calendarError,
      stack: calendarError instanceof Error ? calendarError.stack : undefined,
      meetingId: meeting.id,
      paymentIntentId: paymentIntent.id,
    });
    // Don't fail the entire webhook for calendar errors - payment succeeded
  }
}

/**
 * Enhanced collision detection that considers blocked dates, booking conflicts, and minimum notice periods
 *
 * Priority order (for detection logic):
 * 1. Blocked dates (expert blocked after booking) → 100% refund
 * 2. Time range overlaps (slot already booked) → 100% refund
 * 3. Minimum notice violations (too close to start time) → 100% refund
 *
 * ALL conflicts result in 100% refund under v3.0 customer-first policy
 *
 * Timezone Handling (Critical):
 * - Each blocked date has its own timezone field (BlockedDatesTable.timezone)
 * - We format the appointment time in EACH blocked date's specific timezone
 * - This correctly handles cases where:
 *   • Expert changes their schedule timezone after blocking dates
 *   • Blocked dates were created with different timezones (e.g., expert traveling)
 * - Example: Blocked date '2025-02-15' in 'America/New_York' will match an appointment
 *   at 2025-02-16 04:00 UTC (which is 2025-02-15 23:00 EST)
 *
 * @param expertId - Expert's Clerk user ID
 * @param startTime - Appointment start time (UTC)
 * @param eventId - Event ID to get duration information
 * @returns Object with conflict info and reason
 */
export async function checkAppointmentConflict(
  expertId: string,
  startTime: Date,
  eventId: string,
  /** Excluded from the overlap check so a retried webhook doesn't match its own meeting. */
  excludePaymentIntentId?: string,
  {
    privateLinkCheckoutAt,
  }: {
    /**
     * Set for a private booking link: when its checkout was created. The
     * expert deliberately offered this slot, so minimum notice and dates
     * blocked BEFORE that moment don't apply. A slot that already started,
     * dates blocked afterwards, and overlaps still count.
     */
    privateLinkCheckoutAt?: Date;
  } = {},
): Promise<{
  hasConflict: boolean;
  reason?: string;
  minimumNoticeHours?: number;
  blockedDateReason?: string;
}> {
  try {
    console.log(`🔍 Enhanced collision check for expert ${expertId} at ${startTime.toISOString()}`);

    // Get the event details to calculate the appointment end time
    const event = await db.query.EventTable.findFirst({
      where: eq(EventTable.id, eventId),
      columns: { durationInMinutes: true },
    });

    if (!event) {
      console.error(`❌ Event not found: ${eventId}`);
      return { hasConflict: true, reason: 'event_not_found' };
    }

    // Calculate the end time of the new appointment
    const endTime = new Date(startTime.getTime() + event.durationInMinutes * 60 * 1000);

    console.log(
      `📅 New appointment: ${startTime.toISOString()} - ${endTime.toISOString()} (${event.durationInMinutes} min)`,
    );

    // 🆕 PRIORITY 1: Check for BLOCKED DATES (Expert's responsibility - 100% refund)
    // Get all blocked dates for the expert (with their individual timezones)
    // Note: Each blocked date has its own timezone field that must be used for accurate detection
    const allBlockedDates = await db.query.BlockedDatesTable.findMany({
      where: eq(BlockedDatesTable.clerkUserId, expertId),
    });
    const blockedDates = privateLinkCheckoutAt
      ? allBlockedDates.filter(
          (blocked) => blocked.createdAt.getTime() > privateLinkCheckoutAt.getTime(),
        )
      : allBlockedDates;

    console.log(`🗓️  Checking ${blockedDates.length} blocked dates for expert ${expertId}`);

    // Check if appointment falls on any blocked date, in that date's own timezone
    const blockedDate = findBlockedDateConflict(startTime, endTime, blockedDates);
    if (blockedDate) {
      console.log(
        `🚫 BLOCKED DATE CONFLICT DETECTED!`,
        `\n  - Appointment time (UTC): ${startTime.toISOString()} - ${endTime.toISOString()}`,
        `\n  - Blocked date: ${blockedDate.date} (${blockedDate.timezone})`,
        `\n  - Expert: ${expertId}`,
        `\n  - Reason: ${blockedDate.reason || 'Not specified'}`,
        `\n  - Blocked ID: ${blockedDate.id}`,
        `\n  - ⚠️  This warrants 100% refund - expert blocked after booking`,
      );
      return {
        hasConflict: true,
        reason: 'expert_blocked_date',
        blockedDateReason: blockedDate.reason || undefined,
      };
    }

    console.log(
      `✅ No blocked date conflicts found (checked ${blockedDates.length} blocked dates)`,
    );

    // PRIORITY 2: Check for existing confirmed meetings with TIME RANGE OVERLAP
    // Overlap is evaluated in SQL (LIMIT 1) instead of loading the expert's whole
    // succeeded-meeting history and scanning it in JS on every payment webhook.
    // Overlap rule: existing.start < new.end AND new.start < existing.end, where existing.end = existing.start + its event's duration.
    // `startTime` is a timestamp without time zone holding UTC wall time (that is
    // how Drizzle writes Dates), hence the ISO string cast to ::timestamp.
    const [existingMeeting] = await db
      .select({
        id: MeetingTable.id,
        startTime: MeetingTable.startTime,
        durationInMinutes: EventTable.durationInMinutes,
      })
      .from(MeetingTable)
      .innerJoin(EventTable, eq(MeetingTable.eventId, EventTable.id))
      .where(
        and(
          eq(MeetingTable.clerkUserId, expertId),
          eq(MeetingTable.stripePaymentStatus, 'succeeded'),
          // A session the expert cancelled (and kept paid) no longer holds its time.
          isNull(MeetingTable.cancelledAt),
          excludePaymentIntentId
            ? or(
                isNull(MeetingTable.stripePaymentIntentId),
                ne(MeetingTable.stripePaymentIntentId, excludePaymentIntentId),
              )
            : undefined,
          lt(MeetingTable.startTime, endTime),
          sql`${MeetingTable.startTime} + make_interval(mins => ${EventTable.durationInMinutes}) > ${startTime.toISOString()}::timestamp`,
        ),
      )
      .limit(1);

    if (existingMeeting) {
      const existingEndTime = new Date(
        existingMeeting.startTime.getTime() + existingMeeting.durationInMinutes * 60 * 1000,
      );
      console.log(
        `⚠️ TIME RANGE OVERLAP detected!
          📅 Existing: ${existingMeeting.startTime.toISOString()} - ${existingEndTime.toISOString()} (${existingMeeting.durationInMinutes} min)
          📅 New:      ${startTime.toISOString()} - ${endTime.toISOString()} (${event.durationInMinutes} min)
          🔴 Meeting ID: ${existingMeeting.id}`,
      );
      return { hasConflict: true, reason: 'time_range_overlap' };
    }

    console.log('✅ No time range conflicts found');

    if (privateLinkCheckoutAt) {
      // Even a private link can't book a session that has already started.
      if (startTime.getTime() <= Date.now()) {
        console.log(`⚠️ Private link session already started: ${startTime.toISOString()}`);
        return { hasConflict: true, reason: 'minimum_notice_violation', minimumNoticeHours: 0 };
      }
      console.log(`✅ Private booking link: no overlap; minimum notice not applied`);
      return { hasConflict: false };
    }

    // PRIORITY 3: Check minimum notice period requirements from expert's settings
    const expertSchedulingSettings = await db.query.schedulingSettings.findFirst({
      where: eq(schedulingSettings.userId, expertId),
    });

    // Minimum notice in minutes from the expert's settings (an explicit 0 means
    // no notice); defaults to 1440 (24 hours) only when no settings exist.
    const minimumNoticeMinutes = expertSchedulingSettings?.minimumNotice ?? 1440;
    const currentTime = new Date();
    const millisecondsUntilAppointment = startTime.getTime() - currentTime.getTime();
    const minutesUntilAppointment = millisecondsUntilAppointment / (1000 * 60);

    console.log(
      `📋 Expert ${expertId} minimum notice: ${minimumNoticeMinutes} minutes, appointment in ${minutesUntilAppointment.toFixed(1)} minutes`,
    );

    if (minutesUntilAppointment < minimumNoticeMinutes) {
      const minimumNoticeHours = Math.ceil(minimumNoticeMinutes / 60);
      const availableHours = Math.floor(minutesUntilAppointment / 60);

      console.log(
        `⚠️ Minimum notice violation: appointment at ${startTime.toISOString()} requires ${minimumNoticeHours}h notice, but only ${availableHours}h available`,
      );

      return {
        hasConflict: true,
        reason: 'minimum_notice_violation',
        minimumNoticeHours,
      };
    }

    console.log(`✅ No conflicts found for ${startTime.toISOString()}`);
    return { hasConflict: false };
  } catch (error) {
    // Enhanced error monitoring with structured context for operational visibility
    console.error(
      `❌ CRITICAL: Conflict check failed for expert ${expertId} at ${startTime.toISOString()}. ` +
        `Event ID: ${eventId}. ` +
        `Defaulting to no conflict to avoid blocking legitimate payment.`,
      {
        error,
        context: {
          expertId,
          appointmentTime: startTime.toISOString(),
          eventId,
          errorType: error instanceof Error ? error.constructor.name : typeof error,
          errorMessage: error instanceof Error ? error.message : String(error),
        },
      },
    );

    // TODO: Emit metric/alert for monitoring (e.g., to BetterStack, PostHog, or Sentry)
    // This helps operations teams detect systematic failures that might allow conflicting appointments
    // Example: await trackMetric('conflict_check_error', { expertId, eventId });

    // Never assume "no conflict" on an error (it could confirm a double
    // booking): rethrow so the webhook fails and Stripe retries it.
    throw error;
  }
}

/**
 * A Multibanco voucher was paid but no booking exists for it.
 *
 * - Already (being) refunded, e.g. by the checkout handler → release the
 *   held slot and stop.
 * - Booked in the meantime (checkout.session.async_payment_succeeded re-runs
 *   the checkout handler, H3) → nothing to do.
 * - Otherwise retry (throw) for a while after payment, then refund in full
 *   (expert share and fee reversed), release the slot and tell the client.
 */
export async function handlePaidVoucherWithoutBooking(
  paymentIntent: Stripe.PaymentIntent,
  latestCharge: Stripe.Charge | null,
  meetingData: {
    id?: string;
    expert: string;
    guest: string;
    guestName?: string;
    start: string;
    timezone?: string;
  },
  { eventCreatedAt }: { eventCreatedAt?: Date } = {},
): Promise<void> {
  const releaseHeldSlot = () =>
    db
      .delete(SlotReservationTable)
      .where(eq(SlotReservationTable.stripePaymentIntentId, paymentIntent.id));

  if (await findFullRefund(paymentIntent.id)) {
    await releaseHeldSlot();
    console.log(`ℹ️ Paid Multibanco payment ${paymentIntent.id} is already refunded`);
    return;
  }

  const sessionId = paymentIntent.metadata?.session_id;
  const bookedMeanwhile = await db.query.MeetingTable.findFirst({
    where: sessionId
      ? or(
          eq(MeetingTable.stripePaymentIntentId, paymentIntent.id),
          eq(MeetingTable.stripeSessionId, sessionId),
        )
      : eq(MeetingTable.stripePaymentIntentId, paymentIntent.id),
    columns: { id: true },
  });
  if (bookedMeanwhile) return;

  // Window counted from when this payment event happened (never from the
  // voucher's creation, which can be days earlier).
  const paidAt =
    eventCreatedAt ?? (latestCharge ? new Date(latestCharge.created * 1000) : new Date());
  const hoursSincePayment = (Date.now() - paidAt.getTime()) / (60 * 60 * 1000);
  if (hoursSincePayment < PAID_BOOKING_RETRY_WINDOW_HOURS) {
    throw new Error(
      `Paid Multibanco payment ${paymentIntent.id} has no booking yet; retrying until the checkout handler books or refunds it`,
    );
  }

  const { refund, alreadyRefunded } = await refundUnfulfilledBooking({
    paymentIntentId: paymentIntent.id,
    reason: 'requested_by_customer',
    idempotencyKey: `paid-without-booking:${paymentIntent.id}`,
    metadata: { booking_failure: 'no_booking_after_payment' },
  });
  await releaseHeldSlot();
  console.error(`🚨 Paid Multibanco payment ${paymentIntent.id} had no booking; refunded`, {
    refundId: refund.id,
    alreadyRefunded,
  });

  if (!alreadyRefunded) {
    await notifyBookingRefund({
      paymentIntent,
      meetingData,
      reason: 'unknown_conflict',
    });
  }
}

/**
 * Formats a session start for a client email in the client's own timezone and
 * language, e.g. "terça-feira, 3 de fevereiro de 2026" + "11:30 (WET)".
 * The timezone label is always shown so the time is never ambiguous; an
 * unknown timezone falls back to UTC, which the label then states.
 */
export function formatAppointmentForClient(
  startTime: Date,
  locale: string,
  timeZone: string | undefined,
): { appointmentDate: string; appointmentTime: string } {
  const intlLocale = resolveEmailLocale(locale);
  const render = (zone: string) => ({
    appointmentDate: new Intl.DateTimeFormat(intlLocale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: zone,
    }).format(startTime),
    appointmentTime: new Intl.DateTimeFormat(intlLocale, {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
      timeZone: zone,
    }).format(startTime),
  });
  if (timeZone && isValidTimeZone(timeZone)) {
    return render(timeZone);
  }
  if (timeZone) {
    console.warn(`Unknown client timezone "${timeZone}"; showing the session time in UTC`);
  }
  return render('UTC');
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * A BCP 47 tag Intl accepts (`br`/`pt_BR` → `pt-BR`, `pt` → `pt-PT`); English
 * if malformed. (`br` alone would be Breton to Intl.)
 */
function resolveEmailLocale(locale: string): string {
  const raw = (locale || 'en').replace(/_/g, '-');
  const candidate = raw.toLowerCase() === 'br' ? 'pt-BR' : getIntlLocale(raw);
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(candidate)[0] ?? 'en';
  } catch {
    console.warn(`Malformed client locale "${locale}"; formatting the session date in English`);
    return 'en';
  }
}

/**
 * Tells the client their payment was refunded because the booking couldn't
 * be kept (branded refund email + in-app activity). Reports the full amount.
 */
export async function notifyBookingRefund({
  paymentIntent,
  meetingData,
  reason,
}: {
  paymentIntent: Pick<Stripe.PaymentIntent, 'id' | 'amount' | 'metadata'>;
  meetingData: {
    /** The event (service) id, for its name in the client's language. */
    id?: string;
    expert: string;
    guest: string;
    guestName?: string;
    start: string;
    /** The client's timezone from the booking form (IANA name). */
    timezone?: string;
  };
  reason: 'time_range_overlap' | 'expert_blocked_date' | 'unknown_conflict';
}): Promise<void> {
  if (!meetingData.guest) return;
  const locale = extractLocaleFromPaymentIntent(paymentIntent as Stripe.PaymentIntent);

  const expertUser = meetingData.expert
    ? await db.query.UserTable.findFirst({
        where: eq(UserTable.clerkUserId, meetingData.expert),
        columns: { firstName: true, lastName: true },
      })
    : null;
  const expertName = expertUser
    ? `${expertUser.firstName || ''} ${expertUser.lastName || ''}`.trim() || 'Expert'
    : 'Expert';

  await notifyAppointmentConflict(
    meetingData.guest,
    meetingData.guestName || 'Guest',
    expertName,
    new Date(meetingData.start),
    paymentIntent.amount,
    paymentIntent.amount,
    locale,
    reason,
    undefined,
    meetingData.id ? await getLocalizedEventName(meetingData.id, locale, '') : undefined,
    paymentIntent.id,
    meetingData.timezone,
  );
}

/**
 * When this payment comes from a private booking link, the time its checkout
 * was created; otherwise undefined. Decided the same way as the checkout
 * handler: our own `privateLink` flag, or (for checkouts created before that
 * flag existed) the link token on the Checkout Session, valid at checkout time.
 */
async function getPrivateLinkCheckoutTime(
  paymentIntent: Stripe.PaymentIntent,
  meetingData: { id: string; expert: string; start: string; guest: string },
): Promise<Date | undefined> {
  // The checkout time comes from the Checkout Session: Stripe may create the
  // PaymentIntent later, only when the guest confirms payment.
  const sessions = await stripe.checkout.sessions.list({
    payment_intent: paymentIntent.id,
    limit: 1,
  });
  const session = sessions.data[0];
  if (!session) {
    // No session found: fall back to the PaymentIntent (earliest we know).
    return paymentIntent.metadata?.privateLink === 'true'
      ? new Date(paymentIntent.created * 1000)
      : undefined;
  }

  // Same decision as the checkout handler (createMeetingRecord): the link
  // token on the session, valid at checkout time for this exact slot and
  // guest email. Our `privateLink` flag is only a hint, never trusted alone.
  const checkoutAt = new Date(session.created * 1000);
  const { isValidPrivateBookingInvite } = await import('@/server/meetings');
  const isPrivateLink = isValidPrivateBookingInvite(
    session.metadata?.inviteToken,
    {
      eventId: meetingData.id,
      clerkUserId: meetingData.expert,
      startTime: new Date(meetingData.start),
      guestEmail: meetingData.guest,
    },
    { at: checkoutAt },
  );
  return isPrivateLink ? checkoutAt : undefined;
}

/**
 * Process full refund for appointment conflicts (customer-first policy v3.0:
 * 100% back to the client). The expert's share and Eleva's fee are reversed;
 * see `refundConflictingBooking` in lib/payments/refunds.ts.
 *
 * Throws when no refund could be made, so the webhook fails and Stripe retries
 * instead of confirming a booking for a slot that is no longer available.
 */
async function processPartialRefund(
  paymentIntent: Stripe.PaymentIntent,
  reason: string,
  conflictType: BookingConflictType,
): Promise<Stripe.Refund> {
  console.log(
    `💰 Processing full (100%) conflict refund:`,
    `\n  - Conflict Type: ${conflictType}`,
    `\n  - Amount: €${(paymentIntent.amount / 100).toFixed(2)}`,
    `\n  - Reason: ${reason}`,
  );

  const { refund, alreadyRefunded, reversedExpertShare } = await refundConflictingBooking({
    paymentIntent,
    reason,
    conflictType,
  });

  console.log(
    `✅ Full conflict refund ${alreadyRefunded ? '(already existed)' : 'processed'}:`,
    `\n  - Refund ID: ${refund.id}`,
    `\n  - Amount: €${(refund.amount / 100).toFixed(2)}`,
    `\n  - Status: ${refund.status}`,
    `\n  - Expert share reversed: ${reversedExpertShare}`,
  );

  return refund;
}

/**
 * Send conflict notification using existing email system with multilingual support
 */
/**
 * Sends a branded refund notification email to the customer when an appointment
 * conflict is detected (e.g., late Multibanco payment where slot was already booked).
 *
 * Uses the RefundNotificationTemplate for consistent Eleva branding and i18n support.
 *
 * @param guestEmail - Customer's email address
 * @param guestName - Customer's display name
 * @param expertName - Expert's display name
 * @param startTime - Original appointment start time
 * @param refundAmount - Amount refunded in cents
 * @param originalAmount - Original payment amount in cents
 * @param locale - Customer's locale for i18n (en, pt, br, es)
 * @param conflictReason - Type of conflict (time_range_overlap, expert_blocked_date, etc.)
 * @param serviceName - The service name in the customer's language (omitted row when empty)
 * @param transactionId - Optional Stripe payment intent ID for reference
 */
async function notifyAppointmentConflict(
  guestEmail: string,
  guestName: string,
  expertName: string,
  startTime: Date,
  refundAmount: number,
  originalAmount: number,
  locale: string,
  conflictReason: string,
  minimumNoticeHours?: number,
  serviceName?: string,
  transactionId?: string,
  clientTimeZone?: string,
) {
  try {
    console.log(
      `📧 Sending branded refund notification to ${guestEmail} in locale ${locale} for reason: ${conflictReason}`,
    );

    // Format amounts for display (convert from cents to currency)
    const refundAmountFormatted = (refundAmount / 100).toFixed(2);
    const originalAmountFormatted = (originalAmount / 100).toFixed(2);

    // The client's own timezone and language, so the email matches the booking page
    const { appointmentDate, appointmentTime } = formatAppointmentForClient(
      startTime,
      locale,
      clientTimeZone,
    );

    // Branded refund email (payment-universal `refunded`: same template and
    // localized subject as before, now idempotent per payment). This is the
    // only email: the client used to also get a `marketplace-universal`
    // "refund processed" email meant for experts (it greeted them with the
    // expert's name).
    const result = await triggerWorkflow({
      workflowId: 'payment-universal',
      to: {
        subscriberId: guestEmail,
        email: guestEmail,
        firstName: guestName.split(' ')[0] || guestName,
      },
      payload: {
        eventType: 'refunded',
        amount: refundAmountFormatted,
        currency: 'EUR',
        customerName: guestName,
        transactionId,
        refundDetails: {
          expertName,
          serviceName: serviceName || undefined,
          appointmentDate,
          appointmentTime,
          originalAmount: originalAmountFormatted,
          refundReason: conflictReason,
        },
        locale,
        userSegment: 'patient',
      },
      transactionId: transactionId ? `refund-${transactionId}` : undefined,
    });

    if (result) {
      console.log(
        `✅ Branded refund notification sent to ${guestEmail} (reason: ${conflictReason}${minimumNoticeHours ? `, minimum notice: ${minimumNoticeHours}h` : ''})`,
      );
    } else {
      console.error(`❌ Refund notification not sent to ${guestEmail} (see email logs)`);
    }
  } catch (error) {
    console.error('Error sending refund notification:', error);
  }
}

/**
 * Handles successful payment events from Stripe.
 *
 * Processes `payment_intent.succeeded` webhooks and performs:
 * 1. Late Multibanco payment conflict detection with automatic refunds
 * 2. Meeting status update to 'succeeded'
 * 3. Deferred calendar event creation (for pending-to-succeeded transitions)
 * 4. Transfer creation for expert payouts
 * 5. Confirmation emails to guests
 *
 * @param {Stripe.PaymentIntent} paymentIntent - The Stripe PaymentIntent object
 * @returns {Promise<void>}
 *
 * @example
 * ```typescript
 * // Called from main Stripe webhook handler
 * case 'payment_intent.succeeded':
 *   await handlePaymentSucceeded(paymentIntent);
 *   break;
 * ```
 *
 * @remarks
 * - Uses atomic claims to prevent duplicate calendar events during retries
 * - Implements fallback meeting lookup by metadata ID if paymentIntentId not found
 * - Automatically refunds Multibanco payments that conflict with existing bookings
 * - Only sets stripePaymentIntentId in fallback if column is currently null
 *
 * @see {@link createDeferredCalendarEvent} - Calendar creation with idempotency
 * @see {@link notifyAppointmentConflict} - Conflict notification emails
 */
export async function handlePaymentSucceeded(
  paymentIntent: Stripe.PaymentIntent,
  {
    eventCreatedAt,
  }: {
    /** When Stripe created the webhook event (start of retry windows). */
    eventCreatedAt?: Date;
  } = {},
) {
  console.log('Payment succeeded:', paymentIntent.id);

  try {
    // Parse meeting metadata to check if this might be a late Multibanco payment
    const meetingData = parseMetadata(paymentIntent.metadata?.meeting, {
      id: '',
      expert: '',
      guest: '',
      guestName: '',
      guestPhone: '',
      start: '',
      dur: 0,
      notes: '',
      timezone: '',
    });
    const paymentData = parseMetadata(paymentIntent.metadata?.payment, {
      amount: '0',
      fee: '0',
      expert: '0',
    });
    const resolvedAmounts = resolveMarketplaceAmounts({
      actualGrossAmount: paymentIntent.amount_received || paymentIntent.amount,
      configuredGrossAmount: Number.parseInt(paymentData.amount, 10),
      actualPlatformFeeAmount: paymentIntent.application_fee_amount,
      configuredPlatformFeeAmount: Number.parseInt(paymentData.fee, 10),
      configuredExpertAmount: Number.parseInt(paymentData.expert, 10),
    });

    // Retrieve the latest charge once and share it across:
    //  • Multibanco detection (using the actual payment_method_details.type
    //    instead of the broader payment_method_types[] which lists every
    //    method the PI was eligible for under Dashboard-driven dynamic
    //    payment methods)
    //  • Destination-payment description update later in this handler
    let latestCharge: Stripe.Charge | null = null;
    if (paymentIntent.latest_charge) {
      try {
        const latestChargeId =
          typeof paymentIntent.latest_charge === 'string'
            ? paymentIntent.latest_charge
            : paymentIntent.latest_charge.id;
        latestCharge = await stripe.charges.retrieve(latestChargeId, {
          expand: ['transfer'],
        });
      } catch (chargeError) {
        console.warn(
          `⚠️ Failed to retrieve latest charge for PI ${paymentIntent.id}; falling back to payment_method_types for detection`,
          chargeError,
        );
      }
    }

    // Definitive Multibanco detection from the charge that was actually
    // captured. Falls back to payment_method_types when the charge is
    // unavailable (e.g. PI not yet linked to a charge).
    const isMultibancoPayment =
      latestCharge?.payment_method_details?.type === 'multibanco' ||
      (!latestCharge && paymentIntent.payment_method_types?.includes('multibanco'));

    // 🆕 CRITICAL FIX: For Multibanco payments, recalculate transfer schedule
    // based on ACTUAL payment time, not the initial booking time
    let recalculatedTransferTime: Date | null = null;

    if (isMultibancoPayment && meetingData.expert && meetingData.start) {
      // 🛡️ VALIDATION: Ensure meetingData.dur is a finite number before date calculations
      // This prevents NaN from breaking date math and transfer scheduling
      if (!Number.isFinite(meetingData.dur) || meetingData.dur <= 0) {
        console.warn(
          '⚠️ MULTIBANCO TRANSFER RECALCULATION ABORTED: Invalid duration in payment metadata',
          {
            paymentIntentId: paymentIntent.id,
            meetingId: meetingData.id || 'unknown',
            expertId: meetingData.expert,
            appointmentStart: meetingData.start,
            invalidDuration: meetingData.dur,
            durationType: typeof meetingData.dur,
            reason: !Number.isFinite(meetingData.dur)
              ? 'Duration is not a finite number (undefined, null, NaN, or Infinity)'
              : 'Duration is zero or negative',
            impact:
              'Skipping transfer time recalculation AND conflict checks - will use original scheduled time from metadata',
            action:
              'Verify payment intent metadata structure and ensure "dur" field contains valid positive number',
          },
        );
        // Abort recalculation - leave recalculatedTransferTime as null
        // The code will fall back to using originalScheduledTime from transferData.scheduled
        // Skip conflict checks as well since we can't reliably calculate appointment end time
      } else {
        const appointmentStart = new Date(meetingData.start);
        const appointmentEnd = new Date(appointmentStart.getTime() + meetingData.dur * 60 * 1000);
        const paymentTime = new Date(); // When payment actually succeeded

        // Calculate the earliest transfer date based on BOTH requirements:
        // 1. At least 24h after appointment ends (customer complaint window)
        // 2. At least 7 days after payment succeeds (regulatory compliance)
        const minimumTransferDate = new Date(appointmentEnd.getTime() + 24 * 60 * 60 * 1000);
        const paymentAgeBasedTransferDate = new Date(
          paymentTime.getTime() + 7 * 24 * 60 * 60 * 1000,
        );

        // Use the LATER of the two dates
        recalculatedTransferTime = new Date(
          Math.max(minimumTransferDate.getTime(), paymentAgeBasedTransferDate.getTime()),
        );
        recalculatedTransferTime.setHours(4, 0, 0, 0);

        console.log('🔄 Recalculated Multibanco transfer schedule:', {
          paymentTime: paymentTime.toISOString(),
          appointmentStart: appointmentStart.toISOString(),
          appointmentEnd: appointmentEnd.toISOString(),
          minimumTransferDate: minimumTransferDate.toISOString(),
          paymentAgeBasedTransferDate: paymentAgeBasedTransferDate.toISOString(),
          recalculatedTransferTime: recalculatedTransferTime.toISOString(),
          hoursAfterAppointmentEnd: Math.floor(
            (recalculatedTransferTime.getTime() - appointmentEnd.getTime()) / (60 * 60 * 1000),
          ),
          daysFromPayment: Math.floor(
            (recalculatedTransferTime.getTime() - paymentTime.getTime()) / (24 * 60 * 60 * 1000),
          ),
        });

        // 🔒 IDEMPOTENCY CHECK: Skip conflict detection if this payment was already processed.
        // However, do NOT return early if prior processing was incomplete (missing calendar
        // or transfer not promoted to READY). This lets retried webhooks repair partial failures.
        const existingSuccessfulMeeting = await db.query.MeetingTable.findFirst({
          where: and(
            eq(MeetingTable.stripePaymentIntentId, paymentIntent.id),
            eq(MeetingTable.stripePaymentStatus, 'succeeded'),
          ),
        });

        if (existingSuccessfulMeeting) {
          const existingTransfer = await db.query.PaymentTransferTable.findFirst({
            where: eq(PaymentTransferTable.paymentIntentId, paymentIntent.id),
          });

          const isFullyProcessed =
            !!existingSuccessfulMeeting.meetingUrl &&
            !!existingTransfer &&
            existingTransfer.status !== PAYMENT_TRANSFER_STATUS_PENDING;

          if (isFullyProcessed) {
            console.log(
              `⏭️ Skipping fully processed payment ${paymentIntent.id} for meeting ${existingSuccessfulMeeting.id}`,
            );
            return;
          }

          // Payment succeeded before but side effects are incomplete -- skip conflict
          // checks (already validated) and fall through to repair calendar/transfer/notifications
          console.log(
            `🔄 Payment ${paymentIntent.id} succeeded but side effects incomplete, repairing:`,
            {
              meetingId: existingSuccessfulMeeting.id,
              hasMeetingUrl: !!existingSuccessfulMeeting.meetingUrl,
              transferStatus: existingTransfer?.status ?? 'missing',
            },
          );
        }

        // Check for conflicts (blocked dates, overlaps, minimum notice)
        // Only perform conflict check if we have valid duration data
        // Still runs on the repair path (so a conflict refund that failed earlier is
        // retried), but never matches this payment's own meeting as an overlap.
        const conflictResult = await checkAppointmentConflict(
          meetingData.expert,
          appointmentStart,
          meetingData.id,
          paymentIntent.id,
          { privateLinkCheckoutAt: await getPrivateLinkCheckoutTime(paymentIntent, meetingData) },
        );

        if (conflictResult.hasConflict) {
          console.log(`🚨 Late Multibanco payment conflict detected for PI ${paymentIntent.id}`);

          // Map conflict reason to allowed conflictType values
          let conflictType:
            | 'expert_blocked_date'
            | 'time_range_overlap'
            | 'minimum_notice_violation'
            | 'unknown_conflict';

          if (conflictResult.reason === 'expert_blocked_date') {
            conflictType = 'expert_blocked_date';
          } else if (conflictResult.reason === 'time_range_overlap') {
            conflictType = 'time_range_overlap';
          } else if (conflictResult.reason === 'minimum_notice_violation') {
            conflictType = 'minimum_notice_violation';
          } else {
            conflictType = 'unknown_conflict';
          }

          const refund = await processPartialRefund(
            paymentIntent,
            conflictResult.reason === 'expert_blocked_date'
              ? 'Expert blocked this date after your booking was made'
              : 'Appointment time slot no longer available due to late payment',
            conflictType,
          );

          if (refund) {
            // Get expert's name for notification
            const expertUser = await db.query.UserTable.findFirst({
              where: eq(UserTable.clerkUserId, meetingData.expert),
              columns: { firstName: true, lastName: true },
            });

            const expertName = expertUser
              ? `${expertUser.firstName || ''} ${expertUser.lastName || ''}`.trim() || 'Expert'
              : 'Expert';

            // Notify customer about the conflict with branded email, in their
            // language (service name included).
            const clientLocale = extractLocaleFromPaymentIntent(paymentIntent);
            await notifyAppointmentConflict(
              meetingData.guest,
              meetingData.guestName || 'Guest',
              expertName,
              appointmentStart,
              refund.amount,
              paymentIntent.amount,
              clientLocale,
              conflictResult.reason || 'unknown_conflict',
              conflictResult.minimumNoticeHours,
              meetingData.id
                ? await getLocalizedEventName(meetingData.id, clientLocale, '')
                : undefined,
              paymentIntent.id, // transactionId for reference
              meetingData.timezone || undefined,
            );

            console.log(
              `✅ Conflict handled: 100% refund processed for PI ${paymentIntent.id} (v3.0 Customer-First policy)`,
            );

            // Mark the meeting as refunded and return early
            await db
              .update(MeetingTable)
              .set({
                stripePaymentStatus: 'refunded',
                updatedAt: new Date(),
              })
              .where(eq(MeetingTable.stripePaymentIntentId, paymentIntent.id));

            return; // Exit early - don't create calendar event or proceed with normal flow
          }
        } else {
          console.log(`✅ Multibanco payment ${paymentIntent.id} processed without conflicts`);
        }
      } // End of valid duration check
    } // End of Multibanco payment check

    // If no conflict or not a Multibanco payment, proceed with normal flow
    // Update Meeting status
    const updatedMeeting = await db
      .update(MeetingTable)
      .set({
        stripePaymentStatus: 'succeeded',
        stripeAmount: resolvedAmounts.grossAmount,
        stripeApplicationFeeAmount: resolvedAmounts.platformFeeAmount,
        updatedAt: new Date(),
      })
      .where(eq(MeetingTable.stripePaymentIntentId, paymentIntent.id))
      .returning();

    // Track the meeting from either path for email/transfer processing
    let meeting: (typeof updatedMeeting)[0] | null = null;

    if (updatedMeeting.length === 0) {
      console.warn(
        `No meeting found with paymentIntentId ${paymentIntent.id} to update status to succeeded.`,
      );

      // 🔧 Fallback: Try to find meeting by eventId + startTime + guestEmail from metadata
      // The metadata.meeting.id is the eventId (service type), NOT the meeting's primary key
      // Only sets stripePaymentIntentId if it's currently null to avoid overwriting existing IDs
      if (meetingData.id && meetingData.start && meetingData.guest) {
        console.log(`🔄 Attempting fallback lookup by eventId + startTime + guestEmail:`, {
          eventId: meetingData.id,
          startTime: meetingData.start,
          guestEmail: meetingData.guest,
        });

        // Parse the start time from metadata
        const startTimeFromMetadata = new Date(meetingData.start);

        // First, try to update meetings where stripePaymentIntentId IS NULL
        // This safely sets the paymentIntentId without overwriting any existing value
        const fallbackUpdate = await db
          .update(MeetingTable)
          .set({
            stripePaymentIntentId: paymentIntent.id, // Only set if WHERE clause passes
            stripePaymentStatus: 'succeeded',
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(MeetingTable.eventId, meetingData.id),
              eq(MeetingTable.startTime, startTimeFromMetadata),
              eq(MeetingTable.guestEmail, meetingData.guest),
              isNull(MeetingTable.stripePaymentIntentId), // Guard: only update if null
            ),
          )
          .returning();

        if (fallbackUpdate.length > 0) {
          console.log(
            `✅ Fallback successful: Meeting ${fallbackUpdate[0].id} (eventId: ${meetingData.id}) updated with paymentIntentId ${paymentIntent.id}`,
          );
          meeting = fallbackUpdate[0];
          // Proceed with calendar creation for the found meeting
          if (!meeting.meetingUrl) {
            await createDeferredCalendarEvent(meeting, paymentIntent);
          }
        } else {
          // Meeting might already have a different paymentIntentId - just update status
          console.log(
            `🔄 Meeting with eventId ${meetingData.id} may already have paymentIntentId, updating status only...`,
          );
          const statusOnlyUpdate = await db
            .update(MeetingTable)
            .set({
              stripePaymentStatus: 'succeeded',
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(MeetingTable.eventId, meetingData.id),
                eq(MeetingTable.startTime, startTimeFromMetadata),
                eq(MeetingTable.guestEmail, meetingData.guest),
                // Never mark another payment's meeting as paid.
                or(
                  isNull(MeetingTable.stripePaymentIntentId),
                  eq(MeetingTable.stripePaymentIntentId, paymentIntent.id),
                ),
              ),
            )
            .returning();

          if (statusOnlyUpdate.length > 0) {
            console.log(`✅ Status-only update successful for meeting ${statusOnlyUpdate[0].id}`);
            meeting = statusOnlyUpdate[0];
            if (!meeting.meetingUrl) {
              await createDeferredCalendarEvent(meeting, paymentIntent);
            }
          } else {
            console.warn(
              `❌ Fallback failed: No meeting found with eventId ${meetingData.id}, startTime ${meetingData.start}, guestEmail ${meetingData.guest}`,
            );
          }
        }
      }
    } else {
      meeting = updatedMeeting[0];
      console.log(
        `Meeting ${meeting.id} status updated to succeeded for paymentIntentId ${paymentIntent.id}`,
      );

      // If meeting doesn't have a meeting URL yet (was created with pending payment), create calendar event now
      if (!meeting.meetingUrl) {
        await createDeferredCalendarEvent(meeting, paymentIntent);
      } else {
        console.log(`✅ Meeting ${meeting.id} already has a meeting URL: ${meeting.meetingUrl}`);
      }
    }

    // A paid voucher with no booking (e.g. its slot was rejected while the
    // voucher was open, or its metadata is incomplete) must end in a booking
    // or a refund. Card payments can legitimately arrive before their booking.
    if (!meeting && isMultibancoPayment) {
      await handlePaidVoucherWithoutBooking(paymentIntent, latestCharge, meetingData, {
        eventCreatedAt,
      });
      return;
    }

    // Continue with transfer and email processing regardless of which path was used
    if (meeting) {
      // Find the payment transfer record
      const transfer = await db.query.PaymentTransferTable.findFirst({
        where: eq(PaymentTransferTable.paymentIntentId, paymentIntent.id),
      });

      // Handle transfer status update
      if (!transfer) {
        // If no transfer record exists, create one from the payment intent metadata
        const transferData = parseMetadata(paymentIntent.metadata?.transfer, {
          status: PAYMENT_TRANSFER_STATUS_PENDING,
          account: '',
          country: '',
          delay: { aging: 0, remaining: 0, required: 0 },
          scheduled: '',
        });

        // Validate critical fields before creating transfer record
        if (transferData && paymentData && meeting) {
          // Validate transfer data
          if (!transferData.account) {
            console.error(
              `Missing expert connect account ID in transfer metadata for PI ${paymentIntent.id}`,
            );
            return;
          }

          if (!transferData.scheduled) {
            console.error(
              `Missing scheduled transfer time in transfer metadata for PI ${paymentIntent.id}`,
            );
            return;
          }

          // Validate payment amounts
          const amount = resolvedAmounts.expertAmount;
          const fee = resolvedAmounts.platformFeeAmount;

          if (Number.isNaN(amount) || amount <= 0) {
            console.error(
              `Invalid expert payment amount in metadata for PI ${paymentIntent.id}: ${paymentData.expert}`,
            );
            return;
          }

          if (Number.isNaN(fee) || fee < 0) {
            console.error(
              `Invalid platform fee in metadata for PI ${paymentIntent.id}: ${paymentData.fee}`,
            );
            return;
          }

          // Validate scheduled transfer time
          // 🆕 CRITICAL FIX: For Multibanco, use recalculated time if available
          const originalScheduledTime = new Date(transferData.scheduled);
          const scheduledTime = recalculatedTransferTime || originalScheduledTime;

          if (Number.isNaN(scheduledTime.getTime())) {
            console.error(
              `Invalid scheduled transfer time in metadata for PI ${paymentIntent.id}: ${transferData.scheduled}`,
            );
            return;
          }

          if (recalculatedTransferTime) {
            console.log(`✅ Using recalculated transfer time for Multibanco payment:`, {
              original: originalScheduledTime.toISOString(),
              recalculated: recalculatedTransferTime.toISOString(),
              diffHours: Math.floor(
                (recalculatedTransferTime.getTime() - originalScheduledTime.getTime()) /
                  (60 * 60 * 1000),
              ),
            });
          }

          // All validations passed, create transfer record.
          // Resolve the canonical Checkout Session id so this row collates with
          // any row that handleCheckoutSession may insert. Order of preference:
          //  1. session_id stamped on PI metadata at checkout-creation time
          //  2. live lookup via Stripe (handles the case where the post-create
          //     metadata patch failed)
          //  3. synthetic `pi_…` fallback (last resort; preserves uniqueness)
          let resolvedCheckoutSessionId: string;
          if (paymentIntent.metadata?.session_id) {
            resolvedCheckoutSessionId = paymentIntent.metadata.session_id;
          } else {
            try {
              const sessions = await stripe.checkout.sessions.list({
                payment_intent: paymentIntent.id,
                limit: 1,
              });
              resolvedCheckoutSessionId = sessions.data[0]?.id ?? `pi_${paymentIntent.id}`;
              if (sessions.data[0]?.id) {
                console.log(
                  `🔗 Resolved checkout session ${sessions.data[0].id} for PI ${paymentIntent.id} via Stripe lookup`,
                );
              } else {
                console.warn(
                  `⚠️ No checkout session found for PI ${paymentIntent.id}; falling back to synthetic id`,
                );
              }
            } catch (lookupError) {
              console.error(
                `Failed to resolve checkout session for PI ${paymentIntent.id}, using synthetic id:`,
                lookupError,
              );
              resolvedCheckoutSessionId = `pi_${paymentIntent.id}`;
            }
          }

          const inserted = await db
            .insert(PaymentTransferTable)
            .values({
              paymentIntentId: paymentIntent.id,
              checkoutSessionId: resolvedCheckoutSessionId,
              eventId: meeting.eventId,
              expertConnectAccountId: transferData.account,
              expertClerkUserId: meeting.clerkUserId,
              amount: amount,
              platformFee: fee,
              currency: 'eur',
              sessionStartTime: meeting.startTime,
              scheduledTransferTime: scheduledTime,
              status: PAYMENT_TRANSFER_STATUS_READY,
              guestName: meetingData.guestName || null,
              guestEmail: meetingData.guest || null,
              guestPhone: meetingData.guestPhone || null,
              created: new Date(),
              updated: new Date(),
            })
            .onConflictDoNothing({ target: PaymentTransferTable.paymentIntentId })
            .returning({ id: PaymentTransferTable.id });

          if (inserted.length > 0) {
            console.log(`Created new transfer record for payment ${paymentIntent.id}`);
          } else {
            console.log(
              `Transfer record already exists for payment ${paymentIntent.id} (conflict ignored)`,
            );
          }
        } else {
          console.error(
            `Missing required metadata for creating transfer record for PI ${paymentIntent.id}. Transfer Data: ${!!transferData}, Payment Data: ${!!paymentData}, Meeting: ${!!meeting}`,
          );
        }
      } else if (transfer.status === PAYMENT_TRANSFER_STATUS_PENDING) {
        // Update transfer status to READY with retry logic
        await withRetry(
          async () => {
            await db
              .update(PaymentTransferTable)
              .set({
                status: PAYMENT_TRANSFER_STATUS_READY,
                updated: new Date(),
              })
              .where(eq(PaymentTransferTable.id, transfer.id));
          },
          3,
          1000,
        );
        console.log(`Transfer record ${transfer.id} status updated to READY.`);

        // Update the destination_payment charge description so the expert can
        // identify the customer in their Stripe Express Dashboard. Reuses the
        // `latestCharge` we already retrieved (with `transfer` expanded) at the
        // top of this handler, avoiding the legacy `charges.list` + extra
        // `transfers.retrieve` round-trips.
        try {
          const stripeTransfer =
            latestCharge?.transfer && typeof latestCharge.transfer !== 'string'
              ? latestCharge.transfer
              : null;

          if (stripeTransfer?.destination_payment) {
            const destinationPaymentId =
              typeof stripeTransfer.destination_payment === 'string'
                ? stripeTransfer.destination_payment
                : stripeTransfer.destination_payment.id;

            const guestName = meetingData.guestName || meetingData.guest || 'Customer';
            const appointmentDate = new Date(meetingData.start).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
            });

            await stripe.charges.update(
              destinationPaymentId,
              { description: `Session with ${guestName} - ${appointmentDate}` },
              { stripeAccount: transfer.expertConnectAccountId },
            );
            console.log(
              `✅ Updated destination payment description for expert ${transfer.expertConnectAccountId}`,
            );
          } else if (latestCharge && !stripeTransfer) {
            // Charge exists but transfer wasn't expanded or doesn't exist yet;
            // skip silently — this can happen on legacy events.
            console.log(
              `ℹ️ No expanded transfer on latest charge for PI ${paymentIntent.id}; skipping description update`,
            );
          }
        } catch (descError) {
          console.warn('⚠️ Could not update destination payment description:', {
            paymentIntentId: paymentIntent.id,
            error: descError instanceof Error ? descError.message : descError,
          });
        }

        // Trigger Novu marketplace workflow for expert payment notification
        // Note: Removed notifyExpertOfPaymentSuccess() as it incorrectly sent welcome emails
        try {
          const user = await db.query.UserTable.findFirst({
            where: eq(UserTable.clerkUserId, transfer.expertClerkUserId),
            columns: {
              clerkUserId: true,
              firstName: true,
              lastName: true,
              email: true,
              locale: true,
              country: true,
            },
          });

          if (user) {
            // In the expert's language and timezone.
            const expertLocale = resolveExpertLocale(user);
            const expertSchedule = await db.query.ScheduleTable.findFirst({
              where: eq(ScheduleTable.clerkUserId, user.clerkUserId),
              columns: { timezone: true },
            });
            const sessionDate = emailDateParts(
              meeting.startTime,
              expertSchedule?.timezone || meeting.timezone,
              expertLocale,
            ).date;
            const amount = (transfer.amount / 100).toFixed(2); // Convert cents to euros
            const serviceName = await getLocalizedEventName(meeting.eventId, expertLocale, '');

            const payload = {
              eventType: 'payment-received' as const,
              amount,
              clientName: meeting.guestName || 'Client',
              sessionDate,
              transactionId: paymentIntent.id,
              dashboardUrl: '/account/billing',
              expertName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Expert',
              message: paymentReceivedMessage({
                locale: expertLocale,
                amount: formatEmailAmount(amount, transfer.currency || 'EUR', expertLocale),
                clientName: meeting.guestName,
                serviceName,
                sessionDate,
              }),
              locale: expertLocale,
            };

            await triggerWorkflow({
              workflowId: 'marketplace-universal',
              to: {
                subscriberId: user.clerkUserId,
                email: user.email || 'no-email@eleva.care',
                firstName: user.firstName || '',
                lastName: user.lastName || '',
                data: {
                  paymentIntentId: paymentIntent.id,
                  role: 'expert',
                },
              },
              payload,
              actor: {
                subscriberId: 'system',
                data: {
                  source: 'stripe-webhook',
                  paymentIntentId: paymentIntent.id,
                  timestamp: new Date().toISOString(),
                },
              },
              transactionId: `payment-received-${paymentIntent.id}`,
            });
            console.log('✅ Marketplace payment notification sent via Novu');
          }
        } catch (novuError) {
          console.error('❌ Failed to trigger marketplace payment notification:', novuError);
          // Don't fail the entire webhook for Novu errors
        }
      } else {
        console.log(
          `Transfer record ${transfer.id} already in status ${transfer.status}, not updating to READY.`,
        );
      }

      // Send email notification to the guest
      if (meeting) {
        const meetingDetails = await db.query.MeetingTable.findFirst({
          where: eq(MeetingTable.stripePaymentIntentId, paymentIntent.id),
          with: {
            event: {
              columns: {
                name: true,
                translations: true,
                clerkUserId: true,
                durationInMinutes: true,
              },
            },
          },
        });

        // Fetch user details separately since there's no user relation on MeetingTable
        const userDetails = meetingDetails
          ? await db.query.UserTable.findFirst({
              where: eq(UserTable.clerkUserId, meetingDetails.clerkUserId),
              columns: {
                firstName: true,
                lastName: true,
              },
            })
          : null;

        if (meetingDetails?.event && userDetails) {
          const guestEmail = meetingDetails.guestEmail;
          const guestName = meetingDetails.guestName ?? 'Guest';
          const expertName =
            `${userDetails.firstName ?? ''} ${userDetails.lastName ?? ''}`.trim() || 'Our Expert';
          const meetingStartTime = meetingDetails.startTime; // Date object
          const meetingTimezone = meetingDetails.timezone || 'UTC'; // Default to UTC if not set
          const durationMinutes = meetingDetails.event.durationInMinutes;

          // In the client's language (stored on the meeting; older rows: the
          // checkout metadata) and timezone, service name included.
          const emailLocale =
            toBookingLocale(meetingDetails.locale) ?? extractLocaleFromPaymentIntent(paymentIntent);
          const eventName = await localizeEventName(meetingDetails.event, emailLocale);
          const startParts = emailDateParts(meetingStartTime, meetingTimezone, emailLocale);
          const endParts = emailDateParts(
            new Date(meetingStartTime.getTime() + durationMinutes * 60000),
            meetingTimezone,
            emailLocale,
          );
          const appointmentDate = startParts.date;
          const appointmentTime = `${startParts.time} – ${endParts.time} (${meetingTimezone})`;
          const appointmentDuration = `${durationMinutes} min`;

          try {
            console.log(`Attempting to trigger payment receipt via Novu workflow to ${guestEmail}`);
            const locale = emailLocale;
            const amount = (paymentIntent.amount / 100).toFixed(2);
            const currency = paymentIntent.currency?.toUpperCase() || 'EUR';

            // Friendly payment-method label so the receipt email shows e.g.
            // "MB WAY" instead of leaving the row hidden. Prefer the actual
            // captured-charge method (`payment_method_details.type`) over
            // `payment_method_types[]`, which under Dashboard-driven dynamic
            // payment methods lists every method the PI was eligible for —
            // not the one the customer actually used.
            const paymentMethod = friendlyPaymentMethod(
              latestCharge?.payment_method_details?.type ?? paymentIntent.payment_method_types,
            );

            // The Google Meet link lives on MeetingTable.meetingUrl; surface
            // it as the "Join Appointment" CTA in the receipt email.
            const appointmentUrl = meetingDetails.meetingUrl ?? undefined;

            // Note: we deliberately do NOT pull a Stripe receipt URL here.
            // Stripe already auto-emails the customer their official receipt
            // for every successful charge, so a "Download Receipt" CTA in
            // our email would be redundant.

            // Trigger payment confirmation via Novu workflow for activity tracking.
            // `transactionId` (the PaymentIntent id) is still passed at the
            // workflow level — it's used as the Novu idempotency key and by
            // the in-app notification's "View transaction" deep link — but
            // it's intentionally NOT rendered in the email body (an opaque
            // pi_... id is noise to the customer).
            const paymentResult = await triggerWorkflow({
              workflowId: 'payment-universal',
              to: {
                subscriberId: guestEmail, // Use email as subscriber ID for guests
                email: guestEmail,
                firstName: guestName.split(' ')[0],
                lastName: guestName.split(' ').slice(1).join(' ') || undefined,
              },
              payload: {
                eventType: 'success',
                amount: `${amount}`,
                currency,
                customerName: guestName,
                transactionId: paymentIntent.id,
                paymentMethod,
                appointmentUrl,
                // Include basic appointment reference (full details come from calendar email)
                appointmentDetails: {
                  service: eventName,
                  expert: expertName,
                  date: appointmentDate,
                  time: appointmentTime,
                  duration: appointmentDuration,
                },
                locale,
                userSegment: 'patient',
              },
              transactionId: `payment-receipt-${paymentIntent.id}`,
            });

            if (paymentResult) {
              console.log(
                `Payment receipt notification triggered via Novu for ${guestEmail}, PI: ${paymentIntent.id}`,
              );
            } else {
              console.error(
                `Failed to trigger payment receipt notification via Novu for ${guestEmail}, PI: ${paymentIntent.id}`,
              );
            }
          } catch (emailError) {
            console.error(
              `Failed to trigger payment receipt notification for ${guestEmail} for PI ${paymentIntent.id}:`,
              emailError,
            );
            // Do not fail the entire webhook for notification error
          }
        } else {
          console.warn(
            `Could not retrieve all necessary details for PI ${paymentIntent.id} to send guest confirmation email. Meeting Details: ${!!meetingDetails}, Event: ${!!meetingDetails?.event}, User: ${!!userDetails}`,
          );
        }
      }
    }
  } catch (error) {
    console.error(`Error in handlePaymentSucceeded for paymentIntent ${paymentIntent.id}:`, error);
    throw error;
  }
}

export async function handlePaymentFailed(paymentIntent: Stripe.PaymentIntent) {
  console.log('Payment failed:', paymentIntent.id);
  const lastPaymentError = paymentIntent.last_payment_error?.message || 'Unknown reason';

  try {
    // Update Meeting status
    const updatedMeetings = await db
      .update(MeetingTable)
      .set({
        stripePaymentStatus: 'failed',
        updatedAt: new Date(),
      })
      .where(eq(MeetingTable.stripePaymentIntentId, paymentIntent.id))
      .returning({
        id: MeetingTable.id,
        clerkUserId: MeetingTable.clerkUserId, // expert's clerkId
        guestEmail: MeetingTable.guestEmail,
        guestName: MeetingTable.guestName,
        startTime: MeetingTable.startTime,
        timezone: MeetingTable.timezone,
        meetingUrl: MeetingTable.meetingUrl,
        guestNotes: MeetingTable.guestNotes,
        eventId: MeetingTable.eventId,
        locale: MeetingTable.locale,
      });

    const meetingDetails = updatedMeetings.length > 0 ? updatedMeetings[0] : null;

    if (!meetingDetails) {
      console.warn(
        `No meeting found with paymentIntentId ${paymentIntent.id} to update status to failed. Proceeding with transfer update if applicable.`,
      );
    } else {
      console.log(
        `Meeting ${meetingDetails.id} status updated to failed for paymentIntentId ${paymentIntent.id}`,
      );

      // Log Audit Event for meeting payment failure
      try {
        // const headersList = headers(); // Cannot use headers() in this context directly, not a NextApiRequest
        await logAuditEvent(
          meetingDetails.clerkUserId, // Expert's clerkId as the user associated with the event being impacted
          'MEETING_PAYMENT_FAILED',
          'meeting',
          meetingDetails.id,
          null, // No oldValues for this specific type of event, or could include previous meeting status
          {
            meetingId: meetingDetails.id,
            paymentIntentId: paymentIntent.id,
            guestEmail: meetingDetails.guestEmail,
            expertId: meetingDetails.clerkUserId,
            failureReason: lastPaymentError,
          },
          'SYSTEM_WEBHOOK', // IP Address
          'Stripe Webhook', // User Agent
        );
      } catch (auditError) {
        console.error(
          `Error logging MEETING_PAYMENT_FAILED audit event for meeting ${meetingDetails.id}:`,
          auditError,
        );
      }
    }

    // Find the payment transfer record
    const transfer = await db.query.PaymentTransferTable.findFirst({
      where: eq(PaymentTransferTable.paymentIntentId, paymentIntent.id),
    });

    if (!transfer) {
      console.error(
        'No transfer record found for failed payment:',
        paymentIntent.id,
        'This might be normal if the meeting was free or if transfer record creation failed earlier.',
      );
      // If meetingDetails exist, still try to notify guest
    } else if (
      transfer.status === PAYMENT_TRANSFER_STATUS_PENDING ||
      transfer.status === PAYMENT_TRANSFER_STATUS_READY
    ) {
      await withRetry(
        async () => {
          await db
            .update(PaymentTransferTable)
            .set({
              status: PAYMENT_TRANSFER_STATUS_FAILED,
              stripeErrorMessage: lastPaymentError, // Store the failure reason
              updated: new Date(),
            })
            .where(eq(PaymentTransferTable.id, transfer.id));
        },
        3,
        1000,
      );
      console.log(`Transfer record ${transfer.id} status updated to FAILED.`);

      // Tell the expert only when a confirmed booking is being canceled. Without
      // a meeting (an unpaid Multibanco voucher that expired, a declined card)
      // they were never told about the booking, so an email would only confuse.
      if (meetingDetails) {
        await notifyExpertOfPaymentFailure(
          transfer,
          paymentIntent.id,
          lastPaymentError,
          meetingDetails,
        );
      } else {
        console.log(
          `Payment ${paymentIntent.id} failed before any booking was confirmed; expert not emailed.`,
        );
      }
    } else if (transfer) {
      console.log(
        `Transfer record ${transfer.id} already in status ${transfer.status}, not updating to FAILED.`,
      );
    }

    // Send email notification to the guest about cancellation
    if (meetingDetails) {
      const eventInfo = await db.query.EventTable.findFirst({
        where: eq(EventTable.id, meetingDetails.eventId),
        columns: { name: true, translations: true, clerkUserId: true, durationInMinutes: true },
      });

      const expertInfo = await db.query.UserTable.findFirst({
        where: eq(UserTable.clerkUserId, meetingDetails.clerkUserId),
        columns: { firstName: true, lastName: true },
      });

      if (eventInfo && expertInfo) {
        const guestEmail = meetingDetails.guestEmail;
        const guestName = meetingDetails.guestName ?? 'Guest';
        const expertName =
          `${expertInfo.firstName ?? ''} ${expertInfo.lastName ?? ''}`.trim() || 'Our Expert';
        const meetingStartTime = meetingDetails.startTime;
        const meetingTimezone = meetingDetails.timezone || 'UTC';
        const durationMinutes = eventInfo.durationInMinutes;

        // In the client's language (stored on the meeting; older rows: the
        // checkout metadata) and timezone, service name included.
        const emailLocale =
          toBookingLocale(meetingDetails.locale) ?? extractLocaleFromPaymentIntent(paymentIntent);
        const eventName = await localizeEventName(eventInfo, emailLocale);
        const startParts = emailDateParts(meetingStartTime, meetingTimezone, emailLocale);
        const endParts = emailDateParts(
          new Date(meetingStartTime.getTime() + durationMinutes * 60000),
          meetingTimezone,
          emailLocale,
        );
        const appointmentDate = startParts.date;
        const appointmentTime = `${startParts.time} – ${endParts.time} (${meetingTimezone})`;
        const appointmentDuration = `${durationMinutes} min`;

        try {
          console.log(
            `Attempting to trigger payment failed notification via Novu to ${guestEmail}`,
          );
          const locale = emailLocale;
          const amount = (paymentIntent.amount / 100).toFixed(2);
          const currency = paymentIntent.currency?.toUpperCase() || 'EUR';

          // Trigger payment failed notification via Novu workflow
          const failedResult = await triggerWorkflow({
            workflowId: 'payment-universal',
            to: {
              subscriberId: guestEmail, // Use email as subscriber ID for guests
              email: guestEmail,
              firstName: guestName.split(' ')[0],
              lastName: guestName.split(' ').slice(1).join(' ') || undefined,
            },
            payload: {
              eventType: 'failed',
              amount: `${amount}`,
              currency,
              customerName: guestName,
              transactionId: paymentIntent.id,
              message: paymentFailedMessage(locale, paymentIntent.last_payment_error?.message),
              appointmentDetails: {
                service: eventName,
                expert: expertName,
                date: appointmentDate,
                time: appointmentTime,
                duration: appointmentDuration,
              },
              locale,
              userSegment: 'patient',
            },
            transactionId: `payment-failed-${paymentIntent.id}`,
          });

          if (failedResult) {
            console.log(
              `Payment failed notification triggered via Novu for ${guestEmail}, PI: ${paymentIntent.id}`,
            );
          } else {
            console.error(
              `Failed to trigger payment failed notification via Novu for ${guestEmail}, PI: ${paymentIntent.id}`,
            );
          }
        } catch (emailError) {
          console.error(
            `Failed to trigger payment failed notification for ${guestEmail} for PI ${paymentIntent.id}:`,
            emailError,
          );
        }
      } else {
        console.warn(
          `Could not retrieve full event/expert details for meeting ${meetingDetails.id} to send guest cancellation email. Event: ${!!eventInfo}, Expert: ${!!expertInfo}`,
        );
      }
    }
  } catch (error) {
    console.error(`Error in handlePaymentFailed for paymentIntent ${paymentIntent.id}:`, error);
  }
}

/**
 * Handle a refunded pack purchase.
 *
 * Marks the local PackPurchaseTable row as cancelled and deactivates the
 * associated Stripe promotion code so the customer can no longer redeem
 * remaining sessions after being refunded. The coupon itself is left in
 * place — Stripe doesn't allow deleting coupons that have ever been used.
 *
 * Idempotent: re-runs see the row is already in `cancelled` state and exit
 * cleanly. Promotion-code deactivation is also idempotent on Stripe's side.
 */
async function handleRefundedPackPurchase(paymentIntentId: string): Promise<boolean> {
  const pack = await db.query.PackPurchaseTable.findFirst({
    where: eq(PackPurchaseTable.stripePaymentIntentId, paymentIntentId),
  });

  if (!pack) return false;

  await cancelPackPurchaseRow(pack, `refunded (PI: ${paymentIntentId})`);
  return true;
}

/**
 * Cancels the pack issued for a checkout session whose delayed payment
 * (e.g. a Multibanco voucher) failed or expired. Packs are no longer issued
 * before payment, but codes issued that way earlier must stop working too.
 * Idempotent; returns false when no pack was issued for the session.
 */
export async function cancelPackPurchaseForUnpaidSession(sessionId: string): Promise<boolean> {
  const pack = await db.query.PackPurchaseTable.findFirst({
    where: eq(PackPurchaseTable.stripeSessionId, sessionId),
  });

  if (!pack) return false;

  await cancelPackPurchaseRow(pack, `payment failed (session: ${sessionId})`);
  return true;
}

/**
 * Marks a pack purchase cancelled and deactivates its Stripe promotion code
 * so no further sessions can be redeemed. The coupon is left in place
 * (Stripe doesn't allow deleting coupons that have ever been used).
 */
async function cancelPackPurchaseRow(
  pack: {
    id: string;
    status: string;
    redemptionsUsed: number;
    maxRedemptions: number;
    stripePromotionCodeId: string | null;
  },
  reason: string,
): Promise<void> {
  if (pack.status === 'cancelled') {
    console.log(`📦 Pack purchase ${pack.id} already cancelled — skipping.`);
    return;
  }

  // 1) Deactivate the Stripe promotion code first, so the buyer can't redeem
  //    remaining sessions. If Stripe fails, throw: the row isn't marked
  //    cancelled yet, so the webhook retry does this again.
  if (pack.stripePromotionCodeId) {
    try {
      await stripe.promotionCodes.update(pack.stripePromotionCodeId, { active: false });
      console.log(
        `🎟️ Deactivated promotion code ${pack.stripePromotionCodeId} for cancelled pack ${pack.id}.`,
      );
    } catch (promoError) {
      // A code that no longer exists can't be redeemed: nothing to retry.
      if ((promoError as { code?: string })?.code !== 'resource_missing') throw promoError;
      console.warn(`Promotion code ${pack.stripePromotionCodeId} no longer exists in Stripe.`);
    }
  } else {
    console.warn(
      `Pack purchase ${pack.id} has no stripePromotionCodeId — cannot deactivate promo code.`,
    );
  }

  // 2) Mark the local pack as cancelled (the existing enum doesn't have
  //    a 'refunded' value; 'cancelled' carries the same semantic — no
  //    further redemptions allowed — and avoids a migration here).
  await db
    .update(PackPurchaseTable)
    .set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() })
    .where(eq(PackPurchaseTable.id, pack.id));

  console.log(
    `📦 Pack purchase ${pack.id} marked cancelled: ${reason} (redemptions used: ${pack.redemptionsUsed}/${pack.maxRedemptions}).`,
  );
}

export async function handleChargeRefunded(eventCharge: Stripe.Charge) {
  console.log('Payment refunded:', eventCharge.id);

  // Deliveries can arrive out of order (two quick partial refunds, or the
  // expert's cancellation already saved): act on the charge as it is now,
  // never on an older snapshot.
  const charge = await stripe.charges.retrieve(eventCharge.id);

  // What the expert sees as refunded on the client's invoice data. Never throws.
  await recordClientRefund(charge);

  // Find the payment transfer record using the payment intent ID
  const paymentIntentId = charge.payment_intent;
  if (!paymentIntentId || typeof paymentIntentId !== 'string') {
    console.error('No payment_intent ID found on charge object:', charge.id);
    return;
  }

  // Stripe is the record of what the client got back. Throws so the webhook
  // retries rather than leave the amount unsaved.
  await syncRefundedAmounts(paymentIntentId, charge.amount_refunded);

  // charge.refunded also fires for PARTIAL refunds (e.g. a goodwill discount,
  // or an expert cancelling with part of the money back). Only a full refund
  // cancels the booking/pack and the expert's earnings.
  const isFullRefund = charge.refunded || charge.amount_refunded >= charge.amount;
  if (!isFullRefund) {
    console.log(
      `Partial refund on charge ${charge.id} (PI: ${paymentIntentId}): ` +
        `${charge.amount_refunded} of ${charge.amount} refunded; booking stays valid.`,
    );
    const partialTransfer = await db.query.PaymentTransferTable.findFirst({
      where: eq(PaymentTransferTable.paymentIntentId, paymentIntentId),
      columns: { id: true, amount: true, status: true, paymentIntentId: true },
    });
    if (partialTransfer && PRORATABLE_TRANSFER_STATUSES.has(partialTransfer.status)) {
      const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
      const { listAmount, expertAmount } = parsePaymentMetadata(paymentIntent);
      // The share before any refund: the checkout's own figure, never the
      // row's amount (an earlier refund may already have reduced it).
      const fullShare = expertAmount ?? charge.amount - (paymentIntent.application_fee_amount ?? 0);
      const destinationCharge = Boolean(charge.transfer);
      const discounted = Boolean(listAmount && paymentIntent.amount_received < listAmount);
      if (discounted && expertAmount) {
        // Eleva-funded discount: if the expert now holds more than their share
        // of what the client still paid, flag it for manual recovery.
        await reportDiscountOverpayment(stripe, {
          paymentTransferId: partialTransfer.id,
          chargeId: charge.id,
          fullShare,
        });
      }
      if (!destinationCharge) {
        await alertAdmin({
          key: `partial-refund-separate-charge:${charge.id}:${charge.amount_refunded}`,
          title: `MANUAL RECOVERY: partial refund on a separate-charge booking (payment transfer ${partialTransfer.id}); the expert's transfer was not adjusted.`,
          action: "Reverse the refunded part of the expert's transfer in Stripe.",
          details: {
            chargeId: charge.id,
            paymentIntentId,
            paymentTransferId: partialTransfer.id,
          },
        });
      } else {
        // The refund took back the same part of the expert's transfer (and of
        // Eleva's fee): the payout must only cover what is left, or it would
        // wait forever for money that is no longer in the balance.
        await recordReleasedShare(partialTransfer, {
          targetAmount: shareAfterRefunds(fullShare, charge),
          keptGrossAmount: charge.amount - charge.amount_refunded,
        });
      }
    }
    return;
  }

  try {
    // 1) Try the pack-purchase path first. If this PI corresponds to a pack,
    //    the meeting/transfer paths below will be no-ops (no row to update).
    const handledAsPack = await handleRefundedPackPurchase(paymentIntentId);

    // 2) Update Meeting status (idempotent — only updates rows still at
    //    'succeeded' so reruns don't churn updatedAt). For pack refunds
    //    this WHERE clause matches zero rows, which is the correct no-op.
    const updatedMeeting = await db
      .update(MeetingTable)
      .set({
        stripePaymentStatus: 'refunded',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(MeetingTable.stripePaymentIntentId, paymentIntentId),
          eq(MeetingTable.stripePaymentStatus, 'succeeded'),
        ),
      )
      .returning();

    if (updatedMeeting.length === 0 && !handledAsPack) {
      console.warn(
        `No meeting or pack purchase found with paymentIntentId ${paymentIntentId} to mark as refunded.`,
      );
    } else if (updatedMeeting.length > 0) {
      console.log(
        `Meeting ${updatedMeeting[0].id} status updated to refunded for paymentIntentId ${paymentIntentId}`,
      );
    }

    // Find and update the payment transfer record (idempotent guard)
    const transfer = await db.query.PaymentTransferTable.findFirst({
      where: eq(PaymentTransferTable.paymentIntentId, paymentIntentId),
    });

    if (!transfer) {
      if (!handledAsPack) {
        console.error(
          'No transfer record found for refunded payment:',
          paymentIntentId,
          'This might be normal if the meeting was free or if transfer record creation failed earlier.',
        );
      }
      return; // Pack handled (no transfer expected) or genuinely missing.
    }

    // Atomic transition: only the delivery that changes the status notifies
    // (concurrent/redelivered events can't both notify).
    const refundedNow = await db
      .update(PaymentTransferTable)
      .set({
        status: PAYMENT_TRANSFER_STATUS_REFUNDED,
        updated: new Date(),
      })
      .where(
        and(
          eq(PaymentTransferTable.id, transfer.id),
          ne(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_REFUNDED),
        ),
      )
      .returning({ id: PaymentTransferTable.id });

    if (refundedNow.length > 0) {
      console.log(`Transfer record ${transfer.id} status updated to REFUNDED.`);
      await notifyExpertOfPaymentRefund(transfer);
    } else {
      console.log(`Transfer record ${transfer.id} already REFUNDED — skipping notification.`);
    }
  } catch (error) {
    console.error(
      `Error in handleChargeRefunded for charge ${charge.id} (PI: ${paymentIntentId}):`,
      error,
    );
    // Steps are idempotent: fail the webhook so Stripe retries instead of
    // acknowledging a refund that wasn't recorded.
    throw error;
  }
}

/**
 * Handle a Stripe refund.updated event.
 *
 * Refunds aren't always synchronous: bank-account refunds can fail or be
 * canceled days after creation. When that happens, our DB optimistically
 * marked the meeting as `refunded` (via charge.refunded), but the money
 * never actually moved back to the customer. We need to reverse those local
 * state changes so the meeting is honoured again and the expert gets paid.
 *
 * For `succeeded` we no-op (charge.refunded already handled the success path).
 */
/** The refund was made by an expert cancelling, or its session/pack is cancelled. */
async function isExpertCancellation(refund: Stripe.Refund, paymentIntentId: string) {
  if (refund.metadata?.source === EXPERT_CANCELLATION_REFUND_SOURCE) return true;
  const [meeting, pack] = await Promise.all([
    db.query.MeetingTable.findFirst({
      where: and(
        eq(MeetingTable.stripePaymentIntentId, paymentIntentId),
        isNotNull(MeetingTable.cancelledAt),
      ),
      columns: { id: true },
    }),
    db.query.PackPurchaseTable.findFirst({
      where: and(
        eq(PackPurchaseTable.stripePaymentIntentId, paymentIntentId),
        isNotNull(PackPurchaseTable.cancellationReason),
      ),
      columns: { id: true },
    }),
  ]);
  return Boolean(meeting || pack);
}

export async function handleRefundUpdated(refund: Stripe.Refund) {
  const refundId = refund.id;
  const refundStatus = refund.status;
  const paymentIntentId =
    typeof refund.payment_intent === 'string'
      ? refund.payment_intent
      : (refund.payment_intent as Stripe.PaymentIntent | null)?.id;

  console.log('Refund updated:', { refundId, status: refundStatus, paymentIntentId });

  // A refund that failed or was canceled is no longer refunded. Never throws.
  await recordClientRefund(refund);

  if (!paymentIntentId) {
    console.warn(`Refund ${refundId} has no payment_intent — cannot reverse DB state.`);
    return;
  }

  // We only need to act when a refund is reversed (failed / canceled).
  // succeeded / pending / requires_action don't change our optimistic DB.
  if (refundStatus !== 'failed' && refundStatus !== 'canceled') {
    return;
  }

  console.warn(
    `🛑 Refund ${refundId} for PI ${paymentIntentId} ended in status "${refundStatus}". Reverting local refunded state.`,
  );

  try {
    await syncRefundedAmounts(paymentIntentId);

    // The expert cancelled this session or pack: it stays cancelled and its
    // share stays reversed (a failed refund returns the money to Eleva's
    // balance, not the expert's). The client still has to get their money.
    if (await isExpertCancellation(refund, paymentIntentId)) {
      await alertAdmin({
        key: `cancellation-refund-${refundStatus}:${refundId}`,
        title: `A refund for a session or pack the expert cancelled ${refundStatus}`,
        action:
          "The money is back in Eleva's Stripe balance. Contact the client and refund them again (e.g. to another card or by bank transfer). The cancellation stays as it is; don't pay the expert this share.",
        details: {
          refundId,
          paymentIntentId,
          amount: `${(refund.amount / 100).toFixed(2)} ${refund.currency}`,
          refundFailureReason: refund.failure_reason ?? undefined,
        },
      });
      return;
    }

    // 1) Restore the meeting from 'refunded' back to 'succeeded' (idempotent
    //    via the eq guard on stripePaymentStatus).
    const restoredMeetings = await db
      .update(MeetingTable)
      .set({ stripePaymentStatus: 'succeeded', updatedAt: new Date() })
      .where(
        and(
          eq(MeetingTable.stripePaymentIntentId, paymentIntentId),
          eq(MeetingTable.stripePaymentStatus, 'refunded'),
        ),
      )
      .returning({ id: MeetingTable.id });
    if (restoredMeetings.length > 0) {
      console.log(
        `↩️ Restored meeting ${restoredMeetings[0].id} to 'succeeded' after failed refund ${refundId}.`,
      );
    }

    // 2) Put the payout row back where it was before the refund. A row that
    //    was already released (it has a transfer) or paid out goes back to
    //    COMPLETED / PAID_OUT; going to PENDING would leave it stuck, since
    //    the release job skips rows that have a transfer. Only REFUNDED rows
    //    are touched.
    const refundedRows = await db.query.PaymentTransferTable.findMany({
      where: and(
        eq(PaymentTransferTable.paymentIntentId, paymentIntentId),
        eq(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_REFUNDED),
      ),
      columns: { id: true, transferId: true, payoutId: true, amount: true, currency: true },
    });
    for (const row of refundedRows) {
      const restoredStatus = row.payoutId
        ? PAYMENT_TRANSFER_STATUS_PAID_OUT
        : row.transferId
          ? PAYMENT_TRANSFER_STATUS_COMPLETED
          : PAYMENT_TRANSFER_STATUS_PENDING;
      const restored = await db
        .update(PaymentTransferTable)
        .set({ status: restoredStatus, updated: new Date() })
        .where(
          and(
            eq(PaymentTransferTable.id, row.id),
            eq(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_REFUNDED),
          ),
        )
        .returning({ id: PaymentTransferTable.id });
      if (restored.length === 0) continue;
      console.log(
        `↩️ Restored payment transfer ${row.id} to ${restoredStatus} after failed refund ${refundId}.`,
      );

      // The refund may have reversed the expert's transfer, which a failed
      // refund doesn't undo: someone has to check it and pay the expert.
      await alertAdmin({
        key: `refund-${refundStatus}:${refundId}`,
        title: `A client refund ${refundStatus}: the session is payable again`,
        action:
          "Check the payment in Stripe. If the refund reversed the expert's transfer, send the expert their share again (a new transfer); otherwise the release job pays it as usual. Contact the client about the refund.",
        details: {
          refundId,
          paymentIntentId,
          paymentTransferId: row.id,
          restoredStatus,
          expertShare: `${(row.amount / 100).toFixed(2)} ${row.currency}`,
          refundFailureReason: refund.failure_reason ?? undefined,
        },
      });
    }

    // 3) Restore pack purchase: undo the cancelled status and re-activate
    //    the Stripe promotion code so the buyer can redeem again.
    const cancelledPack = await db.query.PackPurchaseTable.findFirst({
      where: and(
        eq(PackPurchaseTable.stripePaymentIntentId, paymentIntentId),
        eq(PackPurchaseTable.status, 'cancelled'),
      ),
    });
    if (cancelledPack) {
      // Restore based on remaining redemptions
      const newStatus =
        cancelledPack.redemptionsUsed >= cancelledPack.maxRedemptions ? 'fully_redeemed' : 'active';

      await db
        .update(PackPurchaseTable)
        .set({ status: newStatus, updatedAt: new Date() })
        .where(eq(PackPurchaseTable.id, cancelledPack.id));
      console.log(
        `↩️ Restored pack purchase ${cancelledPack.id} to '${newStatus}' after failed refund ${refundId}.`,
      );

      if (cancelledPack.stripePromotionCodeId && newStatus === 'active') {
        try {
          await stripe.promotionCodes.update(cancelledPack.stripePromotionCodeId, {
            active: true,
          });
          console.log(
            `🎟️ Re-activated promotion code ${cancelledPack.stripePromotionCodeId} after failed refund.`,
          );
        } catch (promoError) {
          console.error(
            `Failed to re-activate promotion code ${cancelledPack.stripePromotionCodeId} after failed refund:`,
            promoError,
          );
        }
      }
    }
  } catch (error) {
    console.error(
      `Error in handleRefundUpdated for refund ${refundId} (PI: ${paymentIntentId}, status: ${refundStatus}):`,
      error,
    );
    // Updates are status-guarded, so a retry is safe.
    throw error;
  }
}

export async function handleDisputeCreated(dispute: Stripe.Dispute) {
  console.log('Dispute created:', dispute.id);
  const paymentIntentId = dispute.payment_intent;

  if (!paymentIntentId || typeof paymentIntentId !== 'string') {
    console.error('No payment_intent ID found on dispute object:', dispute.id);
    return;
  }

  try {
    // Note: Meeting status is typically not directly changed to 'disputed'.
    // The existing payment status ('succeeded', 'refunded') often remains.
    // A dispute is a separate process on top of the payment.
    // So, we primarily update the transfer record.

    // Find and update the payment transfer record
    const transfer = await db.query.PaymentTransferTable.findFirst({
      where: eq(PaymentTransferTable.paymentIntentId, paymentIntentId),
    });

    if (!transfer) {
      console.error('No transfer record found for disputed payment:', paymentIntentId);
      return;
    }

    // Atomic transition: never overwrite a refund, and only the delivery that
    // changes the status notifies the expert.
    const disputedNow = await db
      .update(PaymentTransferTable)
      .set({
        status: PAYMENT_TRANSFER_STATUS_DISPUTED,
        updated: new Date(),
      })
      .where(
        and(
          eq(PaymentTransferTable.id, transfer.id),
          ne(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_DISPUTED),
          ne(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_REFUNDED),
        ),
      )
      .returning({ id: PaymentTransferTable.id });

    if (disputedNow.length === 0) {
      console.log(`Transfer record ${transfer.id} already disputed or refunded — skipping.`);
      return;
    }
    console.log(`Transfer record ${transfer.id} status updated to DISPUTED.`);
    await notifyExpertOfPaymentDispute(transfer);
  } catch (error) {
    console.error(
      `Error in handleDisputeCreated for dispute ${dispute.id} (PI: ${paymentIntentId}):`,
      error,
    );
    // Idempotent (skips an already-disputed transfer): let Stripe retry.
    throw error;
  }
}

export async function handlePaymentIntentRequiresAction(paymentIntent: Stripe.PaymentIntent) {
  console.log(
    `Payment intent ${paymentIntent.id} requires action. Status: ${paymentIntent.status}`,
  );

  if (
    paymentIntent.next_action?.type === 'multibanco_display_details' &&
    ((typeof paymentIntent.payment_method === 'object' &&
      paymentIntent.payment_method?.type === 'multibanco') ||
      typeof paymentIntent.payment_method === 'string')
  ) {
    const multibancoDetails = paymentIntent.next_action.multibanco_display_details;
    const voucherExpiresAtTimestamp = multibancoDetails?.expires_at;

    if (voucherExpiresAtTimestamp && paymentIntent.metadata) {
      // Calculate expiration date from timestamp
      const voucherExpiresAt = new Date(voucherExpiresAtTimestamp * 1000);

      console.log(
        `Multibanco voucher created for ${paymentIntent.id}, expires at: ${voucherExpiresAt.toISOString()}`,
      );

      // Create slot reservation for Multibanco payments
      try {
        // Parse meeting metadata - can be nested JSON (new format) or flat fields (legacy)
        let eventId: string | undefined;
        let clerkUserId: string | undefined;
        let selectedDate: string | undefined;
        let selectedTime: string | undefined;
        let customerEmail: string | undefined;
        let customerName: string | undefined;
        let customerNotes: string | undefined;
        let expertName: string | undefined;
        let timezone: string = 'Europe/Lisbon';
        let guestName: string | undefined;

        // Check if metadata uses new nested JSON format (meeting, payment, transfer)
        if (paymentIntent.metadata.meeting) {
          try {
            const meetingData = JSON.parse(paymentIntent.metadata.meeting) as {
              id?: string;
              expert?: string;
              guest?: string;
              guestName?: string;
              guestPhone?: string;
              start?: string;
              dur?: number;
              notes?: string;
              timezone?: string;
              locale?: string;
            };

            eventId = meetingData.id;
            clerkUserId = meetingData.expert;
            customerEmail = meetingData.guest;
            guestName = meetingData.guestName;
            customerNotes = guestNotesFromMetadata(paymentIntent.metadata, meetingData.notes);
            timezone = meetingData.timezone || 'Europe/Lisbon';

            // Parse start time from ISO string
            if (meetingData.start) {
              const startDate = new Date(meetingData.start);
              selectedDate = startDate.toISOString().split('T')[0]; // YYYY-MM-DD
              selectedTime = startDate.toISOString().split('T')[1]?.split('.')[0]; // HH:mm:ss
            }

            console.log('📦 Parsed meeting metadata (nested JSON format):', {
              eventId,
              clerkUserId,
              customerEmail,
              guestName,
              selectedDate,
              selectedTime,
              timezone,
            });
          } catch (parseError) {
            console.error('Failed to parse meeting metadata JSON:', parseError);
          }
        } else {
          // Legacy flat metadata format
          eventId = paymentIntent.metadata.eventId;
          clerkUserId = paymentIntent.metadata.clerkUserId;
          selectedDate = paymentIntent.metadata.selectedDate;
          selectedTime = paymentIntent.metadata.selectedTime;
          customerEmail = paymentIntent.metadata.customerEmail;
          customerName = paymentIntent.metadata.customerName;
          expertName = paymentIntent.metadata.expertName;
          customerNotes = paymentIntent.metadata.customerNotes;
        }

        if (!eventId || !clerkUserId || !selectedDate || !selectedTime) {
          console.error('Missing required metadata for slot reservation:', {
            eventId,
            clerkUserId,
            selectedDate,
            selectedTime,
            hasMetadata: !!paymentIntent.metadata,
            metadataKeys: Object.keys(paymentIntent.metadata || {}),
          });
          return;
        }

        const startDateTime = new Date(`${selectedDate}T${selectedTime}`);

        // Get event details to calculate end time
        const event = await db.select().from(EventTable).where(eq(EventTable.id, eventId)).limit(1);

        if (event.length === 0) {
          console.error(`Event ${eventId} not found`);
          return;
        }

        const endDateTime = new Date(startDateTime);
        endDateTime.setMinutes(endDateTime.getMinutes() + event[0].durationInMinutes);

        // The client's language, kept on the hold for the reminder/expiry emails.
        const locale = extractLocaleFromPaymentIntent(paymentIntent);

        // Hold the slot until the voucher expires. The guest's checkout
        // already holds this slot (one hold per slot), so extend that hold
        // instead of inserting a second one; another guest's hold is left alone.
        const voucherHold = {
          eventId,
          clerkUserId,
          guestEmail: customerEmail || '',
          startTime: startDateTime,
          endTime: endDateTime,
          expiresAt: voucherExpiresAt,
          stripePaymentIntentId: paymentIntent.id,
          locale,
        };
        const sameGuest = sql`lower(${SlotReservationTable.guestEmail}) = lower(${customerEmail || ''})`;
        try {
          await db
            .insert(SlotReservationTable)
            .values(voucherHold)
            .onConflictDoUpdate({
              target: [SlotReservationTable.eventId, SlotReservationTable.startTime],
              set: { expiresAt: voucherExpiresAt, stripePaymentIntentId: paymentIntent.id, locale },
              setWhere: sameGuest,
            });
        } catch (holdError) {
          // 42P10: the (event, start) unique key is missing in this database;
          // extend the guest's hold, or create one, without ON CONFLICT.
          if ((holdError as { code?: string })?.code !== '42P10') throw holdError;
          const extended = await db
            .update(SlotReservationTable)
            .set({ expiresAt: voucherExpiresAt, stripePaymentIntentId: paymentIntent.id, locale })
            .where(
              and(
                eq(SlotReservationTable.eventId, eventId),
                eq(SlotReservationTable.startTime, startDateTime),
                sameGuest,
              ),
            )
            .returning({ id: SlotReservationTable.id });
          if (extended.length === 0) {
            await db.insert(SlotReservationTable).values(voucherHold);
          }
        }

        console.log(`Slot reservation created for payment intent ${paymentIntent.id}`);

        // Send Multibanco booking confirmation email
        if (customerEmail && multibancoDetails) {
          try {
            // Resolve expert name from database
            let resolvedExpertName = expertName || 'Expert';
            if (!expertName && clerkUserId) {
              const expertRecord = await db
                .select({
                  firstName: UserTable.firstName,
                  lastName: UserTable.lastName,
                })
                .from(UserTable)
                .where(eq(UserTable.clerkUserId, clerkUserId))
                .limit(1);

              if (expertRecord.length > 0 && expertRecord[0]) {
                const { firstName, lastName } = expertRecord[0];
                resolvedExpertName = [firstName, lastName].filter(Boolean).join(' ') || 'Expert';
              }
            }

            // Use parsed customer name or guest name
            const resolvedCustomerName = customerName || guestName || 'Customer';

            // Format Multibanco details
            const multibancoEntity = multibancoDetails.entity || '';
            const multibancoReference = multibancoDetails.reference || '';
            const multibancoAmount = (paymentIntent.amount / 100).toFixed(2);
            const hostedVoucherUrl = multibancoDetails.hosted_voucher_url || '';

            // The service name in the client's language.
            const serviceName = await localizeEventName(event[0], locale);

            // Dates in the client's time zone and language (date-fns-tz `format`
            // doesn't convert, which showed UTC times).
            const startParts = emailDateParts(startDateTime, timezone, locale);
            const appointmentDate = startParts.date;
            const appointmentTime = startParts.time;
            const voucherExpiresFormatted = emailDateParts(
              voucherExpiresAt,
              timezone,
              locale,
            ).dateTime;

            console.log('📧 Sending Multibanco booking email with data:', {
              customerEmail,
              resolvedCustomerName,
              resolvedExpertName,
              serviceName,
              multibancoEntity,
              multibancoReference,
              multibancoAmount,
              appointmentDate,
              appointmentTime,
              timezone,
            });

            // Trigger Novu workflow for Multibanco booking pending notification
            // This sends both email and in-app notification via the unified Novu system
            const workflowResult = await triggerWorkflow({
              workflowId: 'multibanco-booking-pending',
              to: {
                subscriberId: `guest_${customerEmail}`,
                email: customerEmail,
                firstName: resolvedCustomerName.split(' ')[0] || resolvedCustomerName,
                lastName: resolvedCustomerName.split(' ').slice(1).join(' ') || '',
              },
              payload: {
                customerName: resolvedCustomerName,
                expertName: resolvedExpertName,
                serviceName,
                appointmentDate,
                appointmentTime,
                timezone,
                duration: event[0].durationInMinutes,
                multibancoEntity,
                multibancoReference,
                multibancoAmount,
                voucherExpiresAt: voucherExpiresFormatted,
                hostedVoucherUrl,
                customerNotes: customerNotes || '',
                locale,
              },
              // Use payment intent ID as idempotency key to prevent duplicate notifications on retries
              transactionId: `multibanco-pending-${paymentIntent.id}`,
            });

            if (workflowResult) {
              console.log(`✅ Multibanco booking notification sent via Novu to ${customerEmail}`);
            } else {
              console.error(`❌ Failed to send Multibanco booking notification via Novu`);
            }
          } catch (emailError) {
            console.error('Error sending Multibanco booking confirmation email:', emailError);
          }
        }

        // Log audit event (simplified call)
        console.log('Audit event logged: slot reservation created', {
          paymentIntentId: paymentIntent.id,
          eventId,
          startTime: startDateTime.toISOString(),
          endTime: endDateTime.toISOString(),
          expiresAt: voucherExpiresAt.toISOString(),
        });
      } catch (error) {
        console.error('Error creating slot reservation:', error);
      }
    }
  }
}

// Stripe holds Multibanco funds in a settlement buffer (≈4 days) after a
// voucher's 7-day payment window closes. The slot reservation was created
// at `payment_intent.requires_action` with `expiresAt = voucherExpiresAt`,
// so the cleanup cron (lt(expiresAt, now)) would otherwise free the slot
// the moment the voucher expires — even though Stripe is still confirming
// the payment. We push the reservation expiry forward by this buffer so
// the slot stays held until Stripe resolves to `succeeded`/`payment_failed`.
const MULTIBANCO_PROCESSING_BUFFER_MS = 4 * 24 * 60 * 60 * 1000;

/**
 * Handle `payment_intent.processing` — fires after a Multibanco voucher's
 * 7-day payment window closes (transitioning the PI from `requires_action`
 * to `processing`) or for any async payment method whose funds Stripe is
 * still confirming.
 *
 * We extend the matching slot-reservation's `expiresAt` by Stripe's
 * settlement buffer so `cleanup-expired-reservations` doesn't free the
 * slot during the buffer window. The post-event Novu trigger in
 * `triggerNovuNotificationFromStripeEvent` separately delivers a
 * "your payment is processing" notification to the patient.
 */
export async function handlePaymentIntentProcessing(paymentIntent: Stripe.PaymentIntent) {
  console.log(
    `Payment intent ${paymentIntent.id} entered processing state. ` +
      `Payment method type: ${paymentIntent.payment_method_types?.join(', ') || 'unknown'}`,
  );

  try {
    const newExpiresAt = new Date(Date.now() + MULTIBANCO_PROCESSING_BUFFER_MS);
    const updated = await db
      .update(SlotReservationTable)
      .set({ expiresAt: newExpiresAt, updatedAt: new Date() })
      .where(eq(SlotReservationTable.stripePaymentIntentId, paymentIntent.id))
      .returning({ id: SlotReservationTable.id, expiresAt: SlotReservationTable.expiresAt });

    if (updated.length > 0) {
      console.log(
        `🛡️ Extended slot reservation ${updated[0].id} expiresAt to ${updated[0].expiresAt.toISOString()} ` +
          `to cover Stripe's settlement buffer for PI ${paymentIntent.id}`,
      );
    } else {
      // No matching reservation — usually a card payment (no reservation
      // was ever created since cards are sync). Safe to ignore.
      console.log(
        `No slot reservation found for PI ${paymentIntent.id} in processing state — likely a sync card payment`,
      );
    }
  } catch (dbError) {
    // Don't fail the webhook over a reservation-extension error; the cron
    // will still free the slot at the original expiresAt if extension
    // fails (degraded behavior, but webhook stays acked).
    console.error(
      `Failed to extend slot reservation for PI ${paymentIntent.id} during processing:`,
      dbError,
    );
  }
}

/**
 * Handle `payment_intent.canceled` — fires when the customer or our cron
 * job (cleanup-expired-reservations) explicitly cancels a pending PI
 * before it succeeds. Releases the slot reservation immediately so the
 * patient doesn't have to wait for the cleanup cron's next tick.
 */
export async function handlePaymentIntentCanceled(paymentIntent: Stripe.PaymentIntent) {
  console.log(
    `Payment intent ${paymentIntent.id} was canceled. Cancellation reason: ${
      paymentIntent.cancellation_reason || 'unspecified'
    }`,
  );

  try {
    const deleted = await db
      .delete(SlotReservationTable)
      .where(eq(SlotReservationTable.stripePaymentIntentId, paymentIntent.id))
      .returning({ id: SlotReservationTable.id });

    if (deleted.length > 0) {
      console.log(
        `🗑️ Released slot reservation ${deleted[0].id} for canceled PI ${paymentIntent.id}`,
      );
    } else {
      // No matching reservation — the slot was already freed (e.g., by
      // a refund flow, the cleanup cron, or because this was a card
      // payment with no reservation in the first place).
      console.log(`No slot reservation to release for canceled PI ${paymentIntent.id}`);
    }
  } catch (dbError) {
    // Same rationale as above — don't fail the webhook.
    console.error(
      `Failed to release slot reservation for canceled PI ${paymentIntent.id}:`,
      dbError,
    );
  }
}

/**
 * Handle `charge.dispute.updated` and `charge.dispute.closed` — Stripe
 * recommends listening for status changes on top of `created` so internal
 * state stays in sync as the dispute moves through `under_review` → `won`
 * /`lost`/`warning_closed`. We log status changes; transfer status
 * remains `disputed` until a follow-up business decision is made.
 */
export async function handleDisputeUpdated(dispute: Stripe.Dispute) {
  console.log(
    `Dispute ${dispute.id} status changed to "${dispute.status}". ` +
      `Reason: ${dispute.reason || 'unspecified'}, amount: ${dispute.amount}.`,
  );
  // Intentionally minimal — the full lifecycle (refund handling, payout
  // recovery) is better managed manually based on `dispute.status`.
  // One exception: a lost dispute is flagged once. Stripe debits Eleva for a
  // destination charge and doesn't take the expert's share back.
  const disputedPaymentIntentId =
    typeof dispute.payment_intent === 'string'
      ? dispute.payment_intent
      : dispute.payment_intent?.id;
  if (dispute.status === 'lost' && disputedPaymentIntentId) {
    const transfer = await db.query.PaymentTransferTable.findFirst({
      where: eq(PaymentTransferTable.paymentIntentId, disputedPaymentIntentId),
      columns: { id: true },
    });
    if (transfer) {
      // Both dispute.updated and dispute.closed arrive as 'lost': alert once.
      const firstAlert = await redisManager
        .setNx(`dispute-lost-alert:${dispute.id}`, '1', 30 * 24 * 60 * 60)
        .catch(() => true);
      if (firstAlert) {
        await alertAdmin({
          key: `dispute-lost:${dispute.id}`,
          title: `MANUAL RECOVERY: lost dispute ${dispute.id} (payment transfer ${transfer.id}); Eleva was debited and the expert's share (plus any fee refunded to them) is not taken back automatically.`,
          action:
            "Decide whether to recover the expert's share: reverse their transfer in Stripe. The daily payout keeps holding it until then.",
          details: {
            disputeId: dispute.id,
            paymentIntentId: disputedPaymentIntentId,
            paymentTransferId: transfer.id,
            amount: `${(dispute.amount / 100).toFixed(2)} ${dispute.currency}`,
          },
        });
      }
    }
  }
}
