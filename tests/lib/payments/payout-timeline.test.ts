import {
  addBusinessDaysUtc,
  estimatePayout,
  nextDailyRunUtc,
} from '@/lib/payments/payout-timeline';

describe('payout timeline estimates', () => {
  it('finds the next daily job run at or after a moment', () => {
    expect(nextDailyRunUtc(new Date('2026-12-04T05:00:00Z'), 6).toISOString()).toBe(
      '2026-12-04T06:00:00.000Z',
    );
    expect(nextDailyRunUtc(new Date('2026-12-04T06:00:00Z'), 6).toISOString()).toBe(
      '2026-12-04T06:00:00.000Z',
    );
    expect(nextDailyRunUtc(new Date('2026-12-04T06:00:01Z'), 6).toISOString()).toBe(
      '2026-12-05T06:00:00.000Z',
    );
  });

  it('skips weekends when adding business days', () => {
    // Fri 4 Dec 2026 + 2 business days = Tue 8 Dec
    expect(addBusinessDaysUtc(new Date('2026-12-04T06:00:00Z'), 2).toISOString()).toBe(
      '2026-12-08T06:00:00.000Z',
    );
    // Wed 2 Dec + 2 = Fri 4 Dec
    expect(addBusinessDaysUtc(new Date('2026-12-02T06:00:00Z'), 2).toISOString()).toBe(
      '2026-12-04T06:00:00.000Z',
    );
  });

  it('waits for the transfer release, then the next payout run', () => {
    const estimate = estimatePayout({
      released: false,
      scheduledTransferTime: new Date('2026-12-04T04:00:00Z'), // Fri
      sessionEndTime: new Date('2026-12-03T12:00:00Z'),
      now: new Date('2026-12-01T10:00:00Z'),
    });

    // Released Fri 08:00 → payout Sat 06:00 → bank Tue
    expect(estimate.payoutAt.toISOString()).toBe('2026-12-05T06:00:00.000Z');
    expect(estimate.bankBy.toISOString()).toBe('2026-12-08T06:00:00.000Z');
  });

  it('a released session waits for the 24 h complaint window', () => {
    const estimate = estimatePayout({
      released: true,
      scheduledTransferTime: new Date('2026-11-20T04:00:00Z'),
      sessionEndTime: new Date('2026-12-01T09:00:00Z'),
      now: new Date('2026-12-01T10:00:00Z'),
    });

    expect(estimate.payoutAt.toISOString()).toBe('2026-12-03T06:00:00.000Z');
  });

  it('an overdue session is expected with the next payout run', () => {
    const estimate = estimatePayout({
      released: true,
      scheduledTransferTime: new Date('2026-11-20T04:00:00Z'),
      sessionEndTime: new Date('2026-11-18T09:00:00Z'),
      now: new Date('2026-12-01T10:00:00Z'),
    });

    expect(estimate.payoutAt.toISOString()).toBe('2026-12-02T06:00:00.000Z');
  });
});
