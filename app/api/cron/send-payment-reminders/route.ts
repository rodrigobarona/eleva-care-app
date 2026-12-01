import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { EventTable, SlotReservationTable, UserTable } from '@/drizzle/schema';
import { triggerWorkflow } from '@/lib/integrations/email';
import { emailDateParts } from '@/lib/integrations/email/dates';
import { isAuthorizedCronRequest } from '@/lib/integrations/qstash/cron-auth';
import { reportCronRun } from '@/lib/monitoring/cron-job';
import { extractLocaleFromPaymentIntent, toBookingLocale } from '@/lib/utils/locale';
import { localizeEventName } from '@/server/localized-content';
import { and, eq, gt, isNotNull, isNull, lt } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import Stripe from 'stripe';

// Validate Stripe configuration before initializing client
// Fail fast if STRIPE_SECRET_KEY is missing to prevent downstream 401 errors
if (!process.env.STRIPE_SECRET_KEY) {
  console.error(
    '[Payment Reminders] ❌ STRIPE_SECRET_KEY is not configured. Cron job cannot proceed.',
  );
  throw new Error('STRIPE_SECRET_KEY environment variable is required for payment reminders');
}

// Initialize Stripe client for fetching payment intent metadata
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
  apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
});

// Rate limiting helper to avoid hitting Stripe API limits
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const STRIPE_API_DELAY_MS = 100; // 100ms between calls = max 10 requests/sec

// Add route segment config
export const preferredRegion = 'auto';
export const maxDuration = 60;

/**
 * CRON Job: Send Multibanco Payment Reminders
 *
 * This endpoint sends staged reminders to customers with pending Multibanco payments:
 * - Day 3: Gentle reminder with plenty of time remaining
 * - Day 6: Urgent reminder - final notice before expiration
 *
 * The job tracks which reminders have been sent using dedicated timestamp fields
 * to prevent duplicate emails and ensure proper reminder sequencing.
 *
 * Scheduling recommendation: Run every 6 hours to ensure timely delivery
 */
