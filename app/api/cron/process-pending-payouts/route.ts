import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import {
  EventTable,
  MeetingTable,
  PackPurchaseTable,
  PaymentTransferTable,
  UserTable,
} from '@/drizzle/schema';
import {
  PAYMENT_TRANSFER_STATUS_APPROVED,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
  PAYMENT_TRANSFER_STATUS_DISPUTED,
  PAYMENT_TRANSFER_STATUS_PAID_OUT,
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUS_READY,
  PAYMENT_TRANSFER_STATUS_REFUNDED,
} from '@/lib/constants/payment-transfers';
import { isAuthorizedCronRequest } from '@/lib/integrations/qstash/cron-auth';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import { reportCronRun } from '@/lib/monitoring/cron-job';
import { createPayoutCompletedNotification } from '@/lib/notifications/payment';
import {
  balanceShortfall,
  type DailyPayoutPlan,
  isReadyForPayout,
  PACK_HELD_STATUS,
  packHoldEndsAt,
  type PayoutRow,
  planDailyPayout,
  sessionWindowEndsAt,
} from '@/lib/payments/daily-payout';
import { PAYOUT_COMPLAINT_WINDOW_HOURS } from '@/lib/payments/payout-timeline';
import { redisManager } from '@/lib/redis/manager';
import { meetingHoldsSlot } from '@/lib/utils/server/meeting-slot';
import { and, eq, inArray, isNotNull, isNull, min, ne } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import Stripe from 'stripe';

/**
 * Daily expert payouts (QStash, 06:00 UTC): at most ONE bank payout per
 * expert per run, covering whole sessions whose money is fully available,
 * plus any other available balance worth sending. See
 * lib/payments/daily-payout.ts for the rules.
 *
 * Replaces the old per-session payouts (several a day, sometimes for part
 * of a session) and the separate "legal compliance" sweep of the balance,
 * which experts couldn't match to their sessions.
 */

export const preferredRegion = 'auto';
export const maxDuration = 300;

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
  apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
});

/** Non-session money below this waits until there is more (cents). */
const MINIMUM_EXTRA_PAYOUT = 1000;
/** A ready session still waiting after this long needs an admin. */
const WAITING_ALERT_MS = 3 * 24 * 60 * 60 * 1000;
/** Stripe lookups in flight per expert. */
const LOOKUP_CONCURRENCY = 5;
/** Longer than one expert's payout takes; stops two runs paying twice. */
const PAYOUT_LOCK_SECONDS = 600;

type ExpertForPayout = {
  clerkUserId: string;
  stripeConnectAccountId: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string;
};

type ExpertPayoutResult =
  | {
      status: 'paid';
      connectAccountId: string;
      payoutId: string;
      amount: number;
      currency: string;
      sessions: number;
      extraAmount: number;
    }
  | { status: 'skipped'; connectAccountId: string; reason: string }
  | { status: 'failed'; connectAccountId: string; error: string };

