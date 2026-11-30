import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, PackPurchaseTable, SessionPackTable } from '@/drizzle/schema';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import {
  buildCustomerBreakdown,
  type EarningsRecord,
  type EarningsStatusGroup,
  getLifetimeEarningsRecords,
  isCountedAsEarnings,
  normalizeClientEmail,
} from '@/server/earnings';
import { asc, desc, eq } from 'drizzle-orm';
import 'server-only';

/**
 * Clients of an expert: everyone who booked a session or bought a pack, one
 * client per email whatever its casing. Money comes from the earnings
 * records, so "client paid" and "you earned" match the earnings page (paid
 * sessions and pack sales only, refunds and failed payments left out).
 */

/** How the client paid for one session. */
export type ClientSessionPayment = 'paid' | 'awaiting_payment' | 'refunded' | 'failed' | 'free';

export type ClientSession = {
  id: string;
  startTime: Date;
  endTime: Date;
  serviceName: string;
  meetingUrl: string | null;
  guestNotes: string | null;
  payment: ClientSessionPayment;
  /** What the client paid or owes (cents); null for a free session. */
  clientPaid: number | null;
  /** What the expert earns, when it counts as earnings (cents). */
  youEarn: number | null;
  /** Where that money is, as on the earnings page. */
  earningsStatus: EarningsStatusGroup | null;
  currency: string;
};

export type ClientPackStatus = 'active' | 'used_up' | 'expired' | 'cancelled';

export type ClientPack = {
  id: string;
  name: string;
  sessionsTotal: number;
  sessionsUsed: number;
  /** Sessions the client can still book (0 unless the pack is active). */
  sessionsLeft: number;
  status: ClientPackStatus;
  purchasedAt: Date;
  expiresAt: Date | null;
  clientPaid: number;
  currency: string;
};

export type ClientSummary = {
  /** Opaque, stable id used in the URL (never the email). */
  id: string;
  name: string;
  email: string;
  phone: string | null;
  /** Sessions booked, not counting failed or refunded payments. */
  sessionsCount: number;
  upcomingCount: number;
  nextSessionAt: Date | null;
  lastSessionAt: Date | null;
  /** First booking or pack purchase. */
  firstSeenAt: Date;
  /** What the client paid, by the earnings page's rules (cents). */
  clientPaid: number;
  /** What the expert earns from it (cents). */
  youEarned: number;
  /** Part of `youEarned` already in the bank. */
  paidOutAmount: number;
  currency: string;
  /** Sessions still to book across active packs. */
  packSessionsLeft: number;
  activePacksCount: number;
};

export type ClientDetail = ClientSummary & {
  /** Newest first. */
  sessions: ClientSession[];
  /** Newest first. */
  packs: ClientPack[];
};

type MeetingRow = {
  id: string;
  guestEmail: string;
  guestName: string;
  guestPhone: string | null;
  guestNotes: string | null;
  startTime: Date;
  endTime: Date;
  createdAt: Date;
  meetingUrl: string | null;
  stripePaymentIntentId: string | null;
  stripePaymentStatus: 'pending' | 'processing' | 'succeeded' | 'failed' | 'refunded' | null;
  stripeAmount: number | null;
  eventName: string;
  eventPrice: number;
  eventCurrency: string;
};

type PackRow = {
  id: string;
  buyerEmail: string;
  buyerName: string | null;
  buyerPhone: string | null;
  packNameSnapshot: string | null;
  packName: string;
  maxRedemptions: number;
  redemptionsUsed: number;
  expiresAt: Date | null;
  status: 'active' | 'fully_redeemed' | 'expired' | 'cancelled';
  grossAmount: number | null;
  packPrice: number;
  currency: string | null;
  packCurrency: string;
  createdAt: Date;
};

type ClientGroup = {
  key: string;
  /** Newest first. */
  meetings: MeetingRow[];
  /** Newest first. */
  packs: PackRow[];
  records: EarningsRecord[];
};

/** How the client paid for a session, from the meeting's payment fields. */
export function sessionPayment(
  meeting: Pick<MeetingRow, 'stripePaymentStatus' | 'stripePaymentIntentId' | 'eventPrice'>,
): ClientSessionPayment {
  switch (meeting.stripePaymentStatus) {
    case 'succeeded':
      return 'paid';
    case 'refunded':
      return 'refunded';
    case 'failed':
      return 'failed';
    default:
      // Free sessions are booked without a payment and keep the default status.
      return meeting.stripePaymentIntentId || meeting.eventPrice > 0 ? 'awaiting_payment' : 'free';
  }
}

/** A session that happened or will happen: its payment didn't fail and wasn't refunded. */
function isBookedSession(meeting: MeetingRow) {
  const payment = sessionPayment(meeting);
  return payment !== 'failed' && payment !== 'refunded';
}

