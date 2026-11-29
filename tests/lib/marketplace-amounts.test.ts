import { resolveMarketplaceAmounts } from '@/lib/payments/marketplace-amounts';
import { describe, expect, it } from '@jest/globals';

describe('resolveMarketplaceAmounts', () => {
  it('preserves the configured split when the gross amount is unchanged', () => {
    expect(
      resolveMarketplaceAmounts({
        actualGrossAmount: 7000,
        configuredGrossAmount: 7000,
        actualPlatformFeeAmount: 1050,
        configuredPlatformFeeAmount: 1050,
        configuredExpertAmount: 5950,
      }),
    ).toMatchObject({
      grossAmount: 7000,
      platformFeeAmount: 1050,
      expertAmount: 5950,
      usedDiscountAdjustedSplit: false,
    });
  });

  it('keeps the expert at 85% of list on a small discount; Eleva takes the rest', () => {
    // €80 session, €10 code: client pays €70, expert €68, Eleva €2
    expect(
      resolveMarketplaceAmounts({
        actualGrossAmount: 7000,
        configuredGrossAmount: 8000,
        actualPlatformFeeAmount: 1200,
        configuredPlatformFeeAmount: 1200,
        configuredExpertAmount: 6800,
      }),
    ).toMatchObject({
      grossAmount: 7000,
      platformFeeAmount: 200,
      expertAmount: 6800,
      usedDiscountAdjustedSplit: true,
    });
  });

  it('keeps the expert at 85% of list when the discount exceeds Eleva fee (no negative fee)', () => {
    // €70 session, 90% code: client pays €7, expert still gets €59.50
    expect(
      resolveMarketplaceAmounts({
        actualGrossAmount: 700,
        configuredGrossAmount: 7000,
        actualPlatformFeeAmount: 1050,
        configuredPlatformFeeAmount: 1050,
        configuredExpertAmount: 5950,
      }),
    ).toMatchObject({
      grossAmount: 700,
      platformFeeAmount: 0,
      expertAmount: 5950,
      usedDiscountAdjustedSplit: true,
    });
  });

  it('derives the expert share from the list price when it was not stored', () => {
    expect(
      resolveMarketplaceAmounts({ actualGrossAmount: 7000, configuredGrossAmount: 8000 }),
    ).toMatchObject({ expertAmount: 6800, platformFeeAmount: 200 });
  });
});
