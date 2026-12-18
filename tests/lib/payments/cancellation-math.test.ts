import {
  keptShare,
  maxRefundable,
  packSessionShare,
  refundPercentage,
  resolveRefundAmount,
  splitRefund,
  unusedPackValue,
} from '@/lib/payments/cancellation-math';

describe('keptShare', () => {
  it('scales the share to what the client still paid', () => {
    expect(keptShare(6800, 8000, 0)).toBe(6800);
    expect(keptShare(6800, 8000, 4000)).toBe(3400);
    expect(keptShare(6800, 8000, 8000)).toBe(0);
  });

  it('never gives more than the client still paid', () => {
    expect(keptShare(8000, 8000, 7990)).toBe(10);
    expect(keptShare(6800, 0, 0)).toBe(0);
  });
});

describe('splitRefund', () => {
  it('splits a refund between the expert share and Eleva fee in proportion', () => {
    // €80 session, expert €68, Eleva €12; half refunded.
    expect(
      splitRefund({ grossAmount: 8000, alreadyRefunded: 0, refundAmount: 4000, expertShare: 6800 }),
    ).toEqual({
      refundAmount: 4000,
      expertGivesBack: 3400,
      elevaGivesBack: 600,
      expertKeeps: 3400,
      elevaKeeps: 600,
    });
  });

  it('accounts for what was already refunded', () => {
    expect(
      splitRefund({
        grossAmount: 8000,
        alreadyRefunded: 4000,
        refundAmount: 4000,
        expertShare: 6800,
      }),
    ).toMatchObject({ expertGivesBack: 3400, expertKeeps: 0, elevaKeeps: 0 });
  });

  it('matches the pack refunded by hand (Dec 2026): €325 back, €276.25 from the expert', () => {
    expect(
      splitRefund({
        grossAmount: 32500,
        alreadyRefunded: 0,
        refundAmount: 32500,
        expertShare: 27625,
      }),
    ).toMatchObject({ expertGivesBack: 27625, elevaGivesBack: 4875, expertKeeps: 0 });
  });
});

describe('resolveRefundAmount', () => {
  it('locks the refund at everything when the expert cannot do the session', () => {
    expect(
      resolveRefundAmount({ reason: 'expert_unavailable', mode: 'full', maxRefund: 8000 }),
    ).toEqual({
      ok: true,
      amount: 8000,
    });
    expect(
      resolveRefundAmount({ reason: 'expert_unavailable', mode: 'none', maxRefund: 8000 }),
    ).toEqual({
      ok: false,
      code: 'FULL_REFUND_REQUIRED',
    });
    expect(
      resolveRefundAmount({
        reason: 'expert_unavailable',
        mode: 'partial',
        amount: 100,
        maxRefund: 8000,
      }),
    ).toEqual({ ok: false, code: 'FULL_REFUND_REQUIRED' });
  });

  it('lets the expert choose when the client asked', () => {
    expect(
      resolveRefundAmount({ reason: 'client_requested', mode: 'none', maxRefund: 8000 }),
    ).toEqual({
      ok: true,
      amount: 0,
    });
    expect(
      resolveRefundAmount({
        reason: 'late_cancellation',
        mode: 'partial',
        amount: 4000,
        maxRefund: 8000,
      }),
    ).toEqual({ ok: true, amount: 4000 });
  });

  it('rejects partial amounts outside 1 cent … what is left', () => {
    for (const amount of [0, -1, 8001, 10.5, undefined]) {
      expect(
        resolveRefundAmount({ reason: 'other', mode: 'partial', amount, maxRefund: 8000 }),
      ).toEqual({ ok: false, code: 'AMOUNT_OUT_OF_RANGE' });
    }
  });

  it('has nothing to refund on a free session, whatever the reason', () => {
    expect(
      resolveRefundAmount({ reason: 'expert_unavailable', mode: 'none', maxRefund: 0 }),
    ).toEqual({
      ok: true,
      amount: 0,
    });
  });
});

describe('pack amounts', () => {
  it("gives one session's share of the pack", () => {
    expect(packSessionShare({ grossAmount: 32500, sessionsTotal: 5 })).toBe(6500);
    expect(packSessionShare({ grossAmount: 32500, sessionsTotal: 0 })).toBe(0);
  });

  it('values the unused sessions, capped at what is still refundable', () => {
    expect(
      unusedPackValue({
        grossAmount: 32500,
        alreadyRefunded: 0,
        sessionsTotal: 5,
        sessionsUsed: 1,
      }),
    ).toBe(26000);
    expect(
      unusedPackValue({
        grossAmount: 32500,
        alreadyRefunded: 30000,
        sessionsTotal: 5,
        sessionsUsed: 1,
      }),
    ).toBe(2500);
    expect(
      unusedPackValue({
        grossAmount: 32500,
        alreadyRefunded: 0,
        sessionsTotal: 5,
        sessionsUsed: 7,
      }),
    ).toBe(0);
  });

  it('computes what is left and the refund percentage', () => {
    expect(maxRefundable(8000, 3000)).toBe(5000);
    expect(maxRefundable(8000, 9000)).toBe(0);
    expect(refundPercentage(4000, 8000)).toBe(50);
    expect(refundPercentage(4000, 0)).toBe(0);
  });
});
