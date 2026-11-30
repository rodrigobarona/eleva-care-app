/**
 * 24-Hour Appointment Reminder Cron Job
 *
 * Sends reminders to both experts and patients via Novu workflows.
 * For patients without ClerkIDs, their email is used as the subscriber ID
 * (Novu auto-creates subscribers when triggered with a new subscriberId).
 *
 * Schedule: Twice daily via QStash
 */
import {
  formatDateTime,
  formatTimeUntilAppointment,
  getUpcomingAppointments,
} from '@/lib/cron/appointment-utils';
import { triggerWorkflow } from '@/lib/integrations/email';
import { SupportedLocale } from '@/lib/integrations/email/email-service';
import { reportCronRun } from '@/lib/monitoring/cron-job';
import { verifySignatureAppRouter } from '@upstash/qstash/nextjs';
import { NextResponse } from 'next/server';

/** Vercel region configuration for serverless function */
export const preferredRegion = 'auto';

/** Maximum execution time in seconds (1 minute for processing multiple appointments) */
export const maxDuration = 60;

/** Minutes from now for reminder window start (12 hours) */
const WINDOW_START_MINUTES = 12 * 60;

/** Minutes from now for reminder window end (36 hours) */
const WINDOW_END_MINUTES = 36 * 60;

/**
 * Cron job handler that sends 24-hour appointment reminders.
 *
 * Processes all confirmed appointments starting in 12-36 hours and sends:
 * - Expert reminders via Novu (in-app + email) using ClerkID as subscriberId
 * - Patient reminders via Novu (email only) using email as subscriberId
 *
 * Novu auto-creates subscribers when triggered, so patients without
 * accounts still receive email notifications and appear in Novu activity logs.
 *
 * Uses idempotency keys (transactionId) to prevent duplicate reminders on cron retries.
 *
 * @returns {Promise<NextResponse>} JSON response with reminder statistics
 *
 * @example Response
 * ```json
 * {
 *   "success": true,
 *   "totalAppointments": 5,
 *   "expertRemindersSent": 5,
 *   "expertRemindersFailed": 0,
 *   "patientRemindersSent": 5,
 *   "patientRemindersFailed": 0
 * }
 * ```
 */
async function handler() {
  console.log('🔔 Running 24-hour appointment reminder cron job...');

  try {
    const appointments = await getUpcomingAppointments(WINDOW_START_MINUTES, WINDOW_END_MINUTES);
    console.log(`Found ${appointments.length} appointments needing reminders`);

    let expertRemindersSent = 0;
    let expertRemindersFailed = 0;
    let patientRemindersSent = 0;
    let patientRemindersFailed = 0;

    for (const appointment of appointments) {
      // 1. Send reminder to expert (experts have Clerk IDs via Novu)
      try {
        const expertDateTime = formatDateTime(
          appointment.startTime,
          appointment.expertTimezone,
          appointment.expertLocale,
        );

        const expertTimeUntil = formatTimeUntilAppointment(
          appointment.startTime,
          appointment.expertLocale,
        );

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
            message: `Appointment reminder: You have an appointment with ${appointment.customerName} ${expertTimeUntil}`,
            meetingUrl: appointment.meetingUrl,
            userSegment: 'expert',
            locale: expertLocale,
          },
          transactionId: `reminder-24h-expert-${appointment.id}`, // Idempotency key
        });

        if (!expertResult) {
          throw new Error('Workflow trigger returned null');
        }

        console.log(`✅ Reminder sent to expert: ${appointment.expertClerkId}`);
        expertRemindersSent++;
      } catch (error) {
        console.error(`❌ Failed to send reminder to expert:`, {
          error: error instanceof Error ? error.message : error,
          appointmentId: appointment.id,
          expertClerkId: appointment.expertClerkId,
        });
        expertRemindersFailed++;
      }

      // 2. Send reminder to patient/guest via Novu (using email as subscriber ID)
      try {
        const patientDateTime = formatDateTime(
          appointment.startTime,
          appointment.customerTimezone,
          appointment.customerLocale,
        );

        const patientTimeUntil = formatTimeUntilAppointment(
          appointment.startTime,
          appointment.customerLocale,
        );

        // Determine locale for email template (supports pt, es, en)
        const customerLocaleLower = (appointment.customerLocale || 'en').toLowerCase();
        const locale: SupportedLocale = customerLocaleLower.startsWith('pt')
          ? 'pt'
          : customerLocaleLower.startsWith('es')
            ? 'es'
            : 'en';

        // Trigger patient reminder via Novu workflow (uses email as subscriber ID)
        const patientResult = await triggerWorkflow({
          workflowId: 'appointment-universal',
          to: {
            subscriberId: appointment.guestEmail, // Use email as subscriber ID for guests
            email: appointment.guestEmail,
            firstName: appointment.customerName.split(' ')[0],
            lastName: appointment.customerName.split(' ').slice(1).join(' ') || undefined,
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
            timeUntilAppointment: patientTimeUntil,
            locale,
            userSegment: 'patient',
          },
          transactionId: `reminder-24h-patient-${appointment.id}`, // Idempotency key
        });

        if (!patientResult) {
          throw new Error('Workflow trigger returned null');
        }

        console.log(`✅ Reminder sent to patient via Novu: ${appointment.guestEmail}`);
        patientRemindersSent++;
      } catch (error) {
        console.error(`❌ Failed to send reminder to patient:`, {
          appointmentId: appointment.id,
          guestEmail: appointment.guestEmail,
          error: error instanceof Error ? error.message : error,
        });
        patientRemindersFailed++;
      }
    }

    console.log('🎉 24-hour appointment reminder cron job completed', {
      totalAppointments: appointments.length,
      expertRemindersSent,
      expertRemindersFailed,
      patientRemindersSent,
      patientRemindersFailed,
    });

    const failed = expertRemindersFailed + patientRemindersFailed;
    await reportCronRun('appointment-reminders', {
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
    console.error('❌ Error in 24-hour appointment reminder cron job:', error);
    await reportCronRun('appointment-reminders', { error });
    return NextResponse.json({ error: 'Failed to process reminders' }, { status: 500 });
  }
}

export const POST = verifySignatureAppRouter(handler);
