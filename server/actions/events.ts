'use server';

import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, SessionPackTable, SlotReservationTable } from '@/drizzle/schema';
import { getAuthorizedExpertId } from '@/lib/auth/roles.server';
import { getServerStripe } from '@/lib/integrations/stripe';
import { logAuditEvent } from '@/lib/utils/server/audit';
import { createPrivateBookingToken } from '@/lib/utils/server/private-booking-token';
import { eventFormSchema } from '@/schema/events';
import { checkExpertSetupStatus, markStepComplete } from '@/server/actions/expert-setup';
import { EVENT_CREATED, EVENT_DELETED, EVENT_UPDATED } from '@/types/audit';
import { checkBotId } from 'botid/server';
import { and, count, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import 'use-server';
import { z } from 'zod';

/**
 * Stripe product/price ids arrive from the browser (the event form creates
 * the product first). Only accept them when Stripe confirms the product was
 * created for this expert and the price belongs to that product; otherwise an
 * expert could attach (and then edit) another expert's product.
 */
async function verifyOwnStripeProduct(
  userId: string,
  stripeProductId: string | undefined,
  stripePriceId: string | undefined,
): Promise<boolean> {
  if (!stripeProductId && !stripePriceId) return true;
  if (!stripeProductId) return false;
  try {
    const stripe = await getServerStripe();
    const product = await stripe.products.retrieve(stripeProductId);
    if (product.metadata?.clerkUserId !== userId) return false;
    if (stripePriceId) {
      const price = await stripe.prices.retrieve(stripePriceId);
      const priceProductId = typeof price.product === 'string' ? price.product : price.product.id;
      if (priceProductId !== stripeProductId) return false;
    }
    return true;
  } catch (error) {
    console.error('Could not verify Stripe product ownership:', error);
    return false;
  }
}

/**
 * @fileoverview Server actions for managing events in the Eleva Care application.
 * This file handles the creation, updating, deletion, and management of events,
 * including validation, logging, and redirection.
 
 * Creates a new event using the provided data.
 *
 * @param unsafeData - The data for creating the event, validated against the eventFormSchema.
 * @returns A promise that resolves to an object with an error flag and an optional message on failure, or undefined on success.
 *
 * @example
 * const eventData = { /* event data conforming to eventFormSchema *\/ };
 * const result = await createEvent(eventData);
 * if (result?.error) {
 *   console.error('Event creation failed:', result.message);
 * }
 */
export async function createEvent(
  unsafeData: z.infer<typeof eventFormSchema>,
): Promise<{ error: boolean; message?: string } | undefined> {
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

    return {
      error: true,
      message: 'Automated event creation is not allowed',
    };
  }

  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  const headersList = await headers();

  const ipAddress = headersList.get('x-forwarded-for') ?? 'Unknown';
  const userAgent = headersList.get('user-agent') ?? 'Unknown';

  if (userId == null) {
    return { error: true, message: 'Not authorized: expert account required' };
  }

  const { success, data } = eventFormSchema.safeParse(unsafeData);

  if (!success) {
    return { error: true, message: 'Invalid form data' };
  }

  if (!(await verifyOwnStripeProduct(userId, data.stripeProductId, data.stripePriceId))) {
    return { error: true, message: 'Invalid Stripe product for this event' };
  }

  try {
    // Insert event and retrieve the generated ID
    const [insertedEvent] = await db
      .insert(EventTable)
      .values({ ...data, clerkUserId: userId })
      .returning({ id: EventTable.id, userId: EventTable.clerkUserId });

    if (!insertedEvent) {
      return { error: true, message: 'Failed to create event' };
    }

    // Log the event creation
    await logAuditEvent(
      insertedEvent.userId,
      EVENT_CREATED,
      'event',
      insertedEvent.id,
      null,
      { ...data },
      ipAddress,
      userAgent,
    );

    // If the event is marked as active, mark the events step as complete
    if (data.isActive) {
      try {
        await markStepComplete('events');
      } catch (error) {
        console.error('Failed to mark events step as complete:', error);
      }
    }

    // Return success instead of redirecting
    return { error: false };
  } catch (error) {
    console.error('Create event error:', error);
    return { error: true, message: 'Database error occurred' };
  }
}

/**
 * Updates an existing event with the given ID using the provided data.
 *
 * @param id - The unique identifier of the event to update.
 * @param unsafeData - The updated event data, validated against the eventFormSchema.
 * @returns A promise that resolves to an object with an error flag on failure, or undefined on success.
 *
 * @example
 * const updateData = { /* new event data *\/ };
 * const result = await updateEvent('event-id', updateData);
 * if (result?.error) {
 *   console.error('Event update failed');
 * }
 */
