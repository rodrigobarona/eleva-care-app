import { redisManager } from '@/lib/redis/manager';
import type Stripe from 'stripe';

/**
 * Eleva funds booking discounts: the expert always keeps 85% of the list
 * price (the PaymentIntent's `payment.expert` metadata, also stored as the
 * payment transfer's `amount`).
 *
 * A destination charge can't know about the discount when the checkout is
 * created, so Stripe moves `charge amount − application fee` to the expert
 * (e.g. €70 − €12 = €58 on an €80 session with a €10 code). When the session
 * is released, `topUpBeforeRelease` tops the expert up to their share:
 *
 * 1. by refunding part of Eleva's application fee to the expert, then
 * 2. if the discount is larger than Eleva's fee, by a transfer from Eleva's
 *    own balance (grouped under `discountTopUpGroup(id)`).
 *
 * Refunds and lost disputes after release take Eleva's top-up back
 * (`reverseDiscountTopUps`, `takeBackDiscountOverpayment`).
 *
 * Everything is recomputed from Stripe on each call, so reruns are safe.
 */

export function discountTopUpGroup(paymentTransferId: number): string {
  return `discount-top-up-${paymentTransferId}`;
}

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

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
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

async function listDiscountTopUps(
  stripe: Stripe,
  paymentTransferId: number,
  connectAccountId?: string,
): Promise<Stripe.Transfer[]> {
  const topUps = await stripe.transfers.list({
    transfer_group: discountTopUpGroup(paymentTransferId),
    limit: 100,
  });
  return topUps.data.filter(
    (topUp) => !connectAccountId || idOf(topUp.destination) === connectAccountId,
  );
}

type ShareState = {
  charge: Stripe.Charge;
  /** The destination charge's own transfer (null for separate charges). */
  transfer: Stripe.Transfer | null;
  fee: Stripe.ApplicationFee | null;
  feeKept: number;
  topUps: Stripe.Transfer[];
  /** What the expert holds for this booking right now. */
  deliveredAmount: number;
  /** Charge amount the client hasn't been refunded. */
  keptGrossAmount: number;
  fullyRefunded: boolean;
};

async function readShareState(
  stripe: Stripe,
  chargeId: string,
  paymentTransferId: number,
  connectAccountId?: string,
): Promise<ShareState> {
  const charge = await stripe.charges.retrieve(chargeId, {
    expand: ['transfer', 'application_fee'],
  });
  const transfer = charge.transfer && typeof charge.transfer !== 'string' ? charge.transfer : null;
  const fee =
    charge.application_fee && typeof charge.application_fee !== 'string'
      ? charge.application_fee
      : null;
  const feeKept = fee ? fee.amount - fee.amount_refunded : 0;
  const topUps = transfer
    ? await listDiscountTopUps(stripe, paymentTransferId, connectAccountId)
    : [];
  const toppedUp = topUps.reduce((sum, topUp) => sum + topUp.amount - topUp.amount_reversed, 0);
  return {
    charge,
    transfer,
    fee,
    feeKept,
    topUps,
    deliveredAmount: transfer ? transfer.amount - transfer.amount_reversed - feeKept + toppedUp : 0,
    keptGrossAmount: charge.amount - charge.amount_refunded,
    fullyRefunded: charge.refunded || charge.amount_refunded >= charge.amount,
  };
}

/** The share owed once part of the charge was refunded (in proportion). */
function shareAfterRefunds(fullShare: number, state: ShareState): number {
  if (state.charge.amount <= 0) return 0;
  return Math.round((fullShare * state.keptGrossAmount) / state.charge.amount);
}

/** Reverses top-ups, newest first, up to `maxAmount`. */
async function reverseTopUps(
  stripe: Stripe,
  paymentTransferId: number,
  topUps: Stripe.Transfer[],
  maxAmount: number,
  reason: 'booking_refunded' | 'dispute_lost' = 'booking_refunded',
): Promise<number> {
  let reversed = 0;
  const newestFirst = [...topUps].sort((a, b) => b.created - a.created);
  for (const topUp of newestFirst) {
    const amount = Math.min(topUp.amount - topUp.amount_reversed, maxAmount - reversed);
    if (amount <= 0) continue;
    try {
      await stripe.transfers.createReversal(
        topUp.id,
        { amount, metadata: { reason } },
        {
          idempotencyKey: `discount-top-up-reversal:${topUp.id}:${topUp.amount_reversed}:${amount}`,
        },
      );
      reversed += amount;
    } catch (error) {
      if (isTransientStripeError(error)) throw error;
      console.error(
        `🚨 MANUAL RECOVERY: could not take back ${amount} of Eleva's discount top-up ${topUp.id} (payment transfer ${paymentTransferId}):`,
        error,
      );
    }
  }
  return reversed;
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
      topUpTransferAmount: number;
      topUpTransferId: string | null;
    };

