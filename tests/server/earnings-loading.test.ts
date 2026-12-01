import * as stripe from '@/lib/integrations/stripe';
import { db } from '@/drizzle/db';
import { getMonthEarnings } from '@/server/dashboard';
import {
  getDatabaseEarningsForMonths,
  getExpertEarningsDashboardData,
  loadExpertEarningsDashboard,
} from '@/server/earnings';
import { beforeEach, describe, expect, it } from '@jest/globals';

/**
 * How the earnings data is loaded: the dashboard reads the database once for
 * both months, and the earnings page gets a database view and a live (Stripe)
 * view from one load.
 */

type Row = Record<string, unknown>;

jest.mock('@/lib/integrations/stripe', () => ({
  getConnectAccountBalance: jest.fn(),
  getConnectAccountPayouts: jest.fn(),
}));

const state: { transfers: Row[]; packs: Row[]; account: Row | undefined } = {
  transfers: [],
  packs: [],
  account: undefined,
};

type AsyncMock = jest.Mock<Promise<unknown>, unknown[]>;
// tests/setup.ts mocks the database; give it the tables this module reads.
const query = db.query as unknown as Record<string, Record<string, AsyncMock>>;
for (const table of [
  'UserTable',
  'ScheduleTable',
  'PaymentTransferTable',
  'MeetingTable',
  'EventTable',
]) {
  query[table] = { findFirst: jest.fn(), findMany: jest.fn() } as Record<string, AsyncMock>;
}
const transfersFindMany = query.PaymentTransferTable.findMany;
const meetingsFindMany = query.MeetingTable.findMany;
const packsWhere: AsyncMock = jest.fn(async () => state.packs);
const getConnectAccountBalance = stripe.getConnectAccountBalance as unknown as AsyncMock;
const getConnectAccountPayouts = stripe.getConnectAccountPayouts as unknown as AsyncMock;

function transfer(id: number, sessionStart: string, extra: Row = {}): Row {
  return {
    id,
    paymentIntentId: `pi_${id}`,
    checkoutSessionId: `cs_${id}`,
    eventId: 'event-1',
    expertConnectAccountId: 'acct_1',
    expertClerkUserId: 'user_1',
    amount: 8500,
    currency: 'eur',
    platformFee: 1500,
    sessionStartTime: new Date(sessionStart),
    scheduledTransferTime: new Date(new Date(sessionStart).getTime() + 86_400_000),
    status: 'PAID_OUT',
    transferId: `tr_${id}`,
    payoutId: `po_${id}`,
    requiresApproval: false,
    guestName: `Client ${id}`,
    guestEmail: `client${id}@example.com`,
    serviceName: 'Pelvic health',
    created: new Date(sessionStart),
    updated: new Date(sessionStart),
    ...extra,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  state.transfers = [];
  state.packs = [];
  state.account = { stripeConnectAccountId: null, stripeBankAccountLast4: null };
  query.UserTable.findFirst.mockImplementation(async () => state.account);
  query.ScheduleTable.findFirst.mockImplementation(async () => ({ timezone: 'Europe/Lisbon' }));
  transfersFindMany.mockImplementation(async () => state.transfers);
  meetingsFindMany.mockImplementation(async () => []);
  query.EventTable.findMany.mockImplementation(async () => [
    { id: 'event-1', name: 'Pelvic health', durationInMinutes: 50 },
  ]);
  packsWhere.mockImplementation(async () => state.packs);
  (db.select as unknown as jest.Mock).mockImplementation(() => ({
    from: () => ({ innerJoin: () => ({ where: packsWhere }) }),
  }));
});

