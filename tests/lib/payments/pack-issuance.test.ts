import { canIssuePack } from '@/lib/payments/pack-issuance';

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