function packStatus(pack: PackRow, now: Date): ClientPackStatus {
  if (pack.status === 'cancelled') return 'cancelled';
  if (pack.status === 'fully_redeemed' || pack.redemptionsUsed >= pack.maxRedemptions) {
    return 'used_up';
  }
  if (pack.status === 'expired' || (pack.expiresAt && pack.expiresAt <= now)) return 'expired';
  return 'active';
}

function toClientPack(pack: PackRow, now: Date): ClientPack {
  const status = packStatus(pack, now);
  return {
    id: pack.id,
    name: pack.packNameSnapshot ?? pack.packName,
    sessionsTotal: pack.maxRedemptions,
    sessionsUsed: Math.min(pack.redemptionsUsed, pack.maxRedemptions),
    sessionsLeft: status === 'active' ? pack.maxRedemptions - pack.redemptionsUsed : 0,
    status,
    purchasedAt: pack.createdAt,
    expiresAt: pack.expiresAt,
    clientPaid: pack.grossAmount ?? pack.packPrice,
    currency: (pack.currency ?? pack.packCurrency).toUpperCase(),
  };
}

async function loadMeetings(clerkUserId: string): Promise<MeetingRow[]> {
  return db
    .select({
      id: MeetingTable.id,
      guestEmail: MeetingTable.guestEmail,
      guestName: MeetingTable.guestName,
      guestPhone: MeetingTable.guestPhone,
      guestNotes: MeetingTable.guestNotes,
      startTime: MeetingTable.startTime,
      endTime: MeetingTable.endTime,
      createdAt: MeetingTable.createdAt,
      meetingUrl: MeetingTable.meetingUrl,
      stripePaymentIntentId: MeetingTable.stripePaymentIntentId,
      stripePaymentStatus: MeetingTable.stripePaymentStatus,
      stripeAmount: MeetingTable.stripeAmount,
      eventName: EventTable.name,
      eventPrice: EventTable.price,
      eventCurrency: EventTable.currency,
    })
    .from(MeetingTable)
    .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
    .where(eq(EventTable.clerkUserId, clerkUserId))
    .orderBy(desc(MeetingTable.startTime));
}

async function loadPacks(clerkUserId: string): Promise<PackRow[]> {
  return db
    .select({
      id: PackPurchaseTable.id,
      buyerEmail: PackPurchaseTable.buyerEmail,
      buyerName: PackPurchaseTable.buyerName,
      buyerPhone: PackPurchaseTable.buyerPhone,
      packNameSnapshot: PackPurchaseTable.packNameSnapshot,
      packName: SessionPackTable.name,
      maxRedemptions: PackPurchaseTable.maxRedemptions,
      redemptionsUsed: PackPurchaseTable.redemptionsUsed,
      expiresAt: PackPurchaseTable.expiresAt,
      status: PackPurchaseTable.status,
      grossAmount: PackPurchaseTable.grossAmount,
      packPrice: SessionPackTable.price,
      currency: PackPurchaseTable.currency,
      packCurrency: SessionPackTable.currency,
      createdAt: PackPurchaseTable.createdAt,
    })
    .from(PackPurchaseTable)
    .innerJoin(SessionPackTable, eq(PackPurchaseTable.packId, SessionPackTable.id))
    .where(eq(SessionPackTable.clerkUserId, clerkUserId))
    .orderBy(desc(PackPurchaseTable.createdAt));
}

function groupByClient(meetings: MeetingRow[], packs: PackRow[], records: EarningsRecord[]) {
  const groups = new Map<string, ClientGroup>();
  const groupFor = (email: string) => {
    const key = normalizeClientEmail(email);
    if (!key) return null;
    let group = groups.get(key);
    if (!group) {
      group = { key, meetings: [], packs: [], records: [] };
      groups.set(key, group);
    }
    return group;
  };

  for (const meeting of meetings) groupFor(meeting.guestEmail)?.meetings.push(meeting);
  for (const pack of packs) groupFor(pack.buyerEmail)?.packs.push(pack);
  for (const record of records) {
    groups.get(normalizeClientEmail(record.customerEmail))?.records.push(record);
  }
  return groups;
}

