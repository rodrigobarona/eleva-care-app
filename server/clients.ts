import { db } from '@/drizzle/db';
import {
  EventTable,
  MeetingTable,
  PackPurchaseTable,
  PaymentTransferTable,
  SessionPackTable,
} from '@/drizzle/schema';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import {
  applyDatabasePayoutStatuses,
  buildCustomerBreakdown,
  buildEarningsRecords,
  buildPackEarningsRecords,
  type EarningsRecord,
  type EarningsStatusGroup,
  getExpertTimezone,
  getLifetimeEarningsRecords,
  isCountedAsEarnings,
  normalizeClientEmail,
} from '@/server/earnings';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import 'server-only';

/**
 * Clients of an expert: everyone who booked a session or bought a pack, one
 * client per email whatever its casing. Money comes from the earnings
 * records, so "client paid" and "you earned" match the earnings page (paid
 * sessions and pack sales only, refunds and failed payments left out).
 */

/** How the client paid for one session. */
export type ClientSessionPayment =
  | 'paid'
  | 'awaiting_payment'
  | 'refunded'
  | 'failed'
  | 'free'
  /** The expert cancelled it (refunded in full, in part, or not at all). */
  | 'cancelled';

export type ClientSession = {
  id: string;
  startTime: Date;
  endTime: Date;
  serviceName: string;
  meetingUrl: string | null;
  guestNotes: string | null;
  payment: ClientSessionPayment;
  /** The Stripe checkout the session was booked at; null for a free one. */
  checkoutSessionId: string | null;
  /** The name this session was booked under (a client can change it between bookings). */
  bookedAs: string;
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
  /** The Stripe checkout the pack was bought at. */
  checkoutSessionId: string | null;
  /** The name the pack was bought under; null when none was given. */
  boughtAs: string | null;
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

/** Meeting fields the client list needs. */
type SummaryMeetingRow = {
  guestEmail: string;
  guestName: string;
  guestPhone: string | null;
  startTime: Date;
  createdAt: Date;
  stripePaymentIntentId: string | null;
  stripePaymentStatus: 'pending' | 'processing' | 'succeeded' | 'failed' | 'refunded' | null;
  cancelledAt: Date | null;
  eventPrice: number;
  eventCurrency: string;
};

/** A client's page also shows each session, and builds its earnings rows from them. */
type MeetingRow = SummaryMeetingRow & {
  id: string;
  stripeSessionId: string | null;
  guestNotes: string | null;
  endTime: Date;
  meetingUrl: string | null;
  stripeAmount: number | null;
  stripeApplicationFeeAmount: number | null;
  listAmount: number | null;
  discountCode: string | null;
  stripePayoutId: string | null;
  stripePayoutPaidAt: Date | null;
  eventId: string;
  eventName: string;
};

/** The meetings the earnings rules read, by payment intent. */
type EarningsMeetingsByPaymentIntent = Parameters<typeof buildEarningsRecords>[1];

/** Also what the earnings rules need to turn a purchase into an earnings row. */
type PackRow = Parameters<typeof buildPackEarningsRecords>[0][number] & {
  buyerPhone: string | null;
  redemptionsUsed: number;
  expiresAt: Date | null;
};

type ClientGroup<Meeting extends SummaryMeetingRow = SummaryMeetingRow> = {
  key: string;
  /** Newest first. */
  meetings: Meeting[];
  /** Newest first. */
  packs: PackRow[];
  records: EarningsRecord[];
};

/** How the client paid for a session, from the meeting's payment fields. */
export function sessionPayment(
  meeting: Pick<
    MeetingRow,
    'stripePaymentStatus' | 'stripePaymentIntentId' | 'eventPrice' | 'cancelledAt'
  >,
): ClientSessionPayment {
  if (meeting.cancelledAt) return 'cancelled';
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

/** A session that happened or will happen: not cancelled, its payment didn't fail and wasn't refunded. */
function isBookedSession(meeting: SummaryMeetingRow) {
  const payment = sessionPayment(meeting);
  return payment !== 'failed' && payment !== 'refunded' && payment !== 'cancelled';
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
    checkoutSessionId: pack.stripeSessionId,
    boughtAs: pack.buyerName?.trim() || null,
  };
}

/** Every meeting of the expert, with only what the client list shows. */
async function loadSummaryMeetings(clerkUserId: string): Promise<SummaryMeetingRow[]> {
  return db
    .select({
      guestEmail: MeetingTable.guestEmail,
      guestName: MeetingTable.guestName,
      guestPhone: MeetingTable.guestPhone,
      startTime: MeetingTable.startTime,
      createdAt: MeetingTable.createdAt,
      stripePaymentIntentId: MeetingTable.stripePaymentIntentId,
      stripePaymentStatus: MeetingTable.stripePaymentStatus,
      cancelledAt: MeetingTable.cancelledAt,
      eventPrice: EventTable.price,
      eventCurrency: EventTable.currency,
    })
    .from(MeetingTable)
    .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
    .where(eq(EventTable.clerkUserId, clerkUserId))
    .orderBy(desc(MeetingTable.startTime));
}

/** One client's meetings with the expert: `emails` are the spellings of their address. */
async function loadClientMeetings(clerkUserId: string, emails: string[]): Promise<MeetingRow[]> {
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
      stripeSessionId: MeetingTable.stripeSessionId,
      stripePaymentStatus: MeetingTable.stripePaymentStatus,
      cancelledAt: MeetingTable.cancelledAt,
      stripeAmount: MeetingTable.stripeAmount,
      stripeApplicationFeeAmount: MeetingTable.stripeApplicationFeeAmount,
      listAmount: MeetingTable.listAmount,
      discountCode: MeetingTable.discountCode,
      stripePayoutId: MeetingTable.stripePayoutId,
      stripePayoutPaidAt: MeetingTable.stripePayoutPaidAt,
      eventId: MeetingTable.eventId,
      eventName: EventTable.name,
      eventPrice: EventTable.price,
      eventCurrency: EventTable.currency,
    })
    .from(MeetingTable)
    .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
    .where(and(eq(EventTable.clerkUserId, clerkUserId), inArray(MeetingTable.guestEmail, emails)))
    .orderBy(desc(MeetingTable.startTime));
}

