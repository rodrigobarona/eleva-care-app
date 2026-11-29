import { calculateApplicationFee } from '@/config/stripe';

type ResolveMarketplaceAmountsInput = {
  actualGrossAmount?: number | null;
  configuredGrossAmount?: number | null;
  actualPlatformFeeAmount?: number | null;
  configuredPlatformFeeAmount?: number | null;
  configuredExpertAmount?: number | null;
};

function normalizeAmount(value: number | null | undefined) {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    return null;
  }

  return Math.trunc(value);
}

export function resolveMarketplaceAmounts({
  actualGrossAmount,
  configuredGrossAmount,
  actualPlatformFeeAmount,
  configuredPlatformFeeAmount,
  configuredExpertAmount,
}: ResolveMarketplaceAmountsInput) {
  const normalizedActualGross = normalizeAmount(actualGrossAmount);
  const normalizedConfiguredGross = normalizeAmount(configuredGrossAmount);
  const normalizedActualFee = normalizeAmount(actualPlatformFeeAmount);
  const normalizedConfiguredFee = normalizeAmount(configuredPlatformFeeAmount);
  const normalizedConfiguredExpert = normalizeAmount(configuredExpertAmount);

  const grossAmount =
    normalizedActualGross ??
    normalizedConfiguredGross ??
    (normalizedConfiguredFee ?? 0) + (normalizedConfiguredExpert ?? 0);

  const isDiscountedCharge =
    normalizedActualGross !== null &&
    normalizedConfiguredGross !== null &&
    normalizedActualGross < normalizedConfiguredGross;

  if (isDiscountedCharge) {
    // Eleva covers discounts out of its own fee (see expert-share.ts): the
    // expert keeps 85% of the list price, but never more than the client
    // paid, and Eleva's fee shrinks by the discount (never below zero).
    const listAmount = normalizedConfiguredGross;
    const expertAmount = Math.min(
      normalizedConfiguredExpert ?? listAmount - calculateApplicationFee(listAmount),
      grossAmount,
    );

    return {
      grossAmount,
      platformFeeAmount: Math.max(grossAmount - expertAmount, 0),
      expertAmount,
      usedDiscountAdjustedSplit: true,
    };
  }

  const platformFeeAmount = Math.min(
    normalizedActualFee ?? normalizedConfiguredFee ?? calculateApplicationFee(grossAmount),
    grossAmount,
  );

  return {
    grossAmount,
    platformFeeAmount,
    expertAmount: normalizedConfiguredExpert ?? Math.max(grossAmount - platformFeeAmount, 0),
    usedDiscountAdjustedSplit: false,
  };
}
