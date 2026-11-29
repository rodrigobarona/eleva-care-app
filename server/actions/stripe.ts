'use server';

import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { isExpert } from '@/lib/auth/roles.server';
import { getServerStripe } from '@/lib/integrations/stripe';
import { auth } from '@clerk/nextjs/server';

/**
 * @fileoverview Server actions for an expert's Stripe products (one product
 * per paid event). Callable from the browser, so each action acts only as the
 * signed-in expert and only on that expert's own products.
 */
export async function createStripeProduct({
  name,
  description,
  price,
  currency = 'eur',
}: {
  name: string;
  description?: string;
  price: number;
  currency?: string;
}) {
  // Server actions are callable by anyone: only a signed-in expert may create
  // products, and only for themselves.
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) return { error: 'Not authenticated' };
  if (!(await isExpert())) return { error: 'Not authorized' };

  try {
    // Initialize Stripe client
    const stripe = await getServerStripe();

    // Create the product first
    const product = await stripe.products.create({
      name,
      description,
      tax_code: STRIPE_CONFIG.TAX.DEFAULT_TAX_CODE,
      metadata: {
        clerkUserId, // Store the expert's ID for reference
      },
    });

    // Create a price for the product
    const stripePrice = await stripe.prices.create({
      product: product.id,
      unit_amount: price,
      currency,
      tax_behavior: STRIPE_CONFIG.TAX.DEFAULT_TAX_BEHAVIOR,
    });

    return {
      productId: product.id,
      priceId: stripePrice.id,
    };
  } catch (error) {
    console.error('Stripe product creation failed:', error);
    return { error: 'Failed to create Stripe product' };
  }
}

/**
 * Updates an existing Stripe product and creates a new price.
 * Note: Stripe doesn't allow updating existing prices, so we create a new one
 * and deactivate the old one.
 *
 * This function:
 * 1. Updates the product details in Stripe
 * 2. Creates a new price for the updated product
 * 3. Deactivates the old price
 *
 * @param params - Object containing update details
 * @param params.stripeProductId - The ID of the Stripe product to update
 * @param params.stripePriceId - The ID of the current price to deactivate
 * @param params.name - The new name for the product
 * @param params.description - Optional new description
 * @param params.price - The new price in smallest currency unit
 * @param params.currency - The currency code (default: "eur")
 * @returns Object containing the product ID and new price ID, or error details
 *
 * @example
 * const result = await updateStripeProduct({
 *   stripeProductId: "prod_123",
 *   name: "Updated Consultation",
 *   price: 15000, // 150.00 EUR
 * });
 */
export async function updateStripeProduct({
  stripeProductId,
  name,
  description,
  price,
  currency = 'eur',
}: {
  stripeProductId: string;
  name: string;
  description?: string;
  price: number;
  currency?: string;
}) {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) return { error: 'Not authenticated' };
  if (!(await isExpert())) return { error: 'Not authorized' };

  try {
    // Only the expert who owns the event behind this product may change it.
    const ownedEvent = await db.query.EventTable.findFirst({
      where: ({ stripeProductId: productIdCol, clerkUserId: ownerCol }, { and, eq }) =>
        and(eq(productIdCol, stripeProductId), eq(ownerCol, clerkUserId)),
      columns: { id: true },
    });
    if (!ownedEvent) return { error: 'Product not found' };

    const stripe = await getServerStripe();

    // Update the product details (also ensures tax_code is set for older products)
    await stripe.products.update(stripeProductId, {
      name,
      description,
      tax_code: STRIPE_CONFIG.TAX.DEFAULT_TAX_CODE,
      metadata: {
        clerkUserId,
      },
    });

    // Create a new price since Stripe doesn't allow updating prices
    const newPrice = await stripe.prices.create({
      product: stripeProductId,
      unit_amount: price,
      currency,
      tax_behavior: STRIPE_CONFIG.TAX.DEFAULT_TAX_BEHAVIOR,
    });

    // Retire every other active price of this product (also covers prices
    // left behind by a double submit), so only the new one stays usable.
    const activePrices = await stripe.prices.list({
      product: stripeProductId,
      active: true,
      limit: 100,
    });
    await Promise.all(
      activePrices.data
        .filter((existing) => existing.id !== newPrice.id)
        .map((existing) => stripe.prices.update(existing.id, { active: false })),
    );

    return {
      productId: stripeProductId,
      priceId: newPrice.id,
    };
  } catch (error) {
    console.error('Stripe product update failed:', error);
    return { error: 'Failed to update Stripe product' };
  }
}
