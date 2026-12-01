import { db } from '@/drizzle/db';
import { MeetingTable } from '@/drizzle/schema';
import { DEFAULT_BOOKING_WINDOW_DAYS, DEFAULT_MINIMUM_NOTICE } from '@/lib/constants/scheduling';
import { getExpertLocale } from '@/lib/i18n/expert-locale';
import { triggerWorkflow } from '@/lib/integrations/email';
import { emailDateParts } from '@/lib/integrations/email/dates';
import { findBlockedDateConflict } from '@/lib/utils/blocked-dates';
import { toBookingLocale } from '@/lib/utils/locale';
import { logAuditEvent } from '@/lib/utils/server/audit';
import { hasTimedCalendarConflict } from '@/lib/utils/server/calendar-conflicts';
import { verifyPrivateBookingToken } from '@/lib/utils/server/private-booking-token';
import { getValidTimesFromSchedule } from '@/lib/utils/server/scheduling';
import { meetingActionSchema } from '@/schema/meetings';
import GoogleCalendarService, { createCalendarEvent } from '@/server/googleCalendar';
import { inviteEventName, localizeEventName } from '@/server/localized-content';
import { addDays, addMinutes } from 'date-fns';
import { headers } from 'next/headers';
import 'server-only';
import type { z } from 'zod';

/**
 * @fileoverview Server-only meeting creation for the Eleva Care application.
 *
 * NOT a 'use server' module on purpose: these functions trust their input
 * (e.g. Stripe payment fields) and must only be called from trusted server
 * code such as the Stripe webhook. Browsers go through the public action in
 * `server/actions/meetings.ts`, which refuses paid events and strips payment
 * fields before calling {@link createMeetingRecord}.
 */

/**
 * Runs the meeting insert; if it fails after a calendar invite was sent,
 * deletes that invite (best effort) and rethrows the original error.
 */
export async function insertMeetingOrCancelInvite<T>(
  calendarEventId: string | null,
  clerkUserId: string,
  insert: () => Promise<T>,
): Promise<T> {
  try {
    return await insert();
  } catch (insertError) {
    if (calendarEventId) {
      try {
        await GoogleCalendarService.getInstance().deleteCalendarEvent(clerkUserId, calendarEventId);
        console.warn('🧹 Removed calendar invite for a booking that could not be saved', {
          calendarEventId,
        });
      } catch (deleteError) {
        console.error('Could not remove the calendar invite of an unsaved booking:', {
          calendarEventId,
          error: deleteError instanceof Error ? deleteError.message : deleteError,
        });
      }
    }
    throw insertError;
  }
}

type SlotEvent = {
  id: string;
  clerkUserId: string;
  durationInMinutes: number;
  isActive: boolean;
};

export type SlotValidationResult =
  | { valid: true }
  | {
      valid: false;
      reason:
        | 'event_inactive'
        | 'calendar_conflict'
        | 'outside_schedule'
        | 'blocked_date'
        | 'outside_booking_window'
        /** The expert's calendar couldn't be checked (Google error); retryable. */
        | 'availability_unavailable';
    };

