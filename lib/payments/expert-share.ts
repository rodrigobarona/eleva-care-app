import type Stripe from 'stripe';

/**
 * Eleva funds booking discounts: the expert always keeps 85% of the list
 * price (the payment transfer's `amount`).
 *
 * A destination charge can't know about the discount when the checkout is
 * created, so Stripe moves `charge amount − application fee` to the expert
 * (e.g. €70 − €12 = €58 on an €80 session with a €10 code). When the session
 * is released, this tops the expert up to their share:
 *
 * 1. by refunding part of Eleva's application fee to the expert, then
 * 2. if the discount is larger than Eleva's fee, by a transfer from Eleva's
 *    own balance (grouped under `discountTopUpGroup(id)` so reruns see it).
 *
 * Idempotent: the shortfall is recomputed from Stripe each time, so running it
 * again after a success does nothing. Refunded, reversed or disputed charges
 * are never topped up.
 */

export function discountTopUpGroup(paymentTransferId: number): string {
  return `discount-top-up-${paymentTransferId}`;
}

export type ExpertShareResult =
  | { status: 'complete'; deliveredAmount: number }
  | { status: 'skipped'; reason: string; deliveredAmount: number }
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
    // Not a destination charge (the transfer job sends the full share itself).
    return { status: 'skipped', reason: 'no destination transfer', deliveredAmount: 0 };
  }

  const fee = typeof charge.application_fee === 'string' ? null : charge.application_fee;
  const feeKept = fee ? fee.amount - fee.amount_refunded : 0;

  const topUps = await stripe.transfers.list({
    transfer_group: discountTopUpGroup(paymentTransferId),
    limit: 100,
  });
  const toppedUp = topUps.data
    .filter((topUp) => idOf(topUp.destination) === connectAccountId)
    .reduce((sum, topUp) => sum + topUp.amount - topUp.amount_reversed, 0);

  const deliveredAmount = transfer.amount - transfer.amount_reversed - feeKept + toppedUp;

  if (charge.refunded || charge.amount_refunded > 0 || transfer.amount_reversed > 0) {
    return { status: 'skipped', reason: 'charge refunded or reversed', deliveredAmount };
  }
  if (charge.disputed) {
    return { status: 'skipped', reason: 'charge disputed', deliveredAmount };
  }

  const shortfall = targetAmount - deliveredAmount;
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
      // The already-refunded amount is part of the key, so a later top-up
      // for the same fee is never mistaken for a retry of this one.
      { idempotencyKey: `discount-fee-refund:${paymentTransferId}:${fee.amount_refunded}` },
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
      { idempotencyKey: `discount-top-up:${paymentTransferId}:${toppedUp}` },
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

/**
 * Runs the discount top-up before a release job marks a session completed.
 * Returns a reason to hold the row for the next run when Eleva couldn't pay
 * it (e.g. its balance is too low): that isn't the expert's failure, so the
 * caller skips without using a retry or telling anyone it failed.
 */
export async function topUpBeforeRelease(
  stripe: Stripe,
  transfer: {
    id: number;
    expertConnectAccountId: string;
    amount: number;
    currency: string;
  },
  chargeId: string,
): Promise<{ holdReason: string } | null> {
  try {
    const share = await ensureExpertShareDelivered(stripe, {
      paymentTransferId: transfer.id,
      chargeId,
      connectAccountId: transfer.expertConnectAccountId,
      targetAmount: transfer.amount,
      currency: transfer.currency,
    });
    if (share.status === 'topped_up') {
      console.log(`💶 Eleva-funded discount for transfer ${transfer.id}:`, share);
    } else if (share.status === 'skipped' && share.reason !== 'no destination transfer') {
      console.log(`ℹ️ No discount top-up for transfer ${transfer.id}: ${share.reason}`);
    }
    return null;
  } catch (error) {
    console.error(
      `🚨 Eleva-funded discount top-up failed for transfer ${transfer.id}; holding it until next run:`,
      error,
    );
    return { holdReason: `discount top-up failed: ${(error as Error).message}` };
  }
}
