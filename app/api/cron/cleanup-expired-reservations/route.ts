/**
 * Cleanup Expired Slot Reservations Cron Job
 *
 * Removes expired and duplicate slot reservations to keep the system clean.
 * Runs periodically via QStash to release appointment slots that were
 * reserved but never paid for (e.g., abandoned Multibanco payments).
 *
 * @route GET /api/cron/cleanup-expired-reservations
 *
 * ## Tasks Performed
 * - Identifies slot reservations past their expiration time
 * - Removes expired reservations from the database
 * - Detects and removes duplicate reservations (same event, time, guest)
 * - Logs detailed information about deleted reservations
 * - Reports to BetterStack heartbeat for monitoring
 *
 * ## Authentication
 * Via `isAuthorizedCronRequest` (lib/integrations/qstash/cron-auth.ts):
 * 1. API key header (x-api-key = CRON_API_KEY)
 * 2. /api/qstash forwarder's internal verification token
 * 3. QStash signature verified for this endpoint (header presence alone is rejected)
 * 4. Legacy cron secret (x-cron-secret = CRON_SECRET)
 *
 * @example Response
 * ```json
 * {
 *   "status": "OK",
 *   "deletedReservations": 3,
 *   "deletedDuplicates": 1,
 *   "timestamp": "2026-01-21T12:00:00.000Z"
 * }
 * ```
 */
