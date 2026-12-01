'use server';

import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import { BookingRequestTable, EventTable, ProfileTable } from '@/drizzle/schema';
import { getAuthorizedExpertId } from '@/lib/auth/roles.server';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { triggerWorkflow } from '@/lib/integrations/email/trigger';
import { bookingLocaleOrEnglish, toRoutingLocale } from '@/lib/utils/locale';
import { hasTimedCalendarConflict } from '@/lib/utils/server/calendar-conflicts';
import { getExpertTimezone } from '@/server/earnings';
import GoogleCalendarService from '@/server/googleCalendar';
import { localizeEventName } from '@/server/localized-content';
import { signPrivateBookingLink } from '@/server/private-booking-links';
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

/**
 * The expert answers a client's booking request: either with a private link
 * for one exact time (locked to the client's email), or by saying no time
 * works right now. Both email the client.
 */

export type BookingRequestActionResult =
  /** `emailed: false`: the client wasn't emailed; the expert can send `link` themselves. */
  | { ok: true; link?: string; emailed: boolean }
  | {
      ok: false;
      error:
        | 'notAuthorized'
        | 'notFound'
        | 'alreadyAnswered'
        | 'pastTime'
        | 'invalid'
        | 'conflict'
        | 'calendarDisconnected'
        | 'failed';
    };

const messageSchema = z.string().trim().max(1000).optional();

async function loadOpenRequest(requestId: string, expertId: string) {
  const request = await db.query.BookingRequestTable.findFirst({
    where: and(
      eq(BookingRequestTable.id, requestId),
      eq(BookingRequestTable.expertClerkUserId, expertId),
    ),
  });
  if (!request) return { error: 'notFound' as const };
  if (request.status !== 'new') return { error: 'alreadyAnswered' as const };
  const event = await db.query.EventTable.findFirst({
    where: and(eq(EventTable.id, request.eventId), eq(EventTable.clerkUserId, expertId)),
    columns: {
      id: true,
      slug: true,
      name: true,
      translations: true,
      clerkUserId: true,
      durationInMinutes: true,
    },
  });
  if (!event) return { error: 'notFound' as const };
  return { request, event };
}

async function expertDisplayName(expertId: string) {
  const [profile, user] = await Promise.all([
    db.query.ProfileTable.findFirst({
      where: eq(ProfileTable.clerkUserId, expertId),
      columns: { firstName: true, lastName: true },
    }),
    getCachedUserById(expertId),
  ]);
  return {
    name:
      [profile?.firstName ?? user?.firstName, profile?.lastName ?? user?.lastName]
        .filter(Boolean)
        .join(' ')
        .trim() || 'Eleva Care',
    username: user?.username ?? null,
  };
}

const replySchema = z.object({
  requestId: z.string().uuid(),
  startTime: z.string().datetime(),
  message: messageSchema,
});

