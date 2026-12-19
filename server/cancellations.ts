import { db } from '@/drizzle/db';
import {
  EventTable,
  MeetingTable,
  PackPurchaseTable,
  PaymentTransferTable,
  SessionPackTable,
  UserTable,
} from '@/drizzle/schema';
import { formatEmailAmount, normalizeLocale } from '@/emails/utils/i18n';
import {
  allowsPartialRefund,
  type CancellationReason,
  EXPERT_CANCELLATION_REFUND_SOURCE,
} from '@/lib/constants/cancellations';
import {
  ACTIVE_PAYMENT_TRANSFER_STATUSES,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
  PAYMENT_TRANSFER_STATUS_REFUNDED,
} from '@/lib/constants/payment-transfers';
import { getExpertLocale } from '@/lib/i18n/expert-locale';
import { triggerWorkflow } from '@/lib/integrations/email';
import { emailDateParts } from '@/lib/integrations/email/dates';
import { stripe } from '@/lib/integrations/stripe';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import {
  keptShare,
  maxRefundable,
  packSessionShare,
  type RefundMode,
  refundPercentage,
  resolveRefundAmount,
  splitRefund,
  unusedPackValue,
} from '@/lib/payments/cancellation-math';
import { parsePaymentMetadata } from '@/lib/payments/expert-share';
import { listHeldPacks } from '@/lib/payments/pack-hold';
import { syncRefundedAmounts } from '@/lib/payments/refund-sync';
import { isRejectedRequest, refundForCancellation, stripeErrorCode } from '@/lib/payments/refunds';
import { recordReleasedShare } from '@/lib/payments/release-share';
import { redisManager } from '@/lib/redis/manager';
import { logAuditEvent } from '@/lib/utils/server/audit';
import { isMeetingHappening } from '@/lib/utils/server/meeting-slot';
import { getExpertTimezone } from '@/server/earnings';
import GoogleCalendarService from '@/server/googleCalendar';
import { getLocalizedPack, localizeEventName } from '@/server/localized-content';
import { and, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { headers } from 'next/headers';
import { after } from 'next/server';
import 'server-only';
import type Stripe from 'stripe';

/**
 * Expert cancellations of booked sessions and session packs, with an
 * optional refund (see lib/payments/cancellation-math.ts for the money rules
 * and lib/constants/cancellations.ts for the reasons).
 *
 * Order of work, so a failure never leaves a cancelled booking unpaid back
 * or a refund without its cancellation:
 * 1. checks (ownership, state, refund rules) and a per-record lock;
 * 2. the Stripe refund (or the unpaid voucher is cancelled), idempotent per
 *    record and amount: a retry after a crash returns the same refund;
 * 3. the database (cancellation, refunded amount, the payout row);
 * 4. the calendar invite (reported back; an admin is alerted on failure);
 * 5. emails and the audit entry, after the response.
 *
 * The refund webhooks (charge.refunded / refund.updated) stay the record of
 * refunded amounts and are safe to arrive before or after step 3.
 */

const LOCK_SECONDS = 300;

export type CancellationErrorCode =
  | 'NOT_FOUND'
  | 'ALREADY_CANCELLED'
  | 'SESSION_STARTED'
  | 'PAYMENT_NOT_SETTLED'
  | 'DISPUTED'
  | 'FULL_REFUND_REQUIRED'
  | 'UNUSED_REFUND_REQUIRED'
  | 'AMOUNT_OUT_OF_RANGE'
  | 'IN_PROGRESS'
  | 'REFUND_REJECTED'
  | 'ERROR';

export type CancellationResult =
  | {
      ok: true;
      refundedAmount: number;
      currency: string;
      /** The invite was removed (or there was none to remove). */
      calendarRemoved: boolean;
      /** Part of the refund comes from money already sent to the expert's bank. */
      fromFutureEarnings: boolean;
    }
  | { ok: false; code: CancellationErrorCode };

/** How the money for a session was paid (decides what can be refunded and how). */
export type SessionPaymentKind = 'card' | 'multibanco' | 'pack' | 'free' | 'awaiting_payment';

export type SessionCancellationPreview = {
  meetingId: string;
  clientName: string;
  serviceName: string;
  startTime: string;
  currency: string;
  payment: SessionPaymentKind;
  /** What the client paid for this session (a pack session: its share of the pack). */
  paidAmount: number;
  /** Already refunded for this session. */
  alreadyRefunded: number;
  maxRefund: number;
  /** For the split shown live: the charge the refund comes from. */
  charge: { grossAmount: number; alreadyRefunded: number; expertShare: number } | null;
  packName: string | null;
  /**
   * What the expert's Stripe balance can give back without touching money
   * of other unpaid sessions (cents); null when it couldn't be read. A
   * reversal above it comes from future earnings.
   */
  freeBalance: number | null;
};

export type PackCancellationPreview = {
  packPurchaseId: string;
  clientName: string;
  packName: string;
  currency: string;
  payment: 'card' | 'multibanco' | 'free';
  grossAmount: number;
  alreadyRefunded: number;
  maxRefund: number;
  expertShare: number;
  sessionsTotal: number;
  /** Sessions used, counting the upcoming ones as used (they're kept). */
  sessionsUsed: number;
  unusedValue: number;
  /** The same if the upcoming sessions are cancelled with the pack. */
  sessionsUsedIfUpcomingCancelled: number;
  unusedValueIfUpcomingCancelled: number;
  upcomingSessions: Array<{ meetingId: string; startTime: string }>;
  /**
   * Sessions booked with the pack before bookings were linked to it: not in
   * `upcomingSessions`, so they aren't cancelled with the pack.
   */
  unlinkedSessions: number;
  freeBalance: number | null;
};

// ---------------------------------------------------------------------------
// Shared helpers

type ExpertRow = {
  clerkUserId: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  stripeConnectAccountId: string | null;
};

async function loadExpert(clerkUserId: string): Promise<ExpertRow | null> {
  const expert = await db.query.UserTable.findFirst({
    where: eq(UserTable.clerkUserId, clerkUserId),
    columns: {
      clerkUserId: true,
      firstName: true,
      lastName: true,
      email: true,
      stripeConnectAccountId: true,
    },
  });
  return expert ?? null;
}

function fullName(person: { firstName: string | null; lastName: string | null }) {
  return `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();
}

type ChargeState = {
  paymentIntent: Stripe.PaymentIntent;
  charge: Stripe.Charge;
  method: 'card' | 'multibanco';
};

async function loadCharge(paymentIntentId: string): Promise<ChargeState | null> {
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ['latest_charge'],
  });
  const charge = paymentIntent.latest_charge;
  if (!charge || typeof charge === 'string') return null;
  return {
    paymentIntent,
    charge,
    method: charge.payment_method_details?.type === 'multibanco' ? 'multibanco' : 'card',
  };
}

/**
 * The expert's Stripe balance (available + pending) minus the money of their
 * other unpaid sessions: what a reversal can take without being recovered
 * from future earnings. Null when Stripe can't be read.
 */
async function freeBalanceFor({
  expert,
  currency,
  excludeTransferId,
  excludePackPurchaseId,
}: {
  expert: ExpertRow;
  currency: string;
  excludeTransferId?: number;
  excludePackPurchaseId?: string;
}): Promise<number | null> {
  if (!expert.stripeConnectAccountId) return null;
  try {
    const balance = await stripe.balance.retrieve(
      {},
      { stripeAccount: expert.stripeConnectAccountId },
    );
    const inCurrency = (items: Array<{ amount: number; currency: string }>) =>
      items
        .filter((item) => item.currency.toLowerCase() === currency.toLowerCase())
        .reduce((sum, item) => sum + item.amount, 0);
    const unpaid = await db
      .select({ id: PaymentTransferTable.id, amount: PaymentTransferTable.amount })
      .from(PaymentTransferTable)
      .where(
        and(
          eq(PaymentTransferTable.expertClerkUserId, expert.clerkUserId),
          isNull(PaymentTransferTable.payoutId),
          inArray(PaymentTransferTable.status, [
            ...ACTIVE_PAYMENT_TRANSFER_STATUSES,
            PAYMENT_TRANSFER_STATUS_COMPLETED,
          ]),
        ),
      );
    const heldForSessions = unpaid
      .filter((row) => row.id !== excludeTransferId)
      .reduce((sum, row) => sum + row.amount, 0);
    // Pack money on hold is owed to the expert later, like a session's.
    const heldForPacks = (await listHeldPacks(expert.clerkUserId, new Date()))
      .filter(
        (pack) =>
          pack.id !== excludePackPurchaseId &&
          pack.currency.toLowerCase() === currency.toLowerCase(),
      )
      .reduce((sum, pack) => {
        const gross = pack.grossAmount ?? 0;
        return sum + keptShare(pack.netAmount ?? gross, gross, pack.refundedAmount);
      }, 0);
    return (
      inCurrency(balance.available) + inCurrency(balance.pending) - heldForSessions - heldForPacks
    );
  } catch (error) {
    console.error('Could not read the expert balance for a cancellation:', error);
    return null;
  }
}

async function withLock<T>(
  key: string,
  run: () => Promise<T>,
): Promise<T | { ok: false; code: 'IN_PROGRESS' }> {
  let claimed: boolean;
  try {
    claimed = await redisManager.setNxStrict(key, new Date().toISOString(), LOCK_SECONDS);
  } catch (error) {
    // A cancellation without the lock could refund twice on a double click.
    console.error(`Cancellation lock unavailable (${key}):`, error);
    return { ok: false, code: 'IN_PROGRESS' };
  }
  if (!claimed) return { ok: false, code: 'IN_PROGRESS' };
  try {
    return await run();
  } finally {
    await redisManager.del(key).catch(() => undefined);
  }
}

/**
 * A refund this feature already made for the same session or pack, still
 * live. A retry after a crash (or with another amount) reuses it instead of
 * refunding twice.
 */
async function findCancellationRefund(
  paymentIntentId: string,
  matches: (metadata: Stripe.Metadata) => boolean,
): Promise<Stripe.Refund | null> {
  const refunds = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
  return (
    refunds.data.find(
      (refund) =>
        refund.metadata?.source === EXPERT_CANCELLATION_REFUND_SOURCE &&
        matches(refund.metadata) &&
        refund.status !== 'failed' &&
        refund.status !== 'canceled',
    ) ?? null
  );
}

/** Runs the refund; a refusal from Stripe is reported, not thrown. */
async function refundOrReport(
  params: Parameters<typeof refundForCancellation>[0],
  context: Record<string, unknown>,
): Promise<{ ok: true; refund: Stripe.Refund } | { ok: false; code: 'REFUND_REJECTED' }> {
  try {
    return { ok: true, refund: await refundForCancellation(params) };
  } catch (error) {
    if (!isRejectedRequest(error)) throw error;
    console.error('🚨 Stripe refused an expert cancellation refund:', { ...context, error });
    await alertAdmin({
      key: `cancellation-refund-rejected:${params.idempotencyKey}`,
      title: 'Stripe refused a refund an expert asked for when cancelling',
      action:
        "Nothing was cancelled. Check the expert's Connect balance and account status in Stripe, then refund the client by hand or ask the expert to try again.",
      details: {
        ...context,
        paymentIntentId: params.paymentIntentId,
        amount: params.amount,
        stripeCode: stripeErrorCode(error),
        message: error instanceof Error ? error.message : String(error),
      },
    });
    return { ok: false, code: 'REFUND_REJECTED' };
  }
}

async function requestMeta() {
  try {
    const list = await headers();
    return {
      ip: list.get('x-forwarded-for') ?? 'Unknown',
      userAgent: list.get('user-agent') ?? 'Unknown',
    };
  } catch {
    return { ip: 'Unknown', userAgent: 'Unknown' };
  }
}

const money = (cents: number, currency: string, locale: string) =>
  formatEmailAmount((cents / 100).toFixed(2), currency, normalizeLocale(locale));

// ---------------------------------------------------------------------------
// Sessions

type SessionContext = {
  meeting: typeof MeetingTable.$inferSelect;
  event: { id: string; name: string; translations: unknown; clerkUserId: string; currency: string };
  expert: ExpertRow;
  payment: SessionPaymentKind;
  currency: string;
  paidAmount: number;
  alreadyRefunded: number;
  maxRefund: number;
  /** The charge a refund comes from: the session's own, or its pack's. */
  refundSource: {
    paymentIntentId: string;
    charge: ChargeState;
    expertShare: number;
    pack: typeof PackPurchaseTable.$inferSelect | null;
  } | null;
  transfer: typeof PaymentTransferTable.$inferSelect | null;
};

async function loadSessionContext(
  meetingId: string,
  clerkUserId: string,
): Promise<SessionContext | { error: CancellationErrorCode }> {
  const meeting = await db.query.MeetingTable.findFirst({
    where: and(eq(MeetingTable.id, meetingId), eq(MeetingTable.clerkUserId, clerkUserId)),
  });
  if (!meeting) return { error: 'NOT_FOUND' };

  const [event, expert] = await Promise.all([
    db.query.EventTable.findFirst({
      where: eq(EventTable.id, meeting.eventId),
      columns: { id: true, name: true, translations: true, clerkUserId: true, currency: true },
    }),
    loadExpert(clerkUserId),
  ]);
  if (!event || !expert) return { error: 'NOT_FOUND' };

  const base = { meeting, event, expert, transfer: null };

  // A session booked with a pack code: refunds come from the pack's payment,
  // up to this session's share of it.
  if (meeting.packPurchaseId) {
    const pack = await db.query.PackPurchaseTable.findFirst({
      where: eq(PackPurchaseTable.id, meeting.packPurchaseId),
    });
    const chargeState = pack?.stripePaymentIntentId
      ? await loadCharge(pack.stripePaymentIntentId)
      : null;
    if (!pack || !chargeState) {
      return {
        ...base,
        payment: 'pack',
        currency: pack?.currency ?? event.currency,
        paidAmount: 0,
        alreadyRefunded: meeting.refundedAmount,
        maxRefund: 0,
        refundSource: null,
      };
    }
    const gross = chargeState.charge.amount;
    const share = packSessionShare({ grossAmount: gross, sessionsTotal: pack.maxRedemptions });
    return {
      ...base,
      payment: 'pack',
      currency: chargeState.charge.currency,
      paidAmount: share,
      alreadyRefunded: meeting.refundedAmount,
      maxRefund: Math.min(
        Math.max(share - meeting.refundedAmount, 0),
        maxRefundable(gross, chargeState.charge.amount_refunded),
      ),
      refundSource: {
        paymentIntentId: pack.stripePaymentIntentId!,
        charge: chargeState,
        expertShare: gross - (chargeState.paymentIntent.application_fee_amount ?? 0),
        pack,
      },
    };
  }

  if (!meeting.stripePaymentIntentId) {
    return {
      ...base,
      payment: 'free',
      currency: event.currency,
      paidAmount: 0,
      alreadyRefunded: 0,
      maxRefund: 0,
      refundSource: null,
    };
  }

  if (meeting.stripePaymentStatus === 'pending') {
    return {
      ...base,
      payment: 'awaiting_payment',
      currency: event.currency,
      paidAmount: 0,
      alreadyRefunded: 0,
      maxRefund: 0,
      refundSource: null,
    };
  }

  const [chargeState, transfer] = await Promise.all([
    loadCharge(meeting.stripePaymentIntentId),
    db.query.PaymentTransferTable.findFirst({
      where: eq(PaymentTransferTable.paymentIntentId, meeting.stripePaymentIntentId),
    }),
  ]);
  if (!chargeState) return { error: 'PAYMENT_NOT_SETTLED' };
  const gross = chargeState.charge.amount;
  const { expertAmount } = parsePaymentMetadata(chargeState.paymentIntent);
  // Never the payout row's amount: an earlier refund may already have reduced it.
  const expertShare =
    expertAmount ?? gross - (chargeState.paymentIntent.application_fee_amount ?? 0);
  return {
    ...base,
    transfer: transfer ?? null,
    payment: chargeState.method,
    currency: chargeState.charge.currency,
    paidAmount: gross,
    alreadyRefunded: chargeState.charge.amount_refunded,
    maxRefund: maxRefundable(gross, chargeState.charge.amount_refunded),
    refundSource: {
      paymentIntentId: meeting.stripePaymentIntentId,
      charge: chargeState,
      expertShare,
      pack: null,
    },
  };
}

/** Why a session can't be cancelled now, or null. */
function sessionBlocker(context: SessionContext, now: Date): CancellationErrorCode | null {
  const { meeting } = context;
  if (!isMeetingHappening(meeting)) return 'ALREADY_CANCELLED';
  if (meeting.startTime <= now) return 'SESSION_STARTED';
  if (meeting.stripePaymentStatus === 'processing') return 'PAYMENT_NOT_SETTLED';
  if (context.refundSource?.charge.charge.disputed) return 'DISPUTED';
  return null;
}

export async function previewSessionCancellation(
  meetingId: string,
  clerkUserId: string,
): Promise<
  { ok: true; preview: SessionCancellationPreview } | { ok: false; code: CancellationErrorCode }
> {
  const context = await loadSessionContext(meetingId, clerkUserId);
  if ('error' in context) return { ok: false, code: context.error };
  const blocker = sessionBlocker(context, new Date());
  if (blocker) return { ok: false, code: blocker };

  const source = context.refundSource;
  const freeBalance = source
    ? await freeBalanceFor({
        expert: context.expert,
        currency: context.currency,
        excludeTransferId: context.transfer?.id,
        // A pack session's refund comes out of that pack's own held money.
        excludePackPurchaseId: source.pack?.id,
      })
    : null;
  return {
    ok: true,
    preview: {
      meetingId,
      clientName: context.meeting.guestName,
      serviceName: context.event.name,
      startTime: context.meeting.startTime.toISOString(),
      currency: context.currency,
      payment: context.payment,
      paidAmount: context.paidAmount,
      alreadyRefunded: context.alreadyRefunded,
      maxRefund: context.maxRefund,
      charge: source
        ? {
            grossAmount: source.charge.charge.amount,
            alreadyRefunded: source.charge.charge.amount_refunded,
            expertShare: source.expertShare,
          }
        : null,
      packName: source?.pack?.packNameSnapshot ?? null,
      freeBalance,
    },
  };
}

export type CancelSessionInput = {
  meetingId: string;
  reason: CancellationReason;
  refundMode: RefundMode;
  /** Cents, for a partial refund. */
  refundAmount?: number;
  note?: string;
};

export async function cancelSession(
  clerkUserId: string,
  input: CancelSessionInput,
): Promise<CancellationResult> {
  const context = await loadSessionContext(input.meetingId, clerkUserId);
  if ('error' in context) return { ok: false, code: context.error };
  const blocker = sessionBlocker(context, new Date());
  if (blocker) return { ok: false, code: blocker };

  return withLock(`cancel:meeting:${context.meeting.id}`, async () => {
    // An earlier attempt refunded but didn't finish: finish it with that refund.
    const existing = context.refundSource
      ? await findCancellationRefund(
          context.refundSource.paymentIntentId,
          (metadata) => metadata.meetingId === context.meeting.id,
        )
      : null;
    if (existing) {
      return runSessionCancellation(clerkUserId, context, input, existing.amount, existing);
    }
    const decision = resolveRefundAmount({
      reason: input.reason,
      mode: input.refundMode,
      amount: input.refundAmount,
      maxRefund: context.maxRefund,
    });
    if (!decision.ok) return { ok: false, code: decision.code };
    return runSessionCancellation(clerkUserId, context, input, decision.amount, null);
  });
}

async function runSessionCancellation(
  clerkUserId: string,
  context: SessionContext,
  input: CancelSessionInput,
  refundAmount: number,
  existingRefund: Stripe.Refund | null,
): Promise<CancellationResult> {
  const { meeting, expert } = context;
  const source = context.refundSource;
  const now = new Date();

  // Re-read inside the lock: another tab may have cancelled it meanwhile.
  const fresh = await db.query.MeetingTable.findFirst({
    where: eq(MeetingTable.id, meeting.id),
    columns: { cancelledAt: true, stripePaymentStatus: true },
  });
  if (!fresh || !isMeetingHappening(fresh)) return { ok: false, code: 'ALREADY_CANCELLED' };

  // An unpaid Multibanco voucher: stop it so it can't be paid any more.
  if (context.payment === 'awaiting_payment' && meeting.stripePaymentIntentId) {
    try {
      await stripe.paymentIntents.cancel(meeting.stripePaymentIntentId, {
        cancellation_reason: 'requested_by_customer',
      });
    } catch (error) {
      const paymentIntent = await stripe.paymentIntents.retrieve(meeting.stripePaymentIntentId);
      if (paymentIntent.status === 'succeeded' || paymentIntent.status === 'processing') {
        // Paid meanwhile: the expert must cancel it again as a paid session.
        return { ok: false, code: 'PAYMENT_NOT_SETTLED' };
      }
      if (paymentIntent.status !== 'canceled') throw error;
    }
  }

  const freeBalance =
    source && refundAmount > 0
      ? await freeBalanceFor({
          expert,
          currency: context.currency,
          excludeTransferId: context.transfer?.id,
          excludePackPurchaseId: source.pack?.id,
        })
      : null;
  const split = source
    ? splitRefund({
        grossAmount: source.charge.charge.amount,
        // The charge already counts an earlier attempt's refund.
        alreadyRefunded: source.charge.charge.amount_refunded - (existingRefund?.amount ?? 0),
        refundAmount,
        expertShare: source.expertShare,
      })
    : null;
  const fromFutureEarnings = Boolean(
    split && freeBalance !== null && split.expertGivesBack > Math.max(freeBalance, 0),
  );

  let refund: Stripe.Refund | null = existingRefund;
  let refundedOnCharge: number | null = null;
  if (source && existingRefund) {
    refundedOnCharge = await syncRefundedAmounts(source.paymentIntentId);
  } else if (source && refundAmount > 0) {
    const outcome = await refundOrReport(
      {
        paymentIntentId: source.paymentIntentId,
        amount: refundAmount,
        idempotencyKey: `expert-cancel:meeting:${meeting.id}:${refundAmount}`,
        metadata: {
          meetingId: meeting.id,
          ...(source.pack ? { packPurchaseId: source.pack.id } : {}),
          cancellation_reason: input.reason,
          refund_percentage: String(refundPercentage(refundAmount, context.paidAmount)),
          cancelled_by: clerkUserId,
        },
      },
      { meetingId: meeting.id, expert: clerkUserId },
    );
    if (!outcome.ok) return outcome;
    refund = outcome.refund;
    refundedOnCharge = await syncRefundedAmounts(source.paymentIntentId);
  }

  const ownPaymentFullyRefunded = Boolean(
    source &&
      !source.pack &&
      refundedOnCharge !== null &&
      refundedOnCharge >= source.charge.charge.amount,
  );
  await db
    .update(MeetingTable)
    .set({
      cancelledAt: now,
      cancelledBy: clerkUserId,
      cancellationReason: input.reason,
      cancellationNote: input.note?.trim() || null,
      refundedAmount: source?.pack
        ? meeting.refundedAmount + refundAmount
        : (refundedOnCharge ?? meeting.refundedAmount),
      ...(refund ? { stripeRefundId: refund.id } : {}),
      ...(ownPaymentFullyRefunded ? { stripePaymentStatus: 'refunded' as const } : {}),
      updatedAt: now,
    })
    .where(and(eq(MeetingTable.id, meeting.id), isNull(MeetingTable.cancelledAt)));

  // The payout row follows what the expert still holds for this session.
  if (context.transfer && source && !source.pack && refundAmount > 0 && refundedOnCharge !== null) {
    if (ownPaymentFullyRefunded) {
      await db
        .update(PaymentTransferTable)
        .set({ status: PAYMENT_TRANSFER_STATUS_REFUNDED, updated: now })
        .where(
          and(
            eq(PaymentTransferTable.id, context.transfer.id),
            ne(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_REFUNDED),
          ),
        );
    } else {
      await recordReleasedShare(context.transfer, {
        targetAmount: keptShare(source.expertShare, source.charge.charge.amount, refundedOnCharge),
        keptGrossAmount: source.charge.charge.amount - refundedOnCharge,
      });
    }
  }

  const calendarRemoved = await removeInvite(meeting);
  const meta = await requestMeta();

  after(async () => {
    await sendSessionCancellationEmails({
      context,
      reason: input.reason,
      note: input.note?.trim() || undefined,
      refundAmount,
      split,
      fromFutureEarnings,
    });
    await logAuditEvent(
      clerkUserId,
      'MEETING_CANCELLED',
      'meeting',
      meeting.id,
      { stripePaymentStatus: meeting.stripePaymentStatus, refundedAmount: meeting.refundedAmount },
      {
        reason: input.reason,
        refundAmount,
        refundId: refund?.id ?? null,
        packPurchaseId: source?.pack?.id ?? null,
        calendarRemoved,
        fromFutureEarnings,
      },
      meta.ip,
      meta.userAgent,
    );
  });

  return {
    ok: true,
    refundedAmount: refundAmount,
    currency: context.currency,
    calendarRemoved,
    fromFutureEarnings,
  };
}

/** Removes the session's invite; false (and an admin alert) when it couldn't. */
async function removeInvite(meeting: typeof MeetingTable.$inferSelect): Promise<boolean> {
  try {
    await GoogleCalendarService.getInstance().cancelMeetingEvent(meeting);
    return true;
  } catch (error) {
    console.error(
      `Could not remove the calendar invite of cancelled meeting ${meeting.id}:`,
      error,
    );
    await alertAdmin({
      key: `cancellation-calendar:${meeting.id}`,
      title: 'A cancelled session is still in the calendar',
      action:
        "Delete the event from the expert's Google Calendar (the client was emailed about the cancellation).",
      details: {
        meetingId: meeting.id,
        expert: meeting.clerkUserId,
        startTime: meeting.startTime.toISOString(),
        message: error instanceof Error ? error.message : String(error),
      },
    });
    return false;
  }
}

function refundMethodFor(
  payment: SessionPaymentKind,
  refundAmount: number,
): 'card' | 'multibanco' | 'pack' | 'none' {
  switch (payment) {
    case 'card':
    case 'multibanco':
      return refundAmount > 0 ? payment : 'none';
    case 'pack':
      return 'pack';
    case 'free':
    case 'awaiting_payment':
      return 'none';
    default: {
      const unhandled: never = payment;
      throw new Error(`Unknown payment kind: ${String(unhandled)}`);
    }
  }
}

async function sendSessionCancellationEmails({
  context,
  reason,
  note,
  refundAmount,
  split,
  fromFutureEarnings,
}: {
  context: SessionContext;
  reason: CancellationReason;
  note?: string;
  refundAmount: number;
  split: ReturnType<typeof splitRefund> | null;
  fromFutureEarnings: boolean;
}) {
  const { meeting, event, expert, currency } = context;
  const expertName = fullName(expert) || 'Expert';
  const refundMethod = refundMethodFor(context.payment, refundAmount);
  const paid = context.paidAmount > 0;
  const end = meeting.endTime;

  try {
    const clientLocale = normalizeLocale(meeting.locale);
    const start = emailDateParts(meeting.startTime, meeting.timezone, clientLocale);
    const endParts = emailDateParts(end, meeting.timezone, clientLocale);
    await triggerWorkflow({
      workflowId: 'appointment-cancelled',
      to: {
        subscriberId: `guest_meeting_${meeting.id}`,
        email: meeting.guestEmail,
        firstName: meeting.guestName.split(' ')[0] || undefined,
      },
      payload: {
        recipient: 'client',
        recipientName: meeting.guestName,
        expertName,
        clientName: meeting.guestName,
        serviceName: await localizeEventName(event, clientLocale),
        appointmentDate: start.date,
        appointmentTime: `${start.time} – ${endParts.time}`,
        timezone: start.timeZone,
        reason,
        note,
        paidAmount: paid ? money(context.paidAmount, currency, clientLocale) : undefined,
        refundAmount: refundAmount > 0 ? money(refundAmount, currency, clientLocale) : undefined,
        refundPercentage:
          refundAmount > 0 && paid ? refundPercentage(refundAmount, context.paidAmount) : undefined,
        refundMethod,
        locale: clientLocale,
      },
      transactionId: `session-cancelled-client-${meeting.id}`,
    });
  } catch (error) {
    console.error(`Cancellation email to the client of meeting ${meeting.id} failed:`, error);
  }

  try {
    const [expertLocale, expertTimezone] = await Promise.all([
      getExpertLocale(expert.clerkUserId),
      getExpertTimezone(expert.clerkUserId),
    ]);
    const start = emailDateParts(meeting.startTime, expertTimezone, expertLocale);
    const endParts = emailDateParts(end, expertTimezone, expertLocale);
    await triggerWorkflow({
      workflowId: 'appointment-cancelled',
      to: {
        subscriberId: expert.clerkUserId,
        email: expert.email,
        firstName: expert.firstName ?? undefined,
      },
      payload: {
        recipient: 'expert',
        recipientName: expertName,
        expertName,
        clientName: meeting.guestName,
        serviceName: await localizeEventName(event, expertLocale),
        appointmentDate: start.date,
        appointmentTime: `${start.time} – ${endParts.time}`,
        timezone: start.timeZone,
        reason,
        note,
        paidAmount: paid ? money(context.paidAmount, currency, expertLocale) : undefined,
        refundAmount: refundAmount > 0 ? money(refundAmount, currency, expertLocale) : undefined,
        refundPercentage:
          refundAmount > 0 && paid ? refundPercentage(refundAmount, context.paidAmount) : undefined,
        refundMethod,
        expertGivesBack:
          split && split.expertGivesBack > 0
            ? money(split.expertGivesBack, currency, expertLocale)
            : undefined,
        expertKeeps:
          split && context.payment !== 'pack'
            ? money(split.expertKeeps, currency, expertLocale)
            : undefined,
        fromFutureEarnings,
        locale: expertLocale,
      },
      transactionId: `session-cancelled-expert-${meeting.id}`,
    });
  } catch (error) {
    console.error(`Cancellation email to the expert of meeting ${meeting.id} failed:`, error);
  }
}

// ---------------------------------------------------------------------------
// Packs

type PackContext = {
  pack: typeof PackPurchaseTable.$inferSelect;
  packName: string;
  expert: ExpertRow;
  charge: ChargeState | null;
  currency: string;
  grossAmount: number;
  alreadyRefunded: number;
  maxRefund: number;
  expertShare: number;
  sessionsUsed: number;
  unusedValue: number;
  sessionsUsedIfUpcomingCancelled: number;
  unusedValueIfUpcomingCancelled: number;
  upcoming: Array<typeof MeetingTable.$inferSelect>;
  unlinkedSessions: number;
  /** Every session linked to the pack when it was read. */
  linkedMeetingIds: string[];
};

async function loadPackContext(
  packPurchaseId: string,
  clerkUserId: string,
): Promise<PackContext | { error: CancellationErrorCode }> {
  const [row] = await db
    .select({ pack: PackPurchaseTable, packName: SessionPackTable.name })
    .from(PackPurchaseTable)
    .innerJoin(SessionPackTable, eq(SessionPackTable.id, PackPurchaseTable.packId))
    .where(
      and(
        eq(PackPurchaseTable.id, packPurchaseId),
        or(
          eq(PackPurchaseTable.expertClerkUserId, clerkUserId),
          eq(SessionPackTable.clerkUserId, clerkUserId),
        ),
      ),
    )
    .limit(1);
  if (!row) return { error: 'NOT_FOUND' };
  const expert = await loadExpert(clerkUserId);
  if (!expert) return { error: 'NOT_FOUND' };

  const { pack } = row;
  const [charge, linkedMeetings] = await Promise.all([
    pack.stripePaymentIntentId ? loadCharge(pack.stripePaymentIntentId) : Promise.resolve(null),
    db.query.MeetingTable.findMany({ where: eq(MeetingTable.packPurchaseId, pack.id) }),
  ]);
  const happening = linkedMeetings.filter(isMeetingHappening);
  const now = Date.now();
  const upcoming = happening
    .filter((meeting) => meeting.startTime.getTime() > now)
    .toSorted((a, b) => a.startTime.getTime() - b.startTime.getTime());
  const sessionsUsed = Math.min(
    Math.max(pack.redemptionsUsed, happening.length),
    pack.maxRedemptions,
  );
  // Cancelling the upcoming sessions too gives them back as unused.
  const sessionsUsedIfUpcomingCancelled = Math.max(sessionsUsed - upcoming.length, 0);
  const grossAmount = charge?.charge.amount ?? 0;
  const alreadyRefunded = charge?.charge.amount_refunded ?? pack.refundedAmount;
  const unusedValueFor = (used: number) =>
    unusedPackValue({
      grossAmount,
      alreadyRefunded,
      sessionsTotal: pack.maxRedemptions,
      sessionsUsed: used,
    });
  return {
    pack,
    packName: pack.packNameSnapshot ?? row.packName,
    expert,
    charge,
    currency: charge?.charge.currency ?? pack.currency ?? 'eur',
    grossAmount,
    alreadyRefunded,
    maxRefund: maxRefundable(grossAmount, alreadyRefunded),
    expertShare: grossAmount - (charge?.paymentIntent.application_fee_amount ?? 0),
    sessionsUsed,
    unusedValue: unusedValueFor(sessionsUsed),
    sessionsUsedIfUpcomingCancelled,
    unusedValueIfUpcomingCancelled: unusedValueFor(sessionsUsedIfUpcomingCancelled),
    upcoming,
    unlinkedSessions: Math.max(pack.redemptionsUsed - linkedMeetings.length, 0),
    linkedMeetingIds: linkedMeetings.map((meeting) => meeting.id),
  };
}

function packBlocker(context: PackContext): CancellationErrorCode | null {
  if (context.pack.status === 'cancelled') return 'ALREADY_CANCELLED';
  if (context.charge?.charge.disputed) return 'DISPUTED';
  return null;
}

export async function previewPackCancellation(
  packPurchaseId: string,
  clerkUserId: string,
): Promise<
  { ok: true; preview: PackCancellationPreview } | { ok: false; code: CancellationErrorCode }
> {
  const context = await loadPackContext(packPurchaseId, clerkUserId);
  if ('error' in context) return { ok: false, code: context.error };
  const blocker = packBlocker(context);
  if (blocker) return { ok: false, code: blocker };
  return {
    ok: true,
    preview: {
      packPurchaseId,
      clientName: context.pack.buyerName ?? context.pack.buyerEmail,
      packName: context.packName,
      currency: context.currency,
      payment: context.charge ? context.charge.method : 'free',
      grossAmount: context.grossAmount,
      alreadyRefunded: context.alreadyRefunded,
      maxRefund: context.maxRefund,
      expertShare: context.expertShare,
      sessionsTotal: context.pack.maxRedemptions,
      sessionsUsed: context.sessionsUsed,
      unusedValue: context.unusedValue,
      sessionsUsedIfUpcomingCancelled: context.sessionsUsedIfUpcomingCancelled,
      unusedValueIfUpcomingCancelled: context.unusedValueIfUpcomingCancelled,
      upcomingSessions: context.upcoming.map((meeting) => ({
        meetingId: meeting.id,
        startTime: meeting.startTime.toISOString(),
      })),
      unlinkedSessions: context.unlinkedSessions,
      freeBalance: context.charge
        ? await freeBalanceFor({
            expert: context.expert,
            currency: context.currency,
            excludePackPurchaseId: context.pack.id,
          })
        : null,
    },
  };
}

export type PackRefundMode = RefundMode | 'unused';

export type CancelPackInput = {
  packPurchaseId: string;
  reason: CancellationReason;
  refundMode: PackRefundMode;
  refundAmount?: number;
  note?: string;
  /** Also cancel the upcoming sessions booked with the pack (otherwise they still happen). */
  cancelUpcomingSessions: boolean;
};

export async function cancelPack(
  clerkUserId: string,
  input: CancelPackInput,
): Promise<CancellationResult> {
  const context = await loadPackContext(input.packPurchaseId, clerkUserId);
  if ('error' in context) return { ok: false, code: context.error };
  const blocker = packBlocker(context);
  if (blocker) return { ok: false, code: blocker };

  return withLock(`cancel:pack:${context.pack.id}`, async () => {
    // An earlier attempt refunded but didn't finish: finish it with that refund.
    const existing = context.pack.stripePaymentIntentId
      ? await findCancellationRefund(
          context.pack.stripePaymentIntentId,
          (metadata) => metadata.packPurchaseId === context.pack.id && !metadata.meetingId,
        )
      : null;
    if (existing) {
      // Keep the choice the refund was priced on (cancel the booked sessions
      // or not), whatever this retry asked.
      const pricedChoice = existing.metadata?.cancel_upcoming;
      const cancelUpcomingSessions =
        pricedChoice === 'true' || pricedChoice === 'false'
          ? pricedChoice === 'true'
          : input.cancelUpcomingSessions;
      return runPackCancellation(
        clerkUserId,
        context,
        { ...input, cancelUpcomingSessions },
        existing.amount,
        existing,
      );
    }

    // Check what the expert asked before anything changes.
    const choice = packRefundAmount(context, input);
    if (!choice.ok) return { ok: false, code: choice.code };

    // The code stops working first, then the pack is read again: a session
    // booked while the dialog was open counts as used (or is cancelled with
    // the pack) instead of being refunded as unused and still happening.
    await setPromotionCodeActive(context.pack.stripePromotionCodeId, false);
    let keepCodeOff = false;
    try {
      const current = await loadPackContext(input.packPurchaseId, clerkUserId);
      if ('error' in current) return { ok: false, code: current.error };
      const blocker = packBlocker(current);
      if (blocker) {
        keepCodeOff = blocker === 'ALREADY_CANCELLED';
        return { ok: false, code: blocker };
      }
      const amount = packRefundAmount(current, input);
      if (!amount.ok) return { ok: false, code: amount.code };
      // From here runPackCancellation switches the code back on if needed.
      keepCodeOff = true;
      return await runPackCancellation(clerkUserId, current, input, amount.amount, null);
    } finally {
      if (!keepCodeOff) {
        await setPromotionCodeActive(context.pack.stripePromotionCodeId, true).catch((error) =>
          console.error(`Could not re-activate the code of pack ${context.pack.id}:`, error),
        );
      }
    }
  });
}

/**
 * The refund for a pack cancellation, checked against the rules. When the
 * expert can't continue, the client gets back exactly the sessions they
 * won't have: the unused ones (and the booked ones cancelled with the pack);
 * sessions already held stay paid. With nothing left to refund (a free pack,
 * or one already refunded) any choice means no refund.
 */
function packRefundAmount(
  context: PackContext,
  input: CancelPackInput,
): { ok: true; amount: number } | { ok: false; code: CancellationErrorCode } {
  const unusedValue = input.cancelUpcomingSessions
    ? context.unusedValueIfUpcomingCancelled
    : context.unusedValue;
  if (
    !allowsPartialRefund(input.reason) &&
    input.refundMode !== 'unused' &&
    context.maxRefund > 0
  ) {
    return { ok: false, code: 'UNUSED_REFUND_REQUIRED' };
  }
  // Already capped at what is still refundable; nothing unused means no refund.
  if (input.refundMode === 'unused') return { ok: true, amount: unusedValue };
  return resolveRefundAmount({
    reason: input.reason,
    mode: input.refundMode,
    amount: input.refundAmount,
    maxRefund: context.maxRefund,
  });
}

async function setPromotionCodeActive(promotionCodeId: string | null, active: boolean) {
  if (!promotionCodeId) return;
  try {
    await stripe.promotionCodes.update(promotionCodeId, { active });
  } catch (error) {
    if (stripeErrorCode(error) !== 'resource_missing') throw error;
  }
}

async function runPackCancellation(
  clerkUserId: string,
  context: PackContext,
  input: CancelPackInput,
  refundAmount: number,
  existingRefund: Stripe.Refund | null,
): Promise<CancellationResult> {
  const { pack, expert, charge } = context;
  const now = new Date();

  let refund: Stripe.Refund | null = existingRefund;
  // Until money moves nothing is cancelled: a failure switches the code back on.
  const reactivateUnlessRefunded = async () => {
    if (refund) return;
    await setPromotionCodeActive(pack.stripePromotionCodeId, true).catch((error) =>
      console.error(`Could not re-activate the code of pack ${pack.id}:`, error),
    );
  };

  try {
    const fresh = await db.query.PackPurchaseTable.findFirst({
      where: eq(PackPurchaseTable.id, pack.id),
      columns: { status: true },
    });
    if (!fresh || fresh.status === 'cancelled') return { ok: false, code: 'ALREADY_CANCELLED' };

    // The code stops working first, so no session can be booked meanwhile.
    await setPromotionCodeActive(pack.stripePromotionCodeId, false);
  } catch (error) {
    await reactivateUnlessRefunded();
    throw error;
  }

  const split = charge
    ? splitRefund({
        grossAmount: context.grossAmount,
        // The charge already counts an earlier attempt's refund.
        alreadyRefunded: context.alreadyRefunded - (existingRefund?.amount ?? 0),
        refundAmount,
        expertShare: context.expertShare,
      })
    : null;
  const freeBalance =
    charge && refundAmount > 0
      ? await freeBalanceFor({
          expert,
          currency: context.currency,
          excludePackPurchaseId: pack.id,
        })
      : null;
  const fromFutureEarnings = Boolean(
    split && freeBalance !== null && split.expertGivesBack > Math.max(freeBalance, 0),
  );

  try {
    if (charge && pack.stripePaymentIntentId && refundAmount > 0 && !existingRefund) {
      const outcome = await refundOrReport(
        {
          paymentIntentId: pack.stripePaymentIntentId,
          amount: refundAmount,
          idempotencyKey: `expert-cancel:pack:${pack.id}:${refundAmount}`,
          metadata: {
            packPurchaseId: pack.id,
            cancellation_reason: input.reason,
            refund_percentage: String(refundPercentage(refundAmount, context.grossAmount)),
            cancelled_by: clerkUserId,
            // The refund was priced on this choice: a retry must keep it.
            cancel_upcoming: String(input.cancelUpcomingSessions),
          },
        },
        { packPurchaseId: pack.id, expert: clerkUserId },
      );
      if (!outcome.ok) {
        // Nothing was cancelled: the code works again.
        await reactivateUnlessRefunded();
        return outcome;
      }
      refund = outcome.refund;
    }
    if (refund && pack.stripePaymentIntentId) await syncRefundedAmounts(pack.stripePaymentIntentId);
  } catch (error) {
    // Nothing was cancelled (or the refund is retried with the same key): the
    // code works again until the cancellation goes through.
    await reactivateUnlessRefunded();
    throw error;
  }

  await db
    .update(PackPurchaseTable)
    .set({
      status: 'cancelled',
      cancelledAt: now,
      cancellationReason: input.reason,
      cancellationNote: input.note?.trim() || null,
      ...(refund ? { stripeRefundId: refund.id } : {}),
      updatedAt: now,
    })
    .where(and(eq(PackPurchaseTable.id, pack.id), isNull(PackPurchaseTable.cancellationReason)));

  const cancelled: Array<typeof MeetingTable.$inferSelect> = [];
  const kept: Array<typeof MeetingTable.$inferSelect> = [];
  for (const meeting of context.upcoming) {
    if (!input.cancelUpcomingSessions) {
      kept.push(meeting);
      continue;
    }
    const updated = await db
      .update(MeetingTable)
      .set({
        cancelledAt: now,
        cancelledBy: clerkUserId,
        cancellationReason: input.reason,
        cancellationNote: input.note?.trim() || null,
        updatedAt: now,
      })
      .where(and(eq(MeetingTable.id, meeting.id), isNull(MeetingTable.cancelledAt)))
      .returning({ id: MeetingTable.id });
    if (updated.length > 0) cancelled.push(meeting);
  }
  const calendarRemoved = (await Promise.all(cancelled.map(removeInvite))).every(Boolean);
  await reportLatePackBookings(context);

  const meta = await requestMeta();
  after(async () => {
    await sendPackCancellationEmails({
      context,
      reason: input.reason,
      note: input.note?.trim() || undefined,
      refundAmount,
      split,
      fromFutureEarnings,
      cancelled,
      kept,
    });
    await logAuditEvent(
      clerkUserId,
      'PACK_PURCHASE_CANCELLED',
      'pack_purchase',
      pack.id,
      { status: pack.status, refundedAmount: context.alreadyRefunded },
      {
        reason: input.reason,
        refundAmount,
        refundId: refund?.id ?? null,
        cancelledSessions: cancelled.map((meeting) => meeting.id),
        calendarRemoved,
        fromFutureEarnings,
      },
      meta.ip,
      meta.userAgent,
    );
  });

  return {
    ok: true,
    refundedAmount: refundAmount,
    currency: context.currency,
    calendarRemoved,
    fromFutureEarnings,
  };
}

/**
 * A checkout that applied the pack code before it was switched off can link
 * its session to the pack after the pack was read, but before it was marked
 * cancelled (the webhook alerts when it links after). Such a session wasn't
 * priced into the refund nor cancelled with the pack: an admin decides.
 */
async function reportLatePackBookings(context: PackContext) {
  try {
    const known = new Set(context.linkedMeetingIds);
    const linked = await db.query.MeetingTable.findMany({
      where: eq(MeetingTable.packPurchaseId, context.pack.id),
      columns: { id: true, cancelledAt: true, stripePaymentStatus: true },
    });
    const late = linked.filter((meeting) => !known.has(meeting.id) && isMeetingHappening(meeting));
    if (late.length === 0) return;
    await alertAdmin({
      key: `pack-booking-after-cancellation:${context.pack.id}`,
      title: 'A session was booked with a pack code while the pack was being cancelled',
      action:
        "Ask the expert whether the session goes ahead. If not, cancel it from Bookings with no refund (the pack refund may already have paid it back: check the pack's refund in Stripe). If it does, decide whether to recover its share.",
      details: { packPurchaseId: context.pack.id, meetingIds: late.map((meeting) => meeting.id) },
    });
  } catch (error) {
    console.error(`Could not check pack ${context.pack.id} for late bookings:`, error);
  }
}

async function sendPackCancellationEmails({
  context,
  reason,
  note,
  refundAmount,
  split,
  fromFutureEarnings,
  cancelled,
  kept,
}: {
  context: PackContext;
  reason: CancellationReason;
  note?: string;
  refundAmount: number;
  split: ReturnType<typeof splitRefund> | null;
  fromFutureEarnings: boolean;
  cancelled: Array<typeof MeetingTable.$inferSelect>;
  kept: Array<typeof MeetingTable.$inferSelect>;
}) {
  const { pack, expert, currency } = context;
  const expertName = fullName(expert) || 'Expert';
  const clientName = pack.buyerName?.trim() || pack.buyerEmail;
  const refundMethod: 'card' | 'multibanco' | 'none' =
    refundAmount > 0 && context.charge ? context.charge.method : 'none';
  const sessionList = (
    meetings: Array<typeof MeetingTable.$inferSelect>,
    timeZone: string | null,
    locale: string,
  ) =>
    meetings.map((meeting) => {
      const start = emailDateParts(meeting.startTime, timeZone ?? meeting.timezone, locale);
      const end = emailDateParts(meeting.endTime, timeZone ?? meeting.timezone, locale);
      return { date: start.date, time: `${start.time} – ${end.time} (${start.timeZone})` };
    });

  const common = {
    expertName,
    clientName,
    sessionsTotal: pack.maxRedemptions,
    sessionsUsed:
      cancelled.length > 0 ? context.sessionsUsedIfUpcomingCancelled : context.sessionsUsed,
    reason,
    note,
    refundPercentage:
      refundAmount > 0 && context.grossAmount > 0
        ? refundPercentage(refundAmount, context.grossAmount)
        : undefined,
    refundMethod,
  };

  try {
    const locale = normalizeLocale(pack.locale);
    const localized = await getLocalizedPack(pack.packId, locale).catch(() => null);
    await triggerWorkflow({
      workflowId: 'pack-cancelled',
      to: {
        subscriberId: `guest_${pack.stripeCustomerId ?? pack.stripeSessionId ?? pack.id}`,
        email: pack.buyerEmail,
        firstName: pack.buyerName?.split(' ')[0] || undefined,
      },
      payload: {
        ...common,
        recipient: 'client',
        recipientName: clientName,
        packName: localized?.packName ?? context.packName,
        paidAmount: money(context.grossAmount, currency, locale),
        refundAmount: refundAmount > 0 ? money(refundAmount, currency, locale) : undefined,
        cancelledSessions: sessionList(cancelled, null, locale),
        keptSessions: sessionList(kept, null, locale),
        locale,
      },
      transactionId: `pack-cancelled-client-${pack.id}`,
    });
  } catch (error) {
    console.error(`Cancellation email to the buyer of pack ${pack.id} failed:`, error);
  }

  try {
    const [locale, timezone] = await Promise.all([
      getExpertLocale(expert.clerkUserId),
      getExpertTimezone(expert.clerkUserId),
    ]);
    const localized = await getLocalizedPack(pack.packId, locale).catch(() => null);
    await triggerWorkflow({
      workflowId: 'pack-cancelled',
      to: {
        subscriberId: expert.clerkUserId,
        email: expert.email,
        firstName: expert.firstName ?? undefined,
      },
      payload: {
        ...common,
        recipient: 'expert',
        recipientName: expertName,
        packName: localized?.packName ?? context.packName,
        paidAmount: money(context.grossAmount, currency, locale),
        refundAmount: refundAmount > 0 ? money(refundAmount, currency, locale) : undefined,
        cancelledSessions: sessionList(cancelled, timezone, locale),
        keptSessions: sessionList(kept, timezone, locale),
        expertGivesBack:
          split && split.expertGivesBack > 0
            ? money(split.expertGivesBack, currency, locale)
            : undefined,
        expertKeeps: split ? money(split.expertKeeps, currency, locale) : undefined,
        fromFutureEarnings,
        locale,
      },
      transactionId: `pack-cancelled-expert-${pack.id}`,
    });
  } catch (error) {
    console.error(`Cancellation email to the expert of pack ${pack.id} failed:`, error);
  }
}
