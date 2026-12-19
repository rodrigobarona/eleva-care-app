/**
 * Why an expert cancelled a session or a pack.
 *
 * - `expert_unavailable`: the expert can't do it. The client is owed back
 *   everything they won't get (Portuguese consumer law): a session is
 *   refunded in full; a pack refunds its unused sessions (sessions already
 *   held stay paid). The expert can't choose another amount.
 * - `client_requested` / `late_cancellation`: the client asked; the expert
 *   chooses how much to refund (none, part or all).
 * - `other`: free choice, a note is required.
 */
export const CANCELLATION_REASONS = [
  'expert_unavailable',
  'client_requested',
  'late_cancellation',
  'other',
] as const;

export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

/** Reasons where the expert may refund less than everything. */
export function allowsPartialRefund(reason: CancellationReason): boolean {
  switch (reason) {
    case 'expert_unavailable':
      return false;
    case 'client_requested':
    case 'late_cancellation':
    case 'other':
      return true;
    default: {
      const unhandled: never = reason;
      throw new Error(`Unknown cancellation reason: ${String(unhandled)}`);
    }
  }
}

/** Stripe refund metadata `source` for refunds made by this feature. */
export const EXPERT_CANCELLATION_REFUND_SOURCE = 'expert_cancellation';
