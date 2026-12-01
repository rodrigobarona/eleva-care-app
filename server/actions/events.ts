'use server';

import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, SessionPackTable, SlotReservationTable } from '@/drizzle/schema';
import { getAuthorizedExpertId } from '@/lib/auth/roles.server';
import { EVENT_TRANSLATABLE_FIELDS } from '@/lib/i18n/content';
import { getServerStripe } from '@/lib/integrations/stripe';
import { logAuditEvent } from '@/lib/utils/server/audit';
import { normalizeTranslations } from '@/schema/content-translations';
import { eventFormSchema } from '@/schema/events';
import { checkExpertSetupStatus, markStepComplete } from '@/server/actions/expert-setup';
import { signPrivateBookingLink } from '@/server/private-booking-links';
import { EVENT_CREATED, EVENT_DELETED, EVENT_UPDATED } from '@/types/audit';
import { checkBotId } from 'botid/server';
import { and, count, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import 'use-server';
import { z } from 'zod';

/**
 * @fileoverview Server actions for managing an expert's events: create,
 * update (each including the event's Stripe product and price), delete,
 * reorder, turn on/off, and private booking links.
 */

type EventFormValues = z.infer<typeof eventFormSchema>;

/** Why saving an event failed; the form shows a translated message per code. */
export type EventSaveErrorCode =
  | 'botDetected'
  | 'notAuthorized'
  | 'invalidData'
  | 'notFound'
  | 'stripeFailed'
  | 'saveFailed';

export type EventSaveResult =
  | { error: false; eventId: string }
  | { error: true; code: EventSaveErrorCode; message: string };

function saveError(code: EventSaveErrorCode, message: string): EventSaveResult {
  return { error: true, code, message };
}

/**
 * Event fields the form may set. Stripe product and price ids are never taken
 * from the browser: these actions create or look them up on the server, so an
 * expert can't attach (and then edit) another expert's product.
 *
 * `previousTranslations` (the stored ones, on update) decides which languages
 * count as edited; omitted translations leave the stored ones as they are.
 */
function formFields(data: EventFormValues, previousTranslations?: unknown) {
  return {
    translations:
      data.translations === undefined
        ? undefined
        : normalizeTranslations(data.translations, EVENT_TRANSLATABLE_FIELDS, previousTranslations),
    name: data.name,
    slug: data.slug,
    description: data.description,
    isActive: data.isActive,
    durationInMinutes: data.durationInMinutes,
    price: data.price,
    currency: data.currency,
  };
}

type StripeProductInput = {
  name: string;
  description?: string;
  price: number;
  currency: string;
};

function stripeProductInput(data: EventFormValues): StripeProductInput {
  return {
    name: data.name,
    description: data.description || undefined,
    price: data.price,
    currency: data.currency,
  };
}

/** Creates the Stripe product and price for a paid event (archived again if the price fails). */
async function createEventStripeProduct(
  clerkUserId: string,
  { name, description, price, currency }: StripeProductInput,
): Promise<{ productId: string; priceId: string }> {
  const stripe = await getServerStripe();
  const product = await stripe.products.create({
    name,
    description,
    tax_code: STRIPE_CONFIG.TAX.DEFAULT_TAX_CODE,
    metadata: { clerkUserId },
  });

  try {
    const stripePrice = await stripe.prices.create({
      product: product.id,
      unit_amount: price,
      currency,
      tax_behavior: STRIPE_CONFIG.TAX.DEFAULT_TAX_BEHAVIOR,
    });
    return { productId: product.id, priceId: stripePrice.id };
  } catch (error) {
    await archiveStripeProduct(product.id);
    throw error;
  }
}

/** Best effort: hides a product created for a save that then failed. */
async function archiveStripeProduct(productId: string) {
  try {
    const stripe = await getServerStripe();
    await stripe.products.update(productId, { active: false });
  } catch (error) {
    console.error('Failed to archive orphaned Stripe product:', productId, error);
  }
}

/**
 * Best effort: undoes `updateEventStripeProduct` when the database update
 * fails (turns off the new price, restores the product's name and description).
 */
async function revertEventStripeProduct(
  productId: string,
  newPriceId: string,
  previous: { name: string; description: string | null },
) {
  try {
    const stripe = await getServerStripe();
    await stripe.prices.update(newPriceId, { active: false });
    await stripe.products.update(productId, {
      name: previous.name,
      description: previous.description || undefined,
    });
  } catch (error) {
    console.error('Failed to revert Stripe product after a failed event update:', error);
  }
}

/**
 * Updates an existing event product and adds a new price (Stripe prices
 * can't change). The product is kept: session-pack coupons are pinned to it.
 * Older prices are retired only after the event is saved
 * (`retireOtherPrices`).
 */
async function updateEventStripeProduct(
  clerkUserId: string,
  productId: string,
  { name, description, price, currency }: StripeProductInput,
): Promise<{ productId: string; priceId: string }> {
  const stripe = await getServerStripe();
  // Also sets tax_code on older products.
  await stripe.products.update(productId, {
    name,
    description,
    tax_code: STRIPE_CONFIG.TAX.DEFAULT_TAX_CODE,
    metadata: { clerkUserId },
  });
  const newPrice = await stripe.prices.create({
    product: productId,
    unit_amount: price,
    currency,
    tax_behavior: STRIPE_CONFIG.TAX.DEFAULT_TAX_BEHAVIOR,
  });
  return { productId, priceId: newPrice.id };
}

/**
 * Retires every other active price of the product (also prices left behind
 * by a double submit), so only the saved one stays usable. Best effort: the
 * event already points at the new price.
 */
async function retireOtherPrices(productId: string, keepPriceId: string) {
  try {
    const stripe = await getServerStripe();
    const activePrices = await stripe.prices.list({ product: productId, active: true, limit: 100 });
    await Promise.all(
      activePrices.data
        .filter((existing) => existing.id !== keepPriceId)
        .map((existing) => stripe.prices.update(existing.id, { active: false })),
    );
  } catch (error) {
    console.error('Failed to retire old Stripe prices:', productId, error);
  }
}

async function requestMeta() {
  const headersList = await headers();
  return {
    ipAddress: headersList.get('x-forwarded-for') ?? 'Unknown',
    userAgent: headersList.get('user-agent') ?? 'Unknown',
  };
}

/**
 * Creates an event. For a paid event it first creates the Stripe product and
 * price; if the event then can't be saved, that product is archived so no
 * orphaned products are left in Stripe.
 *
 * @example
 * const result = await createEvent(values);
 * if (result.error) showError(result.code);
 */
export async function createEvent(unsafeData: EventFormValues): Promise<EventSaveResult> {
  // 🛡️ BotID Protection: Check for bot traffic before creating events
  const botVerification = (await checkBotId({
    advancedOptions: {
      checkLevel: 'basic',
    },
  })) as import('@/types/botid').BotIdVerificationResult;

  if (botVerification.isBot) {
    console.warn('🚫 Bot detected in event creation:', {
      isVerifiedBot: botVerification.isVerifiedBot,
      verifiedBotName: botVerification.verifiedBotName,
    });
    return saveError('botDetected', 'Automated event creation is not allowed');
  }

  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  if (userId == null) {
    return saveError('notAuthorized', 'Not authorized: expert account required');
  }

  const { success, data } = eventFormSchema.safeParse(unsafeData);
  if (!success) {
    return saveError('invalidData', 'Invalid form data');
  }

  const fields = formFields(data);
  const { ipAddress, userAgent } = await requestMeta();

  let stripeIds: { productId: string; priceId: string } | null = null;
  if (fields.price > 0) {
    try {
      stripeIds = await createEventStripeProduct(userId, stripeProductInput(data));
    } catch (error) {
      console.error('Stripe product creation failed:', error);
      return saveError('stripeFailed', 'Failed to create Stripe product');
    }
  }

  const values = {
    ...fields,
    stripeProductId: stripeIds?.productId,
    stripePriceId: stripeIds?.priceId,
  };

  let insertedEvent: { id: string; userId: string } | undefined;
  try {
    [insertedEvent] = await db
      .insert(EventTable)
      .values({ ...values, clerkUserId: userId })
      .returning({ id: EventTable.id, userId: EventTable.clerkUserId });
  } catch (error) {
    console.error('Create event error:', error);
  }

  if (!insertedEvent) {
    if (stripeIds) await archiveStripeProduct(stripeIds.productId);
    return saveError('saveFailed', 'Failed to create event');
  }

  try {
    await logAuditEvent(
      insertedEvent.userId,
      EVENT_CREATED,
      'event',
      insertedEvent.id,
      null,
      { ...values },
      ipAddress,
      userAgent,
    );
  } catch (error) {
    console.error('Failed to log event creation:', error);
  }

  // If the event is marked as active, mark the events step as complete
  if (fields.isActive) {
    try {
      await markStepComplete('events');
    } catch (error) {
      console.error('Failed to mark events step as complete:', error);
    }
  }

  revalidatePath('/booking/events');
  return { error: false, eventId: insertedEvent.id };
}

/**
 * Updates one of the expert's events, including its Stripe product and price
 * when the event is paid. If the event can't be saved, the Stripe changes are
 * undone (a new product is archived; a new price is turned off).
 *
 * @example
 * const result = await updateEvent(event.id, values);
 * if (result.error) showError(result.code);
 */
export async function updateEvent(
  id: string,
  unsafeData: EventFormValues,
): Promise<EventSaveResult> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  if (userId == null) {
    return saveError('notAuthorized', 'Not authorized: expert account required');
  }

  const { success, data } = eventFormSchema.safeParse(unsafeData);
  if (!success) {
    return saveError('invalidData', 'Invalid form data');
  }

  // Retrieve the old values (and check ownership) before the update
  const [oldEvent] = await db
    .select()
    .from(EventTable)
    .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)))
    .execute();

  if (!oldEvent) {
    return saveError('notFound', 'Event not found');
  }

  const fields = formFields(data, oldEvent.translations);
  const { ipAddress, userAgent } = await requestMeta();

  // Stripe first. A free event keeps whatever product and price it had.
  let stripeProductId = oldEvent.stripeProductId;
  let stripePriceId = oldEvent.stripePriceId;
  let createdProduct = false;
  if (fields.price > 0) {
    try {
      const ids = oldEvent.stripeProductId
        ? await updateEventStripeProduct(userId, oldEvent.stripeProductId, stripeProductInput(data))
        : await createEventStripeProduct(userId, stripeProductInput(data));
      createdProduct = !oldEvent.stripeProductId;
      stripeProductId = ids.productId;
      stripePriceId = ids.priceId;
    } catch (error) {
      console.error('Stripe product update failed:', error);
      return saveError('stripeFailed', 'Failed to update Stripe product');
    }
  }
  const stripeChanged = stripePriceId !== oldEvent.stripePriceId;

  const updateData = { ...fields, stripeProductId, stripePriceId };

  let updatedEvent: { id: string; userId: string } | undefined;
  try {
    [updatedEvent] = await db
      .update(EventTable)
      .set(updateData)
      .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)))
      .returning({ id: EventTable.id, userId: EventTable.clerkUserId });
  } catch (error) {
    console.error('Update event error:', error);
  }

  if (!updatedEvent) {
    if (createdProduct && stripeProductId) {
      await archiveStripeProduct(stripeProductId);
    } else if (stripeChanged && stripeProductId && stripePriceId) {
      await revertEventStripeProduct(stripeProductId, stripePriceId, oldEvent);
    }
    return saveError('saveFailed', 'Failed to update event');
  }

  if (stripeChanged && stripeProductId && stripePriceId) {
    await retireOtherPrices(stripeProductId, stripePriceId);
  }

  try {
    await logAuditEvent(
      updatedEvent.userId,
      EVENT_UPDATED,
      'event',
      updatedEvent.id,
      oldEvent,
      { ...updateData },
      ipAddress,
      userAgent,
    );
  } catch (error) {
    console.error('Failed to log event update:', error);
  }

  // If the event is active, mark the events step as complete
  if (fields.isActive) {
    try {
      await markStepComplete('events');
    } catch (error) {
      console.error('Failed to mark events step as complete:', error);
    }
  }

  // After update, refresh the expert setup status
  try {
    await checkExpertSetupStatus();
  } catch (error) {
    console.error('Failed to refresh expert setup status:', error);
  }

  revalidatePath('/booking/events');
  return { error: false, eventId: updatedEvent.id };
}