export async function updateEvent(
  id: string,
  unsafeData: z.infer<typeof eventFormSchema>,
): Promise<{ error: boolean } | undefined> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  const headersList = await headers();

  const ipAddress = headersList.get('x-forwarded-for') ?? 'Unknown';
  const userAgent = headersList.get('user-agent') ?? 'Unknown';

  const { success, data } = eventFormSchema.safeParse(unsafeData);

  if (!success || userId == null) {
    return { error: true };
  }

  // Step 1: Retrieve old values before the update
  const [oldEvent] = await db
    .select()
    .from(EventTable)
    .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)))
    .execute(); // Ensure to execute the query to get the old values

  if (!oldEvent) {
    return { error: true }; // Event not found
  }

  // Only the expert's own Stripe product/price may be attached (see
  // verifyOwnStripeProduct); unchanged ids are already stored, so skip them.
  const productChanged =
    data.stripeProductId !== undefined && data.stripeProductId !== oldEvent.stripeProductId;
  const priceChanged =
    data.stripePriceId !== undefined && data.stripePriceId !== oldEvent.stripePriceId;
  if (
    (productChanged || priceChanged) &&
    !(await verifyOwnStripeProduct(
      userId,
      data.stripeProductId ?? oldEvent.stripeProductId ?? undefined,
      priceChanged ? data.stripePriceId : undefined,
    ))
  ) {
    return { error: true };
  }

  // Never replace an event's Stripe product once set: session-pack coupons
  // are limited to that product. A form loaded before the product existed
  // may send a freshly created one; keep the stored product and price.
  const updateData =
    oldEvent.stripeProductId &&
    data.stripeProductId &&
    data.stripeProductId !== oldEvent.stripeProductId
      ? {
          ...data,
          stripeProductId: oldEvent.stripeProductId,
          stripePriceId: oldEvent.stripePriceId,
        }
      : data;

  // Step 2: Update the event with new values
  const [updatedEvent] = await db
    .update(EventTable)
    .set({ ...updateData })
    .where(and(eq(EventTable.id, id), eq(EventTable.clerkUserId, userId)))
    .returning({ id: EventTable.id, userId: EventTable.clerkUserId });

  if (!updatedEvent) {
    return { error: true };
  }

  await logAuditEvent(
    updatedEvent.userId,
    EVENT_UPDATED,
    'event',
    updatedEvent.id,
    oldEvent, // Pass the old values here
    { ...updateData }, // New values
    ipAddress,
    userAgent,
  );

  // If the event is active, mark the events step as complete
  if (data.isActive) {
    try {
      await markStepComplete('events');
    } catch (error) {
      console.error('Failed to mark events step as complete:', error);
    }
  }

  // After update, refresh the expert setup status
  await checkExpertSetupStatus();

  redirect('/booking/events');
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

export async function getEventMeetingsCount(eventId: string): Promise<number> {
  const userId = await getAuthorizedExpertId();
  if (!userId) return 0;

  // Only for the caller's own events.
  const result = await db
    .select({ count: count() })
    .from(MeetingTable)
    .where(and(eq(MeetingTable.eventId, eventId), eq(MeetingTable.clerkUserId, userId)));

  return result[0]?.count ?? 0;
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
 * @returns The absolute booking URL on success, or an error flag/message.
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
 * //   url: 'https://eleva.care/patricia-mota/consultation?invite=<signed-token>',
 * // }
 */
export async function generatePrivateBookingLink(
  input: z.infer<typeof generatePrivateBookingLinkSchema>,
): Promise<{ error: boolean; url?: string; message?: string }> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  if (!userId) {
    return { error: true, message: 'Not authenticated' };
  }

  const { success, data } = generatePrivateBookingLinkSchema.safeParse(input);
  if (!success) {
    return { error: true, message: 'Invalid input' };
  }

  // Verify the caller owns the event and resolve its slug
  const event = await db.query.EventTable.findFirst({
    where: and(eq(EventTable.id, data.eventId), eq(EventTable.clerkUserId, userId)),
  });
  if (!event) {
    return { error: true, message: 'Event not found' };
  }

  const start = new Date(data.startTime);
  if (Number.isNaN(start.getTime())) {
    return { error: true, message: 'Invalid date and time' };
  }
  if (start.getTime() <= Date.now()) {
    return { error: true, message: 'Pick a time in the future' };
  }

  // The link stops working once the session has started.
  const expiryDays = data.expiryDays ?? 7;
  const exp = Math.min(
    Math.floor(Date.now() / 1000) + expiryDays * 24 * 60 * 60,
    Math.floor(start.getTime() / 1000),
  );

  let token: string;
  try {
    token = createPrivateBookingToken({
      eventId: event.id,
      clerkUserId: userId,
      startTime: start.toISOString(),
      exp,
      guestEmail: data.guestEmail || undefined,
    });
  } catch (error) {
    console.error('Failed to create private booking token:', error);
    return { error: true, message: 'Link signing is not configured' };
  }

  const baseUrl = ENV_HELPERS.getBaseUrl();
  const url = `${baseUrl}/${data.username}/${event.slug}?invite=${encodeURIComponent(token)}`;

  return { error: false, url };
}
