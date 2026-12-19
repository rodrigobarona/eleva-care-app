import { allowsPartialRefund, type CancellationReason } from '@/lib/constants/cancellations';

/**
 * Money math for expert cancellations (all amounts in cents).
 *
 * Bookings and packs are Stripe destination charges. A refund made with
 * `reverse_transfer` + `refund_application_fee` takes back the same part of
 * the expert's transfer and of Eleva's fee as the part of the charge it
 * refunds (Stripe reverses both proportionally). Eleva keeps paying Stripe's
 * processing fee.
 */

/**
 * The part of `fullShare` still owed once `refundedAmount` of `grossAmount`
 * went back to the client, never more than what the client still paid.
 */
export function keptShare(fullShare: number, grossAmount: number, refundedAmount: number): number {
  if (grossAmount <= 0) return 0;
  const kept = Math.max(grossAmount - refundedAmount, 0);
  return Math.min(Math.round((fullShare * kept) / grossAmount), kept);
}

/** What is still refundable on a payment. */
export function maxRefundable(grossAmount: number, refundedAmount: number): number {
  return Math.max(grossAmount - refundedAmount, 0);
}

export type RefundSplit = {
  refundAmount: number;
  /** Taken back from the expert's Stripe balance. */
  expertGivesBack: number;
  /** Eleva's fee given back. */
  elevaGivesBack: number;
  /** The expert's share of what the client still paid. */
  expertKeeps: number;
  elevaKeeps: number;
};

/** Who gives back what for a new refund of `refundAmount`. */
export function splitRefund({
  grossAmount,
  alreadyRefunded,
  refundAmount,
  expertShare,
}: {
  grossAmount: number;
  alreadyRefunded: number;
  refundAmount: number;
  /** The expert's full share before any refund (85% of the price). */
  expertShare: number;
}): RefundSplit {
  const before = keptShare(expertShare, grossAmount, alreadyRefunded);
  const after = keptShare(expertShare, grossAmount, alreadyRefunded + refundAmount);
  const keptGross = Math.max(grossAmount - alreadyRefunded - refundAmount, 0);
  return {
    refundAmount,
    expertGivesBack: before - after,
    elevaGivesBack: refundAmount - (before - after),
    expertKeeps: after,
    elevaKeeps: Math.max(keptGross - after, 0),
  };
}

export type RefundMode = 'none' | 'full' | 'partial';

export type RefundDecision =
  | { ok: true; amount: number }
  | { ok: false; code: 'FULL_REFUND_REQUIRED' | 'AMOUNT_OUT_OF_RANGE' };

/**
 * The refund the expert asked for, checked against the rules: a session
 * cancelled because the expert can't do it refunds everything that can be
 * refunded (packs: see `packRefundAmount` in server/cancellations.ts);
 * otherwise none, all, or a whole number of cents up to what is left.
 */
export function resolveRefundAmount({
  reason,
  mode,
  amount,
  maxRefund,
}: {
  reason: CancellationReason;
  mode: RefundMode;
  /** Cents, for `partial`. */
  amount?: number;
  maxRefund: number;
}): RefundDecision {
  if (maxRefund <= 0) return { ok: true, amount: 0 };
  if (!allowsPartialRefund(reason) && mode !== 'full') {
    return { ok: false, code: 'FULL_REFUND_REQUIRED' };
  }
  switch (mode) {
    case 'none':
      return { ok: true, amount: 0 };
    case 'full':
      return { ok: true, amount: maxRefund };
    case 'partial':
      if (amount === undefined || !Number.isInteger(amount) || amount < 1 || amount > maxRefund) {
        return { ok: false, code: 'AMOUNT_OUT_OF_RANGE' };
      }
      return { ok: true, amount };
    default: {
      const unhandled: never = mode;
      throw new Error(`Unknown refund mode: ${String(unhandled)}`);
    }
  }
}

/** One session's share of a pack's price. */
export function packSessionShare({
  grossAmount,
  sessionsTotal,
}: {
  grossAmount: number;
  sessionsTotal: number;
}): number {
  if (sessionsTotal <= 0) return 0;
  return Math.round(grossAmount / sessionsTotal);
}

/** The value of a pack's unused sessions, capped at what is still refundable. */
export function unusedPackValue({
  grossAmount,
  alreadyRefunded,
  sessionsTotal,
  sessionsUsed,
}: {
  grossAmount: number;
  alreadyRefunded: number;
  sessionsTotal: number;
  sessionsUsed: number;
}): number {
  if (sessionsTotal <= 0) return 0;
  const unused = Math.max(sessionsTotal - sessionsUsed, 0);
  return Math.min(
    Math.round((grossAmount * unused) / sessionsTotal),
    maxRefundable(grossAmount, alreadyRefunded),
  );
}

/** Whole percent of `paid` that `refund` is (for emails). */
export function refundPercentage(refund: number, paid: number): number {
  if (paid <= 0) return 0;
  return Math.min(Math.round((refund * 100) / paid), 100);
}