import { db } from '@/drizzle/db';
import {
  EventTable,
  MeetingTable,
  ScheduleTable,
  SlotReservationTable,
  UserTable,
} from '@/drizzle/schema';
import type { ContentLocale } from '@/lib/i18n/content';
import { triggerWorkflow } from '@/lib/integrations/email';
import { emailDateParts } from '@/lib/integrations/email/dates';
import { isAuthorizedCronRequest } from '@/lib/integrations/qstash/cron-auth';
import { reportCronRun } from '@/lib/monitoring/cron-job';
import { toBookingLocale } from '@/lib/utils/locale';
import { getExpertContentOptions, localizeNamed } from '@/server/localized-content';
import { and, eq, lt, or, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Language of a hold created before `slot_reservations.locale` existed:
 * guessed from the email domain (.pt → pt, .br → br, .es → es, else en).
 */
function guessLocaleFromEmail(email: string | null | undefined): ContentLocale {
  const value = email?.toLowerCase() || '';
  if (value.endsWith('.br')) return 'br';
  if (value.endsWith('.pt')) return 'pt';
  if (value.endsWith('.es')) return 'es';
  return 'en';
}

// Route segment config
export const preferredRegion = 'auto';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  // Log all headers for debugging
  // Never log all headers: they carry the cron API key and QStash signature.
  console.log('Received request to cleanup-expired-reservations', {
    ua: request.headers.get('user-agent') || 'unknown',
    time: new Date().toISOString(),
  });

  // Auth: CRON_API_KEY, a verified QStash signature for this endpoint, or the
  // /api/qstash internal token (see lib/integrations/qstash/cron-auth.ts).
  if (!(await isAuthorizedCronRequest(request, { allowLegacyCronSecret: true }))) {
    console.error('❌ Unauthorized access attempt to cleanup-expired-reservations');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  console.log('🔓 Authentication successful for cleanup-expired-reservations');

  console.log('[CRON] Starting slot reservations cleanup (expired + duplicates)...');

  try {
    const currentTime = new Date();

    // **Step 1: Query expired reservations with full details for notifications**
    // Join with ScheduleTable to get the expert's actual timezone.
    // LEFT JOIN MeetingTable to detect reservations that already have a confirmed meeting
    // (payment succeeded but the reservation row wasn't cleaned up by the webhook).
    const expiredReservationsQuery = await db
      .select({
        reservation: SlotReservationTable,
        eventName: EventTable.name,
        eventTranslations: EventTable.translations,
        eventDuration: EventTable.durationInMinutes,
        expertClerkId: EventTable.clerkUserId,
        expertFirstName: UserTable.firstName,
        expertLastName: UserTable.lastName,
        expertEmail: UserTable.email,
        expertTimezone: ScheduleTable.timezone,
        meetingId: MeetingTable.id,
        meetingPaymentStatus: MeetingTable.stripePaymentStatus,
      })
      .from(SlotReservationTable)
      .innerJoin(EventTable, eq(EventTable.id, SlotReservationTable.eventId))
      .innerJoin(UserTable, eq(UserTable.clerkUserId, SlotReservationTable.clerkUserId))
      .leftJoin(ScheduleTable, eq(ScheduleTable.clerkUserId, SlotReservationTable.clerkUserId))
      .leftJoin(
        MeetingTable,
        or(
          // Match by payment intent ID (primary link)
          and(eq(MeetingTable.stripePaymentIntentId, SlotReservationTable.stripePaymentIntentId)),
          // Fallback: match by event + time + guest (covers null paymentIntentId edge cases)
          and(
            eq(MeetingTable.eventId, SlotReservationTable.eventId),
            eq(MeetingTable.startTime, SlotReservationTable.startTime),
            eq(MeetingTable.guestEmail, SlotReservationTable.guestEmail),
          ),
        ),
      )
      .where(lt(SlotReservationTable.expiresAt, currentTime));

    // Separate reservations into those with and without existing meetings
    const orphanedReservations = expiredReservationsQuery.filter((r) => !r.meetingId);
    const paidReservations = expiredReservationsQuery.filter((r) => r.meetingId);

    if (paidReservations.length > 0) {
      console.log(
        `[CRON] Skipping ${paidReservations.length} expired reservations that already have meetings (silently cleaning up orphaned rows):`,
        paidReservations.map((r) => ({
          reservationId: r.reservation.id,
          meetingId: r.meetingId,
          paymentStatus: r.meetingPaymentStatus,
          guestEmail: r.reservation.guestEmail,
        })),
      );
    }

    console.log(
      `[CRON] Found ${expiredReservationsQuery.length} expired reservations total, ` +
        `${orphanedReservations.length} truly orphaned (will notify), ` +
        `${paidReservations.length} with existing meetings (silent cleanup)`,
    );

    // **Step 2: Send notifications only for truly orphaned reservations (no meeting exists)**
    //
    // Only the PATIENT is notified here. Experts are intentionally not notified
    // about expired Multibanco reservations — see the comment at the bottom of
    // the loop and the JSDoc on `triggerExpertAppointmentConfirmation`.
    let notificationsSent = 0;
    let notificationsFailed = 0;
    for (const expired of orphanedReservations) {
      const { reservation, eventName, expertFirstName, expertLastName, expertTimezone } = expired;
      const expertName = [expertFirstName, expertLastName].filter(Boolean).join(' ') || 'Expert';

      // The client's language, stored on the hold; holds made before it was
      // stored fall back to a guess from the email domain.
      const locale =
        toBookingLocale(reservation.locale) ?? guessLocaleFromEmail(reservation.guestEmail);

      // Use expert's actual timezone from their schedule settings
      // Fall back to UTC if not set (UTC is safe since Vercel runs in UTC)
      const timezone = expertTimezone || 'UTC';
      const { date: appointmentDate, time: appointmentTime } = emailDateParts(
        reservation.startTime,
        timezone,
        locale,
      );

      // Extract name from email (before @) or use 'Client'
      const guestName =
        reservation.guestEmail
          .split('@')[0]
          .replace(/[._-]/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase()) || 'Client';

      // The service name in the client's language.
      let serviceName = eventName;
      try {
        serviceName = localizeNamed(
          { name: eventName, translations: expired.eventTranslations },
          locale,
          await getExpertContentOptions(reservation.clerkUserId),
        ).name;
      } catch (error) {
        console.error('[CRON] Could not localize the service name; using the original', error);
      }

      // Send notification to patient via Novu (using email as subscriber ID)
      try {
        const patientResult = await triggerWorkflow({
          workflowId: 'reservation-expired',
          to: {
            subscriberId: reservation.guestEmail, // Use email as subscriber ID for guests
            email: reservation.guestEmail,
            firstName: guestName.split(' ')[0],
            lastName: guestName.split(' ').slice(1).join(' ') || undefined,
          },
          payload: {
            expertName,
            clientName: guestName,
            serviceName,
            appointmentDate,
            appointmentTime,
            timezone,
            locale,
            recipientType: 'patient',
          },
          transactionId: `reservation-expired-patient-${reservation.id}`, // Idempotency key
        });

        // Validate result - triggerWorkflow can return null without throwing
        if (!patientResult) {
          throw new Error(
            `Workflow trigger returned null for patient notification (reservationId: ${reservation.id}, recipient: ${reservation.guestEmail})`,
          );
        }

        console.log(
          `✅ Expiration notification sent to patient via Novu: ${reservation.guestEmail}`,
        );
        notificationsSent++;
      } catch (patientError) {
        console.error(
          `❌ Failed to send expiration notification to patient ${reservation.guestEmail}:`,
          patientError,
        );
        notificationsFailed++;
      }

      // Expert is intentionally NOT notified about expired Multibanco reservations.
      //
      // With the Phase 3 expert-notification timing fix, experts are never told
      // about a booking until payment has actually succeeded. Since the voucher
      // expired without payment, the expert never knew the booking existed —
      // sending them a "Pending booking cancelled" email would be noise about
      // something they have no context for.
      //
      // Production incident: an expert account received 7 such cancellation
      // emails in one day for vouchers that expired without payment. This is the
      // fix. See docs/02-core-systems/notifications/08-email-render-contract.md.
    }

    // **Step 3: Clean up expired reservations**
    const deletedExpiredReservations = await db
      .delete(SlotReservationTable)
      .where(lt(SlotReservationTable.expiresAt, currentTime))
      .returning();

    console.log(
      `[CRON] Cleaned up ${deletedExpiredReservations.length} expired slot reservations:`,
      {
        count: deletedExpiredReservations.length,
        notificationsSent,
        currentTime: currentTime.toISOString(),
        deletedReservations: deletedExpiredReservations.map((r) => ({
          id: r.id,
          guestEmail: r.guestEmail,
          startTime: r.startTime.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
          expired: (currentTime.getTime() - r.expiresAt.getTime()) / (1000 * 60), // minutes ago
        })),
      },
    );

    // **Step 2: Clean up duplicate reservations (safety net)**
    console.log('[CRON] Checking for duplicate reservations...');

    const duplicatesQuery = sql`
      SELECT 
        event_id,
        start_time,
        guest_email,
        COUNT(*) as duplicate_count,
        ARRAY_AGG(id ORDER BY created_at DESC) as reservation_ids
      FROM slot_reservations 
      GROUP BY event_id, start_time, guest_email 
      HAVING COUNT(*) > 1
    `;

    const duplicates = await db.execute(duplicatesQuery);

    let totalDuplicatesDeleted = 0;
    const duplicateCleanupResults = [];

    if (duplicates.rows.length > 0) {
      console.log(
        `[CRON] Found ${duplicates.rows.length} groups of duplicate reservations, cleaning up...`,
      );

      for (const duplicate of duplicates.rows) {
        const reservationIds = duplicate.reservation_ids as string[];
        const [keepId, ...deleteIds] = reservationIds; // Keep the most recent

        if (deleteIds.length > 0) {
          const deleteQuery = sql`
            DELETE FROM slot_reservations 
            WHERE id = ANY(${deleteIds})
          `;

          await db.execute(deleteQuery);
          totalDuplicatesDeleted += deleteIds.length;

          duplicateCleanupResults.push({
            eventId: duplicate.event_id,
            startTime: duplicate.start_time,
            guestEmail: duplicate.guest_email,
            originalCount: duplicate.duplicate_count,
            kept: keepId,
            deleted: deleteIds,
          });

          console.log(
            `[CRON] Cleaned up ${deleteIds.length} duplicates for slot (kept: ${keepId})`,
          );
        }
      }
    } else {
      console.log('[CRON] No duplicate reservations found');
    }

    const totalCleaned = deletedExpiredReservations.length + totalDuplicatesDeleted;

    console.log(`[CRON] Cleanup completed successfully:`, {
      expiredDeleted: deletedExpiredReservations.length,
      duplicatesDeleted: totalDuplicatesDeleted,
      totalCleaned: totalCleaned,
      timestamp: currentTime.toISOString(),
    });

    await reportCronRun('cleanup-expired-reservations', {
      failed: notificationsFailed,
      total: notificationsSent + notificationsFailed,
      details: { notificationsFailed },
    });

    return NextResponse.json({
      success: true,
      expiredCleaned: deletedExpiredReservations.length,
      duplicatesCleaned: totalDuplicatesDeleted,
      totalCleaned: totalCleaned,
      notificationsSent,
      duplicateGroups: duplicates.rows.length,
      duplicateDetails: duplicateCleanupResults,
      timestamp: currentTime.toISOString(),
    });
  } catch (error) {
    console.error('[CRON] Error during slot reservations cleanup:', error);

    await reportCronRun('cleanup-expired-reservations', { error });

    return NextResponse.json(
      { error: 'Failed to cleanup reservations', details: String(error) },
      { status: 500 },
    );
  }
}

/**
 * Support for POST requests from QStash
 * This allows the endpoint to be called via QStash's HTTP POST mechanism
 */
export async function POST(request: NextRequest) {
  // Call the GET handler to process the cleanup
  return GET(request);
}
