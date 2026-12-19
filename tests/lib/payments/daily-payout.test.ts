import {
  balanceShortfall,
  PACK_HELD_STATUS,
  packHoldEndsAt,
  type PayoutRow,
  planDailyPayout,
  sessionWindowEndsAt,
} from '@/lib/payments/daily-payout';

const NOW = Date.UTC(2026, 11, 10, 6, 0); // payout run
const HOUR = 60 * 60 * 1000;

function row(overrides: Partial<PayoutRow> & { id: number }): PayoutRow {
  return {
    amount: 6800,
    currency: 'eur',
    status: 'COMPLETED',
    windowEndsAt: NOW - HOUR, // complaint window passed
    fundsAvailable: true,
    heldAmount: 6800,
    ...overrides,
  };
}

const plan = (available: number, rows: PayoutRow[]) =>
  planDailyPayout({
    available: [{ currency: 'eur', amount: available }],
    rows,
    now: NOW,
    minimumExtra: 1000,
  });

describe('planDailyPayout', () => {
  it('pays every ready session in one payout', () => {
    expect(plan(13600, [row({ id: 1 }), row({ id: 2 })])).toEqual({
      currency: 'eur',
      rowIds: [1, 2],
      sessionsAmount: 13600,
      extraAmount: 0,
      total: 13600,
      waitingRowIds: [],
    });
  });

  it('keeps the money of sessions that are not ready in the balance', () => {
    const result = plan(20400, [
      row({ id: 1 }),
      row({ id: 2, windowEndsAt: NOW + HOUR }), // complaint window still open
      row({ id: 3, status: 'PENDING', heldAmount: 5800 }), // not released yet
    ]);
    // 20400 − 6800 (window open) − 5800 (what the discounted charge put in)
    expect(result).toMatchObject({ rowIds: [1], sessionsAmount: 6800, extraAmount: 1000 });
  });

  it('never pays part of a session: one that does not fit waits, and nothing extra goes', () => {
    const result = plan(10000, [row({ id: 1 }), row({ id: 2, windowEndsAt: NOW - 2 * HOUR })]);
    // Oldest first: id 2 (6800) fits, id 1 doesn't (3200 left) and waits.
    expect(result).toMatchObject({
      rowIds: [2],
      sessionsAmount: 6800,
      extraAmount: 0,
      total: 6800,
      waitingRowIds: [1],
    });
  });

  it('does not let a session that cannot be covered block later ones', () => {
    const result = plan(4250, [
      row({ id: 35, amount: 5950, windowEndsAt: NOW - 300 * 24 * HOUR }), // money long gone
      row({ id: 2, amount: 4250 }),
    ]);
    expect(result).toMatchObject({ rowIds: [2], waitingRowIds: [35], extraAmount: 0 });
  });

  it('waits for a session whose money is not available yet', () => {
    expect(plan(500, [row({ id: 1, fundsAvailable: false })])).toBeNull();
  });

  it('pays other available money (e.g. a fee refund) only from EUR 10', () => {
    expect(plan(5850, [])).toMatchObject({ rowIds: [], extraAmount: 5850, total: 5850 });
    expect(plan(900, [])).toBeNull();
  });

  it('does not touch money of an unreleased (held) or disputed session', () => {
    expect(plan(6800, [row({ id: 1, status: 'READY', windowEndsAt: NOW - 48 * HOUR })])).toBeNull();
    expect(
      plan(6800, [row({ id: 1, status: 'DISPUTED', windowEndsAt: NOW - 48 * HOUR })]),
    ).toBeNull();
  });

  it('pays in one currency: the one with most to pay', () => {
    const result = planDailyPayout({
      available: [
        { currency: 'eur', amount: 6800 },
        { currency: 'usd', amount: 1200 },
      ],
      rows: [row({ id: 1 })],
      now: NOW,
      minimumExtra: 1000,
    });
    expect(result).toMatchObject({ currency: 'eur', rowIds: [1], total: 6800 });
  });
});