export async function GET(request: Request) {
  // Never log all headers: they carry the cron API key and QStash signature.
  console.log('Received request to process-pending-payouts', {
    ua: request.headers.get('user-agent') || 'unknown',
    time: new Date().toISOString(),
  });

  // Auth: CRON_API_KEY, a verified QStash signature for this endpoint, or the
  // /api/qstash internal token (see lib/integrations/qstash/cron-auth.ts).
  if (!(await isAuthorizedCronRequest(request))) {
    console.error('❌ Unauthorized access attempt to process-pending-payouts');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const now = new Date();

  try {
    const experts = await db.query.UserTable.findMany({
      where: isNotNull(UserTable.stripeConnectAccountId),
      columns: {
        clerkUserId: true,
        stripeConnectAccountId: true,
        firstName: true,
        lastName: true,
        email: true,
      },
    });

    // One expert at a time: a handful of experts, and it keeps Stripe calls
    // for one account from racing each other.
    const results: ExpertPayoutResult[] = [];
    for (const expert of experts) {
      if (!expert.stripeConnectAccountId) continue;
      results.push(await payOutExpert(expert, expert.stripeConnectAccountId, now));
    }

    const paid = results.filter((r) => r.status === 'paid');
    const failed = results.filter((r) => r.status === 'failed');
    const summary = {
      experts: results.length,
      payouts: paid.length,
      failed: failed.length,
      skipped: results.length - paid.length - failed.length,
      totalAmountPaidOut: paid.reduce((sum, r) => sum + r.amount, 0),
      details: results,
    };
    console.log('📊 Daily payout summary:', summary);
    if (failed.length > 0) console.error('❌ Failed payouts:', failed);

    // Red heartbeat when payouts failed or couldn't run (e.g. Redis down for
    // the lock), so stopped payouts don't go unnoticed.
    const lockUnavailable = results.some(
      (r) => r.status === 'skipped' && r.reason === 'lock unavailable',
    );
    await reportCronRun('process-pending-payouts', {
      failed: failed.length,
      total: results.length,
      problem: lockUnavailable ? 'payout lock unavailable (Redis)' : undefined,
      details: failed.length
        ? {
            failed: failed.map((r) => `${r.connectAccountId}: ${r.status === 'failed' && r.error}`),
          }
        : undefined,
    });

    return NextResponse.json({
      success: failed.length === 0 && !lockUnavailable,
      summary,
      timestamp: now.toISOString(),
    });
  } catch (error) {
    console.error('❌ Error in daily payout processing:', error);
    await reportCronRun('process-pending-payouts', { error });
    return NextResponse.json(
      {
        success: false,
        error: 'Daily payout processing failed',
        details: (error as Error).message,
        timestamp: now.toISOString(),
      },
      { status: 500 },
    );
  }
}

/**
 * Support for POST requests from QStash
 */
export async function POST(request: Request) {
  return GET(request);
}

async function payOutExpert(
  expert: ExpertForPayout,
  connectAccountId: string,
  now: Date,
): Promise<ExpertPayoutResult> {
  let claimed: boolean;
  try {
    claimed = await redisManager.setNxStrict(
      `daily-payout-lock:${connectAccountId}`,
      now.toISOString(),
      PAYOUT_LOCK_SECONDS,
    );
  } catch (error) {
    // Paying without the lock risks two payouts: wait for the next run.
    console.error(`🚨 Payout lock unavailable for ${connectAccountId}; skipping this run:`, error);
    return { status: 'skipped', connectAccountId, reason: 'lock unavailable' };
  }
  if (!claimed) return { status: 'skipped', connectAccountId, reason: 'already running' };

  try {
    const account = await stripe.accounts.retrieve(connectAccountId);
    // Stripe disables payouts e.g. after a payout to a closed bank account.
    if (account.payouts_enabled === false) {
      return { status: 'skipped', connectAccountId, reason: 'payouts disabled' };
    }
    if (account.settings?.payouts?.schedule?.interval !== 'manual') {
      return { status: 'skipped', connectAccountId, reason: 'automatic payouts' };
    }

    // At most one daily payout per expert per (UTC) day, even if the job is
    // retried after a timeout: Stripe is the record of what was sent.
    const dayStart = Math.floor(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000,
    );
    const todaysPayouts = await stripe.payouts.list(
      { created: { gte: dayStart }, limit: 20 },
      { stripeAccount: connectAccountId },
    );
    if (
      todaysPayouts.data.some(
        (p) =>
          p.metadata?.source === 'daily_payout' && p.status !== 'failed' && p.status !== 'canceled',
      )
    ) {
      return { status: 'skipped', connectAccountId, reason: 'already paid today' };
    }

    const balance = await stripe.balance.retrieve({}, { stripeAccount: connectAccountId });
    if (!balance.available.some((item) => item.amount > 0)) {
      return { status: 'skipped', connectAccountId, reason: 'nothing available' };
    }

    // Every lookup must succeed: never pay out without knowing what to hold.
    const rows = [
      ...(await getUnpaidRows(expert.clerkUserId, connectAccountId)),
      ...(await getHeldPackRows(expert.clerkUserId, connectAccountId, now)),
    ];

    const toRecover = rows.filter(
      (row) =>
        row.status === PAYMENT_TRANSFER_STATUS_REFUNDED &&
        row.fundsAvailable &&
        Math.min(row.amount, row.heldAmount ?? row.amount) > 0,
    );
    if (toRecover.length > 0) {
      await alertAdmin({
        key: `payout-held-money:${connectAccountId}`,
        title: `Money from refunded sessions is still in an expert's Stripe balance`,
        action:
          "It is held back from the expert's payouts. Eleva refunded the client from its own balance: reverse the transfer in Stripe to recover it.",
        details: {
          connectAccountId,
          expert: expert.clerkUserId,
          rows: toRecover
            .map(
              (row) =>
                `#${row.id} ${row.status} ${(Math.min(row.amount, row.heldAmount ?? row.amount) / 100).toFixed(2)} ${row.currency}`,
            )
            .join(', '),
        },
      });
    }
    const plan = planDailyPayout({
      available: balance.available.map(({ currency, amount }) => ({ currency, amount })),
      rows,
      now: now.getTime(),
      minimumExtra: MINIMUM_EXTRA_PAYOUT,
    });

    // Ready sessions this run doesn't pay: their money isn't (fully) in the
    // balance. Also when nothing at all is payable (no plan), which used to
    // be silent.
    const paidNow = new Set(plan?.rowIds ?? []);
    const waiting = rows.filter(
      (row) => isReadyForPayout(row, now.getTime()) && !paidNow.has(row.id),
    );
    if (waiting.length > 0) {
      console.warn(
        `⏳ ${connectAccountId}: sessions ${waiting.map((row) => row.id).join(', ')} are ready but their money isn't fully in the balance; they wait for the next run`,
      );
      const stuck = waiting.filter((row) => now.getTime() - row.windowEndsAt > WAITING_ALERT_MS);
      if (stuck.length > 0) {
        const shortfall = balanceShortfall({
          available: balance.available.map(({ currency, amount }) => ({ currency, amount })),
          rows,
          now: now.getTime(),
        });
        await alertAdmin({
          key: `payout-waiting:${connectAccountId}`,
          title: `Sessions waiting over 3 days for their money in the expert's Stripe balance`,
          action:
            shortfall.length > 0
              ? "The expert's balance is short of what it should hold (money paid out early, or a refund whose transfer wasn't reversed). Waiting won't fix it: top up the balance from Eleva's Stripe balance with a transfer, or recover the money."
              : "Check the expert's Connect balance in Stripe: the money for these sessions is missing from it.",
          details: {
            connectAccountId,
            expert: expert.clerkUserId,
            paymentTransferIds: stuck.map((row) => row.id).join(', '),
            ...(shortfall.length > 0 && {
              shortBy: shortfall
                .map(({ currency, amount }) => `${(amount / 100).toFixed(2)} ${currency}`)
                .join(', '),
            }),
          },
        });
      }
    }
    if (!plan) return { status: 'skipped', connectAccountId, reason: 'nothing payable' };

    const payout = await stripe.payouts.create(
      {
        amount: plan.total,
        currency: plan.currency,
        description:
          plan.rowIds.length > 0
            ? `Eleva Care: ${plan.rowIds.length} session${plan.rowIds.length === 1 ? '' : 's'}`
            : 'Eleva Care: balance',
        metadata: {
          source: 'daily_payout',
          expertClerkUserId: expert.clerkUserId,
          paymentTransferIds: plan.rowIds.join(','),
          sessionsAmount: String(plan.sessionsAmount),
          extraAmount: String(plan.extraAmount),
        },
      },
      {
        stripeAccount: connectAccountId,
        // A rerun of the same plan (e.g. after a crash before the rows were
        // saved) returns the same payout instead of creating a second one.
        idempotencyKey: payoutIdempotencyKey(connectAccountId, now, plan),
      },
    );

    if (plan.rowIds.length > 0) {
      await db
        .update(PaymentTransferTable)
        .set({ payoutId: payout.id, status: PAYMENT_TRANSFER_STATUS_PAID_OUT, updated: new Date() })
        .where(
          and(
            inArray(PaymentTransferTable.id, plan.rowIds),
            isNull(PaymentTransferTable.payoutId),
            // A refund or dispute that landed meanwhile keeps its status.
            eq(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_COMPLETED),
          ),
        );
    }

    console.log(
      `✅ Payout ${payout.id}: ${plan.total / 100} ${plan.currency.toUpperCase()} to ${connectAccountId} (${plan.rowIds.length} sessions + ${plan.extraAmount / 100} other)`,
    );
    await notifyExpert(expert, payout.id, plan);

    return {
      status: 'paid',
      connectAccountId,
      payoutId: payout.id,
      amount: plan.total,
      currency: plan.currency,
      sessions: plan.rowIds.length,
      extraAmount: plan.extraAmount,
    };
  } catch (error) {
    console.error(`Error paying out ${connectAccountId}:`, error);
    return { status: 'failed', connectAccountId, error: (error as Error).message };
  } finally {
    await redisManager.del(`daily-payout-lock:${connectAccountId}`).catch(() => undefined);
  }
}

function payoutIdempotencyKey(connectAccountId: string, now: Date, plan: DailyPayoutPlan) {
  const day = now.toISOString().slice(0, 10);
  const digest = createHash('sha256')
    .update(`${plan.currency}:${plan.total}:${plan.rowIds.join(',')}`)
    .digest('hex')
    .slice(0, 32);
  return `daily-payout:${connectAccountId}:${day}:${digest}`;
}

/** The expert's sessions not paid out yet, with where their money is. */
async function getUnpaidRows(
  expertClerkUserId: string,
  connectAccountId: string,
): Promise<PayoutRow[]> {
  const rows = await db.query.PaymentTransferTable.findMany({
    where: and(
      eq(PaymentTransferTable.expertClerkUserId, expertClerkUserId),
      isNull(PaymentTransferTable.payoutId),
      inArray(PaymentTransferTable.status, [
        PAYMENT_TRANSFER_STATUS_PENDING,
        PAYMENT_TRANSFER_STATUS_READY,
        PAYMENT_TRANSFER_STATUS_APPROVED,
        PAYMENT_TRANSFER_STATUS_COMPLETED,
        // Stripe takes a lost dispute from Eleva and leaves the expert's
        // transfer: that money must stay held, never paid out as "other".
        PAYMENT_TRANSFER_STATUS_DISPUTED,
        // Same for a refund whose transfer wasn't reversed (Eleva refunded
        // the client from its own balance): Eleva must recover that money,
        // so it is never swept out as "other money". Refunds whose transfer
        // was reversed hold nothing. (FAILED rows are left out: their
        // payment never settled, and old ones no longer exist in Stripe.)
        PAYMENT_TRANSFER_STATUS_REFUNDED,
      ]),
    ),
    columns: {
      id: true,
      amount: true,
      currency: true,
      status: true,
      sessionStartTime: true,
      eventId: true,
      paymentIntentId: true,
      transferId: true,
    },
  });
  if (rows.length === 0) return [];

  const eventIds = [...new Set(rows.map((row) => row.eventId))].filter((id) =>
    UUID_PATTERN.test(id),
  );
  const events = eventIds.length
    ? await db.query.EventTable.findMany({
        where: inArray(EventTable.id, eventIds),
        columns: { id: true, durationInMinutes: true },
      })
    : [];
  const durationByEventId = new Map(events.map((event) => [event.id, event.durationInMinutes]));

  const toPayoutRow = async (row: (typeof rows)[number]): Promise<PayoutRow> => {
    const { available, heldAmount, chargeId } = await getPaymentInConnectBalance(
      row.paymentIntentId,
      connectAccountId,
      row.transferId,
    );
    return {
      id: row.id,
      amount: row.amount,
      currency: row.currency,
      status:
        row.status === PAYMENT_TRANSFER_STATUS_DISPUTED && (await disputesAllWon(chargeId))
          ? // Eleva won: the session is the expert's again.
            PAYMENT_TRANSFER_STATUS_COMPLETED
          : row.status,
      windowEndsAt: sessionWindowEndsAt(row, durationByEventId, PAYOUT_COMPLAINT_WINDOW_HOURS),
      fundsAvailable: available,
      heldAmount,
    };
  };

  // A few at a time: several Stripe calls per row, and rate limits fail the
  // whole expert for the day.
  const payoutRows: PayoutRow[] = [];
  for (let i = 0; i < rows.length; i += LOOKUP_CONCURRENCY) {
    payoutRows.push(...(await Promise.all(rows.slice(i, i + LOOKUP_CONCURRENCY).map(toPayoutRow))));
  }
  return payoutRows;
}

/**
 * Pack sales whose money is still held in the expert's balance: sold with the
 * hold, and its hold (see `packHoldEndsAt`) hasn't ended. They are never paid
 * on their own; once the hold ends the money goes out as other money.
 */
async function getHeldPackRows(
  expertClerkUserId: string,
  connectAccountId: string,
  now: Date,
): Promise<PayoutRow[]> {
  const packs = await db
    .select({
      id: PackPurchaseTable.id,
      paymentIntentId: PackPurchaseTable.stripePaymentIntentId,
      currency: PackPurchaseTable.currency,
      expiresAt: PackPurchaseTable.expiresAt,
      cancelledAt: PackPurchaseTable.cancelledAt,
    })
    .from(PackPurchaseTable)
    .where(
      and(
        eq(PackPurchaseTable.expertClerkUserId, expertClerkUserId),
        eq(PackPurchaseTable.payoutHeld, true),
        isNotNull(PackPurchaseTable.stripePaymentIntentId),
        ne(PackPurchaseTable.status, 'cancelled'),
      ),
    );
  if (packs.length === 0) return [];

  const firstSessions = await db
    .select({ packPurchaseId: MeetingTable.packPurchaseId, endsAt: min(MeetingTable.endTime) })
    .from(MeetingTable)
    .where(
      and(
        inArray(
          MeetingTable.packPurchaseId,
          packs.map((pack) => pack.id),
        ),
        meetingHoldsSlot(),
      ),
    )
    .groupBy(MeetingTable.packPurchaseId);
  const firstSessionEnd = new Map(
    firstSessions.map((row) => [row.packPurchaseId, row.endsAt ?? null]),
  );

  const held = packs.filter(
    (pack) =>
      packHoldEndsAt(
        {
          cancelledAt: pack.cancelledAt,
          firstSessionEndsAt: firstSessionEnd.get(pack.id) ?? null,
          expiresAt: pack.expiresAt,
        },
        PAYOUT_COMPLAINT_WINDOW_HOURS,
      ) > now.getTime(),
  );

  const rows: PayoutRow[] = [];
  for (const [index, pack] of held.entries()) {
    const { available, heldAmount } = await getPaymentInConnectBalance(
      pack.paymentIntentId!,
      connectAccountId,
      null,
    );
    rows.push({
      // Not a payment transfer row: never paid on its own, so never in a plan.
      id: -(index + 1),
      amount: heldAmount ?? 0,
      currency: pack.currency ?? 'eur',
      status: PACK_HELD_STATUS,
      windowEndsAt: Number.POSITIVE_INFINITY,
      fundsAvailable: available,
      heldAmount,
    });
  }
  return rows;
}

/** True when the charge had disputes and Eleva won all of them. */
async function disputesAllWon(chargeId: string | null): Promise<boolean> {
  if (!chargeId) return false;
  const disputes = await stripe.disputes.list({ charge: chargeId, limit: 10 });
  return disputes.data.length > 0 && disputes.data.every((dispute) => dispute.status === 'won');
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a destination charge's money is already in the expert's
 * *available* balance (it is pending for ~7 days after payment first), and
 * how much of it the charge put there. Unpaid payments (no charge yet) are
 * not in the balance at all.
 */
async function getPaymentInConnectBalance(
  paymentIntentId: string,
  connectAccountId: string,
  separateTransferId: string | null,
): Promise<{ available: boolean; heldAmount: number | null; chargeId: string | null }> {
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ['latest_charge.transfer', 'latest_charge.application_fee'],
  });
  const charge = paymentIntent.latest_charge;
  if (!charge || typeof charge === 'string') {
    return { available: false, heldAmount: null, chargeId: null };
  }

  // Destination charge: Stripe's own transfer on the charge. Otherwise a
  // separate transfer we created (e.g. an early manual approval). With
  // neither, the money is still on the platform: not in the expert's balance.
  let transfer = charge.transfer;
  const destinationCharge = Boolean(transfer);
  if (!transfer && separateTransferId) {
    transfer = await stripe.transfers.retrieve(separateTransferId);
  }
  // What the payment left in the balance: a destination charge moves the
  // whole amount and takes Eleva's fee back; a reversal (refund) takes back
  // what it reversed, and a fee refund (partial refunds, discount top-ups)
  // gives part of the fee back. Before release a discounted booking holds
  // less than its recorded share (Eleva refunds part of its fee at release).
  const fee = charge.application_fee;
  const feeKept =
    fee && typeof fee !== 'string'
      ? fee.amount - fee.amount_refunded
      : (charge.application_fee_amount ?? 0);
  const heldAmount =
    transfer && typeof transfer !== 'string' && typeof transfer.amount === 'number'
      ? Math.max(transfer.amount - transfer.amount_reversed - (destinationCharge ? feeKept : 0), 0)
      : null;
  const destinationPaymentId =
    transfer && typeof transfer !== 'string'
      ? typeof transfer.destination_payment === 'string'
        ? transfer.destination_payment
        : transfer.destination_payment?.id
      : null;
  if (!destinationPaymentId) return { available: false, heldAmount, chargeId: charge.id };

  const destinationPayment = await stripe.charges.retrieve(
    destinationPaymentId,
    { expand: ['balance_transaction'] },
    { stripeAccount: connectAccountId },
  );
  const balanceTransaction = destinationPayment.balance_transaction;
  return {
    available: Boolean(
      balanceTransaction &&
        typeof balanceTransaction !== 'string' &&
        balanceTransaction.status === 'available',
    ),
    heldAmount,
    chargeId: charge.id,
  };
}

