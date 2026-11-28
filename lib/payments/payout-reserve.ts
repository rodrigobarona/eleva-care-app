/**
 * Money that must stay in an expert's Stripe balance because the session it
 * pays for hasn't finished (plus its complaint window) yet.
 *
 * The payout "compliance" fallback pays out an expert's available balance;
 * without this reserve it could send money for future sessions to the bank,
 * leaving nothing to take back if such a session is later refunded.
 */
export type ReservableTransfer = {
  amount: number;
  currency: string;
  sessionStartTime: Date;
  eventId: string;
  /**
   * Whether this payment's money is already in the expert's *available*
   * balance (destination-charge funds are pending for ~7 days first). Only
   * available money can be paid out, so only it needs holding back.
   * Defaults to true (conservative).
   */
  fundsAvailable?: boolean;
};

/** Time (ms) when a session's money stops being held: session end + complaint window. */
export function reserveWindowEndsAt(
  transfer: Pick<ReservableTransfer, 'sessionStartTime' | 'eventId'>,
  durationByEventId: Map<string, number>,
  complaintWindowHours: number,
): number {
  // Unknown duration: assume a long session (3h) rather than none.
  const durationMinutes = durationByEventId.get(transfer.eventId) ?? 180;
  return (
    transfer.sessionStartTime.getTime() +
    durationMinutes * 60 * 1000 +
    complaintWindowHours * 60 * 60 * 1000
  );
}

export function calculateUnfinishedSessionsReserve({
  transfers,
  durationByEventId,
  currency,
  now,
  complaintWindowHours,
}: {
  transfers: ReservableTransfer[];
  durationByEventId: Map<string, number>;
  currency: string;
  now: Date;
  complaintWindowHours: number;
}): number {
  return transfers.reduce((reserved, transfer) => {
    if (transfer.currency.toLowerCase() !== currency.toLowerCase()) return reserved;
    if (transfer.fundsAvailable === false) return reserved;
    const releaseAt = reserveWindowEndsAt(transfer, durationByEventId, complaintWindowHours);
    return releaseAt > now.getTime() ? reserved + transfer.amount : reserved;
  }, 0);
}
