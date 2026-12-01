import { createClientFormatter } from '@/components/features/clients/client-format';
import {
  buildAgendaView,
  buildMonthView,
  type DashboardTranslator,
  greetingFor,
} from '@/components/features/dashboard/dashboard-view';
import { createEarningsFormatter } from '@/components/features/earnings/earnings-format';
import type { AgendaItem, MonthEarnings } from '@/server/dashboard';
import type { EarningsSummary } from '@/server/earnings';
import { beforeAll, describe, expect, it } from '@jest/globals';
import { getTranslations } from 'next-intl/server';

// Monday 1 Dec 2026, 11:00 in Lisbon (UTC+0 in winter).
const now = new Date('2026-12-01T11:00:00Z');
const timeZone = 'Europe/Lisbon';
const format = createClientFormatter({ locale: 'en', timeZone, now });
// English messages from messages/app/dashboard/en.json (next-intl mock).
let t: DashboardTranslator;
beforeAll(async () => {
  t = await getTranslations({ locale: 'en', namespace: 'app.dashboard' });
});

function session(
  id: string,
  start: string,
  minutes = 50,
  extra: Partial<AgendaItem> = {},
): AgendaItem {
  const startTime = new Date(start);
  return {
    id,
    kind: 'session',
    startTime,
    endTime: new Date(startTime.getTime() + minutes * 60_000),
    serviceName: 'Pelvic health',
    clientName: `Client ${id}`,
    clientEmail: `${id}@example.com`,
    clientId: `client${id}`,
    meetingUrl: 'https://meet.example.com/x',
    payment: 'paid',
    expiresAt: null,
    ...extra,
  };
}

describe('dashboard agenda', () => {
  it('marks today’s sessions as done, now, next and later', () => {
    const view = buildAgendaView(
      {
        today: [
          session('a', '2026-12-01T09:00:00Z'),
          session('b', '2026-12-01T10:30:00Z'),
          session('c', '2026-12-01T11:25:00Z'),
          session('d', '2026-12-01T15:00:00Z'),
        ],
        upcoming: [],
        later: null,
      },
      format,
      now,
      t,
    );

    expect(view.today.map((item) => item.state)).toEqual(['done', 'now', 'next', 'later']);
    expect(view.today[2].startsIn).toBe('in 25 min');
    expect(view.today[0]).toMatchObject({ startLabel: '09:00 AM', endLabel: '09:50 AM' });
    expect(view.today[0].clientHref).toBe('/appointments/patients/clienta');
  });

  it('says how long until the next session in hours', () => {
    const view = buildAgendaView(
      { today: [session('a', '2026-12-01T13:15:00Z')], upcoming: [], later: null },
      format,
      now,
      t,
    );
    expect(view.today[0].startsIn).toBe('in 2 h 15 min');
  });

  it('groups the next days, naming tomorrow', () => {
    const view = buildAgendaView(
      {
        today: [],
        upcoming: [
          session('a', '2026-12-02T09:00:00Z'),
          session('b', '2026-12-02T14:00:00Z'),
          session('c', '2026-12-04T10:00:00Z'),
        ],
        later: null,
      },
      format,
      now,
      t,
    );
    expect(view.upcomingDays.map((day) => [day.label, day.items.length])).toEqual([
      ['Tomorrow', 2],
      ['Fri, Dec 4', 1],
    ]);
  });

  it('flags unpaid sessions and pending Multibanco holds', () => {
    const view = buildAgendaView(
      {
        today: [
          session('a', '2026-12-01T16:00:00Z', 50, { payment: 'awaiting_payment' }),
          session('b', '2026-12-01T17:00:00Z', 50, {
            kind: 'reservation',
            payment: null,
            meetingUrl: null,
          }),
        ],
        upcoming: [],
        later: null,
      },
      format,
      now,
      t,
    );
    expect(view.today.map((item) => item.note)).toEqual([
      'Awaiting payment',
      'Multibanco payment pending',
    ]);
  });
});

function summary(partial: Partial<EarningsSummary>): EarningsSummary {
  return {
    currency: 'EUR',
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
    ...partial,
  };
}

describe('dashboard month card', () => {
  const earningsFormat = createEarningsFormatter({ locale: 'en', timeZone, currency: 'EUR' });

  it('shows what was earned, last month for reference, and the next payout', () => {
    const data: MonthEarnings = {
      year: 2026,
      month: 12,
      summary: summary({
        netAmount: 27200,
        grossAmount: 32000,
        totalSessions: 4,
        scheduledAmount: 10200,
      }),
      previous: { year: 2026, month: 11, summary: summary({ netAmount: 23000 }) },
      nextPayment: {
        kind: 'estimated',
        amount: 10200,
        currency: 'EUR',
        bankBy: '2026-12-04T00:00:00.000Z',
        recordIds: [],
        otherAmount: 0,
      },
    };

    const view = buildMonthView(data, format, earningsFormat, t);
    expect(view).toMatchObject({
      monthName: 'December',
      youEarned: '€272.00',
      sessions: 4,
      previousLabel: 'November: €230.00',
      onItsWay: '€102.00',
      nextPayout: { amount: '€102.00', when: 'expected Fri, Dec 4' },
    });
  });

  it('January compares with December of the year before', () => {
    const data: MonthEarnings = {
      year: 2027,
      month: 1,
      summary: summary({}),
      previous: { year: 2026, month: 12, summary: summary({ netAmount: 5000 }) },
      nextPayment: null,
    };
    const view = buildMonthView(data, format, earningsFormat, t);
    expect(view.monthName).toBe('January');
    expect(view.previousLabel).toBe('December: €50.00');
    expect(view.nextPayout).toBeNull();
    expect(view.onItsWay).toBeNull();
  });
});

describe('greeting', () => {
  it('follows the time of day', () => {
    expect(greetingFor(8, 'Patrícia', t)).toBe('Good morning, Patrícia');
    expect(greetingFor(14, 'Patrícia', t)).toBe('Good afternoon, Patrícia');
    expect(greetingFor(21, null, t)).toBe('Good evening');
  });
});
