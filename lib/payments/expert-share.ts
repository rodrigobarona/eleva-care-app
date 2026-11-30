import { alertAdmin } from '@/lib/monitoring/admin-alert';
import { redisManager } from '@/lib/redis/manager';
import type Stripe from 'stripe';

/**
 * Eleva covers booking discounts out of its own fee, never beyond it: the
 * expert keeps 85% of the list price (the PaymentIntent's `payment.expert`
 * metadata, also stored as the payment transfer's `amount`), but never more
 * than the client actually paid. Eleva gives up at most its application fee
 * (it still pays Stripe's processing fee, as on every booking), so a very
 * large discount (e.g. a 90% test code) leaves the expert with what the
 * client paid and Eleva with no fee.
 *
 * A destination charge can't know about the discount when the checkout is
 * created, so Stripe moves `charge amount − application fee` to the expert
 * (e.g. €70 − €12 = €58 on an €80 session with a €10 code). When the session
 * is released, `topUpBeforeRelease` refunds part of Eleva's application fee
 * to the expert to bring them up to their share (€10 here: €68 / €2).
 *
 * A full refund's `reverse_transfer` + `refund_application_fee` take all of
 * it back. A partial refund or a lost dispute after release can leave the
 * expert holding more than their share; that is logged for manual recovery.
 *
 * Everything is recomputed from Stripe on each call, so reruns are safe.
 */

const OPEN_DISPUTE_STATUSES = new Set<string>([
  'needs_response',
  'under_review',
  'warning_needs_response',
  'warning_under_review',
]);

const REFUNDED_DURING_TOP_UP = 'charge refunded during top-up';

/** A hold that only means another job has this row right now (not worth noting). */
export const TOP_UP_RUNNING_ELSEWHERE = 'discount top-up already running in another job';

/** Longer than a release job takes; stops two jobs topping up the same row. */
const TOP_UP_LOCK_SECONDS = 300;

/**
 * Changes every hour: a retry within the hour is deduped by Stripe, while a
 * later run (e.g. after Eleva's balance was refilled) never replays a cached
 * failure. Reruns are safe anyway because the shortfall is recomputed, and a
 * per-row lock keeps two jobs from running it at the same time.
 */
function hourBucket(now = new Date()): string {
  return now.toISOString().slice(0, 13);
}

/** Stripe errors worth waiting for (Eleva's balance, rate limits, outages). */
export function isTransientStripeError(error: unknown): boolean {
  const err = error as { type?: string; code?: string; statusCode?: number };
  return (
    err.code === 'balance_insufficient' ||
    err.code === 'lock_timeout' ||
    err.type === 'StripeRateLimitError' ||
    err.type === 'StripeConnectionError' ||
    err.type === 'StripeAPIError' ||
    (typeof err.statusCode === 'number' && err.statusCode >= 500)
  );
}

/** List price and expert share stored on the PaymentIntent at checkout. */
export function parsePaymentMetadata(paymentIntent: Pick<Stripe.PaymentIntent, 'metadata'>): {
  listAmount: number | null;
  expertAmount: number | null;
} {
  try {
    const payment = JSON.parse(paymentIntent.metadata?.payment || '{}') as {
      amount?: string;
      expert?: string;
    };
    const listAmount = Number.parseInt(payment.amount ?? '', 10);
    const expertAmount = Number.parseInt(payment.expert ?? '', 10);
    return {
      listAmount: Number.isFinite(listAmount) ? listAmount : null,
      expertAmount: Number.isFinite(expertAmount) ? expertAmount : null,
    };
  } catch {
    return { listAmount: null, expertAmount: null };
  }
}

type ShareState = {
  charge: Stripe.Charge;
  /** The destination charge's own transfer (null for separate charges). */
  transfer: Stripe.Transfer | null;
  fee: Stripe.ApplicationFee | null;
  feeKept: number;
  /** What the expert holds for this booking right now. */
  deliveredAmount: number;
  /** Charge amount the client hasn't been refunded. */
  keptGrossAmount: number;
  fullyRefunded: boolean;
};

async function readShareState(stripe: Stripe, chargeId: string): Promise<ShareState> {
  const charge = await stripe.charges.retrieve(chargeId, {
    expand: ['transfer', 'application_fee'],
  });
  const transfer = charge.transfer && typeof charge.transfer !== 'string' ? charge.transfer : null;
  const fee =
    charge.application_fee && typeof charge.application_fee !== 'string'
      ? charge.application_fee
      : null;
  const feeKept = fee ? fee.amount - fee.amount_refunded : 0;
  return {
    charge,
    transfer,
    fee,
    feeKept,
    deliveredAmount: transfer ? transfer.amount - transfer.amount_reversed - feeKept : 0,
    keptGrossAmount: charge.amount - charge.amount_refunded,
    fullyRefunded: charge.refunded || charge.amount_refunded >= charge.amount,
  };
}

