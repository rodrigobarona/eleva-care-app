import type Stripe from 'stripe';

/**
 * Eleva funds booking discounts: the expert always keeps 85% of the list
 * price (the PaymentIntent's `payment.expert` metadata, also stored as the
 * payment transfer's `amount`).
 *
 * A destination charge can't know about the discount when the checkout is
 * created, so Stripe moves `charge amount − application fee` to the expert
 * (e.g. €70 − €12 = €58 on an €80 session with a €10 code). When the session
 * is released, this tops the expert up to their share:
 *
 * 1. by refunding part of Eleva's application fee to the expert, then
 * 2. if the discount is larger than Eleva's fee, by a transfer from Eleva's
 *    own balance (grouped under `discountTopUpGroup(id)` so reruns and
 *    refunds can find it — see `reverseDiscountTopUps`).
 *
 * Idempotent: the shortfall is recomputed from Stripe each time, so running it
 * again after a success does nothing.
 */

export function discountTopUpGroup(paymentTransferId: number): string {
  return `discount-top-up-${paymentTransferId}`;
}

export type ExpertShareResult =
  | { status: 'complete'; deliveredAmount: number }
  | { status: 'skipped'; reason: string; deliveredAmount: number }
  | { status: 'disputed'; deliveredAmount: number }
  | {
      status: 'topped_up';
      deliveredAmount: number;
      feeRefundAmount: number;
      topUpTransferAmount: number;
      topUpTransferId: string | null;
    };

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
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
    /** The expert's share: 85% of the list price. */
    targetAmount: number;
    currency: string;
  },
): Promise<ExpertShareResult> {
  const charge = await stripe.charges.retrieve(chargeId, {
    expand: ['transfer', 'application_fee'],
  });

  const transfer = typeof charge.transfer === 'string' ? null : charge.transfer;
  if (!transfer) {
    // Not a destination charge: the release job sends the share itself.
    return { status: 'skipped', reason: 'no destination transfer', deliveredAmount: 0 };
  }

  const fee = typeof charge.application_fee === 'string' ? null : charge.application_fee;
  const feeKept = fee ? fee.amount - fee.amount_refunded : 0;
  const toppedUp = (await listDiscountTopUps(stripe, paymentTransferId, connectAccountId)).reduce(
    (sum, topUp) => sum + topUp.amount - topUp.amount_reversed,
    0,
  );
  const deliveredAmount = transfer.amount - transfer.amount_reversed - feeKept + toppedUp;

  const fullyRefunded = charge.refunded || charge.amount_refunded >= charge.amount;
  if (fullyRefunded || transfer.reversed) {
    return { status: 'skipped', reason: 'charge refunded or reversed', deliveredAmount };
  }
  if (charge.disputed) {
    // May still be won: hold the session rather than settle it either way.
    return { status: 'disputed', deliveredAmount };
  }

  // A partial refund (e.g. goodwill) reduces the expert's share in proportion.
  const keptShare = (charge.amount - charge.amount_refunded) / charge.amount;
  const target = Math.round(targetAmount * keptShare);
  const shortfall = target - deliveredAmount;
  if (shortfall <= 0) {
    return { status: 'complete', deliveredAmount };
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
      // State + amount in the key: a retry of this exact refund is deduped,
      // a different situation never reuses a cached (failed) response.
      {
        idempotencyKey: `discount-fee-refund:${paymentTransferId}:${fee.amount_refunded}:${feeRefundAmount}`,
      },
    );
  }

  const topUpTransferAmount = shortfall - feeRefundAmount;
  let topUpTransferId: string | null = null;
  if (topUpTransferAmount > 0) {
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
        idempotencyKey: `discount-top-up:${paymentTransferId}:${toppedUp}:${topUpTransferAmount}`,
      },
    );
    topUpTransferId = topUp.id;
  }

  return {
    status: 'topped_up',
    deliveredAmount: deliveredAmount + shortfall,
    feeRefundAmount,
    topUpTransferAmount,
    topUpTransferId,
  };
}

/** Stripe errors worth waiting a day for (Eleva's balance, rate limits, outages). */
function isTransientStripeError(error: unknown): boolean {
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

function parsePaymentMetadata(paymentIntent: Pick<Stripe.PaymentIntent, 'metadata'>): {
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

export type ReleaseCheck = { holdReason: string } | { targetAmount: number };

/**
 * Runs before a release job marks a session completed.
 *
 * - No discount on the charge → nothing to do (no extra Stripe calls).
 * - Discounted → tops the expert up to 85% of list and returns that amount
 *   as `targetAmount` (rows saved before Eleva funded discounts stored a
 *   smaller share; the caller corrects the row so the payout matches).
 * - Disputed charge, or a transient Stripe problem (e.g. Eleva's balance is
 *   too low) → `holdReason`: the caller skips this run without using a retry.
 * - Any other error is thrown into the caller's normal retry/fail path.
 */
export async function topUpBeforeRelease(
  stripe: Stripe,
  transfer: { id: number; expertConnectAccountId: string; amount: number; currency: string },
  paymentIntent: Pick<Stripe.PaymentIntent, 'metadata' | 'amount_received'>,
  chargeId: string,
): Promise<ReleaseCheck> {
  const { listAmount, expertAmount } = parsePaymentMetadata(paymentIntent);
  if (listAmount === null || paymentIntent.amount_received >= listAmount) {
    return { targetAmount: transfer.amount };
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

  if (share.status === 'disputed') {
    return { holdReason: 'charge disputed' };
  }
  if (share.status === 'skipped' && share.reason === 'no destination transfer') {
    if (paymentIntent.amount_received < targetAmount) {
      throw new Error(
        `Transfer ${transfer.id}: separate-charge payment of ${paymentIntent.amount_received} can't fund the expert share of ${targetAmount}`,
      );
    }
    return { targetAmount };
  }
  if (share.status === 'topped_up') {
    console.log(`💶 Eleva-funded discount for transfer ${transfer.id}:`, share);
  } else if (share.status === 'skipped') {
    console.log(`ℹ️ No discount top-up for transfer ${transfer.id}: ${share.reason}`);
  }
  return { targetAmount };
}

/**
 * Takes back Eleva's top-up transfers for a booking that was fully refunded
 * after release (the refund's `reverse_transfer` only reverses the charge's
 * own transfer). Safe to call again: only the unreversed remainder is taken.
 */
export async function reverseDiscountTopUps(
  stripe: Stripe,
  paymentTransferId: number,
): Promise<number> {
  let reversed = 0;
  for (const topUp of await listDiscountTopUps(stripe, paymentTransferId)) {
    const remaining = topUp.amount - topUp.amount_reversed;
    if (remaining <= 0) continue;
    await stripe.transfers.createReversal(
      topUp.id,
      { amount: remaining, metadata: { reason: 'booking_refunded' } },
      { idempotencyKey: `discount-top-up-reversal:${topUp.id}:${topUp.amount_reversed}` },
    );
    reversed += remaining;
  }
  return reversed;
}