/**
 * Deletes the event with the specified ID.
 *
 * @param id - The unique identifier of the event to delete.
 * @returns A promise that resolves to an object with an error flag on failure, or undefined on success.
 *
 * @example
 * const result = await deleteEvent('event-id');
 * if (result?.error) {
 *   console.error('Failed to delete the event');
 * }
 */
/**
 * Deletes an event, or turns it off when it has history.
 *
 * Deleting an event deletes (database cascade) its bookings, their session
 * notes, its pending reservations and its session packs. So an event with
 * any of those is never deleted: it is turned off instead (hidden from the
 * booking page) and everything is kept. Only an unused event is deleted.
 */
export async function deleteEvent(
  id: string,
): Promise<{ error: boolean; deactivated?: boolean } | undefined> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  const headersList = await headers();

  const ipAddress = headersList.get('x-forwarded-for') ?? 'Unknown';
  const userAgent = headersList.get('user-agent') ?? 'Unknown';

  if (userId == null) {
    return { error: true };
  }

  try {
    // Step 1: Retrieve old values before deletion
    const [oldEvent] = await db
      .select()
      .from(EventTable)
      .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)))
      .execute();

    if (!oldEvent) {
      return { error: true }; // Event not found
    }

    const [[meetings], [reservations], [packs]] = await Promise.all([
      db.select({ total: count() }).from(MeetingTable).where(eq(MeetingTable.eventId, id)),
      db
        .select({ total: count() })
        .from(SlotReservationTable)
        .where(eq(SlotReservationTable.eventId, id)),
      db.select({ total: count() }).from(SessionPackTable).where(eq(SessionPackTable.eventId, id)),
    ]);
    if (meetings.total + reservations.total + packs.total > 0) {
      const [deactivated] = await db
        .update(EventTable)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)))
        .returning({ id: EventTable.id });
      if (!deactivated) return { error: true };

      await logAuditEvent(
        userId,
        EVENT_UPDATED,
        'event',
        id,
        oldEvent,
        `Delete requested; turned off instead (${meetings.total} bookings, ${reservations.total} reservations, ${packs.total} packs kept)`,
        ipAddress,
        userAgent,
      );
      revalidatePath('/booking/events');
      await checkExpertSetupStatus();
      return { error: false, deactivated: true };
    }

    // Step 2: If there's a Stripe product, archive it
    if (oldEvent.stripeProductId) {
      try {
        const stripe = await getServerStripe();
        await stripe.products.update(oldEvent.stripeProductId, {
          active: false,
        });
      } catch (stripeError) {
        console.error('Failed to archive Stripe product:', stripeError);
        // Continue with event deletion even if Stripe archival fails
      }
    }

    // Step 3: Delete the event
    const [deletedEvent] = await db
      .delete(EventTable)
      .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)))
      .returning({ id: EventTable.id, userId: EventTable.clerkUserId });

    if (!deletedEvent) {
      return { error: true };
    }

    await logAuditEvent(
      deletedEvent.userId,
      EVENT_DELETED,
      'event',
      deletedEvent.id,
      oldEvent,
      'User requested deletion',
      ipAddress,
      userAgent,
    );

    revalidatePath('/booking/events');

    // After deletion, check and update the expert setup status
    await checkExpertSetupStatus();

    return { error: false };
  } catch (error) {
    console.error('Delete event error:', error);
    return { error: true };
  }
}