export async function replyToBookingRequest(
  input: z.infer<typeof replySchema>,
): Promise<BookingRequestActionResult> {
  const expertId = await getAuthorizedExpertId();
  if (!expertId) return { ok: false, error: 'notAuthorized' };
  const parsed = replySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };

  const start = new Date(parsed.data.startTime);
  if (start.getTime() <= Date.now()) return { ok: false, error: 'pastTime' };

  const loaded = await loadOpenRequest(parsed.data.requestId, expertId);
  if ('error' in loaded) return { ok: false, error: loaded.error ?? 'notFound' };
  const { request, event } = loaded;

  // The client must be able to use the link: the booking page needs the
  // expert's Google Calendar, and the time must still be free in it.
  const calendar = GoogleCalendarService.getInstance();
  if (!(await calendar.hasValidTokens(expertId))) {
    return { ok: false, error: 'calendarDisconnected' };
  }
  const end = new Date(start.getTime() + event.durationInMinutes * 60_000);
  try {
    if (await hasTimedCalendarConflict(expertId, start, end)) {
      return { ok: false, error: 'conflict' };
    }
  } catch (error) {
    console.error('Booking request reply: calendar check failed', error);
    return { ok: false, error: 'calendarDisconnected' };
  }

  // Claim the request first so a double click can't sign two links or email
  // the client twice.
  const claimed = await db
    .update(BookingRequestTable)
    .set({ status: 'sent', offeredStartTime: start, respondedAt: new Date() })
    .where(and(eq(BookingRequestTable.id, request.id), eq(BookingRequestTable.status, 'new')))
    .returning({ id: BookingRequestTable.id });
  if (claimed.length === 0) return { ok: false, error: 'alreadyAnswered' };

  const link = await signPrivateBookingLink({
    clerkUserId: expertId,
    event,
    start,
    expiryDays: 7,
    guestEmail: request.guestEmail,
    locale: request.locale,
  });
  if (!link) {
    // Give the request back so the expert can try again.
    await db
      .update(BookingRequestTable)
      .set({ status: 'new', offeredStartTime: null, respondedAt: null })
      .where(eq(BookingRequestTable.id, request.id));
    return { ok: false, error: 'failed' };
  }
  await db
    .update(BookingRequestTable)
    .set({ offeredLink: link.url })
    .where(eq(BookingRequestTable.id, request.id));

  // In the client's language (stored with the request), service name included.
  const clientLocale = bookingLocaleOrEnglish(request.locale);
  const [expert, expertTimezone, serviceName] = await Promise.all([
    expertDisplayName(expertId),
    getExpertTimezone(expertId),
    localizeEventName(event, clientLocale),
  ]);
  const sent = await triggerWorkflow({
    workflowId: 'booking-request-reply',
    to: {
      subscriberId: `guest_${request.guestEmail}`,
      email: request.guestEmail,
      firstName: request.guestName,
    },
    payload: {
      clientName: request.guestName,
      expertName: expert.name,
      serviceName,
      bookingUrl: link.url,
      startTime: start.toISOString(),
      // The client's own timezone when the form sent one.
      timezone: request.timezone ?? expertTimezone,
      durationMinutes: event.durationInMinutes,
      message: parsed.data.message || undefined,
      expiresAt: link.expiresAt.toISOString(),
      locale: clientLocale,
    },
    transactionId: `booking-request-reply-${request.id}`,
  });

  revalidatePath('/dashboard');
  return { ok: true, link: link.url, emailed: Boolean(sent) };
}

const declineSchema = z.object({
  requestId: z.string().uuid(),
  message: messageSchema,
});

export async function declineBookingRequest(
  input: z.infer<typeof declineSchema>,
): Promise<BookingRequestActionResult> {
  const expertId = await getAuthorizedExpertId();
  if (!expertId) return { ok: false, error: 'notAuthorized' };
  const parsed = declineSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };

  const loaded = await loadOpenRequest(parsed.data.requestId, expertId);
  if ('error' in loaded) return { ok: false, error: loaded.error ?? 'notFound' };
  const { request, event } = loaded;

  const claimed = await db
    .update(BookingRequestTable)
    .set({ status: 'declined', respondedAt: new Date() })
    .where(and(eq(BookingRequestTable.id, request.id), eq(BookingRequestTable.status, 'new')))
    .returning({ id: BookingRequestTable.id });
  if (claimed.length === 0) return { ok: false, error: 'alreadyAnswered' };

  // In the client's language (stored with the request), service name included.
  const clientLocale = bookingLocaleOrEnglish(request.locale);
  const [expert, serviceName] = await Promise.all([
    expertDisplayName(expertId),
    localizeEventName(event, clientLocale),
  ]);
  const sent = await triggerWorkflow({
    workflowId: 'booking-request-declined',
    to: {
      subscriberId: `guest_${request.guestEmail}`,
      email: request.guestEmail,
      firstName: request.guestName,
    },
    payload: {
      clientName: request.guestName,
      expertName: expert.name,
      serviceName,
      message: parsed.data.message || undefined,
      // The profile in the client's language ('en' is the unprefixed default).
      profileUrl: `${ENV_HELPERS.getBaseUrl()}${clientLocale === 'en' ? '' : `/${toRoutingLocale(clientLocale)}`}/${expert.username ?? ''}`,
      locale: clientLocale,
    },
    transactionId: `booking-request-declined-${request.id}`,
  });

  revalidatePath('/dashboard');
  return { ok: true, emailed: Boolean(sent) };
}
