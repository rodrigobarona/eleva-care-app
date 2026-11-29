'use server';

import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { getServerStripe } from '@/lib/integrations/stripe';
import { isExpert } from '@/lib/auth/roles.server';
import { auth } from '@clerk/nextjs/server';

/**
 * @fileoverview Server actions for managing Stripe integrations in the Eleva Care application.
 * This file handles Stripe-related operations including product management, payment processing,
 * and customer management. It provides functionality for creating and updating products,
 * handling payment intents, and managing customer data.
 *
 * Creates a new Stripe product with associated price.
 *
 * This function:
 * 1. Creates a new product in Stripe with the given details
 * 2. Creates a price for the product with the specified amount
 * 3. Associates the product with the expert via clerkUserId in metadata
 *
 * @param params - Object containing product details
 * @param params.name - The name of the product
 * @param params.description - Optional description of the product
 * @param params.price - The price in smallest currency unit (e.g., cents)
 * @param params.currency - The currency code (default: "eur")
 * @param params.clerkUserId - The Clerk user ID of the expert
 * @returns Object containing the created product and price IDs, or error details
 *
 * @example
 * const result = await createStripeProduct({
 *   name: "1-Hour Consultation",
 *   description: "One-hour expert consultation session",
 *   price: 10000, // 100.00 EUR
 *   clerkUserId: "user_123"
 * });
 *
 * if (result.error) {
 *   console.error("Product creation failed:", result.error);
 * } else {
 *   console.log("Product created:", result.productId);
 *   console.log("Price created:", result.priceId);
 * }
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
  /** Ignored: the signed-in expert is always used. Kept for compatibility. */
  clerkUserId?: string;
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
 * @param params.clerkUserId - The Clerk user ID of the expert
 * @returns Object containing the product ID and new price ID, or error details
 *
 * @example
 * const result = await updateStripeProduct({
 *   stripeProductId: "prod_123",
 *   stripePriceId: "price_123",
 *   name: "Updated Consultation",
 *   price: 15000, // 150.00 EUR
 *   clerkUserId: "user_123"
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
  /** Ignored: the price stored on the event is used. Kept for compatibility. */
  stripePriceId?: string | null;
  name: string;
  description?: string;
  price: number;
  currency?: string;
  /** Ignored: the signed-in expert is always used. Kept for compatibility. */
  clerkUserId?: string;
}) {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) return { error: 'Not authenticated' };

  // Only the expert who owns the event behind this product may change it.
  const ownedEvent = await db.query.EventTable.findFirst({
    where: ({ stripeProductId: productIdCol, clerkUserId: ownerCol }, { and, eq }) =>
      and(eq(productIdCol, stripeProductId), eq(ownerCol, clerkUserId)),
    columns: { id: true, stripePriceId: true },
  });
  if (!ownedEvent) return { error: 'Product not found' };
  // The price to retire is the one stored on the event, not a client value.
  const stripePriceId = ownedEvent.stripePriceId;

  try {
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

    // Deactivate the old price to prevent future usage
    if (stripePriceId) {
      await stripe.prices.update(stripePriceId, {
        active: false,
      });
    }

    return {
      productId: stripeProductId,
      priceId: newPrice.id,
    };
  } catch (error) {
    console.error('Stripe product update failed:', error);
    return { error: 'Failed to update Stripe product' };
  }
}

/**
 * Interface defining the structure of meeting data for payment processing
 */
