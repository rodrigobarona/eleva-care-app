import { PAYMENT_TRANSFER_STATUS_COMPLETED } from '@/lib/constants/payment-transfers';

/**
 * One bank payout per expert per day ("payout option A").
 *
 * Each run, for every expert, the payout is:
 *
 * - the sessions that are released (`COMPLETED`), past their complaint
 *   window, and whose money is fully *available* in the expert's Stripe
 *   balance — never part of a session's money;
 * - plus any other available money (e.g. a fee Eleva gave back, an old
 *   balance) once it reaches `minimumExtra`;
 * - minus the money of every other unpaid session that is already in the
 *   balance (not finished, still in its complaint window, or not released
 *   yet, e.g. held for a dispute): it stays until that session is settled;
 * - minus the money of pack sales still on hold (`PACK_HELD_STATUS` rows,
 *   see `packHoldEndsAt`): once the hold ends it goes out as other money.
 *
 * The plan lists which sessions the payout covers, so the payout, the
 * database rows and the expert's notification all agree.
 */

export type PayoutRow = {
  id: number;
  /** The expert's share of this session (cents). */
  amount: number;
  currency: string;
  status: string;
  /** Session end + complaint window (ms since epoch). */
  windowEndsAt: number;
  /** Whether this payment's money is already in the *available* balance. */
  fundsAvailable: boolean;
  /**
   * What the payment put in the balance before release (a discounted
   * booking holds less than its share until Eleva's fee refund at release);
   * null when unknown.
   */
  heldAmount: number | null;
};

export type DailyPayoutPlan = {
  currency: string;
  /** Session rows this payout covers, oldest first. */
  rowIds: number[];
  sessionsAmount: number;
  /** Available money not tied to any unpaid session. */
  extraAmount: number;
  total: number;
  /**
   * Ready sessions that didn't fit in what is available: retried every run.
   * While any waits, no non-session money goes out (it may be theirs).
   */
  waitingRowIds: number[];
};

/** When a session's money may be paid out: session end + complaint window (ms). */
export function sessionWindowEndsAt(
  row: { sessionStartTime: Date; eventId: string },
  durationByEventId: Map<string, number>,
  complaintWindowHours: number,
): number {
  // Unknown duration: assume a long session (3h) rather than none.
  const durationMinutes = durationByEventId.get(row.eventId) ?? 180;
  return (
    row.sessionStartTime.getTime() +
    durationMinutes * 60 * 1000 +
    complaintWindowHours * 60 * 60 * 1000
  );
}

/** Status of a pack sale whose money is still held (never ready on its own). */
export const PACK_HELD_STATUS = 'PACK_HELD';

/**
 * When a pack sale's money may leave the expert's balance (ms since epoch),
 * aligned with session payouts:
 *
 * - its first session (not cancelled) ended: that session's end + the
 *   complaint window, i.e. the day after the first session. This holds for
 *   a cancelled pack too, while it still has a booked session that goes
 *   ahead: that session may still need a refund;
 * - cancelled with no session going ahead: when it was cancelled (what is
 *   left after the refund is the expert's);
 * - no session yet: the pack's expiry (Infinity when it never expires).
 */
export function packHoldEndsAt(
  pack: { cancelledAt: Date | null; firstSessionEndsAt: Date | null; expiresAt: Date | null },
  complaintWindowHours: number,
): number {
  if (pack.firstSessionEndsAt) {
    return pack.firstSessionEndsAt.getTime() + complaintWindowHours * 60 * 60 * 1000;
  }
  if (pack.cancelledAt) return pack.cancelledAt.getTime();
  return pack.expiresAt ? pack.expiresAt.getTime() : Number.POSITIVE_INFINITY;
}

/** What an unpaid, not-yet-payable row keeps in the balance. */
function heldBy(row: PayoutRow): number {
  if (!row.fundsAvailable) return 0; // not in the available balance at all
  if (row.status === PAYMENT_TRANSFER_STATUS_COMPLETED || row.heldAmount === null) {
    return row.amount;
  }
  return Math.min(row.amount, row.heldAmount);
}

export function isReadyForPayout(row: PayoutRow, now: number): boolean {
  return (
    row.status === PAYMENT_TRANSFER_STATUS_COMPLETED &&
    row.windowEndsAt <= now &&
    row.fundsAvailable
  );
}

export function planDailyPayout({
  available,
  rows,
  now,
  minimumExtra,
}: {
  /** Available balance per currency (cents). */
  available: Array<{ currency: string; amount: number }>;
  /** The expert's unpaid session rows (no payout yet). */
  rows: PayoutRow[];
  now: number;
  /** Smallest amount of non-session money worth a payout on its own. */
  minimumExtra: number;
}): DailyPayoutPlan | null {
  let best: DailyPayoutPlan | null = null;

  // One payout in one currency: the one with most to pay (experts are paid
  // in a single currency in practice).
  for (const balance of available) {
    const currency = balance.currency.toLowerCase();
    const sameCurrency = rows.filter((row) => row.currency.toLowerCase() === currency);

    const ready = sameCurrency
      .filter((row) => isReadyForPayout(row, now))
      .sort((a, b) => a.windowEndsAt - b.windowEndsAt || a.id - b.id);
    const held = sameCurrency
      .filter((row) => !isReadyForPayout(row, now))
      .reduce((sum, row) => sum + heldBy(row), 0);

    const payable = balance.amount - held;
    if (payable <= 0) continue;

    const rowIds: number[] = [];
    const waitingRowIds: number[] = [];
    let sessionsAmount = 0;
    for (const row of ready) {
      // Whole sessions only: one that doesn't fit waits (the caller alerts
      // when it keeps waiting), without blocking later sessions that fit.
      if (sessionsAmount + row.amount <= payable) {
        rowIds.push(row.id);
        sessionsAmount += row.amount;
      } else {
        waitingRowIds.push(row.id);
      }
    }

    // Money not tied to a session only goes when it's worth a transfer, and
    // never while a ready session is still waiting for its money.
    const leftover = payable - sessionsAmount;
    const extraAmount = waitingRowIds.length === 0 && leftover >= minimumExtra ? leftover : 0;
    const total = sessionsAmount + extraAmount;
    if (total <= 0) continue;

    if (!best || total > best.total) {
      best = { currency, rowIds, sessionsAmount, extraAmount, total, waitingRowIds };
    }
  }

  return best;
}

/**
 * How much the available balance is missing, per currency, to cover the money
 * it should hold: every ready session plus what unpaid sessions keep in it.
 * Above zero, the missing money left the balance some other way (paid out
 * early, a refund whose transfer wasn't reversed), so the sessions can never
 * be paid until it's topped up or recovered: waiting alone won't fix it.
 */
export function balanceShortfall({
  available,
  rows,
  now,
}: {
  available: Array<{ currency: string; amount: number }>;
  rows: PayoutRow[];
  now: number;
}): Array<{ currency: string; amount: number }> {
  const needed = new Map<string, number>();
  for (const row of rows) {
    const currency = row.currency.toLowerCase();
    const amount = isReadyForPayout(row, now) ? row.amount : heldBy(row);
    needed.set(currency, (needed.get(currency) ?? 0) + amount);
  }
  return [...needed.entries()]
    .map(([currency, amount]) => {
      const inBalance =
        available.find((balance) => balance.currency.toLowerCase() === currency)?.amount ?? 0;
      return { currency, amount: amount - inBalance };
    })
    .filter((shortfall) => shortfall.amount > 0);
}