function isSameEmail(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

/**
 * True when a private link is valid for this exact slot (event, expert, start)
 * but locked to a different guest email, so the guest can be told why.
 */
export function isPrivateLinkForAnotherGuest(
  inviteToken: string | undefined,
  {
    eventId,
    clerkUserId,
    startTime,
    guestEmail,
  }: { eventId: string; clerkUserId: string; startTime: Date; guestEmail: string },
): boolean {
  if (!inviteToken) return false;
  const payload = verifyPrivateBookingToken(inviteToken);
  return Boolean(
    payload?.guestEmail &&
      !isSameEmail(payload.guestEmail, guestEmail) &&
      payload.eventId === eventId &&
      payload.clerkUserId === clerkUserId &&
      new Date(payload.startTime).getTime() === startTime.getTime(),
  );
}

/**
 * Whether a private booking token is valid for exactly this event, expert
 * and start time.
 */
export function isValidPrivateBookingInvite(
  inviteToken: string | undefined,
  {
    eventId,
    clerkUserId,
    startTime,
    guestEmail,
  }: { eventId: string; clerkUserId: string; startTime: Date; guestEmail: string },
  /** When the link must have been valid (default now; webhooks: checkout time). */
  { at }: { at?: Date } = {},
): boolean {
  if (!inviteToken) return false;
  const payload = verifyPrivateBookingToken(inviteToken, { at });
  if (!payload) return false;
  // A link locked to a guest's email only works for that guest.
  const emailMatches = !payload.guestEmail || isSameEmail(payload.guestEmail, guestEmail);
  // Never for a time already past (when booked; webhooks pass checkout time).
  const startsLater = startTime.getTime() > (at ?? new Date()).getTime();
  return (
    emailMatches &&
    startsLater &&
    payload.eventId === eventId &&
    payload.clerkUserId === clerkUserId &&
    new Date(payload.startTime).getTime() === startTime.getTime()
  );
}

/**
 * Server-side check that a slot can be booked (used before paid checkout and
 * before creating free bookings; never trust the browser's slot list).
 *
 * - Private booking link: only real conflicts count (the expert's calendar,
 *   which includes their other bookings); schedule rules are bypassed.
 * - Otherwise: the event must be active and the slot must be a valid time in
 *   the expert's schedule (weekly availability, minimum notice, buffers,
 *   calendar conflicts, active reservations of other guests), not on a
 *   blocked date, and within the booking window.
 */
export async function validateBookingSlot({
  event,
  startTime,
  guestEmail,
  hasValidInvite,
}: {
  event: SlotEvent;
  startTime: Date;
  guestEmail: string;
  hasValidInvite: boolean;
}): Promise<SlotValidationResult> {
  const endTime = addMinutes(startTime, event.durationInMinutes);

  if (hasValidInvite) {
    try {
      const hasConflict = await hasTimedCalendarConflict(event.clerkUserId, startTime, endTime);
      return hasConflict ? { valid: false, reason: 'calendar_conflict' } : { valid: true };
    } catch (error) {
      console.error('Could not check the expert calendar for a private link booking:', error);
      return { valid: false, reason: 'availability_unavailable' };
    }
  }

  if (!event.isActive) return { valid: false, reason: 'event_inactive' };

  const [blockedDates, settings] = await Promise.all([
    db.query.BlockedDatesTable.findMany({
      where: (fields, { eq }) => eq(fields.clerkUserId, event.clerkUserId),
      columns: { date: true, timezone: true },
    }),
    db.query.schedulingSettings.findFirst({
      where: (fields, { eq }) => eq(fields.userId, event.clerkUserId),
      columns: {
        minimumNotice: true,
        bookingWindowDays: true,
        beforeEventBuffer: true,
        afterEventBuffer: true,
      },
    }),
  ]);

  if (findBlockedDateConflict(startTime, endTime, blockedDates)) {
    return { valid: false, reason: 'blocked_date' };
  }

  // Same window the booking page offers (minimum notice + booking window),
  // with one day of slack for timezone differences.
  const minimumNotice = settings?.minimumNotice ?? DEFAULT_MINIMUM_NOTICE;
  const bookingWindowDays = settings?.bookingWindowDays ?? DEFAULT_BOOKING_WINDOW_DAYS;
  const latestStart = addDays(addMinutes(new Date(), minimumNotice), bookingWindowDays + 1);
  if (startTime > latestStart) return { valid: false, reason: 'outside_booking_window' };

  // Busy times across the buffered window (the schedule check rejects a
  // slot whose before/after buffer touches another event).
  const beforeBuffer = settings?.beforeEventBuffer ?? 15;
  const afterBuffer = settings?.afterEventBuffer ?? 15;
  let calendarEvents: Array<{ start: Date; end: Date }>;
  try {
    const calendarService = GoogleCalendarService.getInstance();
    calendarEvents = await calendarService.getCalendarEventTimes(event.clerkUserId, {
      start: addMinutes(startTime, -beforeBuffer),
      end: addMinutes(endTime, afterBuffer),
    });
  } catch (error) {
    console.error('Could not check the expert calendar for a booking:', error);
    return { valid: false, reason: 'availability_unavailable' };
  }

  const validTimes = await getValidTimesFromSchedule(
    [startTime],
    event,
    calendarEvents,
    guestEmail,
    {
      settings: settings
        ? {
            minimumNotice: settings.minimumNotice,
            beforeEventBuffer: settings.beforeEventBuffer,
            afterEventBuffer: settings.afterEventBuffer,
          }
        : null,
    },
  );
  return validTimes.length > 0 ? { valid: true } : { valid: false, reason: 'outside_schedule' };
}

/**
 * Creates a new meeting between an expert and a guest (trusted callers only).
 *
 * This function performs several validation and creation steps:
 * 1. Validates the incoming data against the meeting schema
 * 2. Checks for duplicate bookings from the same user
 * 3. Verifies the time slot is not already taken
 * 4. Validates the event exists and is active
 * 5. Verifies the time slot is valid according to the expert's schedule
 * 6. Creates a Google Calendar event
 * 7. Creates the meeting record in the database
 * 8. Logs the audit event
 *
 * @param unsafeData - The meeting data to be validated and processed
 * @returns An object containing:
 *   - error: boolean indicating if an error occurred
 *   - code?: error code if applicable
 *   - message?: error message if applicable
 *   - meeting?: the created meeting object if successful
 *
 * @example
 * const meetingData = {
 *   eventId: "event-123",
 *   clerkUserId: "user-123",
 *   guestEmail: "guest@example.com",
 *   guestName: "John Doe",
 *   startTime: new Date(),
 *   timezone: "America/New_York",
 *   stripePaymentIntentId: "pi_123",
 *   stripePaymentStatus: "succeeded",
 *   stripeAmount: 5000
 * };
 *
 * const result = await createMeetingRecord(meetingData);
 * if (result.error) {
 *   console.error("Meeting creation failed:", result.code);
 * } else {
 *   console.log("Meeting created:", result.meeting);
 * }
 *
 * @throws Will not throw errors directly, but returns error information in the result object
 */
export async function createMeetingRecord(
  unsafeData: z.infer<typeof meetingActionSchema>,
  {
    inviteValidAt,
  }: {
    /** Checkout creation time: the private link must have been valid then. */
    inviteValidAt?: Date;
  } = {},
) {
  // NOTE: BotID protection is NOT needed here because this function is called by:
  // 1. Stripe webhooks (server-to-server, would be flagged as bot)
  // 2. Internal server actions (after payment is verified)
  // BotID protection is applied at the payment intent creation level instead
  // where actual user interaction happens (create-payment-intent route)

  // Step 1: Validate the incoming data against our schema
  const { success, data } = meetingActionSchema.safeParse(unsafeData);
  if (!success) return { error: true, code: 'VALIDATION_ERROR' };

  // Private booking link: a valid token (matching this event, expert, and exact
  // slot) lets us bypass schedule/blocked-date/minimum-notice validation while
  // still honoring real double-booking and Google Calendar conflicts below.
  if (
    isPrivateLinkForAnotherGuest(data.inviteToken, {
      eventId: data.eventId,
      clerkUserId: data.clerkUserId,
      startTime: data.startTime,
      guestEmail: data.guestEmail,
    })
  ) {
    return { error: true, code: 'INVITE_EMAIL_MISMATCH' };
  }

  const hasValidInvite = isValidPrivateBookingInvite(
    data.inviteToken,
    {
      eventId: data.eventId,
      clerkUserId: data.clerkUserId,
      startTime: data.startTime,
      guestEmail: data.guestEmail,
    },
    { at: inviteValidAt },
  );

  try {
    // Step 2: Check for duplicate booking from the same user first
    const existingUserMeeting = await db.query.MeetingTable.findFirst({
      where: (fields, operators) =>
        operators.or(
          data.stripePaymentIntentId
            ? operators.eq(fields.stripePaymentIntentId, data.stripePaymentIntentId)
            : undefined,
          data.stripeSessionId
            ? operators.eq(fields.stripeSessionId, data.stripeSessionId)
            : undefined,
          operators.and(
            operators.eq(fields.eventId, data.eventId),
            operators.eq(fields.startTime, data.startTime),
            operators.eq(fields.guestEmail, data.guestEmail),
            // The guest's own failed/refunded booking is not this booking.
            operators.or(
              operators.isNull(fields.stripePaymentStatus),
              operators.notInArray(fields.stripePaymentStatus, ['failed', 'refunded']),
            ),
          ),
        ),
    });

    if (existingUserMeeting) {
      console.log('Duplicate booking from same user:', {
        meetingId: existingUserMeeting.id,
        eventId: data.eventId,
        startTime: data.startTime,
        guestEmail: data.guestEmail,
      });
      return { error: false, meeting: existingUserMeeting };
    }

    // Step 3: Check if time slot is already taken by a different user.
    // Bookings whose payment failed (e.g. an expired voucher) or was refunded
    // no longer hold the slot. Free bookings (stored as 'pending', or null on
    // legacy rows), open vouchers and paid bookings do.
    const conflictingMeeting = await db.query.MeetingTable.findFirst({
      where: (fields, operators) =>
        operators.and(
          operators.eq(fields.eventId, data.eventId),
          operators.eq(fields.startTime, data.startTime),
          operators.ne(fields.guestEmail, data.guestEmail),
          operators.or(
            operators.isNull(fields.stripePaymentStatus),
            operators.notInArray(fields.stripePaymentStatus, ['failed', 'refunded']),
          ),
        ),
    });

    if (conflictingMeeting) {
      console.error('Time slot already taken by another user:', {
        eventId: data.eventId,
        startTime: data.startTime,
        requestingUser: data.guestEmail,
        existingBooking: {
          id: conflictingMeeting.id,
          email: conflictingMeeting.guestEmail,
        },
      });
      return {
        error: true,
        code: 'SLOT_ALREADY_BOOKED',
        message:
          'This time slot has just been booked by another user. Please choose a different time.',
      };
    }

    // Step 3.5: Check for active slot reservations by other users
    const conflictingReservation = await db.query.SlotReservationTable.findFirst({
      where: (fields, operators) =>
        operators.and(
          operators.eq(fields.eventId, data.eventId),
          operators.eq(fields.startTime, data.startTime),
          operators.ne(fields.guestEmail, data.guestEmail),
          operators.gt(fields.expiresAt, new Date()), // Only active reservations
        ),
    });

    if (conflictingReservation) {
      console.error('Time slot is currently reserved by another user:', {
        eventId: data.eventId,
        startTime: data.startTime,
        requestingUser: data.guestEmail,
        existingReservation: {
          id: conflictingReservation.id,
          email: conflictingReservation.guestEmail,
          expiresAt: conflictingReservation.expiresAt,
        },
      });
      return {
        error: true,
        code: 'SLOT_TEMPORARILY_RESERVED',
        message:
          'This time slot is temporarily reserved by another user. Please choose a different time or try again later.',
      };
    }

    // Step 4: Find the associated event and verify it exists. Normally the
    // event must be active, but a valid private booking link can target an
    // inactive event the expert shared deliberately.
    const event = await db.query.EventTable.findFirst({
      where: ({ clerkUserId, isActive, id }, { eq, and }) =>
        hasValidInvite
          ? and(eq(clerkUserId, data.clerkUserId), eq(id, data.eventId))
          : and(eq(isActive, true), eq(clerkUserId, data.clerkUserId), eq(id, data.eventId)),
      with: {
        user: true, // Include user data for Novu notifications
      },
    });
    if (event == null) return { error: true, code: 'EVENT_NOT_FOUND' };

    // Step 5: Verify the requested time slot is valid according to the schedule
    const startTimeUTC = data.startTime;

    // 🔐 IMPORTANT: Skip time slot validation for already-paid bookings
    // When a webhook arrives with payment_status='succeeded', the customer has already paid
    // and we MUST honor the booking even if the schedule has changed since payment.
    // This prevents issues when webhooks are resent or delayed.
    const isAlreadyPaid = data.stripePaymentStatus === 'succeeded';
    const shouldSkipTimeValidation = isAlreadyPaid && data.stripeSessionId;

    if (!shouldSkipTimeValidation) {
      console.log('⏰ Validating time slot availability...');
      const slotCheck = await validateBookingSlot({
        event,
        startTime: startTimeUTC,
        guestEmail: data.guestEmail,
        hasValidInvite,
      });
      if (!slotCheck.valid) {
        console.error('❌ Time slot validation failed:', {
          requestedTime: startTimeUTC,
          eventId: data.eventId,
          guestEmail: data.guestEmail,
          reason: slotCheck.reason,
        });
        return {
          error: true,
          code:
            slotCheck.reason === 'availability_unavailable'
              ? 'AVAILABILITY_UNAVAILABLE'
              : 'INVALID_TIME_SLOT',
        };
      }
      console.log('✅ Time slot is valid');
    } else {
      console.log('⏭️ Skipping time slot validation (payment already succeeded):', {
        paymentStatus: data.stripePaymentStatus,
        sessionId: data.stripeSessionId,
        bookingTime: startTimeUTC,
      });
    }

    // Step 6: Calculate the end time based on event duration
    const endTimeUTC = new Date(startTimeUTC.getTime() + event.durationInMinutes * 60000);
    // The client's language, kept on the meeting for their later emails.
    const clientLocale = toBookingLocale(data.locale);

    try {
      let calendarEvent: Awaited<ReturnType<typeof createCalendarEvent>> | null = null;
      let meetingUrl: string | null = null;

      // Only create calendar events for confirmed payments or free events.
      // Deferred methods (e.g. Multibanco / processing) get calendar events
      // via createDeferredCalendarEvent in the payment_intent.succeeded handler.
      const shouldCreateCalendarEvent =
        !data.stripePaymentStatus || data.stripePaymentStatus === 'succeeded';

      console.log('📅 Calendar event creation decision:', {
        shouldCreate: shouldCreateCalendarEvent,
        paymentStatus: data.stripePaymentStatus,
        eventId: data.eventId,
        guestEmail: data.guestEmail,
      });

      if (shouldCreateCalendarEvent) {
        // Step 7: Create calendar event in Google Calendar
        try {
          console.log('🚀 Creating Google Calendar event...');
          calendarEvent = await createCalendarEvent({
            clerkUserId: data.clerkUserId,
            guestName: data.guestName,
            guestEmail: data.guestEmail,
            guestPhone: data.guestPhone,
            startTime: startTimeUTC,
            guestNotes: data.guestNotes,
            durationInMinutes: event.durationInMinutes,
            // Invite in English; the client's confirmation email in their language.
            eventName: await inviteEventName(event),
            clientEventName: await localizeEventName(event, clientLocale ?? 'en'),
            timezone: data.timezone,
            locale: clientLocale ?? 'en',
          });
          meetingUrl = calendarEvent.conferenceData?.entryPoints?.[0]?.uri ?? null;
          console.log('✅ Calendar event created successfully:', {
            paymentStatus: data.stripePaymentStatus || 'free',
            hasUrl: !!meetingUrl,
            hasConferenceData: !!calendarEvent.conferenceData,
          });
        } catch (calendarError) {
          console.error('❌ Failed to create calendar event:', {
            error: calendarError instanceof Error ? calendarError.message : calendarError,
            stack: calendarError instanceof Error ? calendarError.stack : undefined,
            eventId: data.eventId,
            clerkUserId: data.clerkUserId,
            guestEmail: data.guestEmail,
          });
          // Don't fail the meeting creation - calendar can be created later
          // Log the error but continue
        }
      } else {
        console.log(
          `⏳ Calendar event deferred for meeting with payment status: ${data.stripePaymentStatus}. Will be created when payment succeeds.`,
        );
      }

      // Step 8: Create the meeting record in the database. If it can't be
      // saved, remove the calendar invite we just sent, so a retried webhook
      // doesn't leave the guest and expert with duplicate invites.
      const [meeting] = await insertMeetingOrCancelInvite(
        calendarEvent?.id ?? null,
        data.clerkUserId,
        () =>
          db
            .insert(MeetingTable)
            .values({
              eventId: data.eventId,
              clerkUserId: data.clerkUserId,
              guestEmail: data.guestEmail,
              guestName: data.guestName,
              guestPhone: data.guestPhone,
              guestNotes: data.guestNotes,
              startTime: startTimeUTC,
              endTime: endTimeUTC,
              timezone: data.timezone,
              locale: clientLocale,
              meetingUrl: meetingUrl,
              stripePaymentIntentId: data.stripePaymentIntentId,
              stripeSessionId: data.stripeSessionId,
              stripePaymentStatus: data.stripePaymentStatus as
                | 'pending'
                | 'processing'
                | 'succeeded'
                | 'failed'
                | 'refunded',
              stripeAmount: data.stripeAmount,
              stripeApplicationFeeAmount: data.stripeApplicationFeeAmount,
            })
            .returning(),
      );

      // Step 9: Log audit event
      await logAuditEvent(
        data.clerkUserId,
        'MEETING_CREATED',
        'meeting',
        data.eventId,
        null,
        {
          ...data,
          endTime: endTimeUTC,
          meetingUrl: meetingUrl,
          calendarEventCreated: shouldCreateCalendarEvent,
        },
        (await headers()).get('x-forwarded-for') ?? 'Unknown',
        (await headers()).get('user-agent') ?? 'Unknown',
      );

      // Step 10: Notify the expert that they have a new booking — but ONLY if
      // payment has actually succeeded (or there is no payment, e.g. free events).
      //
      // For deferred-payment methods (Multibanco), `stripePaymentStatus` is 'pending'
      // here. Triggering the expert email at this point spammed experts with "New
      // Booking" notifications for unpaid bookings (production incident:
      // an expert received 7 such emails plus 7 cancellations when the
      // vouchers eventually expired). Defer the notification to
      // `createDeferredCalendarEvent` in the payment_intent.succeeded handler instead.
      const shouldNotifyExpertNow =
        !data.stripePaymentStatus || data.stripePaymentStatus === 'succeeded';

      if (shouldNotifyExpertNow) {
        await triggerExpertAppointmentConfirmation({
          meetingId: meeting.id,
          clerkUserId: data.clerkUserId,
          guestName: data.guestName,
          guestEmail: data.guestEmail,
          guestPhone: data.guestPhone,
          guestNotes: data.guestNotes,
          guestTimezone: data.timezone,
          startTime: startTimeUTC,
          meetingUrl,
          event: {
            name: event.name,
            translations: event.translations,
            durationInMinutes: event.durationInMinutes,
            user: event.user,
          },
        });
      } else {
        console.log(
          `⏳ Deferring expert notification for meeting ${meeting.id} ` +
            `(payment status: ${data.stripePaymentStatus}). ` +
            `Will be sent when payment_intent.succeeded fires.`,
        );
      }

      return { error: false, meeting };
    } catch (error) {
      console.error('❌ Error creating meeting:', {
        error: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : undefined,
        eventId: data.eventId,
        startTime: data.startTime,
        guestEmail: data.guestEmail,
        clerkUserId: data.clerkUserId,
      });
      return { error: true, code: 'CREATION_ERROR' };
    }
  } catch (error) {
    console.error('❌ Unexpected error in createMeetingRecord:', {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
      eventId: unsafeData.eventId,
      clerkUserId: unsafeData.clerkUserId,
      guestEmail: unsafeData.guestEmail,
    });
    return { error: true, code: 'UNEXPECTED_ERROR' };
  }
}

/**
 * Triggers the Novu `appointment-confirmation` workflow that emails the EXPERT
 * about a new (paid) booking. Errors are logged but never thrown — failing to
 * send a notification must not break webhook processing.
 *
 * Called from two places, mutually exclusive at runtime:
 * 1. {@link createMeetingRecord} — for card payments and free events, where the
 *    meeting row is created with `stripePaymentStatus === 'succeeded'`.
 * 2. `createDeferredCalendarEvent` in
 *    `app/api/webhooks/stripe/handlers/payment.ts` — for deferred-payment
 *    methods (Multibanco) once `payment_intent.succeeded` fires and the
 *    calendar event/`meetingUrl` is finally created.
 *
 * Language: the EXPERT's ({@link getExpertLocale}: their chosen language, else
 * their country), never the client's; the service name is localized to it.
 *
 * Idempotency: both call sites pass the same `transactionId`
 * (`expert-appointment-${meetingId}`). Novu deduplicates by `transactionId`,
 * so retries or accidental double-fires from race conditions cannot send the
 * same expert two emails for the same meeting.
 *
 * @example
 * ```ts
 * await triggerExpertAppointmentConfirmation({
 *   meetingId: 'meeting-123',
 *   clerkUserId: 'user_2tYRmKEdAbmZUJUDPvkIzzdnMvq',
 *   guestName: 'Matilde Henriques',
 *   guestPhone: '+351912345678',
 *   guestNotes: 'First session',
 *   guestTimezone: 'Europe/Lisbon',
 *   startTime: new Date('2026-04-22T13:00:00Z'),
 *   meetingUrl: 'https://meet.google.com/abc-defg-hij',
 *   event: {
 *     name: 'Physiotherapy session',
 *     durationInMinutes: 45,
 *     user: { email: 'expert@example.com', firstName: 'Patricia', lastName: 'Mota' },
 *   },
 * });
 * ```
 */
export async function triggerExpertAppointmentConfirmation(params: {
  meetingId: string;
  clerkUserId: string;
  guestName: string;
  guestEmail?: string;
  guestPhone?: string | null;
  guestNotes?: string | null;
  guestTimezone?: string;
  startTime: Date;
  meetingUrl?: string | null;
  event: {
    name: string;
    translations?: unknown;
    durationInMinutes: number;
    user?: {
      email?: string | null;
      firstName?: string | null;
      lastName?: string | null;
    } | null;
  };
}): Promise<void> {
  try {
    const expertSchedule = await db.query.ScheduleTable.findFirst({
      where: (fields, { eq: eqOp }) => eqOp(fields.clerkUserId, params.clerkUserId),
    });

    const expertTimezone = expertSchedule?.timezone || 'UTC';
    const guestTimezone = params.guestTimezone || 'UTC';

    // In the expert's timezone and language.
    const expertLocale = await getExpertLocale(params.clerkUserId);
    const eventTitle = await localizeEventName(
      { ...params.event, clerkUserId: params.clerkUserId },
      expertLocale,
    );
    const expertDate = emailDateParts(params.startTime, expertTimezone, expertLocale);
    const appointmentDateForExpert = expertDate.date;
    const appointmentTimeForExpert = expertDate.time;
    const appointmentDuration = `${params.event.durationInMinutes} min`;

    const transactionId = `expert-appointment-${params.meetingId}`;

    const novuResult = await triggerWorkflow({
      workflowId: 'appointment-confirmation',
      to: {
        subscriberId: params.clerkUserId,
        email: params.event.user?.email || undefined,
        firstName: params.event.user?.firstName || undefined,
        lastName: params.event.user?.lastName || undefined,
      },
      payload: {
        expertName:
          `${params.event.user?.firstName || ''} ${params.event.user?.lastName || ''}`.trim() ||
          'Expert',
        clientName: params.guestName,
        clientEmail: params.guestEmail || undefined,
        clientPhone: params.guestPhone || undefined,
        appointmentDate: appointmentDateForExpert,
        appointmentTime: appointmentTimeForExpert,
        timezone: expertTimezone,
        guestTimezone,
        appointmentDuration,
        eventTitle,
        meetLink: params.meetingUrl || undefined,
        notes: params.guestNotes || undefined,
        locale: expertLocale,
      },
      transactionId,
    });

    if (novuResult) {
      console.log('✅ Novu appointment confirmation sent to expert:', params.clerkUserId);
    } else {
      console.warn('⚠️ Failed to send Novu notification to expert');
    }
  } catch (novuError) {
    console.error('❌ Error sending Novu notification:', novuError);
  }
}
