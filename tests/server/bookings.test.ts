import { db } from '@/drizzle/db';
import { MeetingTable, SlotReservationTable } from '@/drizzle/schema';
import {
  bookingViewOf,
  getBookings,
  parseBookingsLimit,
  parseBookingsView,
  sortBookings,
  startOfDayIn,
} from '@/server/bookings';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gte, lt, sql } from 'drizzle-orm';

// The shared drizzle-orm mock (tests/setup.ts) has no `asc`.
const drizzleMock = jest.requireMock<Record<string, unknown>>('drizzle-orm');
drizzleMock.asc ??= jest.fn((field) => ({ asc: field }));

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
    limit: jest.fn(() => chain),
    then(resolve: (rows: Rows) => unknown, reject?: (error: unknown) => unknown) {
      const rows = queued.get(table)?.shift() ?? [];
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return chain;
}

const fakeDb = db as unknown as {
  select: jest.Mock;
  query: Record<string, Record<string, jest.Mock>>;
};

describe('bookings URL state', () => {
  it('defaults to Today and accepts the other tabs', () => {
    expect(parseBookingsView(undefined)).toBe('today');
    expect(parseBookingsView('nonsense')).toBe('today');
    expect(parseBookingsView('past')).toBe('past');
    expect(parseBookingsView('all')).toBe('all');
  });

  it('keeps ?limit= to whole pages within bounds', () => {
    expect(parseBookingsLimit(undefined)).toBe(50);
    expect(parseBookingsLimit('-3')).toBe(50);
    expect(parseBookingsLimit('100')).toBe(100);
    expect(parseBookingsLimit('120')).toBe(150);
    expect(parseBookingsLimit('999999')).toBe(1000);
  });
});

describe('splitting bookings by day in the expert’s timezone', () => {
  // 23:30 on 9 June in Lisbon (UTC+1) is already 10 June in UTC.
  const now = new Date('2026-06-09T22:30:00.000Z');

  it('uses the expert’s midnight, not the server’s or the browser’s', () => {
    const windows = {
      todayStart: startOfDayIn(now, 'Europe/Lisbon'),
      tomorrowStart: startOfDayIn(now, 'Europe/Lisbon', 1),
    };
    expect(windows.todayStart.toISOString()).toBe('2026-06-08T23:00:00.000Z');
    expect(windows.tomorrowStart.toISOString()).toBe('2026-06-09T23:00:00.000Z');

    // 9 June, 08:00 in Lisbon: today there, though it's "yesterday" in UTC terms of `now`.
    expect(bookingViewOf(new Date('2026-06-09T07:00:00.000Z'), windows)).toBe('today');
    // 10 June, 00:30 in Lisbon.
    expect(bookingViewOf(new Date('2026-06-09T23:30:00.000Z'), windows)).toBe('upcoming');
    expect(bookingViewOf(new Date('2026-06-08T22:59:00.000Z'), windows)).toBe('past');
  });

  it('works across a daylight-saving change', () => {
    // 29 March 2026: Lisbon moves from UTC+0 to UTC+1.
    const dstDay = new Date('2026-03-29T12:00:00.000Z');
    expect(startOfDayIn(dstDay, 'Europe/Lisbon').toISOString()).toBe('2026-03-29T00:00:00.000Z');
    expect(startOfDayIn(dstDay, 'Europe/Lisbon', 1).toISOString()).toBe('2026-03-29T23:00:00.000Z');
  });

  it('sorts upcoming soonest first and past most recent first', () => {
    const items = [
      { startTime: new Date('2026-06-01T10:00:00.000Z') },
      { startTime: new Date('2026-06-03T10:00:00.000Z') },
      { startTime: new Date('2026-06-02T10:00:00.000Z') },
    ];
    const days = (list: typeof items) => list.map((item) => item.startTime.getUTCDate());
    expect(days(sortBookings(items, 'upcoming'))).toEqual([1, 2, 3]);
    expect(days(sortBookings(items, 'past'))).toEqual([3, 2, 1]);
  });
});

