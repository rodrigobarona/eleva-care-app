import { db } from '@/drizzle/db';
import { EventTable } from '@/drizzle/schema';
import { stripe } from '@/lib/integrations/stripe';
import { eq } from 'drizzle-orm';

type EventForProduct = {
  id: string;
  name: string;
  clerkUserId: string;
  stripeProductId: string | null;
};

function isMissingResource(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'resource_missing'
  );
}

async function createEventProduct(event: EventForProduct): Promise<string> {
  const product = await stripe.products.create(
    {
      name: event.name,
      metadata: { eventId: event.id, clerkUserId: event.clerkUserId },
    },
    // One product per event (and per replaced product) even if two checkouts
    // race to create it.
    { idempotencyKey: `event-product:${event.id}:${event.stripeProductId ?? 'none'}` },
  );

  await db
    .update(EventTable)
    .set({ stripeProductId: product.id })
    .where(eq(EventTable.id, event.id));

  return product.id;
}

/**
 * Returns the Stripe product that represents an event, creating it (or
 * re-activating an archived one) when needed.
 *
 * Booking checkouts reference this product so session-pack coupons can be
 * limited to the one event they were bought for (`applies_to.products`).
 */
export async function ensureEventStripeProduct(event: EventForProduct): Promise<string> {
  if (!event.stripeProductId) return createEventProduct(event);

  try {
    const product = await stripe.products.retrieve(event.stripeProductId);
    if ((product as { deleted?: boolean }).deleted) return createEventProduct(event);
    if (!product.active) {
      await stripe.products.update(product.id, { active: true });
    }
    return product.id;
  } catch (error) {
    if (isMissingResource(error)) return createEventProduct(event);
    throw error;
  }
}