/**
 * The share owed once part of the charge was refunded (in proportion), never
 * more than the client still paid.
 */
export function shareAfterRefunds(
  fullShare: number,
  charge: Pick<Stripe.Charge, 'amount' | 'amount_refunded'>,
): number {
  if (charge.amount <= 0) return 0;
  const keptGrossAmount = charge.amount - charge.amount_refunded;
  return Math.min(Math.round((fullShare * keptGrossAmount) / charge.amount), keptGrossAmount);
}

export type ExpertShareResult =
  | { status: 'complete'; deliveredAmount: number; targetAmount: number; keptGrossAmount: number }
  | { status: 'skipped'; reason: string; deliveredAmount: number }
  | { status: 'disputed'; deliveredAmount: number }
  | {
      status: 'topped_up';
      deliveredAmount: number;
      targetAmount: number;
      keptGrossAmount: number;
      feeRefundAmount: number;
    };

export async function ensureExpertShareDelivered(
  stripe: Stripe,
  {
    paymentTransferId,
    chargeId,
    targetAmount,
  }: {
    paymentTransferId: number;
    chargeId: string;
    /** The expert's full share: 85% of the list price. */
    targetAmount: number;
  },
): Promise<ExpertShareResult> {
  const state = await readShareState(stripe, chargeId);
  const { charge, transfer, fee, feeKept, deliveredAmount } = state;

  if (!transfer) {
    // Not a destination charge: the release job sends the share itself.
    return { status: 'skipped', reason: 'no destination transfer', deliveredAmount };
  }
  if (state.fullyRefunded || transfer.reversed) {
    return { status: 'skipped', reason: 'charge refunded or reversed', deliveredAmount };
  }
  if (charge.disputed) {
    // `disputed` stays true after a dispute closes: look at the dispute itself.
    const disputes = await stripe.disputes.list({ charge: chargeId, limit: 10 });
    if (disputes.data.some((dispute) => OPEN_DISPUTE_STATUSES.has(dispute.status))) {
      // May still be won: hold the session rather than settle it either way.
      return { status: 'disputed', deliveredAmount };
    }
    if (disputes.data.some((dispute) => dispute.status === 'lost')) {
      return { status: 'skipped', reason: 'dispute lost', deliveredAmount };
    }
  }

  // Eleva gives back at most its own fee: never more than the client paid.
  const target = Math.min(shareAfterRefunds(targetAmount, charge), deliveredAmount + feeKept);
  const keptGrossAmount = state.keptGrossAmount;
  const shortfall = target - deliveredAmount;
  // (No fee means nothing to give back: the cap already made shortfall ≤ 0.)
  if (shortfall <= 0 || !fee) {
    return { status: 'complete', deliveredAmount, targetAmount: target, keptGrossAmount };
  }

  await stripe.applicationFees.createRefund(
    fee.id,
    {
      amount: shortfall,
      metadata: {
        paymentTransferId: String(paymentTransferId),
        chargeId,
        reason: 'eleva_funded_discount',
      },
    },
    {
      idempotencyKey: `discount-fee-refund:${paymentTransferId}:${fee.amount_refunded}:${shortfall}:${hourBucket()}`,
    },
  );

  // A refund can land between our read of the charge and the fee refund; its
  // webhook couldn't have seen the fee refund, so check here.
  const latest = await stripe.charges.retrieve(chargeId);
  if (latest.amount_refunded !== charge.amount_refunded || latest.refunded) {
    await reportDiscountOverpayment(stripe, {
      paymentTransferId,
      chargeId,
      fullShare: targetAmount,
    });
    return { status: 'skipped', reason: REFUNDED_DURING_TOP_UP, deliveredAmount };
  }

  return {
    status: 'topped_up',
    deliveredAmount: target,
    targetAmount: target,
    keptGrossAmount,
    feeRefundAmount: shortfall,
  };
}

/**
 * After a partial refund on a discounted booking: if the expert now holds
 * more than their share of what the client still paid (because Eleva had
 * refunded part of its fee to them), log it for manual recovery. A full
 * refund's own `reverse_transfer` + `refund_application_fee` take it all back.
 * Alerts once per refund state (webhook redeliveries don't repeat it).
 * Returns the excess the expert holds.
 */
