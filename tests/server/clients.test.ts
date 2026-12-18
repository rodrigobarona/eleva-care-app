import { db } from '@/drizzle/db';
import { MeetingTable, PackPurchaseTable, PaymentTransferTable } from '@/drizzle/schema';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import { findClientEmails, getClientDetail, getClients } from '@/server/clients';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { inArray } from 'drizzle-orm';

/**
 * getClientDetail runs against a fake db: `select`/`selectDistinct` builders
 * resolve to the rows queued for the table they read, in call order.
 */
type Rows = unknown[];
const queued = new Map<unknown, Rows[]>();
const queue = (table: unknown, rows: Rows) => {
  queued.set(table, [...(queued.get(table) ?? []), rows]);
};

function builder() {
  let table: unknown;
  const chain = {
    from(source: unknown) {
      table = source;
      return chain;
    },
    innerJoin: () => chain,
    where: () => chain,
    orderBy: () => chain,
    then(resolve: (rows: Rows) => unknown, reject?: (error: unknown) => unknown) {
      const rows = queued.get(table)?.shift() ?? [];
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return chain;
}

const fakeDb = db as unknown as {
  select: jest.Mock;
  selectDistinct: jest.Mock;
  query: Record<string, Record<string, jest.Mock>>;
};

const EXPERT = 'user_expert';
const NOW = new Date('2026-06-10T12:00:00.000Z');

function meeting(overrides: Record<string, unknown>) {
  return {
    id: 'm1',
    guestEmail: 'ana@example.com',
    guestName: 'Ana Silva',
    guestPhone: null,
    guestNotes: null,
    startTime: new Date('2026-06-01T10:00:00.000Z'),
    endTime: new Date('2026-06-01T11:00:00.000Z'),
    createdAt: new Date('2026-05-20T10:00:00.000Z'),
    meetingUrl: 'https://meet.example.com/1',
    stripePaymentIntentId: 'pi_1',
    stripePaymentStatus: 'succeeded',
    stripeAmount: 6000,
    stripeApplicationFeeAmount: 900,
    stripePayoutId: null,
    stripePayoutPaidAt: null,
    eventId: 'event-1',
    eventName: 'First session',
    eventPrice: 6000,
    eventCurrency: 'eur',
    ...overrides,
  };
}

function transfer(overrides: Record<string, unknown>) {
  return {
    id: 1,
    paymentIntentId: 'pi_1',
    checkoutSessionId: 'cs_1',
    eventId: 'event-1',
    expertConnectAccountId: 'acct_1',
    expertClerkUserId: EXPERT,
    amount: 5100,
    currency: 'eur',
    platformFee: 900,
    sessionStartTime: new Date('2026-06-01T10:00:00.000Z'),
    scheduledTransferTime: new Date('2026-06-02T10:00:00.000Z'),
    status: 'COMPLETED',
    transferId: 'tr_1',
    payoutId: null,
    stripeErrorCode: null,
    stripeErrorMessage: null,
    retryCount: 0,
    requiresApproval: false,
    adminUserId: null,
    adminNotes: null,
    notifiedAt: null,
    guestName: 'Ana Silva',
    guestEmail: 'ana@example.com',
    serviceName: 'First session',
    created: new Date('2026-05-20T10:00:00.000Z'),
    updated: new Date('2026-06-02T10:00:00.000Z'),
    ...overrides,
  };
}

beforeEach(() => {
  queued.clear();
  jest.clearAllMocks();
  fakeDb.select = jest.fn(() => builder());
  fakeDb.selectDistinct = jest.fn(() => builder());
  fakeDb.query.ScheduleTable.findFirst.mockResolvedValue({ timezone: 'Europe/Lisbon' } as never);
  fakeDb.query.PaymentTransferTable = { findMany: jest.fn() };
  fakeDb.query.MeetingTable = { findMany: jest.fn() };
});

describe('findClientEmails', () => {
  const emails = ['Ana@Example.com', 'ana@example.com ', 'bruno@example.com', ''];

  it('finds the client behind an id with every stored spelling of the address', () => {
    const id = generateCustomerId(EXPERT, 'ana@example.com');
    expect(findClientEmails(EXPERT, id, emails)).toEqual({
      key: 'ana@example.com',
      emails: ['Ana@Example.com', 'ana@example.com '],
    });
  });

  it('returns null for an id that is not one of the expert’s clients', () => {
    expect(findClientEmails(EXPERT, generateCustomerId(EXPERT, 'zoe@example.com'), emails)).toBe(
      null,
    );
    // Ids are per expert.
    expect(
      findClientEmails(EXPERT, generateCustomerId('user_other', 'ana@example.com'), emails),
    ).toBe(null);
  });
});

describe('getClientDetail', () => {
  const clientId = generateCustomerId(EXPERT, 'ana@example.com');

  it('loads only the client’s meetings, packs and payments', async () => {
    // Addresses (meetings, then packs).
    queue(MeetingTable, [{ email: 'Ana@Example.com' }, { email: 'bruno@example.com' }]);
    queue(PackPurchaseTable, [{ email: 'ana@example.com' }]);
    // The client's records.
    queue(MeetingTable, [
      meeting({
        id: 'm2',
        guestEmail: 'Ana@Example.com',
        startTime: new Date('2026-06-20T10:00:00.000Z'),
        endTime: new Date('2026-06-20T11:00:00.000Z'),
        createdAt: new Date('2026-06-05T10:00:00.000Z'),
        stripePaymentIntentId: 'pi_2',
        stripePaymentStatus: 'pending',
      }),
      meeting({}),
    ]);
    queue(PackPurchaseTable, [
      {
        id: 'pp1',
        packId: 'pack-1',
        eventId: 'event-1',
        expertClerkUserId: EXPERT,
        buyerEmail: 'ana@example.com',
        buyerName: 'Ana Silva',
        buyerPhone: '+351 912 345 678',
        packNameSnapshot: '3 sessions',
        eventNameSnapshot: 'First session',
        stripeSessionId: 'cs_pack',
        stripePaymentIntentId: 'pi_pack',
        packName: '3 sessions',
        maxRedemptions: 3,
        redemptionsUsed: 1,
        expiresAt: null,
        status: 'active',
        grossAmount: 15000,
        platformFeeAmount: 2250,
        netAmount: 12750,
        refundedAmount: 0,
        packPrice: 15000,
        currency: 'eur',
        packCurrency: 'eur',
        createdAt: new Date('2026-05-01T10:00:00.000Z'),
      },
    ]);
    fakeDb.query.PaymentTransferTable.findMany.mockResolvedValue([transfer({})] as never);

    const result = await getClientDetail({ clerkUserId: EXPERT, clientId, now: NOW });

    // Queries are filtered by the client's addresses as stored, not loaded for everyone.
    const spellings = ['Ana@Example.com', 'ana@example.com'];
    expect(inArray).toHaveBeenCalledWith(MeetingTable.guestEmail, spellings);
    expect(inArray).toHaveBeenCalledWith(PackPurchaseTable.buyerEmail, spellings);
    expect(inArray).toHaveBeenCalledWith(PaymentTransferTable.guestEmail, spellings);
    expect(fakeDb.query.PaymentTransferTable.findMany).toHaveBeenCalledTimes(1);
    // Every transfer's meeting was among the client's meetings: no extra lookup.
    expect(fakeDb.query.MeetingTable.findMany).not.toHaveBeenCalled();

    expect(result).not.toBeNull();
    const { client, timezone } = result!;
    expect(timezone).toBe('Europe/Lisbon');
    expect(client).toMatchObject({
      id: clientId,
      name: 'Ana Silva',
      // The latest booking gives the email as written.
      email: 'Ana@Example.com',
      phone: '+351 912 345 678',
      sessionsCount: 2,
      upcomingCount: 1,
      nextSessionAt: new Date('2026-06-20T10:00:00.000Z'),
      lastSessionAt: new Date('2026-06-01T10:00:00.000Z'),
      firstSeenAt: new Date('2026-05-01T10:00:00.000Z'),
      // Paid session (6000) and the pack sale (15000).
      clientPaid: 21000,
      youEarned: 5100 + 12750,
      packSessionsLeft: 2,
      activePacksCount: 1,
    });
    expect(client.sessions.map((session) => [session.id, session.payment])).toEqual([
      ['m2', 'awaiting_payment'],
      ['m1', 'paid'],
    ]);
    expect(client.sessions[1]).toMatchObject({ clientPaid: 6000, youEarn: 5100 });
    expect(client.packs).toEqual([
      expect.objectContaining({ id: 'pp1', sessionsLeft: 2, status: 'active' }),
    ]);
  });

  it('keeps out a payment found by email whose session belongs to someone else', async () => {
    queue(MeetingTable, [{ email: 'ana@example.com' }]);
    queue(PackPurchaseTable, []);
    queue(MeetingTable, [meeting({})]);
    queue(PackPurchaseTable, []);
    fakeDb.query.PaymentTransferTable.findMany.mockResolvedValue([
      transfer({}),
      // Saved with Ana's email, but the session was booked by Bruno.
      transfer({ id: 2, paymentIntentId: 'pi_bruno', amount: 9999 }),
    ] as never);
    fakeDb.query.MeetingTable.findMany.mockResolvedValue([
      meeting({
        stripePaymentIntentId: 'pi_bruno',
        guestEmail: 'bruno@example.com',
        guestName: 'Bruno',
      }),
    ] as never);

    const result = await getClientDetail({ clerkUserId: EXPERT, clientId, now: NOW });

    expect(inArray).toHaveBeenCalledWith(MeetingTable.stripePaymentIntentId, ['pi_bruno']);
    expect(result?.client.youEarned).toBe(5100);
  });

  it('returns null without loading records when the id is not a client', async () => {
    queue(MeetingTable, [{ email: 'bruno@example.com' }]);
    queue(PackPurchaseTable, []);

    await expect(getClientDetail({ clerkUserId: EXPERT, clientId, now: NOW })).resolves.toBe(null);
    expect(fakeDb.select).not.toHaveBeenCalled();
    expect(fakeDb.query.PaymentTransferTable.findMany).not.toHaveBeenCalled();
  });
});

describe('getClients and getClientDetail agree', () => {
  it('shows the same totals in the list as on the client page', async () => {
    const pack = {
      id: 'pp1',
      packId: 'pack-1',
      eventId: 'event-1',
      expertClerkUserId: EXPERT,
      buyerEmail: 'ANA@example.com',
      buyerName: 'Ana Silva',
      buyerPhone: null,
      packNameSnapshot: '3 sessions',
      eventNameSnapshot: 'First session',
      stripeSessionId: 'cs_pack',
      stripePaymentIntentId: 'pi_pack',
      packName: '3 sessions',
      maxRedemptions: 3,
      redemptionsUsed: 3,
      expiresAt: null,
      status: 'fully_redeemed',
      grossAmount: 15000,
      platformFeeAmount: 2250,
      netAmount: 12750,
      refundedAmount: 0,
      packPrice: 15000,
      currency: 'eur',
      packCurrency: 'eur',
      createdAt: new Date('2026-05-01T10:00:00.000Z'),
    };
    const meetings = [meeting({}), meeting({ id: 'm3', guestEmail: 'bruno@example.com' })];
    fakeDb.query.PaymentTransferTable.findMany.mockResolvedValue([transfer({})] as never);
    fakeDb.query.MeetingTable.findMany.mockResolvedValue([meetings[0]] as never);

    // List: meetings, packs, then the earnings page's own pack query.
    queue(MeetingTable, meetings);
    queue(PackPurchaseTable, [pack]);
    queue(PackPurchaseTable, [pack]);
    const { clients } = await getClients({ clerkUserId: EXPERT, now: NOW });
    expect(clients).toHaveLength(2);
    const fromList = clients.find((client) => client.email === 'ana@example.com');

    // Detail: addresses, then Ana's records.
    queue(MeetingTable, [{ email: 'ana@example.com' }, { email: 'bruno@example.com' }]);
    queue(PackPurchaseTable, [{ email: 'ANA@example.com' }]);
    queue(MeetingTable, [meetings[0]]);
    queue(PackPurchaseTable, [pack]);
    const detail = await getClientDetail({
      clerkUserId: EXPERT,
      clientId: fromList!.id,
      now: NOW,
    });

    // The client page has the list's summary, plus sessions and packs.
    expect(detail!.client).toMatchObject(fromList!);
    expect(fromList).toMatchObject({ clientPaid: 21000, youEarned: 17850, packSessionsLeft: 0 });
  });
});