/**
 * In-app notice that a payout was sent, naming the sessions it covers. The
 * email comes from the payout.paid webhook once the bank confirms it.
 */
async function notifyExpert(expert: ExpertForPayout, payoutId: string, plan: DailyPayoutPlan) {
  try {
    const sessions = plan.rowIds.length
      ? await db
          .select({
            guestName: MeetingTable.guestName,
            serviceName: EventTable.name,
            rowGuestName: PaymentTransferTable.guestName,
            rowServiceName: PaymentTransferTable.serviceName,
            startTime: PaymentTransferTable.sessionStartTime,
            eventId: PaymentTransferTable.eventId,
          })
          .from(PaymentTransferTable)
          .leftJoin(
            MeetingTable,
            eq(MeetingTable.stripePaymentIntentId, PaymentTransferTable.paymentIntentId),
          )
          .leftJoin(EventTable, eq(EventTable.id, PaymentTransferTable.eventId))
          .where(inArray(PaymentTransferTable.id, plan.rowIds))
      : [];

    const single = sessions.length === 1 ? sessions[0] : undefined;
    await createPayoutCompletedNotification({
      userId: expert.clerkUserId,
      expertName: `${expert.firstName ?? ''} ${expert.lastName ?? ''}`.trim(),
      clientName: single
        ? (single.guestName ?? single.rowGuestName ?? undefined)
        : summarizeNames(sessions.map((s) => s.guestName ?? s.rowGuestName)),
      serviceName: single
        ? (single.serviceName ?? single.rowServiceName ?? 'Session')
        : sessions.length > 0
          ? `${sessions.length} sessions`
          : 'Balance (pack sales, fee refunds and adjustments)',
      appointmentDate: single?.startTime.toISOString().split('T')[0],
      amount: plan.total,
      currency: plan.currency,
      payoutId,
      eventId: single?.eventId ?? 'daily_payout',
      // No expertEmail: the payout.paid webhook sends the email.
    });
  } catch (error) {
    console.error('Error sending payout notification:', error);
  }
}

function summarizeNames(names: Array<string | null>): string | undefined {
  const known = names.filter((name): name is string => Boolean(name));
  if (known.length === 0) return undefined;
  if (known.length <= 3) return known.join(', ');
  return `${known.slice(0, 3).join(', ')} and ${known.length - 3} more`;
}
