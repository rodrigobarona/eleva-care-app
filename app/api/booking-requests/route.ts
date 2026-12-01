import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import { BookingRequestTable, EventTable, ProfileTable, UserTable } from '@/drizzle/schema';
import { BOOKING_REQUEST_DAYS, BOOKING_REQUEST_TIMES } from '@/lib/booking-requests';
import { resolveExpertLocale } from '@/lib/i18n/expert-locale';
import { triggerWorkflow } from '@/lib/integrations/email/trigger';
import { redisManager } from '@/lib/redis/manager';
import { bookingLocaleOrEnglish, toBookingLocale } from '@/lib/utils/locale';
import { localizeNamed } from '@/server/localized-content';
import { getBookingRequestMode } from '@/server/schedulingSettings';
import { checkBotId } from 'botid/server';
import { and, eq } from 'drizzle-orm';
import { after, NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

/**
 * A client asks an expert for a time (none of the open times suit them, or
 * there are none). The expert gets an email and a dashboard entry; the client
 * gets a confirmation. Nothing is reserved or charged.
 */

const requestSchema = z.object({
  eventId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(120),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  preferredDays: z.array(z.enum(BOOKING_REQUEST_DAYS)).max(7).default([]),
  preferredTimes: z.array(z.enum(BOOKING_REQUEST_TIMES)).max(3).default([]),
  notes: z.string().trim().max(1000).optional().or(z.literal('')),
  timezone: z.string().max(64).optional(),
  locale: z.string().max(10).optional(),
});

const LIMITS = {
  email: { max: 3, windowSeconds: 24 * 60 * 60 },
  ip: { max: 10, windowSeconds: 60 * 60 },
} as const;

/**
 * Counts this attempt and says whether it is within the limit. INCR is atomic,
 * so a burst of parallel requests can't all pass a check made before any of
 * them is counted. (Without Redis the manager counts per server instance.)
 */
async function withinLimit(
  key: string,
  { max, windowSeconds }: { max: number; windowSeconds: number },
) {
  const count = await redisManager.incr(key);
  if (count === 1) await redisManager.expire(key, windowSeconds);
  return count <= max;
}

function isValidTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  const bot = (await checkBotId({ advancedOptions: { checkLevel: 'basic' } })) as {
    isBot?: boolean;
  };
  if (bot.isBot) return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'INVALID' }, { status: 400 });
  const input = parsed.data;

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const [emailOk, ipOk] = await Promise.all([
    withinLimit(`booking-request:email:${input.email}`, LIMITS.email),
    withinLimit(`booking-request:ip:${ip}`, LIMITS.ip),
  ]);
  if (!emailOk || !ipOk) return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429 });

  const event = await db.query.EventTable.findFirst({
    // Inactive events too: private links (and their "slot taken" page) work for them.
    where: eq(EventTable.id, input.eventId),
    columns: { id: true, name: true, translations: true, clerkUserId: true },
  });
  if (!event) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  // Only experts who turned "ask for a time" on receive requests.
  if ((await getBookingRequestMode(event.clerkUserId)) === 'off') {
    return NextResponse.json({ error: 'NOT_ACCEPTING' }, { status: 403 });
  }

  const timezone = input.timezone && isValidTimeZone(input.timezone) ? input.timezone : null;
  const values = {
    guestName: input.name,
    guestPhone: input.phone || null,
    preferredDays: input.preferredDays,
    preferredTimes: input.preferredTimes,
    notes: input.notes || null,
    timezone,
    // en / pt / br / es (the site sends 'pt-BR'), for the reply emails.
    locale: toBookingLocale(input.locale),
  };

  // One open request per client and service (unique index on open rows): a
  // second one, or a double submit, updates it instead of emailing again.
  const [created] = await db
    .insert(BookingRequestTable)
    .values({
      ...values,
      expertClerkUserId: event.clerkUserId,
      eventId: event.id,
      guestEmail: input.email,
    })
    .onConflictDoNothing()
    .returning({ id: BookingRequestTable.id });
  if (!created) {
    await db
      .update(BookingRequestTable)
      .set(values)
      .where(
        and(
          eq(BookingRequestTable.eventId, event.id),
          eq(BookingRequestTable.guestEmail, input.email),
          eq(BookingRequestTable.status, 'new'),
        ),
      );
    return NextResponse.json({ ok: true });
  }

  after(async () => {
    await notify({ requestId: created.id, event, input: { ...input, timezone } });
  });

  return NextResponse.json({ ok: true });
}

async function notify({
  requestId,
  event,
  input,
}: {
  requestId: string;
  event: { id: string; name: string; translations: unknown; clerkUserId: string };
  input: Omit<z.infer<typeof requestSchema>, 'timezone'> & { timezone: string | null };
}) {
  const [expert, profile] = await Promise.all([
    db.query.UserTable.findFirst({
      where: eq(UserTable.clerkUserId, event.clerkUserId),
      columns: { email: true, firstName: true, lastName: true, country: true, locale: true },
    }),
    db.query.ProfileTable.findFirst({
      where: eq(ProfileTable.clerkUserId, event.clerkUserId),
      columns: { firstName: true, lastName: true, contentLocale: true, languages: true },
    }),
  ]);
  // Each email in its reader's language, the service name included.
  const expertLocale = resolveExpertLocale({ locale: expert?.locale, country: expert?.country });
  const clientLocale = bookingLocaleOrEnglish(input.locale);
  const contentOptions = profile
    ? { sourceLocale: profile.contentLocale, offered: profile.languages }
    : { sourceLocale: 'en' };
  const expertName =
    [profile?.firstName ?? expert?.firstName, profile?.lastName ?? expert?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim() || 'Eleva Care';

  if (expert?.email) {
    await triggerWorkflow({
      workflowId: 'booking-request-received',
      to: {
        subscriberId: event.clerkUserId,
        email: expert.email,
        firstName: expert.firstName ?? undefined,
        lastName: expert.lastName ?? undefined,
      },
      payload: {
        expertName,
        clientName: input.name,
        clientEmail: input.email,
        clientPhone: input.phone || undefined,
        serviceName: localizeNamed(event, expertLocale, contentOptions).name,
        preferredDays: input.preferredDays,
        preferredTimes: input.preferredTimes,
        notes: input.notes || undefined,
        clientTimezone: input.timezone ?? undefined,
        reviewUrl: `${ENV_HELPERS.getBaseUrl()}/dashboard#booking-requests`,
        locale: expertLocale,
      },
      transactionId: `booking-request-expert-${requestId}`,
    }).catch((error) => console.error('Booking request: expert email failed', error));
  }

  await triggerWorkflow({
    workflowId: 'booking-request-sent',
    to: { subscriberId: `guest_${input.email}`, email: input.email, firstName: input.name },
    payload: {
      clientName: input.name,
      expertName,
      serviceName: localizeNamed(event, clientLocale, contentOptions).name,
      preferredDays: input.preferredDays,
      preferredTimes: input.preferredTimes,
      locale: clientLocale,
    },
    transactionId: `booking-request-guest-${requestId}`,
  }).catch((error) => console.error('Booking request: client email failed', error));
}
