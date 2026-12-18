import { canIssuePack, isZeroAmountCheckout } from '@/lib/payments/pack-issuance';

describe('canIssuePack', () => {
  it('issues packs for paid and fully discounted checkouts', () => {
    expect(canIssuePack('paid')).toBe(true);
    expect(canIssuePack('no_payment_required')).toBe(true);
  });

  it('never issues a pack for an unpaid (e.g. Multibanco voucher) checkout', () => {
    expect(canIssuePack('unpaid')).toBe(false);
    expect(canIssuePack(undefined)).toBe(false);
    expect(canIssuePack(null)).toBe(false);
  });
});

describe('isZeroAmountCheckout', () => {
  it('counts a pack-code booking whatever way Stripe reports the €0 payment', () => {
    expect(isZeroAmountCheckout({ amount_total: 0, payment_status: 'no_payment_required' })).toBe(
      true,
    );
    // Production, Dec 2026: a 100% pack code came through as 'paid' with a total of 0.
    expect(isZeroAmountCheckout({ amount_total: 0, payment_status: 'paid' })).toBe(true);
  });

  it('ignores paid, unpaid and unknown-total checkouts', () => {
    expect(isZeroAmountCheckout({ amount_total: 7000, payment_status: 'paid' })).toBe(false);
    expect(isZeroAmountCheckout({ amount_total: 0, payment_status: 'unpaid' })).toBe(false);
    expect(isZeroAmountCheckout({ amount_total: null, payment_status: 'paid' })).toBe(false);
  });
});
