import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { EventTable } from '@/drizzle/schema';
import { stripe } from '@/lib/integrations/stripe';
import { and, eq, isNull, or } from 'drizzle-orm';

export type EventForProduct = {
  id: string;
  name: string;
  description?: string | null;
  clerkUserId: string;
  price: number;
  currency: string;
  stripeProductId: string | null;
  stripePriceId?: string | null;
};

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function isIdempotencyError(error: unknown) {
  if (typeof error !== 'object' || error === null) return false;
  const { type, rawType } = error as { type?: unknown; rawType?: unknown };
  return type === 'StripeIdempotencyError' || rawType === 'idempotency_error';
}

/**
 * Deterministic product id for an event (and for the product that replaces a
 * deleted one), so a retried create can always fetch what it made.
 */
function productIdFor(event: EventForProduct): string {
  const base = `evt_${event.id.replace(/-/g, '')}`;
  return event.stripeProductId ? `${base}_r_${event.stripeProductId.slice(-8)}` : base;
}

/**
 * Creates the event's product (and a matching price, like the event form
 * does) and stores both ids, unless another request already stored a product.
 * Returns the product id that ends up on the event.
 */
async function createEventProduct(event: EventForProduct): Promise<string> {
  const productId = productIdFor(event);
  let product;
  try {
    product = await stripe.products.create(
      {
        id: productId,
        name: event.name,
        ...(event.description ? { description: event.description } : {}),
        tax_code: STRIPE_CONFIG.TAX.DEFAULT_TAX_CODE,
        metadata: { eventId: event.id, clerkUserId: event.clerkUserId },
      },
      // One product per event (and per replaced product) even if two
      // requests race to create it.
      { idempotencyKey: `event-product:${event.id}:${event.stripeProductId ?? 'none'}` },
    );
  } catch (error) {
    // Already created by an earlier attempt (same id), or the same key reused
    // with different params (e.g. the event was renamed between retries):
    // fetch the product this event already has.
    if (!isIdempotencyError(error) && errorCode(error) !== 'resource_already_exists') throw error;
    product = await stripe.products.retrieve(productId);
  }

  const price = await stripe.prices.create(
    {
      product: product.id,
      unit_amount: event.price,
      currency: event.currency || STRIPE_CONFIG.CURRENCY,
      tax_behavior: STRIPE_CONFIG.TAX.DEFAULT_TAX_BEHAVIOR,
    },
    { idempotencyKey: `event-price:${product.id}:${event.price}:${event.currency}` },
  );

  // Never replace a product another request stored in the meantime: pack
  // coupons are pinned to the product id they were created with.
  const updated = await db
    .update(EventTable)
    .set({ stripeProductId: product.id, stripePriceId: price.id })
    .where(
      and(
        eq(EventTable.id, event.id),
        event.stripeProductId
          ? eq(EventTable.stripeProductId, event.stripeProductId)
          : or(isNull(EventTable.stripeProductId), eq(EventTable.stripeProductId, product.id)),
      ),
    )
    .returning({ stripeProductId: EventTable.stripeProductId });

  if (updated.length > 0) return product.id;

  const current = await db.query.EventTable.findFirst({
    where: eq(EventTable.id, event.id),
    columns: { stripeProductId: true },
  });
  if (!current?.stripeProductId) {
    throw new Error(`Could not store a Stripe product for event ${event.id}`);
  }
  return current.stripeProductId;
}

/**
 * Returns the Stripe product that represents an event, creating it (or
 * re-activating an archived one) when needed.
 *
 * Booking checkouts reference this product so session-pack coupons can be
 * limited to the one event they were bought for (`applies_to.products`).
 * The product id is never changed once set, except when the product no
 * longer exists in Stripe (coupons pinned to it can't work anyway).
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
    if (errorCode(error) === 'resource_missing') return createEventProduct(event);
    throw error;
  }
}