function summarize(clerkUserId: string, group: ClientGroup, now: Date): ClientSummary {
  // The most recent booking or purchase gives the name and email casing.
  const latestMeeting = group.meetings.toSorted(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  )[0];
  const latestPack = group.packs[0];
  const latestIsPack =
    latestPack && (!latestMeeting || latestPack.createdAt > latestMeeting.createdAt);
  const name =
    (latestIsPack ? latestPack.buyerName : latestMeeting?.guestName) ||
    latestMeeting?.guestName ||
    latestPack?.buyerName ||
    group.key;
  const email = (latestIsPack ? latestPack.buyerEmail : latestMeeting?.guestEmail) ?? group.key;
  const phone =
    group.meetings.find((meeting) => meeting.guestPhone)?.guestPhone ??
    group.packs.find((pack) => pack.buyerPhone)?.buyerPhone ??
    null;

  const booked = group.meetings.filter(isBookedSession);
  const upcoming = booked.filter((meeting) => meeting.startTime > now);
  const past = booked.filter((meeting) => meeting.startTime <= now);
  const firstSeen = Math.min(
    ...group.meetings.map((meeting) => meeting.createdAt.getTime()),
    ...group.packs.map((pack) => pack.createdAt.getTime()),
  );
  const [money] = buildCustomerBreakdown(group.records);
  const activePacks = group.packs
    .map((pack) => toClientPack(pack, now))
    .filter((pack) => pack.status === 'active');

  return {
    id: generateCustomerId(clerkUserId, group.key),
    name,
    email,
    phone,
    sessionsCount: booked.length,
    upcomingCount: upcoming.length,
    // Meetings are newest first: the soonest upcoming one is last.
    nextSessionAt: upcoming.at(-1)?.startTime ?? null,
    lastSessionAt: past[0]?.startTime ?? null,
    firstSeenAt: new Date(firstSeen),
    clientPaid: money?.grossAmount ?? 0,
    youEarned: money?.netAmount ?? 0,
    paidOutAmount: money?.paidOutAmount ?? 0,
    currency: group.records[0]?.currency ?? latestMeeting?.eventCurrency.toUpperCase() ?? 'EUR',
    packSessionsLeft: activePacks.reduce((sum, pack) => sum + pack.sessionsLeft, 0),
    activePacksCount: activePacks.length,
  };
}

async function loadClientGroups(clerkUserId: string, now: Date) {
  const [meetings, packs, { records, timezone }] = await Promise.all([
    loadMeetings(clerkUserId),
    loadPacks(clerkUserId),
    getLifetimeEarningsRecords({ clerkUserId, now }),
  ]);
  return { groups: groupByClient(meetings, packs, records), timezone };
}

/** Every client of the expert, plus the expert's timezone for showing dates. */
export async function getClients({
  clerkUserId,
  now = new Date(),
}: {
  clerkUserId: string;
  now?: Date;
}): Promise<{ clients: ClientSummary[]; timezone: string }> {
  const { groups, timezone } = await loadClientGroups(clerkUserId, now);
  return {
    clients: [...groups.values()].map((group) => summarize(clerkUserId, group, now)),
    timezone,
  };
}

/** One client with sessions and packs, or null when the id isn't one of the expert's clients. */
export async function getClientDetail({
  clerkUserId,
  clientId,
  now = new Date(),
}: {
  clerkUserId: string;
  clientId: string;
  now?: Date;
}): Promise<{ client: ClientDetail; timezone: string } | null> {
  const { groups, timezone } = await loadClientGroups(clerkUserId, now);
  const group = [...groups.values()].find(
    (candidate) => generateCustomerId(clerkUserId, candidate.key) === clientId,
  );
  if (!group) return null;

  const recordsByPaymentIntent = new Map(
    group.records
      .filter((record) => record.sourceType === 'session' && record.paymentIntentId)
      .map((record) => [record.paymentIntentId!, record]),
  );

  const sessions = group.meetings.map((meeting): ClientSession => {
    const record = meeting.stripePaymentIntentId
      ? recordsByPaymentIntent.get(meeting.stripePaymentIntentId)
      : undefined;
    const payment = sessionPayment(meeting);
    return {
      id: meeting.id,
      startTime: meeting.startTime,
      endTime: meeting.endTime,
      serviceName: record?.serviceName ?? meeting.eventName,
      meetingUrl: meeting.meetingUrl,
      guestNotes: meeting.guestNotes,
      payment,
      clientPaid:
        payment === 'free'
          ? null
          : (record?.grossAmount ?? meeting.stripeAmount ?? meeting.eventPrice),
      youEarn: record && isCountedAsEarnings(record) ? record.netAmount : null,
      earningsStatus: record?.statusGroup ?? null,
      currency: record?.currency ?? meeting.eventCurrency.toUpperCase(),
    };
  });

  return {
    client: {
      ...summarize(clerkUserId, group, now),
      sessions,
      packs: group.packs.map((pack) => toClientPack(pack, now)),
    },
    timezone,
  };
}

/** The expert's events, for choosing one when sending a private booking link. */
export async function getBookableEvents(clerkUserId: string) {
  return db
    .select({ id: EventTable.id, name: EventTable.name, isActive: EventTable.isActive })
    .from(EventTable)
    .where(eq(EventTable.clerkUserId, clerkUserId))
    .orderBy(desc(EventTable.isActive), asc(EventTable.order));
}
