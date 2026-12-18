import { calculateApplicationFee } from '@/config/stripe';
import { db } from '@/drizzle/db';
import {
  EventTable,
  MeetingTable,
  PackPurchaseTable,
  PaymentTransferTable,
  ScheduleTable,
  SessionPackTable,
  UserTable,
} from '@/drizzle/schema';
import {
  PAYMENT_TRANSFER_STATUS_APPROVED,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
  PAYMENT_TRANSFER_STATUS_DISPUTED,
  PAYMENT_TRANSFER_STATUS_FAILED,
  PAYMENT_TRANSFER_STATUS_PAID_OUT,
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUS_READY,
  PAYMENT_TRANSFER_STATUS_REFUNDED,
  type PaymentTransferStatus,
} from '@/lib/constants/payment-transfers';
import { getConnectAccountBalance, getConnectAccountPayouts } from '@/lib/integrations/stripe';
import { keptShare } from '@/lib/payments/cancellation-math';
import { resolveMarketplaceAmounts } from '@/lib/payments/marketplace-amounts';
import { estimatePayout } from '@/lib/payments/payout-timeline';
import { and, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import 'server-only';

type MeetingPaymentStatus = 'pending' | 'processing' | 'succeeded' | 'failed' | 'refunded' | null;

type PaymentTransferRecord = typeof PaymentTransferTable.$inferSelect;
type PackPurchaseDbRecord = typeof PackPurchaseTable.$inferSelect;
type PackPurchaseRecord = {
  id: string;
  packId: string;
  eventId: string;
  expertClerkUserId: string | null;
  buyerEmail: string;
  buyerName: string | null;
  packNameSnapshot: string | null;
  eventNameSnapshot: string | null;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  currency: string | null;
  grossAmount: number | null;
  platformFeeAmount: number | null;
  netAmount: number | null;
  /** What the buyer got back (cents). */
  refundedAmount: number;
  /** Set when the expert cancelled the pack (null for older cancellations). */
  cancellationReason: PackPurchaseDbRecord['cancellationReason'];
  status: PackPurchaseDbRecord['status'];
  maxRedemptions: number;
  createdAt: Date;
  packName: string;
  packCurrency: string;
  packPrice: number;
};

type MeetingRecord = Pick<
  typeof MeetingTable.$inferSelect,
  | 'stripePaymentIntentId'
  | 'stripePaymentStatus'
  | 'stripeAmount'
  | 'stripeApplicationFeeAmount'
  | 'listAmount'
  | 'discountCode'
  | 'stripePayoutId'
  | 'startTime'
  | 'endTime'
  | 'guestName'
  | 'guestEmail'
  | 'eventId'
> & {
  stripePayoutPaidAt?: Date | null;
};

/** Event fields the earnings rows need (real service name, session length). */
export type EarningsEventInfo = {
  name: string;
  durationInMinutes: number;
};

export type EarningsSourceType = 'session' | 'pack';

/**
 * Where a row's money is, from the expert's point of view:
 * - `awaiting_payment`: booked with Multibanco, voucher not paid yet (not counted);
 * - `scheduled`: paid, waiting for the session to happen and be released;
 * - `available`: released, waiting for the next payout to the bank;
 * - `on_the_way`: payout sent, not in the bank yet;
 * - `paid_out`: in the bank;
 * - `refunded`, `issue` (failed/disputed; not counted);
 * - `sale`: pack sale, paid upfront into the expert's Stripe balance.
 */
export type EarningsStatusGroup =
  | 'awaiting_payment'
  | 'scheduled'
  | 'available'
  | 'on_the_way'
  | 'paid_out'
  | 'refunded'
  | 'issue'
  | 'sale';

export type EarningsRecord = {
  id: string;
  sourceType: EarningsSourceType;
  transferId: number | null;
  packPurchaseId: string | null;
  paymentIntentId: string | null;
  checkoutSessionId: string | null;
  eventId: string;
  currency: string;
  grossAmount: number;
  netAmount: number;
  platformFeeAmount: number;
  /** A discount code the client used (cents off the price; 0 without one). */
  discountAmount: number;
  discountCode: string | null;
  paidAt: Date;
  activityDate: Date;
  /** Calendar year/month (1–12) of `activityDate` in the expert's timezone. */
  activityYear: number;
  activityMonth: number;
  sessionStartTime: Date | null;
  sessionEndTime: Date | null;
  scheduledTransferTime: Date | null;
  customerName: string;
  customerEmail: string;
  /** Event or pack name; null when unknown (the page shows a generic label). */
  serviceName: string | null;
  sourceLabel: string;
  payoutId: string | null;
  /**
   * When the money reaches (or reached) the bank: Stripe's arrival date once
   * a payout exists, otherwise an estimate from the payout schedule.
   */
  bankDate: Date | null;
  bankDateIsEstimate: boolean;
  rawStatus: string;
  /** Last change of the transfer row (when a payout was created, for PAID_OUT). */
  statusUpdatedAt: Date | null;
  customerPaymentStatus: MeetingPaymentStatus;
  statusGroup: EarningsStatusGroup;
  statusLabel: string;
};

export type EarningsSummary = {
  currency: string;
  totalLineItems: number;
  totalSessions: number;
  totalPackSales: number;
  totalCustomers: number;
  grossAmount: number;
  /** Always equals scheduled + available + onTheWay + paidOut + packSales. */
  netAmount: number;
  platformFeeAmount: number;
  scheduledAmount: number;
  availableAmount: number;
  onTheWayAmount: number;
  paidOutAmount: number;
  packSalesAmount: number;
  /** Not counted in netAmount. */
  awaitingPaymentAmount: number;
  refundedAmount: number;
  issueAmount: number;
  nextPayoutDate: string | null;
};

export type EarningsMonthlySeriesItem = {
  month: number;
  label: string;
  grossAmount: number;
  netAmount: number;
  sessionNetAmount: number;
  packNetAmount: number;
  /** Sessions already in the bank. */
  paidOutAmount: number;
  /** Sessions not in the bank yet (waiting or on the way). */
  upcomingAmount: number;
};

export type EarningsCustomerBreakdownItem = {
  customerName: string;
  customerEmail: string;
  totalLineItems: number;
  sessionsCount: number;
  packSalesCount: number;
  grossAmount: number;
  netAmount: number;
  paidOutAmount: number;
  scheduledAmount: number;
  latestActivityDate: string;
};

export type StripeBalanceSummary = {
  availableAmount: number;
  pendingAmount: number;
  instantAvailableAmount: number;
  currency: string;
};

export type StripePayoutSnapshot = {
  id: string;
  amount: number;
  currency: string;
  arrivalDate: string | null;
  createdAt: string;
  status: string;
};

/** A payment to the expert's bank and the sessions it contains. */
export type EarningsPayoutGroup = StripePayoutSnapshot & {
  recordIds: string[];
  /** Part of the payout not linked to a session (pack sales, other balance). */
  otherAmount: number;
};

export type NextPayment = {
  /** `on_the_way`: a payout exists; `estimated`: from the payout schedule. */
  kind: 'on_the_way' | 'estimated';
  amount: number;
  currency: string;
  bankBy: string | null;
  recordIds: string[];
  /** Part of an on-the-way payout not linked to a session. */
  otherAmount: number;
};

export type ExpertEarningsDashboardData = {
  filters: {
    year: number;
    month: number | null;
  };
  connectAccountId: string | null;
  bankAccountLast4: string | null;
  /** Expert's timezone, for showing session times. */
  timezone: string;
  yearSummary: EarningsSummary;
  periodSummary: EarningsSummary;
  monthlySeries: EarningsMonthlySeriesItem[];
  customerBreakdown: EarningsCustomerBreakdownItem[];
  earningsLedger: EarningsRecord[];
  /** Not yet in the bank (any date), soonest first. */
  upcomingRecords: EarningsRecord[];
  nextPayment: NextPayment | null;
  payoutHistory: EarningsPayoutGroup[];
  /** Lookup for rows referenced by `nextPayment` and `payoutHistory`. */
  recordsById: Record<string, EarningsRecord>;
  stripeBalance: StripeBalanceSummary | null;
  recentPayouts: StripePayoutSnapshot[];
  /** True when Stripe was requested but could not be reached. */
  stripeUnavailable: boolean;
};

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const DEFAULT_TIMEZONE = 'Europe/Lisbon';
const DEFAULT_SESSION_MINUTES = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const COUNTED_EARNINGS_STATUSES = new Set<PaymentTransferStatus>([
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUS_APPROVED,
  PAYMENT_TRANSFER_STATUS_READY,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
  PAYMENT_TRANSFER_STATUS_PAID_OUT,
]);

/** Transfer statuses of sessions that haven't been sent to the bank yet. */
const NOT_PAID_OUT_STATUSES: PaymentTransferStatus[] = [
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUS_APPROVED,
  PAYMENT_TRANSFER_STATUS_READY,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
];

/** Groups still on their way to the bank. */
const UPCOMING_GROUPS = new Set<EarningsStatusGroup>([
  'awaiting_payment',
  'scheduled',
  'available',
  'on_the_way',
]);

/** How far back to look for paid-out sessions whose payout may still be in transit. */
const RECENT_PAYOUT_LOOKBACK_DAYS = 30;

function normalizeCurrency(currency: string | null | undefined) {
  return (currency || 'eur').toUpperCase();
}

const yearMonthFormatters = new Map<string, Intl.DateTimeFormat>();

/** Calendar year and month (1–12) of a moment in a timezone. */
export function yearMonthIn(date: Date, timeZone: string): { year: number; month: number } {
  let formatter = yearMonthFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric' });
    yearMonthFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  return {
    year: Number(parts.find((part) => part.type === 'year')?.value),
    month: Number(parts.find((part) => part.type === 'month')?.value),
  };
}

function isValidTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The expert's schedule timezone; an invalid stored value is logged. */
function resolveTimeZone(stored: string | null | undefined, clerkUserId: string) {
  const timeZone = stored || DEFAULT_TIMEZONE;
  if (isValidTimeZone(timeZone)) return timeZone;
  console.error(
    `Invalid schedule timezone "${timeZone}" for ${clerkUserId}; using ${DEFAULT_TIMEZONE}`,
  );
  return DEFAULT_TIMEZONE;
}

/** The expert's schedule timezone (Europe/Lisbon when none is set). */
export async function getExpertTimezone(clerkUserId: string): Promise<string> {
  const schedule = await db.query.ScheduleTable.findFirst({
    where: eq(ScheduleTable.clerkUserId, clerkUserId),
    columns: { timezone: true },
  });
  return resolveTimeZone(schedule?.timezone, clerkUserId);
}

export function getEarningsStatusGroup(
  transferStatus: PaymentTransferStatus,
  customerPaymentStatus: MeetingPaymentStatus,
): EarningsStatusGroup {
  if (customerPaymentStatus === 'refunded' || transferStatus === PAYMENT_TRANSFER_STATUS_REFUNDED) {
    return 'refunded';
  }

  if (
    customerPaymentStatus === 'failed' ||
    transferStatus === PAYMENT_TRANSFER_STATUS_FAILED ||
    transferStatus === PAYMENT_TRANSFER_STATUS_DISPUTED
  ) {
    return 'issue';
  }

  if (transferStatus === PAYMENT_TRANSFER_STATUS_PAID_OUT) {
    return 'paid_out';
  }

  if (transferStatus === PAYMENT_TRANSFER_STATUS_COMPLETED) {
    return 'available';
  }

  // A Multibanco booking is recorded at checkout, before the voucher is paid.
  // READY/APPROVED already mean the payment was confirmed.
  if (
    transferStatus === PAYMENT_TRANSFER_STATUS_PENDING &&
    (customerPaymentStatus === 'pending' || customerPaymentStatus === 'processing')
  ) {
    return 'awaiting_payment';
  }

  return 'scheduled';
}

export function getEarningsStatusLabel(statusGroup: EarningsStatusGroup) {
  switch (statusGroup) {
    case 'awaiting_payment':
      return 'Waiting for client payment';
    case 'scheduled':
      return 'Waiting for the session';
    case 'available':
      return 'Ready for payout';
    case 'on_the_way':
      return 'On the way to your bank';
    case 'paid_out':
      return 'In your bank';
    case 'refunded':
      return 'Refunded';
    case 'issue':
      return 'Needs attention';
    case 'sale':
      return 'Pack sale';
    default:
      return 'Waiting for the session';
  }
}

function activityPeriod(date: Date, timeZone: string) {
  const { year, month } = yearMonthIn(date, timeZone);
  return { activityYear: year, activityMonth: month };
}

export function buildEarningsRecords(
  transfers: PaymentTransferRecord[],
  meetingsByPaymentIntentId: Map<string, MeetingRecord>,
  {
    eventsById = new Map(),
    now = new Date(),
    timeZone = 'UTC',
  }: { eventsById?: Map<string, EarningsEventInfo>; now?: Date; timeZone?: string } = {},
): EarningsRecord[] {
  return transfers.map((transfer) => {
    const meeting = meetingsByPaymentIntentId.get(transfer.paymentIntentId);
    const event = eventsById.get(transfer.eventId);
    const customerPaymentStatus = meeting?.stripePaymentStatus ?? null;
    const statusGroup = getEarningsStatusGroup(transfer.status, customerPaymentStatus);
    const resolvedAmounts = resolveMarketplaceAmounts({
      actualGrossAmount: meeting?.stripeAmount,
      configuredGrossAmount: transfer.amount + transfer.platformFee,
      actualPlatformFeeAmount: meeting?.stripeApplicationFeeAmount,
      configuredPlatformFeeAmount: transfer.platformFee,
      configuredExpertAmount: transfer.amount,
    });
    const sessionStartTime = meeting?.startTime ?? transfer.sessionStartTime;
    const sessionEndTime =
      meeting?.endTime ??
      new Date(
        sessionStartTime.getTime() +
          (event?.durationInMinutes ?? DEFAULT_SESSION_MINUTES) * 60 * 1000,
      );

    // The transfer job never releases a row that still needs an admin's
    // approval, so no bank date can be promised for it yet.
    const awaitingApproval =
      statusGroup === 'scheduled' &&
      Boolean(transfer.requiresApproval) &&
      transfer.status !== PAYMENT_TRANSFER_STATUS_APPROVED;

    let bankDate: Date | null = null;
    let bankDateIsEstimate = false;
    if ((statusGroup === 'scheduled' && !awaitingApproval) || statusGroup === 'available') {
      bankDate = estimatePayout({
        released: statusGroup === 'available',
        scheduledTransferTime: transfer.scheduledTransferTime,
        sessionEndTime,
        now,
      }).bankBy;
      bankDateIsEstimate = true;
    } else if (statusGroup === 'paid_out') {
      // Stored by the payout.paid webhook; refined from Stripe when available.
      bankDate = meeting?.stripePayoutPaidAt ?? null;
    }

    const discountAmount =
      meeting?.listAmount && meeting.listAmount > resolvedAmounts.grossAmount
        ? meeting.listAmount - resolvedAmounts.grossAmount
        : 0;

    return {
      id: `session-${transfer.id}`,
      sourceType: 'session',
      transferId: transfer.id,
      packPurchaseId: null,
      paymentIntentId: transfer.paymentIntentId,
      checkoutSessionId: transfer.checkoutSessionId,
      eventId: transfer.eventId,
      currency: normalizeCurrency(transfer.currency),
      grossAmount: resolvedAmounts.grossAmount,
      netAmount: resolvedAmounts.expertAmount,
      platformFeeAmount: resolvedAmounts.platformFeeAmount,
      discountAmount,
      discountCode: discountAmount > 0 ? (meeting?.discountCode ?? null) : null,
      paidAt: transfer.created,
      activityDate: sessionStartTime,
      ...activityPeriod(sessionStartTime, timeZone),
      sessionStartTime,
      sessionEndTime,
      scheduledTransferTime: transfer.scheduledTransferTime,
      customerName: meeting?.guestName ?? transfer.guestName ?? 'Client',
      customerEmail: meeting?.guestEmail ?? transfer.guestEmail ?? '',
      // The name saved at checkout is what the client bought; the current
      // event name only fills rows saved without one.
      serviceName: transfer.serviceName || event?.name || null,
      sourceLabel: 'Session',
      payoutId: transfer.payoutId ?? meeting?.stripePayoutId ?? null,
      bankDate,
      bankDateIsEstimate,
      rawStatus: transfer.status,
      statusUpdatedAt: transfer.updated ?? null,
      customerPaymentStatus,
      statusGroup,
      statusLabel: getEarningsStatusLabel(statusGroup),
    };
  });
}

export function buildPackEarningsRecords(
  purchases: PackPurchaseRecord[],
  { timeZone = 'UTC' }: { timeZone?: string } = {},
): EarningsRecord[] {
  return purchases.map((purchase) => {
    const paidAmount = purchase.grossAmount ?? purchase.packPrice;
    const paidFee = purchase.platformFeeAmount ?? calculateApplicationFee(purchase.packPrice);
    const paidNet = purchase.netAmount ?? Math.max(paidAmount - paidFee, 0);
    // A refund takes back the same part of the expert's share and of the fee.
    // Packs cancelled before experts could cancel them stay as they were
    // shown (a sale that doesn't count). Refunded in full, the row shows what
    // was refunded (like a refunded session); in part, what the expert keeps.
    const legacyCancelled = purchase.status === 'cancelled' && !purchase.cancellationReason;
    const refunded = legacyCancelled ? 0 : Math.min(purchase.refundedAmount, paidAmount);
    const fullyRefunded = paidAmount > 0 && refunded >= paidAmount;
    const grossAmount = fullyRefunded ? paidAmount : paidAmount - refunded;
    const netAmount = fullyRefunded ? paidNet : keptShare(paidNet, paidAmount, refunded);
    const platformFeeAmount = Math.max(grossAmount - netAmount, 0);
    const statusGroup: EarningsStatusGroup = fullyRefunded ? 'refunded' : 'sale';
    const activityDate = purchase.createdAt;
    const serviceName = purchase.packNameSnapshot ?? purchase.packName ?? null;

    return {
      id: `pack-${purchase.id}`,
      sourceType: 'pack',
      transferId: null,
      packPurchaseId: purchase.id,
      paymentIntentId: purchase.stripePaymentIntentId,
      checkoutSessionId: purchase.stripeSessionId,
      eventId: purchase.eventId,
      currency: normalizeCurrency(purchase.currency ?? purchase.packCurrency),
      grossAmount,
      netAmount,
      platformFeeAmount,
      discountAmount: 0,
      discountCode: null,
      paidAt: purchase.createdAt,
      activityDate,
      ...activityPeriod(activityDate, timeZone),
      sessionStartTime: null,
      sessionEndTime: null,
      scheduledTransferTime: null,
      customerName: purchase.buyerName ?? purchase.buyerEmail ?? 'Client',
      customerEmail: purchase.buyerEmail,
      serviceName,
      sourceLabel: 'Pack sale',
      payoutId: null,
      bankDate: null,
      bankDateIsEstimate: false,
      rawStatus:
        purchase.status === 'cancelled' && !legacyCancelled
          ? PACK_CANCELLED_WITH_SHARE_KEPT
          : purchase.status,
      statusUpdatedAt: null,
      customerPaymentStatus: null,
      statusGroup,
      statusLabel: getEarningsStatusLabel(statusGroup),
    };
  });
}

/**
 * Applies live Stripe payout state to paid-out sessions: a payout that hasn't
 * reached the bank yet is "on the way", and Stripe's arrival date is used.
 * A failed or canceled payout is shown as needing attention until the payout
 * webhook puts the session back in the queue.
 */
export function applyPayoutStatuses(
  records: EarningsRecord[],
  payouts: StripePayoutSnapshot[],
): EarningsRecord[] {
  if (payouts.length === 0) return records;
  const payoutsById = new Map(payouts.map((payout) => [payout.id, payout]));

  return records.map((record) => {
    if (record.statusGroup !== 'paid_out' || !record.payoutId) return record;
    const payout = payoutsById.get(record.payoutId);
    if (!payout) return record;

    const arrival = payout.arrivalDate ? new Date(payout.arrivalDate) : record.bankDate;
    let statusGroup: EarningsStatusGroup = 'paid_out';
    if (payout.status === 'pending' || payout.status === 'in_transit') statusGroup = 'on_the_way';
    if (payout.status === 'failed' || payout.status === 'canceled') statusGroup = 'issue';

    return {
      ...record,
      statusGroup,
      statusLabel: getEarningsStatusLabel(statusGroup),
      bankDate: statusGroup === 'issue' ? null : arrival,
      bankDateIsEstimate: false,
    };
  });
}

/** A payout normally reaches the bank well within this many days. */
const PAYOUT_ARRIVAL_DAYS = 7;

/**
 * Without live Stripe data: the payout job marks a session PAID_OUT when it
 * sends the payout, and the payout.paid webhook stores the arrival date. A
 * recent payout without that date hasn't reached the bank yet.
 */
export function applyDatabasePayoutStatuses(
  records: EarningsRecord[],
  now: Date,
): EarningsRecord[] {
  const cutoff = now.getTime() - PAYOUT_ARRIVAL_DAYS * DAY_MS;
  return records.map((record) => {
    if (
      record.statusGroup !== 'paid_out' ||
      !record.payoutId ||
      record.bankDate ||
      !record.statusUpdatedAt ||
      record.statusUpdatedAt.getTime() < cutoff
    ) {
      return record;
    }
    return {
      ...record,
      statusGroup: 'on_the_way',
      statusLabel: getEarningsStatusLabel('on_the_way'),
    };
  });
}

/** Raw status of a pack the expert cancelled keeping part of the money. */
const PACK_CANCELLED_WITH_SHARE_KEPT = 'cancelled_share_kept';

/** Pack purchase DB status: only these count as a completed (successful) checkout for earnings. */
function isPackPurchaseSuccessfulForEarnings(rawStatus: string): boolean {
  switch (rawStatus) {
    case 'active':
    case 'fully_redeemed':
    case 'expired':
    case PACK_CANCELLED_WITH_SHARE_KEPT:
      return true;
    case 'cancelled':
      return false;
    default:
      return false;
  }
}

export function isCountedAsEarnings(record: EarningsRecord) {
  if (record.sourceType === 'pack') {
    return record.statusGroup === 'sale' && isPackPurchaseSuccessfulForEarnings(record.rawStatus);
  }

  return (
    COUNTED_EARNINGS_STATUSES.has(record.rawStatus as PaymentTransferStatus) &&
    record.statusGroup !== 'refunded' &&
    record.statusGroup !== 'issue' &&
    record.statusGroup !== 'awaiting_payment'
  );
}

function createEmptySummary(currency = 'EUR'): EarningsSummary {
  return {
    currency,
    totalLineItems: 0,
    totalSessions: 0,
    totalPackSales: 0,
    totalCustomers: 0,
    grossAmount: 0,
    netAmount: 0,
    platformFeeAmount: 0,
    scheduledAmount: 0,
    availableAmount: 0,
    onTheWayAmount: 0,
    paidOutAmount: 0,
    packSalesAmount: 0,
    awaitingPaymentAmount: 0,
    refundedAmount: 0,
    issueAmount: 0,
    nextPayoutDate: null,
  };
}

export function buildEarningsSummary(records: EarningsRecord[]): EarningsSummary {
  const currency = records[0]?.currency ?? 'EUR';
  const summary = createEmptySummary(currency);
  const countedRecords = records.filter(isCountedAsEarnings);
  const customerEmails = new Set(countedRecords.map(clientKey));

  summary.totalLineItems = countedRecords.length;
  summary.totalSessions = countedRecords.filter((record) => record.sourceType === 'session').length;
  summary.totalPackSales = countedRecords.filter((record) => record.sourceType === 'pack').length;
  summary.totalCustomers = customerEmails.size;

  for (const record of records) {
    const counted = isCountedAsEarnings(record);
    if (counted) {
      summary.grossAmount += record.grossAmount;
      summary.netAmount += record.netAmount;
      summary.platformFeeAmount += record.platformFeeAmount;
    }

    switch (record.statusGroup) {
      case 'scheduled':
      case 'available': {
        if (record.statusGroup === 'scheduled') summary.scheduledAmount += record.netAmount;
        else summary.availableAmount += record.netAmount;
        const scheduledTransferTime = record.scheduledTransferTime?.toISOString();
        if (
          scheduledTransferTime &&
          (!summary.nextPayoutDate || scheduledTransferTime < summary.nextPayoutDate)
        ) {
          summary.nextPayoutDate = scheduledTransferTime;
        }
        break;
      }
      case 'on_the_way':
        summary.onTheWayAmount += record.netAmount;
        break;
      case 'paid_out':
        summary.paidOutAmount += record.netAmount;
        break;
      case 'sale':
        if (counted) summary.packSalesAmount += record.netAmount;
        break;
      case 'awaiting_payment':
        summary.awaitingPaymentAmount += record.netAmount;
        break;
      case 'refunded':
        summary.refundedAmount += record.netAmount;
        break;
      case 'issue':
        summary.issueAmount += record.netAmount;
        break;
    }
  }

  return summary;
}

export function buildMonthlySeries(
  records: EarningsRecord[],
  year: number,
): EarningsMonthlySeriesItem[] {
  const months = MONTH_LABELS.map((label, index) => ({
    month: index + 1,
    label,
    grossAmount: 0,
    netAmount: 0,
    sessionNetAmount: 0,
    packNetAmount: 0,
    paidOutAmount: 0,
    upcomingAmount: 0,
  }));

  for (const record of records) {
    if (record.activityYear !== year || !isCountedAsEarnings(record)) {
      continue;
    }

    const month = months[record.activityMonth - 1];
    month.grossAmount += record.grossAmount;
    month.netAmount += record.netAmount;

    if (record.sourceType === 'pack') {
      month.packNetAmount += record.netAmount;
      continue;
    }

    month.sessionNetAmount += record.netAmount;
    if (record.statusGroup === 'paid_out') {
      month.paidOutAmount += record.netAmount;
    } else {
      month.upcomingAmount += record.netAmount;
    }
  }

  return months;
}

/** Normalizes a client email so one person is one client, whatever the casing. */
export function normalizeClientEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

function clientKey(record: EarningsRecord) {
  return normalizeClientEmail(record.customerEmail) || record.customerName;
}

export function buildCustomerBreakdown(records: EarningsRecord[]): EarningsCustomerBreakdownItem[] {
  const customerMap = new Map<string, EarningsCustomerBreakdownItem>();

  for (const record of records) {
    if (!isCountedAsEarnings(record)) {
      continue;
    }

    const key = clientKey(record);
    const paidOut = record.statusGroup === 'paid_out' ? record.netAmount : 0;
    const upcoming =
      record.statusGroup === 'scheduled' ||
      record.statusGroup === 'available' ||
      record.statusGroup === 'on_the_way'
        ? record.netAmount
        : 0;
    const existing = customerMap.get(key);

    if (!existing) {
      customerMap.set(key, {
        customerName: record.customerName,
        customerEmail: record.customerEmail,
        totalLineItems: 1,
        sessionsCount: record.sourceType === 'session' ? 1 : 0,
        packSalesCount: record.sourceType === 'pack' ? 1 : 0,
        grossAmount: record.grossAmount,
        netAmount: record.netAmount,
        paidOutAmount: paidOut,
        scheduledAmount: upcoming,
        latestActivityDate: record.activityDate.toISOString(),
      });
      continue;
    }

    existing.totalLineItems += 1;
    existing.packSalesCount += record.sourceType === 'pack' ? 1 : 0;
    existing.sessionsCount += record.sourceType === 'session' ? 1 : 0;
    existing.grossAmount += record.grossAmount;
    existing.netAmount += record.netAmount;
    existing.paidOutAmount += paidOut;
    existing.scheduledAmount += upcoming;

    if (record.activityDate.toISOString() > existing.latestActivityDate) {
      existing.latestActivityDate = record.activityDate.toISOString();
    }
  }

  return [...customerMap.values()].toSorted((left, right) => right.netAmount - left.netAmount);
}

function compareBankDate(left: EarningsRecord, right: EarningsRecord) {
  const leftTime = left.bankDate?.getTime() ?? Number.POSITIVE_INFINITY;
  const rightTime = right.bankDate?.getTime() ?? Number.POSITIVE_INFINITY;
  if (leftTime !== rightTime) return leftTime - rightTime;
  return (left.sessionStartTime?.getTime() ?? 0) - (right.sessionStartTime?.getTime() ?? 0);
}

/** Sessions not in the bank yet, soonest bank date first (unpaid vouchers last). */
export function buildUpcomingRecords(records: EarningsRecord[]): EarningsRecord[] {
  return records
    .filter((record) => record.sourceType === 'session' && UPCOMING_GROUPS.has(record.statusGroup))
    .toSorted(compareBankDate);
}

function linkedRecords(records: EarningsRecord[], payoutId: string) {
  return records.filter(
    (record) => record.sourceType === 'session' && record.payoutId === payoutId,
  );
}

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

/**
 * The next payment to the bank: the soonest payout already on its way, or
 * else the soonest group of sessions expected to be paid out together.
 */
export function buildNextPayment(
  payouts: StripePayoutSnapshot[],
  records: EarningsRecord[],
): NextPayment | null {
  const inTransit = payouts
    .filter((payout) => payout.status === 'pending' || payout.status === 'in_transit')
    .toSorted((left, right) => (left.arrivalDate ?? '').localeCompare(right.arrivalDate ?? ''));

  if (inTransit[0]) {
    const payout = inTransit[0];
    const linked = linkedRecords(records, payout.id);
    const linkedAmount = linked.reduce((sum, record) => sum + record.netAmount, 0);
    return {
      kind: 'on_the_way',
      amount: payout.amount,
      currency: payout.currency,
      bankBy: payout.arrivalDate,
      recordIds: linked.map((record) => record.id),
      otherAmount: Math.max(payout.amount - linkedAmount, 0),
    };
  }

  // Without live payouts: the payout sent first arrives first.
  const sent = records
    .filter((record) => record.statusGroup === 'on_the_way' && record.payoutId)
    .toSorted(
      (left, right) =>
        (left.statusUpdatedAt?.getTime() ?? 0) - (right.statusUpdatedAt?.getTime() ?? 0),
    );
  if (sent[0]) {
    const group = sent.filter((record) => record.payoutId === sent[0].payoutId);
    return {
      kind: 'on_the_way',
      amount: group.reduce((sum, record) => sum + record.netAmount, 0),
      currency: sent[0].currency,
      bankBy: sent[0].bankDate?.toISOString() ?? null,
      recordIds: group.map((record) => record.id),
      otherAmount: 0,
    };
  }

  const waiting = records
    .filter(
      (record) =>
        (record.statusGroup === 'scheduled' || record.statusGroup === 'available') &&
        record.bankDate,
    )
    .toSorted(compareBankDate);
  const first = waiting[0];
  if (!first?.bankDate) return null;

  const group = waiting.filter(
    (record) => record.bankDate && dayKey(record.bankDate) === dayKey(first.bankDate!),
  );
  return {
    kind: 'estimated',
    amount: group.reduce((sum, record) => sum + record.netAmount, 0),
    currency: first.currency,
    bankBy: first.bankDate.toISOString(),
    recordIds: group.map((record) => record.id),
    otherAmount: 0,
  };
}

function isInPeriod(date: Date, year: number, month: number | null) {
  return date.getUTCFullYear() === year && (!month || date.getUTCMonth() + 1 === month);
}

/** Payments to the bank in the period, newest first, with the sessions each contains. */
export function buildPayoutHistory(
  payouts: StripePayoutSnapshot[],
  records: EarningsRecord[],
  { year, month }: { year: number; month: number | null },
): EarningsPayoutGroup[] {
  return payouts
    .filter((payout) => payout.status !== 'canceled')
    .filter((payout) => isInPeriod(new Date(payout.arrivalDate ?? payout.createdAt), year, month))
    .toSorted((left, right) =>
      (right.arrivalDate ?? right.createdAt).localeCompare(left.arrivalDate ?? left.createdAt),
    )
    .map((payout) => {
      const linked = linkedRecords(records, payout.id);
      const linkedAmount = linked.reduce((sum, record) => sum + record.netAmount, 0);
      return {
        ...payout,
        recordIds: linked.map((record) => record.id),
        otherAmount: Math.max(payout.amount - linkedAmount, 0),
      };
    });
}

function aggregateBalanceAmounts(entries: Array<{ currency: string; amount: number }>) {
  return entries.reduce<Record<string, number>>((result, entry) => {
    const currency = normalizeCurrency(entry.currency);
    result[currency] = (result[currency] || 0) + entry.amount;
    return result;
  }, {});
}

function getPrimaryCurrency(
  records: EarningsRecord[],
  balanceCurrencyMap?: Record<string, number>,
) {
  if (records[0]?.currency) {
    return records[0].currency;
  }

  if (balanceCurrencyMap) {
    const [firstCurrency] = Object.keys(balanceCurrencyMap);
    if (firstCurrency) {
      return firstCurrency;
    }
  }

  return 'EUR';
}

function filterRecordsForPeriod(records: EarningsRecord[], month: number | null) {
  if (!month) {
    return records;
  }

  return records.filter((record) => record.activityMonth === month);
}

async function getPackPurchasesForExpert({
  clerkUserId,
  startDate,
  endDate,
}: {
  clerkUserId: string;
  /** Omit both dates for every purchase. */
  startDate?: Date;
  endDate?: Date;
}): Promise<PackPurchaseRecord[]> {
  return db
    .select({
      id: PackPurchaseTable.id,
      packId: PackPurchaseTable.packId,
      eventId: SessionPackTable.eventId,
      expertClerkUserId: PackPurchaseTable.expertClerkUserId,
      buyerEmail: PackPurchaseTable.buyerEmail,
      buyerName: PackPurchaseTable.buyerName,
      packNameSnapshot: PackPurchaseTable.packNameSnapshot,
      eventNameSnapshot: PackPurchaseTable.eventNameSnapshot,
      stripeSessionId: PackPurchaseTable.stripeSessionId,
      stripePaymentIntentId: PackPurchaseTable.stripePaymentIntentId,
      currency: PackPurchaseTable.currency,
      grossAmount: PackPurchaseTable.grossAmount,
      platformFeeAmount: PackPurchaseTable.platformFeeAmount,
      netAmount: PackPurchaseTable.netAmount,
      refundedAmount: PackPurchaseTable.refundedAmount,
      cancellationReason: PackPurchaseTable.cancellationReason,
      status: PackPurchaseTable.status,
      maxRedemptions: PackPurchaseTable.maxRedemptions,
      createdAt: PackPurchaseTable.createdAt,
      packName: SessionPackTable.name,
      packCurrency: SessionPackTable.currency,
      packPrice: SessionPackTable.price,
    })
    .from(PackPurchaseTable)
    .innerJoin(SessionPackTable, eq(PackPurchaseTable.packId, SessionPackTable.id))
    .where(
      and(
        eq(SessionPackTable.clerkUserId, clerkUserId),
        startDate ? gte(PackPurchaseTable.createdAt, startDate) : undefined,
        endDate ? lt(PackPurchaseTable.createdAt, endDate) : undefined,
      ),
    );
}

function toPayoutSnapshot(payout: {
  id: string;
  amount: number;
  currency: string;
  arrival_date: number | null;
  created: number;
  status: string;
}): StripePayoutSnapshot {
  return {
    id: payout.id,
    amount: payout.amount,
    currency: normalizeCurrency(payout.currency),
    arrivalDate: payout.arrival_date ? new Date(payout.arrival_date * 1000).toISOString() : null,
    createdAt: new Date(payout.created * 1000).toISOString(),
    status: payout.status,
  };
}

const MEETING_COLUMNS = {
  stripePaymentIntentId: true,
  stripePaymentStatus: true,
  stripeAmount: true,
  stripeApplicationFeeAmount: true,
  listAmount: true,
  discountCode: true,
  stripePayoutId: true,
  stripePayoutPaidAt: true,
  startTime: true,
  endTime: true,
  guestName: true,
  guestEmail: true,
  eventId: true,
} as const;

/** Days before a period whose payouts may still arrive inside it. */
const PAYOUT_LEAD_DAYS = 7;
/** Days after a period during which its sessions are paid out. */
const PAYOUT_TRAIL_DAYS = 14;

/**
 * Lists the payouts the page needs, in bounded windows so a long history
 * never pushes the selected period out: the period itself (with the payouts
 * of its sessions, created shortly after) and the last weeks (payouts that
 * may still be in transit).
 */
async function listRelevantPayouts(
  accountId: string,
  { periodStart, periodEnd, now }: { periodStart: Date; periodEnd: Date; now: Date },
) {
  const periodWindow = {
    createdSince: new Date(periodStart.getTime() - PAYOUT_LEAD_DAYS * DAY_MS),
    createdBefore: new Date(
      Math.min(periodEnd.getTime() + PAYOUT_TRAIL_DAYS * DAY_MS, now.getTime()),
    ),
  };
  const recentWindow = {
    createdSince: new Date(now.getTime() - RECENT_PAYOUT_LOOKBACK_DAYS * DAY_MS),
    createdBefore: now,
  };

  // The recent window is always read; the period window joins it when they
  // overlap and is skipped when it lies entirely in the future.
  const windows = [recentWindow];
  if (periodWindow.createdSince < periodWindow.createdBefore) {
    if (periodWindow.createdBefore >= recentWindow.createdSince) {
      recentWindow.createdSince = new Date(
        Math.min(periodWindow.createdSince.getTime(), recentWindow.createdSince.getTime()),
      );
    } else {
      windows.push(periodWindow);
    }
  }
  const lists = await Promise.all(
    windows.map((window) => getConnectAccountPayouts(accountId, window)),
  );

  const byId = new Map(lists.flat().map((payout) => [payout.id, payout]));
  return [...byId.values()].toSorted((left, right) => right.created - left.created);
}

type PayoutAccount = {
  stripeConnectAccountId: string | null;
  stripeBankAccountLast4: string | null;
} | null;

type StripePayoutState = {
  balance: Awaited<ReturnType<typeof getConnectAccountBalance>> | null;
  payouts: StripePayoutSnapshot[];
  /** True when Stripe was requested but could not be reached. */
  stripeUnavailable: boolean;
};

const NO_STRIPE_DATA: StripePayoutState = { balance: null, payouts: [], stripeUnavailable: false };

/** Database rows the earnings views are built from. */
type DatabaseEarnings = {
  timezone: string;
  transfers: PaymentTransferRecord[];
  packPurchases: PackPurchaseRecord[];
  meetingsByPaymentIntentId: Map<string, MeetingRecord>;
  eventsById: Map<string, EarningsEventInfo>;
};

/**
 * The database window of a calendar year. Periods are calendar months in the
 * expert's timezone, so the window is a day wider on each side and records
 * are filtered by their activity date after.
 */
function yearQueryWindow(year: number) {
  return {
    start: new Date(Date.UTC(year, 0, 1) - DAY_MS),
    end: new Date(Date.UTC(year + 1, 0, 1) + DAY_MS),
  };
}

function recentPayoutCutoff(now: Date) {
  return new Date(now.getTime() - RECENT_PAYOUT_LOOKBACK_DAYS * DAY_MS);
}

function loadPayoutAccount(clerkUserId: string): Promise<PayoutAccount> {
  return db.query.UserTable.findFirst({
    where: eq(UserTable.clerkUserId, clerkUserId),
    columns: {
      stripeConnectAccountId: true,
      stripeBankAccountLast4: true,
    },
  }).then((user) => user ?? null);
}

/** Meetings and events of the given transfers, skipping the ones already loaded. */
async function loadTransferDetails(
  transfers: PaymentTransferRecord[],
  loaded?: Pick<DatabaseEarnings, 'meetingsByPaymentIntentId' | 'eventsById'>,
) {
  const paymentIntentIds = [
    ...new Set(
      transfers
        .map((transfer) => transfer.paymentIntentId)
        .filter((paymentIntentId): paymentIntentId is string => Boolean(paymentIntentId)),
    ),
  ].filter((paymentIntentId) => !loaded?.meetingsByPaymentIntentId.has(paymentIntentId));
  const eventIds = [...new Set(transfers.map((transfer) => transfer.eventId))].filter(
    (eventId) => !loaded?.eventsById.has(eventId),
  );

  const [meetings, events] = await Promise.all([
    paymentIntentIds.length
      ? db.query.MeetingTable.findMany({
          where: inArray(MeetingTable.stripePaymentIntentId, paymentIntentIds),
          columns: MEETING_COLUMNS,
        })
      : Promise.resolve([]),
    eventIds.length
      ? db.query.EventTable.findMany({
          where: inArray(EventTable.id, eventIds),
          columns: { id: true, name: true, durationInMinutes: true },
        })
      : Promise.resolve([]),
  ]);

  const meetingsByPaymentIntentId = new Map<string, MeetingRecord>([
    ...(loaded?.meetingsByPaymentIntentId ?? []),
    ...meetings
      .filter((meeting) => Boolean(meeting.stripePaymentIntentId))
      .map((meeting) => [meeting.stripePaymentIntentId!, meeting] as const),
  ]);
  const eventsById = new Map<string, EarningsEventInfo>([
    ...(loaded?.eventsById ?? []),
    ...events.map(
      (event) =>
        [event.id, { name: event.name, durationInMinutes: event.durationInMinutes }] as const,
    ),
  ]);
  return { meetingsByPaymentIntentId, eventsById };
}

/**
 * The sessions of the years `fromYear`–`toYear`, plus anything still on its
 * way to the bank (any date) so the next payment is right across year
 * boundaries; the pack sales of those years; and their meetings and events.
 */
async function loadDatabaseEarnings({
  clerkUserId,
  fromYear,
  toYear,
  now,
}: {
  clerkUserId: string;
  fromYear: number;
  toYear: number;
  now: Date;
}): Promise<DatabaseEarnings> {
  const queryStart = yearQueryWindow(fromYear).start;
  const queryEnd = yearQueryWindow(toYear).end;

  const [schedule, transfers, packPurchases] = await Promise.all([
    db.query.ScheduleTable.findFirst({
      where: eq(ScheduleTable.clerkUserId, clerkUserId),
      columns: { timezone: true },
    }),
    db.query.PaymentTransferTable.findMany({
      where: and(
        eq(PaymentTransferTable.expertClerkUserId, clerkUserId),
        or(
          and(
            gte(PaymentTransferTable.sessionStartTime, queryStart),
            lt(PaymentTransferTable.sessionStartTime, queryEnd),
          ),
          and(
            inArray(PaymentTransferTable.status, NOT_PAID_OUT_STATUSES),
            isNull(PaymentTransferTable.payoutId),
          ),
          and(
            eq(PaymentTransferTable.status, PAYMENT_TRANSFER_STATUS_PAID_OUT),
            gte(PaymentTransferTable.updated, recentPayoutCutoff(now)),
          ),
        ),
      ),
      orderBy: (table, { desc }) => [desc(table.sessionStartTime)],
    }),
    getPackPurchasesForExpert({
      clerkUserId,
      startDate: queryStart,
      endDate: queryEnd,
    }),
  ]);

  return {
    timezone: resolveTimeZone(schedule?.timezone, clerkUserId),
    transfers,
    packPurchases,
    ...(await loadTransferDetails(transfers)),
  };
}

/**
 * The rows a single-year load of `year` would have returned, out of a load
 * that spans several years (same conditions as the query above).
 */
function selectYear(data: DatabaseEarnings, year: number, now: Date): DatabaseEarnings {
  const { start, end } = yearQueryWindow(year);
  const cutoff = recentPayoutCutoff(now);
  return {
    ...data,
    transfers: data.transfers.filter(
      (transfer) =>
        (transfer.sessionStartTime >= start && transfer.sessionStartTime < end) ||
        (NOT_PAID_OUT_STATUSES.includes(transfer.status) && transfer.payoutId === null) ||
        (transfer.status === PAYMENT_TRANSFER_STATUS_PAID_OUT && transfer.updated >= cutoff),
    ),
    packPurchases: data.packPurchases.filter(
      (purchase) => purchase.createdAt >= start && purchase.createdAt < end,
    ),
  };
}

/** Live balance and the payouts relevant to the period, from Stripe. */
async function loadStripePayoutState(
  accountId: string | null | undefined,
  { year, month, now }: { year: number; month: number | null; now: Date },
): Promise<StripePayoutState> {
  if (!accountId) return NO_STRIPE_DATA;

  const periodStart = new Date(Date.UTC(year, month ? month - 1 : 0, 1) - DAY_MS);
  const periodEnd = new Date(
    (month ? Date.UTC(year, month, 1) : Date.UTC(year + 1, 0, 1)) + DAY_MS,
  );
  try {
    const [balance, payoutList] = await Promise.all([
      getConnectAccountBalance(accountId),
      listRelevantPayouts(accountId, { periodStart, periodEnd, now }),
    ]);
    return { balance, payouts: payoutList.map(toPayoutSnapshot), stripeUnavailable: false };
  } catch (error) {
    // Shown on the page: database figures stay, live payout state is missing.
    console.error('Failed to load Stripe payout data for the earnings page:', error);
    return { ...NO_STRIPE_DATA, stripeUnavailable: true };
  }
}

/**
 * Adds the sessions of listed payouts that fall outside the loaded range
 * (e.g. a December session paid out in January), so every payout shows its
 * sessions.
 */
async function withPayoutTransfers(
  clerkUserId: string,
  data: DatabaseEarnings,
  payouts: StripePayoutSnapshot[],
): Promise<DatabaseEarnings> {
  const loadedPayoutIds = new Set(
    data.transfers.map((transfer) => transfer.payoutId).filter(Boolean),
  );
  const missingPayoutIds = payouts
    .map((payout) => payout.id)
    .filter((payoutId) => !loadedPayoutIds.has(payoutId));
  if (missingPayoutIds.length === 0) return data;

  const extraTransfers = await db.query.PaymentTransferTable.findMany({
    where: and(
      eq(PaymentTransferTable.expertClerkUserId, clerkUserId),
      inArray(PaymentTransferTable.payoutId, missingPayoutIds),
    ),
  });
  const loadedTransferIds = new Set(data.transfers.map((transfer) => transfer.id));
  const newTransfers = extraTransfers.filter((transfer) => !loadedTransferIds.has(transfer.id));
  if (newTransfers.length === 0) return data;

  return {
    ...data,
    transfers: [...data.transfers, ...newTransfers],
    ...(await loadTransferDetails(newTransfers, data)),
  };
}

function buildDashboardData({
  year,
  month,
  now,
  account,
  data,
  stripe,
}: {
  year: number;
  month: number | null;
  now: Date;
  account: PayoutAccount;
  data: DatabaseEarnings;
  stripe: StripePayoutState;
}): ExpertEarningsDashboardData {
  const { timezone, balance, payouts } = { ...data, ...stripe };

  const baseSessionRecords = buildEarningsRecords(data.transfers, data.meetingsByPaymentIntentId, {
    eventsById: data.eventsById,
    now,
    timeZone: timezone,
  });
  const payoutsAreLive = Boolean(balance);
  const sessionRecords = payoutsAreLive
    ? applyPayoutStatuses(baseSessionRecords, payouts)
    : applyDatabasePayoutStatuses(baseSessionRecords, now);
  const packRecords = buildPackEarningsRecords(data.packPurchases, { timeZone: timezone });
  const allRecords = [...sessionRecords, ...packRecords];
  const yearRecords = allRecords.filter((record) => record.activityYear === year);
  const periodRecords = filterRecordsForPeriod(yearRecords, month);
  const upcomingRecords = buildUpcomingRecords(sessionRecords);
  const nextPayment = buildNextPayment(payouts, sessionRecords);
  const payoutHistory = buildPayoutHistory(payouts, sessionRecords, { year, month });

  let stripeBalance: StripeBalanceSummary | null = null;
  if (balance) {
    const availableByCurrency = aggregateBalanceAmounts(balance.available);
    const pendingByCurrency = aggregateBalanceAmounts(balance.pending);
    const instantAvailableByCurrency = balance.instant_available
      ? aggregateBalanceAmounts(balance.instant_available)
      : {};
    const primaryCurrency = getPrimaryCurrency(yearRecords, availableByCurrency);
    stripeBalance = {
      currency: primaryCurrency,
      availableAmount: availableByCurrency[primaryCurrency] ?? 0,
      pendingAmount: pendingByCurrency[primaryCurrency] ?? 0,
      instantAvailableAmount: instantAvailableByCurrency[primaryCurrency] ?? 0,
    };
  }

  const referencedIds = new Set([
    ...(nextPayment?.recordIds ?? []),
    ...payoutHistory.flatMap((payout) => payout.recordIds),
  ]);
  const recordsById = Object.fromEntries(
    sessionRecords
      .filter((record) => referencedIds.has(record.id))
      .map((record) => [record.id, record]),
  );

  return {
    filters: {
      year,
      month,
    },
    connectAccountId: account?.stripeConnectAccountId ?? null,
    bankAccountLast4: account?.stripeBankAccountLast4 ?? null,
    timezone,
    yearSummary: buildEarningsSummary(yearRecords),
    periodSummary: buildEarningsSummary(periodRecords),
    monthlySeries: buildMonthlySeries(yearRecords, year),
    customerBreakdown: buildCustomerBreakdown(periodRecords),
    earningsLedger: periodRecords.toSorted(
      (left, right) => right.activityDate.getTime() - left.activityDate.getTime(),
    ),
    upcomingRecords,
    nextPayment,
    payoutHistory,
    recordsById,
    stripeBalance,
    recentPayouts: payouts.slice(0, 5),
    stripeUnavailable: stripe.stripeUnavailable,
  };
}

/**
 * Starts loading the earnings page for a period and returns two views of it:
 * - `database`: from the database only (no Stripe calls), ready first;
 * - `live`: the same refined with the live Stripe balance and payouts.
 * Stripe is called in parallel with the database queries, and the database
 * rows are loaded once for both. Without a Stripe account (or with
 * `includeStripe: false`) both resolve to the same data.
 */
export function loadExpertEarningsDashboard({
  clerkUserId,
  year,
  month,
  includeStripe = true,
  now = new Date(),
}: {
  clerkUserId: string;
  year: number;
  month: number | null;
  includeStripe?: boolean;
  now?: Date;
}): {
  database: Promise<ExpertEarningsDashboardData>;
  live: Promise<ExpertEarningsDashboardData>;
} {
  const accountPromise = loadPayoutAccount(clerkUserId);
  const dataPromise = loadDatabaseEarnings({ clerkUserId, fromYear: year, toYear: year, now });
  const stripePromise = includeStripe
    ? accountPromise.then((account) =>
        loadStripePayoutState(account?.stripeConnectAccountId, { year, month, now }),
      )
    : Promise.resolve(NO_STRIPE_DATA);

  const database = Promise.all([accountPromise, dataPromise]).then(([account, data]) =>
    buildDashboardData({ year, month, now, account, data, stripe: NO_STRIPE_DATA }),
  );
  const live = Promise.all([accountPromise, dataPromise, stripePromise]).then(
    async ([account, data, stripe]) =>
      stripe === NO_STRIPE_DATA
        ? database
        : buildDashboardData({
            year,
            month,
            now,
            account,
            data: await withPayoutTransfers(clerkUserId, data, stripe.payouts),
            stripe,
          }),
  );
  // Callers may await only one of the two; a failure still reaches whoever
  // awaits the other, but never as an unhandled rejection.
  database.catch(() => undefined);
  live.catch(() => undefined);

  return { database, live };
}

export async function getExpertEarningsDashboardData({
  clerkUserId,
  year,
  month,
  includeStripe = true,
  currentMonth = false,
  now = new Date(),
}: {
  clerkUserId: string;
  year: number;
  month: number | null;
  /** Use the current month in the expert's timezone instead of year/month. */
  currentMonth?: boolean;
  /**
   * Fetch the live Stripe balance and payouts.
   * Pass false when only the DB-derived summaries are needed, e.g. the
   * dashboard home preview card; payout data then comes from the database.
   */
  includeStripe?: boolean;
  now?: Date;
}): Promise<ExpertEarningsDashboardData> {
  // Look the timezone up first only when the period depends on it.
  if (currentMonth) {
    ({ year, month } = yearMonthIn(now, await getExpertTimezone(clerkUserId)));
  }

  return loadExpertEarningsDashboard({ clerkUserId, year, month, includeStripe, now }).live;
}

/**
 * Database-only earnings data for several calendar months (as
 * `getExpertEarningsDashboardData` with `includeStripe: false` returns for
 * each), loading the rows once for all of them.
 */
export async function getDatabaseEarningsForMonths({
  clerkUserId,
  months,
  now = new Date(),
}: {
  clerkUserId: string;
  months: Array<{ year: number; month: number }>;
  now?: Date;
}): Promise<ExpertEarningsDashboardData[]> {
  if (months.length === 0) return [];
  const years = months.map(({ year }) => year);
  const fromYear = Math.min(...years);
  const toYear = Math.max(...years);

  const [account, data] = await Promise.all([
    loadPayoutAccount(clerkUserId),
    loadDatabaseEarnings({ clerkUserId, fromYear, toYear, now }),
  ]);

  return months.map(({ year, month }) =>
    buildDashboardData({
      year,
      month,
      now,
      account,
      data: fromYear === toYear ? data : selectYear(data, year, now),
      stripe: NO_STRIPE_DATA,
    }),
  );
}

/**
 * Every earnings row of an expert, all time, built by the same rules as the
 * earnings page, plus the expert's schedule timezone. Database only: no
 * Stripe calls, so payouts still in transit are estimated from the database.
 */
export async function getLifetimeEarningsRecords({
  clerkUserId,
  now = new Date(),
}: {
  clerkUserId: string;
  now?: Date;
}): Promise<{ records: EarningsRecord[]; timezone: string }> {
  const [schedule, transfers, packPurchases] = await Promise.all([
    db.query.ScheduleTable.findFirst({
      where: eq(ScheduleTable.clerkUserId, clerkUserId),
      columns: { timezone: true },
    }),
    db.query.PaymentTransferTable.findMany({
      where: eq(PaymentTransferTable.expertClerkUserId, clerkUserId),
    }),
    getPackPurchasesForExpert({ clerkUserId }),
  ]);
  const timezone = resolveTimeZone(schedule?.timezone, clerkUserId);

  const paymentIntentIds = transfers
    .map((transfer) => transfer.paymentIntentId)
    .filter((paymentIntentId): paymentIntentId is string => Boolean(paymentIntentId));
  const meetings = paymentIntentIds.length
    ? await db.query.MeetingTable.findMany({
        where: inArray(MeetingTable.stripePaymentIntentId, paymentIntentIds),
        columns: MEETING_COLUMNS,
      })
    : [];
  const meetingsByPaymentIntentId = new Map(
    meetings
      .filter((meeting) => Boolean(meeting.stripePaymentIntentId))
      .map((meeting) => [meeting.stripePaymentIntentId!, meeting]),
  );

  const records = [
    ...applyDatabasePayoutStatuses(
      buildEarningsRecords(transfers, meetingsByPaymentIntentId, { now, timeZone: timezone }),
      now,
    ),
    ...buildPackEarningsRecords(packPurchases, { timeZone: timezone }),
  ];

  return { records, timezone };
}
