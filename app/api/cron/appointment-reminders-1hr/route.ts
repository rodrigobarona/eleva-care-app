/**
 * 1-Hour Urgent Appointment Reminder Cron Job
 *
 * Sends urgent reminders to both experts and patients via Novu workflows.
 * For patients without ClerkIDs, their email is used as the subscriber ID
 * (Novu auto-creates subscribers when triggered with a new subscriberId).
 *
 * Schedule: Twice daily via QStash
 */
import { formatDateTime, getUpcomingAppointments } from '@/lib/cron/appointment-utils';
import { triggerWorkflow } from '@/lib/integrations/email';
import { SupportedLocale } from '@/lib/integrations/email/email-service';
import { reportCronRun } from '@/lib/monitoring/cron-job';
import { verifySignatureAppRouter } from '@upstash/qstash/nextjs';
import { NextResponse } from 'next/server';

/** Vercel region configuration for serverless function */
export const preferredRegion = 'auto';

/** Maximum execution time in seconds (1 minute for processing appointments) */
export const maxDuration = 60;

/** Minutes from now for urgent reminder window start (15 minutes) */
const WINDOW_START_MINUTES = 15;

/** Minutes from now for urgent reminder window end (12 hours) */
const WINDOW_END_MINUTES = 12 * 60;

/**
 * How long until the session, e.g. "in 45 minutes" or "in 3 hours". This run
 * covers sessions 15 minutes to 12 hours away, so the old fixed "in 1 hour"
 * was usually wrong.
 */