describe('balanceShortfall', () => {
  const shortfall = (available: number, rows: PayoutRow[]) =>
    balanceShortfall({ available: [{ currency: 'eur', amount: available }], rows, now: NOW });

  it('is empty when the balance covers ready and held sessions', () => {
    expect(shortfall(13600, [row({ id: 1 }), row({ id: 2, status: 'PENDING' })])).toEqual([]);
  });

  it('reports what is missing when money left the balance early', () => {
    // Two sessions of 68.00 but only 58.50 available: nothing can ever be paid.
    expect(
      shortfall(5850, [
        row({ id: 1, status: 'PENDING', windowEndsAt: NOW + HOUR }),
        row({ id: 2, status: 'PENDING', windowEndsAt: NOW + HOUR }),
      ]),
    ).toEqual([{ currency: 'eur', amount: 7750 }]);
  });

  it('counts a refunded session whose money is still expected to be recovered', () => {
    expect(
      shortfall(6800, [row({ id: 1 }), row({ id: 2, status: 'REFUNDED', heldAmount: 5950 })]),
    ).toEqual([{ currency: 'eur', amount: 5950 }]);
  });

  it('ignores sessions whose money is not in the available balance yet', () => {
    expect(shortfall(0, [row({ id: 1, fundsAvailable: false })])).toEqual([]);
  });
});

describe('sessionWindowEndsAt', () => {
  it('is session end + complaint window, assuming 3h when the duration is unknown', () => {
    const start = new Date(NOW);
    const known = new Map([['evt', 60]]);
    expect(sessionWindowEndsAt({ sessionStartTime: start, eventId: 'evt' }, known, 24)).toBe(
      NOW + 25 * HOUR,
    );
    expect(sessionWindowEndsAt({ sessionStartTime: start, eventId: 'x' }, known, 24)).toBe(
      NOW + 27 * HOUR,
    );
  });
});

describe('pack payout hold', () => {
  const heldPack = (amount: number): PayoutRow =>
    row({
      id: -1,
      amount,
      heldAmount: amount,
      status: PACK_HELD_STATUS,
      windowEndsAt: Number.POSITIVE_INFINITY,
    });

  it("keeps a held pack's money in the balance while sessions are paid", () => {
    // €68 session ready + €276.25 pack on hold in the balance.
    expect(plan(6800 + 27625, [row({ id: 1 }), heldPack(27625)])).toMatchObject({
      rowIds: [1],
      sessionsAmount: 6800,
      extraAmount: 0,
      total: 6800,
    });
  });

  it('pays nothing when only held pack money is available', () => {
    expect(plan(27625, [heldPack(27625)])).toBeNull();
  });

  it('pays the pack money out as other money once its hold ended (no held row)', () => {
    expect(plan(27625, [])).toMatchObject({ rowIds: [], extraAmount: 27625, total: 27625 });
  });

  it('does not count held pack money still pending (not available yet)', () => {
    expect(
      plan(6800, [row({ id: 1 }), { ...heldPack(27625), fundsAvailable: false }]),
    ).toMatchObject({ rowIds: [1], total: 6800 });
  });
});

describe('packHoldEndsAt', () => {
  const day = 24 * HOUR;
  const base = { cancelledAt: null, firstSessionEndsAt: null, expiresAt: null };

  it('ends the day after the first session', () => {
    const end = new Date(NOW + 5 * day);
    expect(packHoldEndsAt({ ...base, firstSessionEndsAt: end }, 24)).toBe(end.getTime() + day);
  });

  it('holds an unused pack until it expires, or for good without an expiry', () => {
    const expiresAt = new Date(NOW + 180 * day);
    expect(packHoldEndsAt({ ...base, expiresAt }, 24)).toBe(expiresAt.getTime());
    expect(packHoldEndsAt(base, 24)).toBe(Number.POSITIVE_INFINITY);
  });

  it('releases a cancelled pack straight away when no session goes ahead', () => {
    const cancelledAt = new Date(NOW);
    expect(
      packHoldEndsAt(
        { cancelledAt, firstSessionEndsAt: null, expiresAt: new Date(NOW + 180 * day) },
        24,
      ),
    ).toBe(NOW);
  });

  it('keeps holding a cancelled pack until the day after a session it kept', () => {
    const kept = new Date(NOW + 5 * day);
    expect(
      packHoldEndsAt({ cancelledAt: new Date(NOW), firstSessionEndsAt: kept, expiresAt: null }, 24),
    ).toBe(kept.getTime() + day);
  });
});