describe('getBookings', () => {
  const EXPERT = 'user_expert';
  const now = new Date('2026-06-09T22:30:00.000Z');

  const meetingRow = (id: string, startIso: string, overrides: Record<string, unknown> = {}) => ({
    id,
    startTime: new Date(startIso),
    endTime: new Date(new Date(startIso).getTime() + 60 * 60 * 1000),
    guestName: 'Ana Silva',
    guestEmail: 'ana@example.com',
    guestPhone: '+351 912 345 678',
    guestNotes: 'Back pain',
    meetingUrl: 'https://meet.example.com/1',
    stripePaymentStatus: 'succeeded',
    stripePaymentIntentId: 'pi_1',
    stripeSessionId: 'cs_1',
    eventName: 'First session',
    eventPrice: 6000,
    ...overrides,
  });

  beforeEach(() => {
    queued.clear();
    jest.clearAllMocks();
    fakeDb.select = jest.fn(() => builder());
    fakeDb.query.ScheduleTable.findFirst.mockResolvedValue({ timezone: 'Europe/Lisbon' } as never);
    (sql as unknown as jest.Mock).mockImplementation(() => ({ mapWith: () => ({}) }));
  });

  it('loads one window with a page limit, counts every tab, and adds active holds', async () => {
    queue(
      MeetingTable,
      Array.from({ length: 3 }, (_, index) =>
        meetingRow(`m${index}`, `2026-06-0${index + 1}T10:00:00.000Z`),
      ),
    );
    queue(SlotReservationTable, [
      {
        id: 'r1',
        startTime: new Date('2026-06-05T10:00:00.000Z'),
        endTime: new Date('2026-06-05T11:00:00.000Z'),
        guestEmail: 'bruno@example.com',
        expiresAt: new Date('2026-06-12T10:00:00.000Z'),
        eventName: 'First session',
      },
      {
        // Tomorrow in Lisbon: counted under Upcoming, not listed under Past.
        id: 'r2',
        startTime: new Date('2026-06-10T10:00:00.000Z'),
        endTime: new Date('2026-06-10T11:00:00.000Z'),
        guestEmail: 'carla@example.com',
        expiresAt: new Date('2026-06-12T10:00:00.000Z'),
        eventName: 'First session',
      },
    ]);
    queue(MeetingTable, [{ today: 1, upcoming: 4, past: 30, all: 35 }]);

    const page = await getBookings({ clerkUserId: EXPERT, view: 'past', limit: 3, now });

    // The window starts at the expert's midnight.
    expect(lt).toHaveBeenCalledWith(MeetingTable.startTime, new Date('2026-06-08T23:00:00.000Z'));
    expect(gte).toHaveBeenCalledWith(MeetingTable.startTime, new Date('2026-06-09T23:00:00.000Z'));
    expect(page.timezone).toBe('Europe/Lisbon');
    expect(page.counts).toEqual({ today: 1, upcoming: 5, past: 31, all: 37 });
    expect(page.items.map((item) => item.id)).toEqual(['r1', 'm2', 'm1']);
    expect(page.hasMore).toBe(true);
    expect(page.items[1]).toMatchObject({
      kind: 'session',
      payment: 'paid',
      guestPhone: '+351 912 345 678',
      guestNotes: 'Back pain',
      // Where the client's invoice data is looked up.
      checkoutSessionId: 'cs_1',
    });
  });

  it('labels unpaid and free sessions by how they were paid', async () => {
    queue(MeetingTable, [
      meetingRow('m1', '2026-06-09T09:00:00.000Z', {
        stripePaymentStatus: 'pending',
        stripePaymentIntentId: null,
        eventPrice: 0,
      }),
      meetingRow('m2', '2026-06-09T10:00:00.000Z', { stripePaymentStatus: 'processing' }),
    ]);
    queue(SlotReservationTable, []);
    queue(MeetingTable, [{ today: 2, upcoming: 0, past: 0, all: 2 }]);

    const page = await getBookings({ clerkUserId: EXPERT, view: 'today', now });

    expect(page.items.map((item) => item.kind === 'session' && item.payment)).toEqual([
      'free',
      'awaiting_payment',
    ]);
    expect(page.hasMore).toBe(false);
  });
});