describe('dashboard month card', () => {
  it('reads the database once for this month and last month', async () => {
    state.transfers = [
      transfer(1, '2026-12-02T10:00:00Z'),
      transfer(2, '2026-11-10T10:00:00Z'),
      transfer(3, '2026-11-20T10:00:00Z'),
    ];
    const now = new Date('2026-12-05T12:00:00Z');

    const data = await getMonthEarnings({ clerkUserId: 'user_1', timezone: 'Europe/Lisbon', now });

    expect(transfersFindMany).toHaveBeenCalledTimes(1);
    expect(packsWhere).toHaveBeenCalledTimes(1);
    expect(meetingsFindMany).toHaveBeenCalledTimes(1);
    expect(data.summary).toMatchObject({ totalSessions: 1, netAmount: 8500 });
    expect(data.previous).toMatchObject({ year: 2026, month: 11 });
    expect(data.previous.summary).toMatchObject({ totalSessions: 2, netAmount: 17000 });

    // Same figures as loading each month on its own.
    const [december, november] = await Promise.all([
      getExpertEarningsDashboardData({
        clerkUserId: 'user_1',
        year: 2026,
        month: 12,
        includeStripe: false,
        now,
      }),
      getExpertEarningsDashboardData({
        clerkUserId: 'user_1',
        year: 2026,
        month: 11,
        includeStripe: false,
        now,
      }),
    ]);
    expect(data.summary).toEqual(december.periodSummary);
    expect(data.previous.summary).toEqual(november.periodSummary);
    expect(data.nextPayment).toEqual(december.nextPayment);
  });

  it('in January, one load covers December of the year before', async () => {
    state.transfers = [
      // Paid out a week ago: still in each year's load as a recent payout.
      transfer(1, '2027-01-03T10:00:00Z', { updated: new Date('2027-01-04T10:00:00Z') }),
      transfer(2, '2026-12-15T10:00:00Z'),
      // Long ago, still waiting for its payout: belongs to every year's load.
      transfer(3, '2025-06-01T10:00:00Z', { status: 'COMPLETED', payoutId: null }),
      // This year's session already in a payout: only in this year's load.
      transfer(4, '2027-01-05T10:00:00Z', { status: 'COMPLETED' }),
    ];
    const now = new Date('2027-01-10T12:00:00Z');

    const [january, december] = await getDatabaseEarningsForMonths({
      clerkUserId: 'user_1',
      months: [
        { year: 2027, month: 1 },
        { year: 2026, month: 12 },
      ],
      now,
    });

    const upcomingIds = (records: Array<{ transferId: number | null }>) =>
      records.map((record) => record.transferId).toSorted();
    expect(transfersFindMany).toHaveBeenCalledTimes(1);
    expect(january.periodSummary).toMatchObject({ totalSessions: 2, netAmount: 17000 });
    expect(december.periodSummary).toMatchObject({ totalSessions: 1, netAmount: 8500 });
    expect(upcomingIds(january.upcomingRecords)).toEqual([1, 3, 4]);
    // As if December's year had been loaded on its own.
    expect(upcomingIds(december.upcomingRecords)).toEqual([1, 3]);
  });
});

describe('earnings page loading', () => {
  it('without a Stripe account, the database and live views are the same', async () => {
    state.transfers = [transfer(1, '2026-11-10T10:00:00Z')];
    const { database, live } = loadExpertEarningsDashboard({
      clerkUserId: 'user_1',
      year: 2026,
      month: 11,
      now: new Date('2026-12-05T12:00:00Z'),
    });

    expect(await live).toBe(await database);
    expect(getConnectAccountBalance).not.toHaveBeenCalled();
    expect(transfersFindMany).toHaveBeenCalledTimes(1);
  });

  it('refines the database view with Stripe payouts, reading the database once', async () => {
    state.account = { stripeConnectAccountId: 'acct_1', stripeBankAccountLast4: '1234' };
    // Paid out yesterday; Stripe says the payout is still in transit.
    state.transfers = [
      transfer(1, '2026-12-02T10:00:00Z', { updated: new Date('2026-12-04T09:00:00Z') }),
    ];
    getConnectAccountBalance.mockResolvedValue({
      available: [{ currency: 'eur', amount: 0 }],
      pending: [{ currency: 'eur', amount: 0 }],
    });
    getConnectAccountPayouts.mockResolvedValue([
      {
        id: 'po_1',
        amount: 8500,
        currency: 'eur',
        arrival_date: Date.UTC(2026, 11, 7) / 1000,
        created: Date.UTC(2026, 11, 4) / 1000,
        status: 'in_transit',
      },
    ]);

    const { database, live } = loadExpertEarningsDashboard({
      clerkUserId: 'user_1',
      year: 2026,
      month: 12,
      now: new Date('2026-12-05T12:00:00Z'),
    });
    const [databaseView, liveView] = await Promise.all([database, live]);

    expect(transfersFindMany).toHaveBeenCalledTimes(1);
    expect(databaseView.payoutHistory).toEqual([]);
    expect(databaseView.stripeBalance).toBeNull();
    expect(liveView.payoutHistory.map((payout) => payout.id)).toEqual(['po_1']);
    expect(liveView.nextPayment).toMatchObject({
      kind: 'on_the_way',
      amount: 8500,
      bankBy: '2026-12-07T00:00:00.000Z',
    });
    expect(liveView.periodSummary.netAmount).toBe(databaseView.periodSummary.netAmount);
  });

  it('keeps the database figures when Stripe cannot be reached', async () => {
    state.account = { stripeConnectAccountId: 'acct_1', stripeBankAccountLast4: null };
    state.transfers = [transfer(1, '2026-11-10T10:00:00Z')];
    getConnectAccountBalance.mockRejectedValue(new Error('Stripe is down'));
    getConnectAccountPayouts.mockResolvedValue([]);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const { database, live } = loadExpertEarningsDashboard({
      clerkUserId: 'user_1',
      year: 2026,
      month: 11,
      now: new Date('2026-12-05T12:00:00Z'),
    });
    const [databaseView, liveView] = await Promise.all([database, live]);

    expect(liveView.stripeUnavailable).toBe(true);
    expect(databaseView.stripeUnavailable).toBe(false);
    expect(liveView.periodSummary).toEqual(databaseView.periodSummary);
    consoleError.mockRestore();
  });
});
