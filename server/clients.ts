import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, PackPurchaseTable, SessionPackTable } from '@/drizzle/schema';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import {
  buildCustomerBreakdown,
  type EarningsRecord,
  getLifetimeEarningsRecords,
  normalizeClientEmail,
} from '@/server/earnings';
import { desc, eq } from 'drizzle-orm';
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
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  guestNotes: string | null;
  startTime: string;
  endTime: string;
  timezone: string;
  meetingUrl: string | null;
  eventName: string;
  payment: ClientSessionPayment;
};

export type ClientSummary = {
  /** Opaque, stable id used in the URL (never the email). */
  id: string;
  name: string;
  email: string;
  phone: string | null;
  /** Sessions booked, not counting failed or refunded payments. */
  sessionsCount: number;
  nextSessionAt: string | null;
  lastSessionAt: string | null;
  /** First booking or pack purchase. */
  firstSeenAt: string;
  /** What the client paid, by the earnings page's rules (cents). */
  clientPaid: number;
  /** What the expert earns from it (cents). */
  youEarned: number;
  currency: string;
};

export type ClientDetail = ClientSummary & {
  sessions: ClientSession[];
};

type MeetingRow = {
  id: string;
  guestEmail: string;
  guestName: string;
  guestPhone: string | null;
  guestNotes: string | null;
  startTime: Date;
  endTime: Date;
  timezone: string;
  createdAt: Date;
  meetingUrl: string | null;
  stripePaymentIntentId: string | null;
  stripePaymentStatus: 'pending' | 'processing' | 'succeeded' | 'failed' | 'refunded' | null;
  eventName: string;
  eventPrice: number;
  eventCurrency: string;
};

type PackRow = {
  buyerEmail: string;
  buyerName: string | null;
  buyerPhone: string | null;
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

function sessionPayment(meeting: MeetingRow): ClientSessionPayment {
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
      timezone: MeetingTable.timezone,
      createdAt: MeetingTable.createdAt,
      meetingUrl: MeetingTable.meetingUrl,
      stripePaymentIntentId: MeetingTable.stripePaymentIntentId,
      stripePaymentStatus: MeetingTable.stripePaymentStatus,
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
      buyerEmail: PackPurchaseTable.buyerEmail,
      buyerName: PackPurchaseTable.buyerName,
      buyerPhone: PackPurchaseTable.buyerPhone,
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

  return {
    id: generateCustomerId(clerkUserId, group.key),
    name,
    email,
    phone,
    sessionsCount: booked.length,
    // Meetings are newest first: the soonest upcoming one is last.
    nextSessionAt: upcoming.at(-1)?.startTime.toISOString() ?? null,
    lastSessionAt: past[0]?.startTime.toISOString() ?? null,
    firstSeenAt: new Date(firstSeen).toISOString(),
    clientPaid: money?.grossAmount ?? 0,
    youEarned: money?.netAmount ?? 0,
    currency: group.records[0]?.currency ?? latestMeeting?.eventCurrency.toUpperCase() ?? 'EUR',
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

const timeOf = (value: string | null) => (value ? new Date(value).getTime() : null);

/** Soonest next session first; clients with none by their latest session. */
function byNextThenRecent(left: ClientSummary, right: ClientSummary) {
  const leftNext = timeOf(left.nextSessionAt);
  const rightNext = timeOf(right.nextSessionAt);
  if (leftNext !== null && rightNext !== null) return leftNext - rightNext;
  if (leftNext !== null) return -1;
  if (rightNext !== null) return 1;
  const lastActivity = (client: ClientSummary) =>
    timeOf(client.lastSessionAt) ?? timeOf(client.firstSeenAt) ?? 0;
  return lastActivity(right) - lastActivity(left);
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
  const clients = [...groups.values()].map((group) => summarize(clerkUserId, group, now));
  return { clients: clients.toSorted(byNextThenRecent), timezone };
}

/** One client with their sessions, or null when the id isn't one of the expert's clients. */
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

  const sessions = group.meetings.map(
    (meeting): ClientSession => ({
      id: meeting.id,
      guestName: meeting.guestName,
      guestEmail: meeting.guestEmail,
      guestPhone: meeting.guestPhone,
      guestNotes: meeting.guestNotes,
      startTime: meeting.startTime.toISOString(),
      endTime: meeting.endTime.toISOString(),
      timezone: meeting.timezone,
      meetingUrl: meeting.meetingUrl,
      eventName: meeting.eventName,
      payment: sessionPayment(meeting),
    }),
  );

  return { client: { ...summarize(clerkUserId, group, now), sessions }, timezone };
}
