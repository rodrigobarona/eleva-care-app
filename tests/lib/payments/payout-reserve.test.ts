import { calculateUnfinishedSessionsReserve } from '@/lib/payments/payout-reserve';

const now = new Date('2026-12-10T12:00:00Z');
const HOUR = 60 * 60 * 1000;

function transfer(hoursFromNow: number, amount = 6800, currency = 'eur', eventId = 'evt-60') {
  return {
    amount,
    currency,
    eventId,
    sessionStartTime: new Date(now.getTime() + hoursFromNow * HOUR),
  };
}

const durations = new Map([
  ['evt-60', 60],
  ['evt-10', 10],
]);

describe('calculateUnfinishedSessionsReserve', () => {
  const base = { durationByEventId: durations, currency: 'eur', now, complaintWindowHours: 24 };

  it('reserves future sessions and sessions still inside the complaint window', () => {
    const reserve = calculateUnfinishedSessionsReserve({
      ...base,
      transfers: [
        transfer(48), // future session
        transfer(-10), // ended 9h ago: still in the 24h window
        transfer(-30), // ended 29h ago: free to pay out
      ],
    });

    expect(reserve).toBe(6800 * 2);
  });

  it('uses each event duration to find the end of the session', () => {
    // Started 24h30m ago: the 10-min session ended 24h20m ago (released),
    // the 60-min session ended 23h30m ago (still in the 24h window).
    const started = -24.5;
    const reserve = calculateUnfinishedSessionsReserve({
      ...base,
      transfers: [
        transfer(started, 1000, 'eur', 'evt-10'),
        transfer(started, 2000, 'eur', 'evt-60'),
      ],
    });

    expect(reserve).toBe(2000);
  });

  it('ignores other currencies', () => {
    const reserve = calculateUnfinishedSessionsReserve({
      ...base,
      transfers: [transfer(48, 5000, 'usd')],
    });

    expect(reserve).toBe(0);
  });

  it('assumes a long session when the event duration is unknown', () => {
    const reserve = calculateUnfinishedSessionsReserve({
      ...base,
      transfers: [transfer(-26, 3000, 'eur', 'unknown-event')],
    });

    // 3h default + 24h window from 26h ago => released 1h from now.
    expect(reserve).toBe(3000);
  });

  it('does not hold money that is still pending (not yet payable)', () => {
    const reserve = calculateUnfinishedSessionsReserve({
      ...base,
      transfers: [
        { ...transfer(48, 6800), fundsAvailable: false },
        { ...transfer(72, 5950), fundsAvailable: true },
      ],
    });

    expect(reserve).toBe(5950);
  });
});