/**
 * Updates the order of events based on the provided array of update objects.
 *
 * @param updates - An array of objects, each containing an event's ID and its new order.
 *
 * @example
 * await updateEventOrder([
 *   { id: 'event1', order: 1 },
 *   { id: 'event2', order: 2 }
 * ]);
 */
export async function updateEventOrder(updates: { id: string; order: number }[]) {
  const userId = await getAuthorizedExpertId();
  if (!userId) return { error: 'Not authorized' };

  try {
    // Update each record individually since we can't use transactions.
    // Only the caller's own events are touched.
    for (const { id, order } of updates) {
      await db
        .update(EventTable)
        .set({ order })
        .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)));
    }

    // Revalidate the events page to reflect the new order
    revalidatePath('/booking/events');
    return { success: true };
  } catch (error) {
    console.error('Failed to update event order:', error);
    return { error: 'Failed to update event order' };
  }
}

/**
 * Updates the active state of the event with the given ID.
 *
 * @param id - The unique identifier of the event.
 * @param isActive - A boolean indicating whether the event should be active (true) or inactive (false).
 * @returns A promise that resolves to an object with an error flag on failure, or undefined on success.
 *
 * @example
 * const result = await updateEventActiveState('event-id', true);
 * if (result?.error) {
 *   console.error('Failed to update the event active state');
 * }
 */