/** The expert's pack purchases: everyone's, or one client's when `emails` is given. */
async function loadPacks(clerkUserId: string, emails?: string[]): Promise<PackRow[]> {
  return db
    .select({
      id: PackPurchaseTable.id,
      packId: PackPurchaseTable.packId,
      eventId: SessionPackTable.eventId,
      expertClerkUserId: PackPurchaseTable.expertClerkUserId,
      buyerEmail: PackPurchaseTable.buyerEmail,
      buyerName: PackPurchaseTable.buyerName,
      buyerPhone: PackPurchaseTable.buyerPhone,
      packNameSnapshot: PackPurchaseTable.packNameSnapshot,
      eventNameSnapshot: PackPurchaseTable.eventNameSnapshot,
      stripeSessionId: PackPurchaseTable.stripeSessionId,
      stripePaymentIntentId: PackPurchaseTable.stripePaymentIntentId,
      packName: SessionPackTable.name,
      maxRedemptions: PackPurchaseTable.maxRedemptions,
      redemptionsUsed: PackPurchaseTable.redemptionsUsed,
      expiresAt: PackPurchaseTable.expiresAt,
      status: PackPurchaseTable.status,
      grossAmount: PackPurchaseTable.grossAmount,
      platformFeeAmount: PackPurchaseTable.platformFeeAmount,
      netAmount: PackPurchaseTable.netAmount,
      refundedAmount: PackPurchaseTable.refundedAmount,
      cancellationReason: PackPurchaseTable.cancellationReason,
      packPrice: SessionPackTable.price,
      currency: PackPurchaseTable.currency,
      packCurrency: SessionPackTable.currency,
      createdAt: PackPurchaseTable.createdAt,
    })
    .from(PackPurchaseTable)
    .innerJoin(SessionPackTable, eq(PackPurchaseTable.packId, SessionPackTable.id))
    .where(
      and(
        eq(SessionPackTable.clerkUserId, clerkUserId),
        emails ? inArray(PackPurchaseTable.buyerEmail, emails) : undefined,
      ),
    )
    .orderBy(desc(PackPurchaseTable.createdAt));
}

/** Every address the expert's clients booked or bought with, as stored. */
async function loadClientEmails(clerkUserId: string): Promise<string[]> {
  const [meetingEmails, packEmails] = await Promise.all([
    db
      .selectDistinct({ email: MeetingTable.guestEmail })
      .from(MeetingTable)
      .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
      .where(eq(EventTable.clerkUserId, clerkUserId)),
    db
      .selectDistinct({ email: PackPurchaseTable.buyerEmail })
      .from(PackPurchaseTable)
      .innerJoin(SessionPackTable, eq(PackPurchaseTable.packId, SessionPackTable.id))
      .where(eq(SessionPackTable.clerkUserId, clerkUserId)),
  ]);
  return [...meetingEmails, ...packEmails].map((row) => row.email);
}

/**
 * The client behind an opaque id: its key (the normalized email) and every
 * stored spelling of that address, or null when no client has this id.
 */
export function findClientEmails(
  clerkUserId: string,
  clientId: string,
  emails: string[],
): { key: string; emails: string[] } | null {
  const spellings = new Map<string, Set<string>>();
  for (const email of emails) {
    const key = normalizeClientEmail(email);
    if (!key) continue;
    if (!spellings.has(key)) spellings.set(key, new Set());
    spellings.get(key)!.add(email);
  }
  for (const [key, variants] of spellings) {
    if (generateCustomerId(clerkUserId, key) === clientId) return { key, emails: [...variants] };
  }
  return null;
}

/**
 * One client's earnings rows, by the same rules as getLifetimeEarningsRecords
 * (which builds them for every client): session rows from the expert's
 * transfers for this client, and pack sales.
 */
