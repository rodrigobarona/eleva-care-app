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
};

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
  const windowMs = complaintWindowHours * 60 * 60 * 1000;
  return transfers.reduce((reserved, transfer) => {
    if (transfer.currency.toLowerCase() !== currency.toLowerCase()) return reserved;
    // Unknown duration: assume a long session (3h) rather than none.
    const durationMinutes = durationByEventId.get(transfer.eventId) ?? 180;
    const releaseAt = transfer.sessionStartTime.getTime() + durationMinutes * 60 * 1000 + windowMs;
    return releaseAt > now.getTime() ? reserved + transfer.amount : reserved;
  }, 0);
}
