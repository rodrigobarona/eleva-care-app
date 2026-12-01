/**
 * Stripe Payout Event Handlers
 *
 * Processes payout events from Stripe Connect for expert marketplace payments.
 * Sends notifications to experts when their earnings are transferred to their bank accounts.
 *
 * @module app/api/webhooks/stripe/handlers/payout
 *
 * @remarks
 * Payouts are triggered by the `process-pending-payouts` cron job after:
 * 1. Successful payment from customer
 * 2. Transfer to expert's Connect account
 * 3. Complaint window period (7 days post-appointment)
 *
 * @see {@link app/api/cron/process-pending-payouts} - Initiates payouts
 * @see {@link app/api/webhooks/stripe-connect} - Receives payout webhooks
 */
import { db } from '@/drizzle/db';
import {
  EventTable,
  MeetingTable,
  PaymentTransferTable,
  ScheduleTable,
  UserTable,
} from '@/drizzle/schema';
import { formatEmailAmount, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import {
  PAYMENT_TRANSFER_STATUS_COMPLETED,
  PAYMENT_TRANSFER_STATUS_DISPUTED,
  PAYMENT_TRANSFER_STATUS_PAID_OUT,
  PAYMENT_TRANSFER_STATUS_REFUNDED,
} from '@/lib/constants/payment-transfers';
import { resolveExpertLocale } from '@/lib/i18n/expert-locale';
import { triggerWorkflow } from '@/lib/integrations/email';
import { emailDateParts } from '@/lib/integrations/email/dates';
import { stripe } from '@/lib/integrations/stripe';
import { getExpertContentOptions, localizeNamed } from '@/server/localized-content';
import { addDays } from 'date-fns';
import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import type { Stripe } from 'stripe';

/** Short phrases of the payout emails, in the expert's language. */
const PAYOUT_COPY: Record<
  SupportedLocale,
  {
    sessions: (count: number) => string;
    andMore: (names: string, count: number) => string;
    failed: (amount: string, reason: string) => string;
  }
> = {
  en: {
    sessions: (count) => `${count} sessions`,
    andMore: (names, count) => `${names} and ${count} more`,
    failed: (amount, reason) =>
      `Your payout of ${amount} has failed. Reason: ${reason}. Please check your bank account details and contact support if needed.`,
  },
  pt: {
    sessions: (count) => `${count} sessões`,
    andMore: (names, count) => `${names} e mais ${count}`,
    failed: (amount) =>
      `A sua transferência de ${amount} falhou. Verifique os dados da sua conta bancária e, se necessário, contacte a nossa equipa de apoio.`,
  },
  br: {
    sessions: (count) => `${count} sessões`,
    andMore: (names, count) => `${names} e mais ${count}`,
    failed: (amount) =>
      `Seu repasse de ${amount} falhou. Confira os dados da sua conta bancária e fale com o suporte se precisar.`,
  },
  es: {
    sessions: (count) => `${count} sesiones`,
    andMore: (names, count) => `${names} y ${count} más`,
    failed: (amount) =>
      `No se ha podido realizar tu transferencia de ${amount}. Revisa los datos de tu cuenta bancaria y, si lo necesitas, ponte en contacto con nuestro equipo de soporte.`,
  },
};

/**
 * Handles successful payout events from Stripe Connect.
 *
 * Sends a notification to the expert when their earnings have been
 * successfully transferred to their bank account.
 *
 * @param {Stripe.Payout} payout - The Stripe Payout object
 * @returns {Promise<void>}
 *
 * @example
 * ```typescript
 * // Called from stripe-connect webhook handler
 * case 'payout.paid':
 *   await handlePayoutPaid(payout, event.account ?? null);
 *   break;
 * ```
 *
 * @remarks
 * - Uses idempotency key `payout-{payout.id}` to prevent duplicate notifications
 * - Calculates expected arrival date from payout.arrival_date
 * - Falls back to 2-day estimate if arrival_date not provided
 * - Fetches real appointment data from database when available
 */
export async function handlePayoutPaid(payout: Stripe.Payout, connectAccountId: string | null) {
  console.log('Payout processed:', payout.id);

  // State first, outside the best-effort email block: a database error here
  // must fail the webhook so Stripe retries it.
  await recordPayoutOnSessions(payout, connectAccountId);

  try {
    // The expert is identified by the Connect account the event belongs to
    // (`event.account`). `payout.destination` is their bank account (ba_…).
    if (!connectAccountId) {
      console.error('Payout event without a Connect account:', payout.id);
      return;
    }

    const user = await db.query.UserTable.findFirst({
      where: eq(UserTable.stripeConnectAccountId, connectAccountId),
    });

    if (!user) {
      console.error('User not found for Connect account:', connectAccountId);
      return;
    }

    // First, try to find the exact meeting by stripePayoutId
    const sessions = await db
      .select({
        id: MeetingTable.id,
        guestName: MeetingTable.guestName,
        guestEmail: MeetingTable.guestEmail,
        startTime: MeetingTable.startTime,
        endTime: MeetingTable.endTime,
        eventName: EventTable.name,
        eventTranslations: EventTable.translations,
        stripeAmount: MeetingTable.stripeAmount,
      })
      .from(MeetingTable)
      .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
      .where(eq(MeetingTable.stripePayoutId, payout.id));
    // One payout can cover several sessions (one payout per expert per day).
    const meeting = sessions.length === 1 ? sessions[0] : undefined;

    // No session linked to this payout (e.g. a balance-only payout of fee
    // refunds): the email stays generic rather than naming an unrelated session.

    // In the expert's language and timezone (was always English, server time).
    const locale = resolveExpertLocale(user);
    const copy = PAYOUT_COPY[normalizeLocale(locale)];
    const schedule = await db.query.ScheduleTable.findFirst({
      where: eq(ScheduleTable.clerkUserId, user.clerkUserId),
      columns: { timezone: true },
    });
    const timeZone = schedule?.timezone;

    // Calculate expected arrival date based on payout arrival_date or estimate
    const arrivalDate = payout.arrival_date
      ? new Date(payout.arrival_date * 1000)
      : addDays(new Date(), 2); // Default 2 business days

    const expectedArrival = emailDateParts(arrivalDate, timeZone, locale).date;
    const amount = (payout.amount / 100).toFixed(2); // Convert cents to euros

    // Use real meeting data if available; unknown values stay empty so the
    // template shows its own (localized) wording or hides the row.
    const guestNames = [...new Set(sessions.map((s) => s.guestName).filter(Boolean))];
    const clientName =
      meeting?.guestName ||
      (guestNames.length > 3
        ? copy.andMore(guestNames.slice(0, 3).join(', '), guestNames.length - 3)
        : guestNames.join(', '));
    const serviceName = meeting
      ? localizeNamed(
          { name: meeting.eventName, translations: meeting.eventTranslations },
          locale,
          await getExpertContentOptions(user.clerkUserId),
        ).name
      : sessions.length > 1
        ? copy.sessions(sessions.length)
        : '';
    const startParts = meeting?.startTime
      ? emailDateParts(meeting.startTime, timeZone, locale)
      : null;
    const appointmentDate = startParts?.date ?? '';
    const appointmentTime = startParts
      ? meeting?.endTime
        ? `${startParts.time} – ${emailDateParts(meeting.endTime, timeZone, locale).time}`
        : startParts.time
      : '';

    // Use actual bank account last4 from user profile if available
    const bankLastFour = user.stripeBankAccountLast4 || '••••';

    console.log('📧 Sending payout notification with real data:', {
      expertName: `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      clientName,
      serviceName,
      appointmentDate,
      amount,
      hasMeetingData: !!meeting,
    });

    // Trigger Novu workflow for payout notification
    try {
      await triggerWorkflow({
        workflowId: 'expert-payout-notification',
        to: {
          subscriberId: user.clerkUserId,
          email: user.email || 'no-email@eleva.care',
          firstName: user.firstName || '',
          lastName: user.lastName || '',
        },
        payload: {
          expertName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Expert',
          payoutAmount: amount,
          currency: payout.currency?.toUpperCase() || 'EUR',
          appointmentDate,
          appointmentTime,
          clientName,
          serviceName,
          payoutId: payout.id,
          expectedArrivalDate: expectedArrival,
          bankLastFour,
          dashboardUrl: '/account/billing',
          supportUrl: '/support',
          locale,
        },
        transactionId: `payout-${payout.id}`, // Idempotency key
      });
      console.log('✅ Marketplace payout notification sent via Novu');
    } catch (novuError) {
      console.error('❌ Failed to trigger marketplace payout notification:', novuError);
    }
  } catch (error) {
    console.error(`Error in handlePayoutPaid for payout ${payout.id}:`, error);
  }
}

/**
 * Handles failed payout events from Stripe Connect.
 *
 * Sends a failure notification to the expert when a payout to their
 * bank account fails, including the failure reason and guidance.
 *
 * @param {Stripe.Payout} payout - The Stripe Payout object
 * @returns {Promise<void>}
 *
 * @example
 * ```typescript
 * // Called from stripe-connect webhook handler
 * case 'payout.failed':
 *   await handlePayoutFailed(payout, event.account ?? null);
 *   break;
 * ```
 *
 * @remarks
 * - Uses idempotency key `payout-failed-{payout.id}` to prevent duplicate notifications
 * - Includes failure reason from payout.failure_message
 * - Prompts expert to check bank account details
 */
export async function handlePayoutFailed(payout: Stripe.Payout, connectAccountId: string | null) {
  console.log('Payout failed:', payout.id);

  // State first (a database error must fail the webhook so Stripe retries):
  // the money went back to the expert's Stripe balance, so put the paid-out
  // sessions back in the payout queue and clear any bank date already shown.
  // Refunded/disputed sessions keep their status.
  const requeued = await db
    .update(PaymentTransferTable)
    .set({ status: PAYMENT_TRANSFER_STATUS_COMPLETED, payoutId: null, updated: new Date() })
    .where(
      and(
        eq(PaymentTransferTable.payoutId, payout.id),
        eq(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_PAID_OUT),
      ),
    )
    .returning({ id: PaymentTransferTable.id });
  await db
    .update(MeetingTable)
    .set({ stripePayoutId: null, stripePayoutPaidAt: null, updatedAt: new Date() })
    .where(eq(MeetingTable.stripePayoutId, payout.id));
  console.log(`Re-queued ${requeued.length} transfer(s) after failed payout ${payout.id}`);

  try {
    if (!connectAccountId) {
      console.error('Payout event without a Connect account:', payout.id);
      return;
    }

    const user = await db.query.UserTable.findFirst({
      where: eq(UserTable.stripeConnectAccountId, connectAccountId),
    });

    if (!user) {
      console.error('User not found for Connect account:', connectAccountId);
      return;
    }

    const amount = (payout.amount / 100).toFixed(2);
    const failureReason = payout.failure_message || 'Unknown reason';
    // In the expert's language (Stripe's reason is English: English copy only).
    const locale = resolveExpertLocale(user);
    const formattedAmount = formatEmailAmount(
      amount,
      payout.currency?.toUpperCase() || 'EUR',
      normalizeLocale(locale),
    );

    // Trigger Novu workflow for payout failure notification
    try {
      await triggerWorkflow({
        workflowId: 'marketplace-universal',
        to: {
          subscriberId: user.clerkUserId,
          email: user.email || 'no-email@eleva.care',
          firstName: user.firstName || '',
          lastName: user.lastName || '',
        },
        payload: {
          eventType: 'payout-failed',
          // Raw amount + currency: the template formats it in the expert's language.
          amount,
          currency: payout.currency?.toUpperCase() || 'EUR',
          expertName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Expert',
          accountStatus: 'action_required',
          message: PAYOUT_COPY[normalizeLocale(locale)].failed(formattedAmount, failureReason),
          locale,
        },
        transactionId: `payout-failed-${payout.id}`, // Idempotency key to prevent duplicate notifications
      });
      console.log('✅ Marketplace payout failure notification sent via Novu');
    } catch (novuError) {
      console.error('❌ Failed to trigger marketplace payout failure notification:', novuError);
    }
  } catch (error) {
    console.error(`Error in handlePayoutFailed for payout ${payout.id}:`, error);
  }
}

/**
 * Stores the payout id and bank arrival time on the meetings whose transfers
 * this payout paid out, and makes sure those transfers read as paid out.
 */
async function recordPayoutOnSessions(
  payout: Stripe.Payout,
  connectAccountId: string | null,
): Promise<void> {
  // The daily payout job lists the sessions it pays in the payout metadata.
  // If saving them failed after the payout was created, link them here —
  // only while Stripe still shows the payout as paid: a late or retried
  // payout.paid must not re-link sessions a payout.failed put back in line.
  const listedIds = (payout.metadata?.paymentTransferIds ?? '')
    .split(',')
    .map((id) => Number.parseInt(id, 10))
    .filter((id) => Number.isInteger(id) && id > 0);
  const stillPaid =
    listedIds.length > 0 && connectAccountId
      ? (await stripe.payouts.retrieve(payout.id, {}, { stripeAccount: connectAccountId }))
          .status === 'paid'
      : false;
  if (stillPaid) {
    await db
      .update(PaymentTransferTable)
      .set({ payoutId: payout.id, updated: new Date() })
      .where(
        and(inArray(PaymentTransferTable.id, listedIds), isNull(PaymentTransferTable.payoutId)),
      );
  }

  const transfers = await db
    .update(PaymentTransferTable)
    .set({ status: PAYMENT_TRANSFER_STATUS_PAID_OUT, updated: new Date() })
    .where(
      and(
        eq(PaymentTransferTable.payoutId, payout.id),
        // A refund or dispute that happened meanwhile keeps its status.
        notInArray(PaymentTransferTable.status, [
          PAYMENT_TRANSFER_STATUS_REFUNDED,
          PAYMENT_TRANSFER_STATUS_DISPUTED,
        ]),
      ),
    )
    .returning({ paymentIntentId: PaymentTransferTable.paymentIntentId });

  const paymentIntentIds = transfers.map((transfer) => transfer.paymentIntentId);
  if (paymentIntentIds.length === 0) return;

  const paidAt = payout.arrival_date ? new Date(payout.arrival_date * 1000) : new Date();
  await db
    .update(MeetingTable)
    .set({ stripePayoutId: payout.id, stripePayoutPaidAt: paidAt, updatedAt: new Date() })
    .where(inArray(MeetingTable.stripePaymentIntentId, paymentIntentIds));
}