async function loadClientEarningsRecords({
  key,
  meetings,
  packs,
  transfers,
  timezone,
  now,
}: {
  key: string;
  meetings: MeetingRow[];
  packs: PackRow[];
  transfers: Array<typeof PaymentTransferTable.$inferSelect>;
  timezone: string;
  now: Date;
}): Promise<EarningsRecord[]> {
  const meetingsByPaymentIntent: EarningsMeetingsByPaymentIntent = new Map(
    meetings
      .filter((meeting) => meeting.stripePaymentIntentId)
      .map((meeting) => [meeting.stripePaymentIntentId!, meeting]),
  );
  // A transfer found by its guest email whose meeting has another address
  // (rare): load that meeting, its email is the one the earnings rules use.
  const missing = transfers
    .map((transfer) => transfer.paymentIntentId)
    .filter((paymentIntentId) => !meetingsByPaymentIntent.has(paymentIntentId));
  if (missing.length > 0) {
    const others = await db.query.MeetingTable.findMany({
      where: inArray(MeetingTable.stripePaymentIntentId, missing),
      columns: {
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
      },
    });
    for (const meeting of others) {
      if (meeting.stripePaymentIntentId) {
        meetingsByPaymentIntent.set(meeting.stripePaymentIntentId, meeting);
      }
    }
  }

  const records = [
    ...applyDatabasePayoutStatuses(
      buildEarningsRecords(transfers, meetingsByPaymentIntent, { now, timeZone: timezone }),
      now,
    ),
    ...buildPackEarningsRecords(packs, { timeZone: timezone }),
  ];
  return records.filter((record) => normalizeClientEmail(record.customerEmail) === key);
}

function groupByClient(meetings: SummaryMeetingRow[], packs: PackRow[], records: EarningsRecord[]) {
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

/** Every client of the expert, plus the expert's timezone for showing dates. */
export async function getClients({
  clerkUserId,
  now = new Date(),
}: {
  clerkUserId: string;
  now?: Date;
}): Promise<{ clients: ClientSummary[]; timezone: string }> {
  // Every client is listed (search, filters and totals need them all); the
  // queries load only the columns the list shows.
  const [meetings, packs, { records, timezone }] = await Promise.all([
    loadSummaryMeetings(clerkUserId),
    loadPacks(clerkUserId),
    getLifetimeEarningsRecords({ clerkUserId, now }),
  ]);
  const groups = groupByClient(meetings, packs, records);
  return {
    clients: [...groups.values()].map((group) => summarize(clerkUserId, group, now)),
    timezone,
  };
}

/** A client's page from their records (meetings and packs newest first). */
export function buildClientDetail(
  clerkUserId: string,
  group: ClientGroup<MeetingRow>,
  now: Date,
): ClientDetail {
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
      checkoutSessionId: meeting.stripeSessionId,
      bookedAs: meeting.guestName,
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
    ...summarize(clerkUserId, group, now),
    sessions,
    packs: group.packs.map((pack) => toClientPack(pack, now)),
  };
}

/**
 * One client with sessions and packs, or null when the id isn't one of the
 * expert's clients. Loads only this client's meetings, packs and payments.
 */
export async function getClientDetail({
  clerkUserId,
  clientId,
  now = new Date(),
}: {
  clerkUserId: string;
  clientId: string;
  now?: Date;
}): Promise<{ client: ClientDetail; timezone: string } | null> {
  // The id is a one-way hash of the normalized email: find which address it is.
  const [emails, timezone] = await Promise.all([
    loadClientEmails(clerkUserId),
    getExpertTimezone(clerkUserId),
  ]);
  const client = findClientEmails(clerkUserId, clientId, emails);
  if (!client) return null;

  const [meetings, packs, transfers] = await Promise.all([
    loadClientMeetings(clerkUserId, client.emails),
    loadPacks(clerkUserId, client.emails),
    db.query.PaymentTransferTable.findMany({
      where: and(
        eq(PaymentTransferTable.expertClerkUserId, clerkUserId),
        or(
          // Sessions of this client (the earnings rules take the meeting's email)…
          inArray(
            PaymentTransferTable.paymentIntentId,
            db
              .select({ paymentIntentId: MeetingTable.stripePaymentIntentId })
              .from(MeetingTable)
              .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
              .where(
                and(
                  eq(EventTable.clerkUserId, clerkUserId),
                  inArray(MeetingTable.guestEmail, client.emails),
                ),
              ),
          ),
          // …and transfers whose meeting is gone, by the email saved on them.
          inArray(PaymentTransferTable.guestEmail, client.emails),
          sql`lower(trim(${PaymentTransferTable.guestEmail})) = ${client.key}`,
        ),
      ),
    }),
  ]);

  const records = await loadClientEarningsRecords({
    key: client.key,
    meetings,
    packs,
    transfers,
    timezone,
    now,
  });

  return {
    client: buildClientDetail(clerkUserId, { key: client.key, meetings, packs, records }, now),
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