function timeUntil(start: Date, now = new Date()) {
  const minutes = Math.max(1, Math.round((start.getTime() - now.getTime()) / 60_000));
  if (minutes < 60) return `in ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? 'in 1 hour' : `in ${hours} hours`;
}

/**
 * Cron job handler that sends 1-hour urgent appointment reminders.
 *
 * Processes all confirmed appointments starting in 15 minutes to 12 hours and sends:
 * - Expert urgent reminders via Novu (in-app + email) using ClerkID as subscriberId
 * - Patient urgent reminders via Novu (email only) using email as subscriberId
 *
 * Novu auto-creates subscribers when triggered, so patients without
 * accounts still receive email notifications and appear in Novu activity logs.
 *
 * Uses idempotency keys (transactionId) to prevent duplicate reminders on cron retries.
 * Runs twice daily to cover same-half-day appointments within the widened window.
 *
 * @returns {Promise<NextResponse>} JSON response with reminder statistics
 *
 * @example Response
 * ```json
 * {
 *   "success": true,
 *   "totalAppointments": 2,
 *   "expertRemindersSent": 2,
 *   "expertRemindersFailed": 0,
 *   "patientRemindersSent": 2,
 *   "patientRemindersFailed": 0
 * }
 * ```
 */
async function handler() {
  console.log('⚡ Running 1-hour urgent appointment reminder cron job...');

  try {
    const appointments = await getUpcomingAppointments(WINDOW_START_MINUTES, WINDOW_END_MINUTES);
    console.log(`Found ${appointments.length} appointments needing urgent reminders`);

    let expertRemindersSent = 0;
    let expertRemindersFailed = 0;
    let patientRemindersSent = 0;
    let patientRemindersFailed = 0;

    for (const appointment of appointments) {
      // 1. Send urgent reminder to expert (experts have Clerk IDs via Novu)
      try {
        const expertDateTime = formatDateTime(
          appointment.startTime,
          appointment.expertTimezone,
          appointment.expertLocale,
        );

        // Determine locale for expert email template (supports pt, es, en)
        const expertLocaleLower = (appointment.expertLocale || 'en').toLowerCase();
        const expertLocale: SupportedLocale = expertLocaleLower.startsWith('pt')
          ? 'pt'
          : expertLocaleLower.startsWith('es')
            ? 'es'
            : 'en';

        const expertResult = await triggerWorkflow({
          workflowId: 'appointment-universal',
          to: {
            subscriberId: appointment.expertClerkId,
          },
          payload: {
            eventType: 'reminder',
            expertName: appointment.expertName,
            customerName: appointment.customerName,
            serviceName: appointment.appointmentType,
            appointmentDate: expertDateTime.datePart,
            appointmentTime: expertDateTime.timePart,
            timezone: appointment.expertTimezone,
            timeUntilAppointment: timeUntil(appointment.startTime),
            message: `Reminder: your appointment with ${appointment.customerName} starts ${timeUntil(appointment.startTime)}.`,
            meetingUrl: appointment.meetingUrl,
            userSegment: 'expert',
            locale: expertLocale,
          },
          transactionId: `reminder-1hr-expert-${appointment.id}`, // Idempotency key
        });

        if (!expertResult) {
          throw new Error('Workflow trigger returned null');
        }

        console.log(`⚡ URGENT reminder sent to expert: ${appointment.expertClerkId}`);
        expertRemindersSent++;
      } catch (error) {
        console.error(`❌ Failed to send urgent reminder to expert:`, {
          error: error instanceof Error ? error.message : error,
          appointmentId: appointment.id,
          expertClerkId: appointment.expertClerkId,
        });
        expertRemindersFailed++;
      }

      // 2. Send urgent reminder to patient/guest via Novu (using email as subscriber ID)
      try {
        const patientDateTime = formatDateTime(
          appointment.startTime,
          appointment.customerTimezone,
          appointment.customerLocale,
        );

        // Determine locale for email template (supports pt, es, en)
        const customerLocaleLower = (appointment.customerLocale || 'en').toLowerCase();
        const locale: SupportedLocale = customerLocaleLower.startsWith('pt')
          ? 'pt'
          : customerLocaleLower.startsWith('es')
            ? 'es'
            : 'en';

        // Safely extract firstName and lastName from customerName
        // Handle empty, whitespace-only, or missing names
        const trimmedCustomerName = (appointment.customerName || '').trim();
        const nameParts = trimmedCustomerName ? trimmedCustomerName.split(' ') : [];
        const firstName = nameParts[0] || undefined;
        const lastName = nameParts.slice(1).join(' ') || undefined;

        // Trigger patient urgent reminder via Novu workflow (uses email as subscriber ID)
        const patientResult = await triggerWorkflow({
          workflowId: 'appointment-universal',
          to: {
            subscriberId: appointment.guestEmail, // Use email as subscriber ID for guests
            email: appointment.guestEmail,
            firstName,
            lastName,
          },
          payload: {
            eventType: 'reminder',
            expertName: appointment.expertName,
            customerName: appointment.customerName,
            serviceName: appointment.appointmentType,
            appointmentDate: patientDateTime.datePart,
            appointmentTime: patientDateTime.timePart,
            timezone: appointment.customerTimezone,
            appointmentDuration: `${appointment.durationMinutes} minutes`,
            meetingUrl: appointment.meetingUrl,
            timeUntilAppointment: timeUntil(appointment.startTime),
            message: `Reminder: your appointment with ${appointment.expertName} starts ${timeUntil(appointment.startTime)}.`,
            locale,
            userSegment: 'patient',
            templateVariant: 'urgent',
          },
          transactionId: `reminder-1hr-patient-${appointment.id}`, // Idempotency key
        });

        if (!patientResult) {
          throw new Error('Workflow trigger returned null');
        }

        console.log(`⚡ URGENT reminder sent to patient via Novu: ${appointment.guestEmail}`);
        patientRemindersSent++;
      } catch (error) {
        console.error(`❌ Failed to send urgent reminder to patient:`, {
          appointmentId: appointment.id,
          guestEmail: appointment.guestEmail,
          error: error instanceof Error ? error.message : error,
        });
        patientRemindersFailed++;
      }
    }

    console.log('🎉 1-hour urgent appointment reminder cron job completed', {
      totalAppointments: appointments.length,
      expertRemindersSent,
      expertRemindersFailed,
      patientRemindersSent,
      patientRemindersFailed,
    });

    const failed = expertRemindersFailed + patientRemindersFailed;
    await reportCronRun('appointment-reminders-1hr', {
      failed,
      total: appointments.length * 2,
      details: { expertRemindersFailed, patientRemindersFailed },
    });

    return NextResponse.json({
      success: failed === 0,
      totalAppointments: appointments.length,
      expertRemindersSent,
      expertRemindersFailed,
      patientRemindersSent,
      patientRemindersFailed,
    });
  } catch (error) {
    console.error('❌ Error in 1-hour urgent appointment reminder cron job:', error);
    await reportCronRun('appointment-reminders-1hr', { error });
    return NextResponse.json({ error: 'Failed to process urgent reminders' }, { status: 500 });
  }
}

export const POST = verifySignatureAppRouter(handler);