export async function updateEventActiveState(
  id: string,
  isActive: boolean,
): Promise<{ error: boolean } | undefined> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  const headersList = await headers();

  const ipAddress = headersList.get('x-forwarded-for') ?? 'Unknown';
  const userAgent = headersList.get('user-agent') ?? 'Unknown';

  if (!userId) {
    return { error: true };
  }

  try {
    // Fetch the event to check ownership and log the previous state
    const event = await db.query.EventTable.findFirst({
      where: and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)),
    });

    if (!event) {
      return { error: true };
    }

    // Update the event's active status
    await db
      .update(EventTable)
      .set({ isActive })
      .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)));

    // Log the update action
    await logAuditEvent(
      userId,
      EVENT_UPDATED,
      'event',
      id,
      event,
      { isActive },
      ipAddress,
      userAgent,
    );

    // If the event is being activated, mark the events step as complete
    if (isActive) {
      try {
        await markStepComplete('events');
      } catch (error) {
        console.error('Failed to mark events step as complete:', error);
      }
    }

    // Revalidate various paths to update UI
    revalidatePath('/booking/events');
    revalidatePath(`/events/${event.slug}`);
    revalidatePath('/');
    revalidatePath(`/${event.slug}`);

    return { error: false };
  } catch (error) {
    console.error('Update event active state error:', error);
    return { error: true };
  }
}