export async function reportDiscountOverpayment(
  stripe: Stripe,
  {
    paymentTransferId,
    chargeId,
    fullShare,
  }: { paymentTransferId: number; chargeId: string; fullShare: number },
): Promise<number> {
  const state = await readShareState(stripe, chargeId);
  if (!state.transfer || state.fullyRefunded) return 0;

  const excess = state.deliveredAmount - shareAfterRefunds(fullShare, state.charge);
  if (excess <= 0) return 0;
  const firstAlert = await redisManager
    .setNx(
      `discount-overpay-alert:${chargeId}:${state.charge.amount_refunded}`,
      '1',
      30 * 24 * 60 * 60,
    )
    .catch(() => true);
  if (firstAlert) {
    await alertAdmin({
      key: `discount-overpay:${chargeId}:${state.charge.amount_refunded}`,
      title: `MANUAL RECOVERY: expert holds ${excess} more than their share after a partial refund (payment transfer ${paymentTransferId}, charge ${chargeId})`,
      action: `Reverse ${(excess / 100).toFixed(2)} of the expert's transfer for this charge in Stripe.`,
      details: { paymentTransferId, chargeId, excessCents: excess },
    });
  }
  return excess;
}

export type ReleaseCheck =
  | { holdReason: string }
  | { targetAmount: number; keptGrossAmount: number };

/**
 * Runs before a release job marks a session completed.
 *
 * - No discount on the charge → nothing to do (no extra Stripe calls).
 * - Discounted → refunds part of Eleva's fee to bring the expert up to 85% of
 *   list (scaled after a partial refund, capped at what the client paid) and
 *   returns that `targetAmount`; the caller corrects rows that stored a
 *   different share.
 * - Open dispute, another job already topping up this row, or a temporary
 *   Stripe problem (e.g. Eleva's balance is too low) → `holdReason`: the
 *   caller skips this run without using a retry.
 * - Any other error is thrown into the caller's normal retry/fail path.
 */
export async function topUpBeforeRelease(
  stripe: Stripe,
  transfer: { id: number; amount: number },
  paymentIntent: Pick<Stripe.PaymentIntent, 'metadata' | 'amount_received'>,
  chargeId: string,
): Promise<ReleaseCheck> {
  const noChange = {
    targetAmount: transfer.amount,
    keptGrossAmount: paymentIntent.amount_received,
  };
  const { listAmount, expertAmount } = parsePaymentMetadata(paymentIntent);
  if (listAmount === null || paymentIntent.amount_received >= listAmount) {
    return noChange;
  }

  let claimed: boolean;
  try {
    claimed = await redisManager.setNxStrict(
      `discount-top-up-lock:${transfer.id}`,
      new Date().toISOString(),
      TOP_UP_LOCK_SECONDS,
    );
  } catch (error) {
    // Refunding Eleva's fee without the lock risks doing it twice: wait instead.
    console.error(`🚨 Top-up lock unavailable for transfer ${transfer.id}; holding it:`, error);
    return { holdReason: 'discount top-up lock unavailable' };
  }
  if (!claimed) {
    return { holdReason: TOP_UP_RUNNING_ELSEWHERE };
  }

  const targetAmount = Math.max(transfer.amount, expertAmount ?? 0);
  let share: ExpertShareResult;
  try {
    share = await ensureExpertShareDelivered(stripe, {
      paymentTransferId: transfer.id,
      chargeId,
      targetAmount,
    });
  } catch (error) {
    if (!isTransientStripeError(error)) throw error;
    console.error(
      `🚨 Eleva-funded discount top-up for transfer ${transfer.id} hit a temporary Stripe problem; holding it until next run:`,
      error,
    );
    return { holdReason: `discount top-up pending: ${(error as Error).message}` };
  }

  switch (share.status) {
    case 'disputed':
      return { holdReason: 'charge disputed' };
    case 'topped_up':
      console.log(`💶 Eleva-funded discount for transfer ${transfer.id}:`, share);
      return { targetAmount: share.targetAmount, keptGrossAmount: share.keptGrossAmount };
    case 'complete':
      return { targetAmount: share.targetAmount, keptGrossAmount: share.keptGrossAmount };
    case 'skipped':
      if (share.reason === 'no destination transfer') {
        // Every booking since launch is a destination charge; a discounted
        // separate charge would need refunds/proration handled by hand.
        console.error(
          `🚨 Transfer ${transfer.id}: discounted booking without a destination charge; needs an admin`,
        );
        return { holdReason: 'discounted separate-charge booking: needs an admin' };
      }
      if (share.reason === REFUNDED_DURING_TOP_UP) {
        // Settle it on the next run, with the refund taken into account.
        return { holdReason: share.reason };
      }
      if (share.reason === 'dispute lost') {
        return { holdReason: 'dispute lost: needs an admin' };
      }
      // Fully refunded or reversed: nothing more is owed; the release job
      // records it as refunded.
      console.log(`ℹ️ No discount top-up for transfer ${transfer.id}: ${share.reason}`);
      return noChange;
  }
}