export async function ensureExpertShareDelivered(
  stripe: Stripe,
  {
    paymentTransferId,
    chargeId,
    connectAccountId,
    targetAmount,
    currency,
  }: {
    paymentTransferId: number;
    chargeId: string;
    connectAccountId: string;
    /** The expert's full share: 85% of the list price. */
    targetAmount: number;
    currency: string;
  },
): Promise<ExpertShareResult> {
  const state = await readShareState(stripe, chargeId, paymentTransferId, connectAccountId);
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

  const target = shareAfterRefunds(targetAmount, state);
  const keptGrossAmount = state.keptGrossAmount;
  const shortfall = target - deliveredAmount;
  if (shortfall <= 0) {
    return { status: 'complete', deliveredAmount, targetAmount: target, keptGrossAmount };
  }

  const metadata = {
    paymentTransferId: String(paymentTransferId),
    chargeId,
    reason: 'eleva_funded_discount',
  };

  const feeRefundAmount = fee ? Math.min(shortfall, feeKept) : 0;
  if (fee && feeRefundAmount > 0) {
    await stripe.applicationFees.createRefund(
      fee.id,
      { amount: feeRefundAmount, metadata },
      {
        idempotencyKey: `discount-fee-refund:${paymentTransferId}:${fee.amount_refunded}:${feeRefundAmount}:${hourBucket()}`,
      },
    );
  }

  const topUpTransferAmount = shortfall - feeRefundAmount;
  let topUpTransferId: string | null = null;
  if (topUpTransferAmount > 0) {
    const toppedUp = deliveredAmount - (transfer.amount - transfer.amount_reversed - feeKept);
    const topUp = await stripe.transfers.create(
      {
        amount: topUpTransferAmount,
        currency,
        destination: connectAccountId,
        transfer_group: discountTopUpGroup(paymentTransferId),
        description: 'Eleva-funded discount: expert share top-up',
        metadata,
      },
      {
        idempotencyKey: `discount-top-up:${paymentTransferId}:${toppedUp}:${topUpTransferAmount}:${hourBucket()}`,
      },
    );
    topUpTransferId = topUp.id;
  }

  // A refund can land between our read of the charge and these top-ups; its
  // webhook would have found nothing to take back, so check and do it here.
  const latest = await stripe.charges.retrieve(chargeId);
  if (latest.amount_refunded !== charge.amount_refunded || latest.refunded) {
    await takeBackDiscountOverpayment(stripe, {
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
    feeRefundAmount,
    topUpTransferAmount,
    topUpTransferId,
  };
}

/**
 * After a refund (partial or full) on a discounted booking: if the expert now
 * holds more than their share of what the client still paid, take back
 * Eleva's top-up transfers up to that excess. Anything beyond the top-ups
 * (Eleva's refunded fee) is logged for manual recovery after a partial
 * refund; a full refund's own `reverse_transfer` handles the rest.
 */
export async function takeBackDiscountOverpayment(
  stripe: Stripe,
  {
    paymentTransferId,
    chargeId,
    fullShare,
  }: { paymentTransferId: number; chargeId: string; fullShare: number },
): Promise<number> {
  const state = await readShareState(stripe, chargeId, paymentTransferId);
  if (!state.transfer || (state.topUps.length === 0 && state.fullyRefunded)) return 0;

  const owed = state.fullyRefunded ? 0 : shareAfterRefunds(fullShare, state);
  const excess = state.deliveredAmount - owed;
  if (excess <= 0) return 0;

  const reversed = await reverseTopUps(stripe, paymentTransferId, state.topUps, excess);
  if (!state.fullyRefunded && reversed < excess) {
    console.error(
      `🚨 MANUAL RECOVERY: expert holds ${excess - reversed} more than their share after a partial refund (payment transfer ${paymentTransferId}, charge ${chargeId})`,
    );
  }
  return reversed;
}

/**
 * Takes back all of Eleva's top-up transfers for a booking that was fully
 * refunded or lost a dispute after release (`reverse_transfer` only reverses
 * the charge's own transfer). Safe to call again.
 */
export async function reverseDiscountTopUps(
  stripe: Stripe,
  paymentTransferId: number,
  reason: 'booking_refunded' | 'dispute_lost' = 'booking_refunded',
): Promise<number> {
  const topUps = await listDiscountTopUps(stripe, paymentTransferId);
  return reverseTopUps(stripe, paymentTransferId, topUps, Number.POSITIVE_INFINITY, reason);
}

export type ReleaseCheck =
  | { holdReason: string }
  | { targetAmount: number; keptGrossAmount: number };

/**
 * Runs before a release job marks a session completed.
 *
 * - No discount on the charge → nothing to do (no extra Stripe calls).
 * - Discounted → tops the expert up to 85% of list (scaled after a partial
 *   refund) and returns that `targetAmount`; rows saved before Eleva funded
 *   discounts stored a smaller share, and the caller corrects them.
 * - Open dispute, another job already topping up this row, or a temporary
 *   Stripe problem (e.g. Eleva's balance is too low) → `holdReason`: the
 *   caller skips this run without using a retry.
 * - Any other error is thrown into the caller's normal retry/fail path.
 */
export async function topUpBeforeRelease(
  stripe: Stripe,
  transfer: { id: number; expertConnectAccountId: string; amount: number; currency: string },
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
    // Moving Eleva's money without the lock risks paying twice: wait instead.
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
      connectAccountId: transfer.expertConnectAccountId,
      targetAmount,
      currency: transfer.currency,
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