const generatePrivateBookingLinkSchema = z.object({
  eventId: z.string().uuid(),
  username: z.string().min(1),
  startTime: z.string().min(1),
  expiryDays: z.coerce.number().int().min(1).max(90).optional(),
  guestEmail: z.string().email().optional().or(z.literal('')),
});

/**
 * Generates a stateless, HMAC-signed "private booking link" for one of the
 * caller's own events. The returned URL lets a single customer book one exact
 * date/time, bypassing the expert's normal availability (weekly schedule,
 * blocked dates, minimum notice) and working even for inactive events.
 *
 * Ownership is enforced here; the booking page re-verifies the token against
 * the resolved expert before applying any bypass.
 *
 * @param input - eventId, the expert's username, the chosen ISO start time,
 *   optional expiry in days (default 7), and an optional guest email lock.
 * @returns A short eleva.care/i/<code> link on success (the long signed URL
 *   if the short link couldn't be stored), or an error flag/message.
 *
 * @example
 * const result = await generatePrivateBookingLink({
 *   eventId: '3f1c2b9e-7a4d-4c0e-9b2a-1d5e6f7a8b90',
 *   username: 'patricia-mota',
 *   startTime: '2026-07-15T14:30:00.000Z',
 *   expiryDays: 14,
 *   guestEmail: 'jane@example.com',
 * });
 * // result -> {
 * //   error: false,
 * //   url: 'https://eleva.care/i/k7m2xq9',
 * // }
 */
export type PrivateBookingLinkErrorCode =
  | 'notAuthenticated'
  | 'invalidInput'
  | 'notFound'
  | 'invalidDateTime'
  | 'pastTime'
  | 'notConfigured';

export async function generatePrivateBookingLink(
  input: z.infer<typeof generatePrivateBookingLinkSchema>,
): Promise<{ error: boolean; url?: string; message?: string; code?: PrivateBookingLinkErrorCode }> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  if (!userId) {
    return { error: true, code: 'notAuthenticated', message: 'Not authenticated' };
  }

  const { success, data } = generatePrivateBookingLinkSchema.safeParse(input);
  if (!success) {
    return { error: true, code: 'invalidInput', message: 'Invalid input' };
  }

  // Verify the caller owns the event and resolve its slug
  const event = await db.query.EventTable.findFirst({
    where: and(eq(EventTable.id, data.eventId), eq(EventTable.clerkUserId, userId)),
  });
  if (!event) {
    return { error: true, code: 'notFound', message: 'Event not found' };
  }

  const start = new Date(data.startTime);
  if (Number.isNaN(start.getTime())) {
    return { error: true, code: 'invalidDateTime', message: 'Invalid date and time' };
  }
  if (start.getTime() <= Date.now()) {
    return { error: true, code: 'pastTime', message: 'Pick a time in the future' };
  }

  const link = await signPrivateBookingLink({
    clerkUserId: userId,
    event,
    username: data.username,
    start,
    expiryDays: data.expiryDays,
    guestEmail: data.guestEmail || undefined,
  });
  if (!link) {
    return { error: true, code: 'notConfigured', message: 'Link signing is not configured' };
  }
  return { error: false, url: link.url };
}