export async function GET(request: NextRequest) {
  // Never log all headers: they carry the cron API key and QStash signature.
  console.log('Received request to send-payment-reminders', {
    ua: request.headers.get('user-agent') || 'unknown',
    time: new Date().toISOString(),
  });

  // Auth: CRON_API_KEY, a verified QStash signature for this endpoint, or the
  // /api/qstash internal token (see lib/integrations/qstash/cron-auth.ts).
  if (!(await isAuthorizedCronRequest(request, { allowLegacyCronSecret: true }))) {
    console.error('❌ Unauthorized access attempt to send-payment-reminders');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  console.log('🔓 Authentication successful for send-payment-reminders');

  console.log('[CRON] Starting Multibanco payment reminders job...');

  try {
    const currentTime = new Date();

    // Define reminder stages based on days before expiration
    const reminderStages = [
      {
        type: 'gentle' as const,
        daysBeforeExpiry: 4, // Send on day 3 (4 days before 7-day expiry)
        description: 'Gentle reminder (Day 3)',
        trackingField: 'gentleReminderSentAt' as const,
      },
      {
        type: 'urgent' as const,
        daysBeforeExpiry: 1, // Send on day 6 (1 day before 7-day expiry)
        description: 'Urgent final reminder (Day 6)',
        trackingField: 'urgentReminderSentAt' as const,
      },
    ];

    let totalRemindersSent = 0;
    let totalRemindersFailed = 0;
    const reminderResults = [];

    for (const stage of reminderStages) {
      console.log(`[CRON] Processing ${stage.description}...`);

      // Calculate the time window for this reminder stage
      const reminderWindowStart = new Date(
        currentTime.getTime() + (stage.daysBeforeExpiry - 0.5) * 24 * 60 * 60 * 1000,
      );
      const reminderWindowEnd = new Date(
        currentTime.getTime() + (stage.daysBeforeExpiry + 0.5) * 24 * 60 * 60 * 1000,
      );

      // Find slot reservations that need reminders
      const reservationsNeedingReminders = await db
        .select({
          reservation: SlotReservationTable,
          event: {
            id: EventTable.id,
            name: EventTable.name,
            translations: EventTable.translations,
            clerkUserId: EventTable.clerkUserId,
            durationInMinutes: EventTable.durationInMinutes,
          },
          expert: {
            firstName: UserTable.firstName,
            lastName: UserTable.lastName,
          },
        })
        .from(SlotReservationTable)
        .leftJoin(EventTable, eq(SlotReservationTable.eventId, EventTable.id))
        .leftJoin(UserTable, eq(SlotReservationTable.clerkUserId, UserTable.clerkUserId))
        .where(
          and(
            // Reservation expires within the reminder window
            gt(SlotReservationTable.expiresAt, reminderWindowStart),
            lt(SlotReservationTable.expiresAt, reminderWindowEnd),
            // Reservation is still active (not expired)
            gt(SlotReservationTable.expiresAt, currentTime),
            // Has a Stripe payment intent (Multibanco payment)
            isNotNull(SlotReservationTable.stripePaymentIntentId),
            // Hasn't received this type of reminder yet
            stage.type === 'gentle'
              ? isNull(SlotReservationTable.gentleReminderSentAt)
              : isNull(SlotReservationTable.urgentReminderSentAt),
          ),
        );

      console.log(
        `[CRON] Found ${reservationsNeedingReminders.length} reservations for ${stage.description}`,
      );

      let stageRemindersSent = 0;

      for (const item of reservationsNeedingReminders) {
        const { reservation, event, expert } = item;

        if (!event || !expert) {
          console.warn(
            `[CRON] Skipping reservation ${reservation.id} - missing event or expert data`,
          );
          continue;
        }

        try {
          // Calculate days remaining
          const daysRemaining = Math.ceil(
            (reservation.expiresAt.getTime() - currentTime.getTime()) / (24 * 60 * 60 * 1000),
          );

          // Additional safety checks to prevent premature reminders
          const hoursSinceCreation =
            (currentTime.getTime() - reservation.createdAt.getTime()) / (1000 * 60 * 60);

          // Don't send gentle reminders too early (wait at least 48 hours after creation)
          if (stage.type === 'gentle' && hoursSinceCreation < 48) {
            console.log(
              `[CRON] Skipping gentle reminder for reservation ${reservation.id} - too recent (${hoursSinceCreation.toFixed(1)}h old)`,
            );
            continue;
          }

          // Don't send urgent reminders too early (wait at least 120 hours after creation)
          if (stage.type === 'urgent' && hoursSinceCreation < 120) {
            console.log(
              `[CRON] Skipping urgent reminder for reservation ${reservation.id} - not urgent yet (${hoursSinceCreation.toFixed(1)}h old)`,
            );
            continue;
          }

          // Fetch payment intent from Stripe to get customer name, locale, and Multibanco details
          let customerName = 'Valued Customer';
          let customerFirstName = 'Valued';
          let customerLastName = 'Customer';
          // The client's language: stored on the hold (older holds: the
          // checkout metadata, below).
          let locale: string = toBookingLocale(reservation.locale) ?? 'en';
          let customerTimeZone = 'Europe/Lisbon';
          let multibancoDetails = {
            entity: '',
            reference: '',
            amount: '0.00',
            hostedVoucherUrl: '',
          };

          if (reservation.stripePaymentIntentId) {
            try {
              // Rate limit Stripe API calls to avoid hitting rate limits
              await delay(STRIPE_API_DELAY_MS);

              const paymentIntent = await stripe.paymentIntents.retrieve(
                reservation.stripePaymentIntentId,
              );

              if (!reservation.locale) locale = extractLocaleFromPaymentIntent(paymentIntent);

              // Already paid, canceled or expired: no "please pay" reminder.
              if (paymentIntent.status !== 'requires_action') {
                console.log(
                  `[CRON] Skipping reminder for ${reservation.id}: payment is ${paymentIntent.status}`,
                );
                continue;
              }

              // The checkout stores the booking (name, time zone) as JSON in
              // `metadata.meeting`; there is no `customerName` key.
              try {
                const meeting = JSON.parse(paymentIntent.metadata?.meeting || '{}') as {
                  guestName?: string;
                  timezone?: string;
                };
                if (meeting.guestName?.trim()) customerName = meeting.guestName.trim();
                if (meeting.timezone) customerTimeZone = meeting.timezone;
              } catch {
                // Keep the defaults.
              }
              // Normalize whitespace and handle single-word names properly
              const nameParts = customerName.trim().split(/\s+/).filter(Boolean);
              customerFirstName = nameParts[0] || 'Valued';
              customerLastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';

              // Extract Multibanco details from next_action if available
              if (paymentIntent.next_action?.type === 'multibanco_display_details') {
                const mb = paymentIntent.next_action.multibanco_display_details;
                multibancoDetails = {
                  entity: mb?.entity || '',
                  reference: mb?.reference || '',
                  amount: (paymentIntent.amount / 100).toFixed(2),
                  hostedVoucherUrl: mb?.hosted_voucher_url || '',
                };
              } else {
                // Fallback amount from payment intent
                multibancoDetails.amount = (paymentIntent.amount / 100).toFixed(2);
              }
            } catch (stripeError) {
              console.warn(
                `[CRON] Could not fetch payment intent ${reservation.stripePaymentIntentId}:`,
                stripeError,
              );
              // Continue with default values
            }
          }

          // Format appointment details
          const expertName =
            `${expert.firstName || ''} ${expert.lastName || ''}`.trim() || 'Expert';
          // In the client's time zone and language (these used to be UTC, in English).
          const startParts = emailDateParts(reservation.startTime, customerTimeZone, locale);
          const appointmentDate = startParts.date;
          const appointmentTime = startParts.time;
          const voucherExpiresFormatted = emailDateParts(
            reservation.expiresAt,
            customerTimeZone,
            locale,
          ).dateTime;
          const serviceName = await localizeEventName(event, locale);

          // Trigger Novu workflow for Multibanco payment reminder
          // This sends both email and in-app notification via the unified Novu system
          const workflowResult = await triggerWorkflow({
            workflowId: 'multibanco-payment-reminder',
            to: {
              subscriberId: `guest_${reservation.guestEmail}`,
              email: reservation.guestEmail,
              firstName: customerFirstName,
              lastName: customerLastName,
            },
            payload: {
              customerName,
              expertName,
              serviceName,
              appointmentDate,
              appointmentTime,
              timezone: startParts.timeZone,
              duration: event.durationInMinutes,
              multibancoEntity: multibancoDetails.entity,
              multibancoReference: multibancoDetails.reference,
              multibancoAmount: multibancoDetails.amount,
              voucherExpiresAt: voucherExpiresFormatted,
              hostedVoucherUrl: multibancoDetails.hostedVoucherUrl,
              reminderType: stage.type,
              daysRemaining,
              locale,
            },
          });

          if (workflowResult) {
            console.log(
              `[CRON] ✅ ${stage.description} sent via Novu to ${reservation.guestEmail} for reservation ${reservation.id}`,
            );

            // Mark reminder as sent to prevent duplicates
            await db
              .update(SlotReservationTable)
              .set({
                [stage.trackingField]: currentTime,
                updatedAt: currentTime,
              })
              .where(eq(SlotReservationTable.id, reservation.id));

            stageRemindersSent++;
          } else {
            console.error(
              `[CRON] ❌ Failed to send ${stage.description} to ${reservation.guestEmail}`,
            );
            totalRemindersFailed++;
          }
        } catch (reminderError) {
          console.error(
            `[CRON] Error sending reminder for reservation ${reservation.id}:`,
            reminderError,
          );
          totalRemindersFailed++;
        }
      }

      reminderResults.push({
        stage: stage.description,
        found: reservationsNeedingReminders.length,
        sent: stageRemindersSent,
      });

      totalRemindersSent += stageRemindersSent;
    }

    console.log(`[CRON] Payment reminders job completed:`, {
      totalRemindersSent,
      stages: reminderResults,
      timestamp: currentTime.toISOString(),
    });

    await reportCronRun('send-payment-reminders', {
      failed: totalRemindersFailed,
      total: totalRemindersSent + totalRemindersFailed,
    });

    return NextResponse.json({
      success: totalRemindersFailed === 0,
      totalRemindersSent,
      totalRemindersFailed,
      stages: reminderResults,
      timestamp: currentTime.toISOString(),
    });
  } catch (error) {
    console.error('[CRON] Error during payment reminders job:', error);

    await reportCronRun('send-payment-reminders', { error });

    return NextResponse.json(
      { error: 'Failed to process payment reminders', details: String(error) },
      { status: 500 },
    );
  }
}

/**
 * Support for POST requests from QStash
 * This allows the endpoint to be called via QStash's HTTP POST mechanism
 */
export async function POST(request: NextRequest) {
  // Call the GET handler to process the payment reminders
  return GET(request);
}
