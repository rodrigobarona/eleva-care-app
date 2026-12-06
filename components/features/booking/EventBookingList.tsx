import NextAvailableTimeClient from '@/components/features/booking/NextAvailableTimeClient';
import { PackPurchaseCard } from '@/components/features/booking/PackPurchaseCard';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { db } from '@/drizzle/db';
import { getSchedulingSettings } from '@/lib/cache/scheduling-cache';
import { DEFAULT_BOOKING_WINDOW_DAYS, DEFAULT_MINIMUM_NOTICE } from '@/lib/constants/scheduling';
import {
  EVENT_TRANSLATABLE_FIELDS,
  localizeContent,
  PACK_TRANSLATABLE_FIELDS,
} from '@/lib/i18n/content';
import { Link } from '@/lib/i18n/navigation';
import { contentLang, type ContentOptions } from '@/lib/i18n/public-content';
import { getIntlLocale } from '@/lib/i18n/utils';
import { logger } from '@/lib/utils/logger';
import { getValidTimesFromSchedule } from '@/lib/utils/server/scheduling';
import GoogleCalendarService from '@/server/googleCalendar';
import { addDays, addMinutes, endOfDay, startOfDay } from 'date-fns';
import { ChevronDown, Package } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import ReactMarkdown from 'react-markdown';

type Event = {
  id: string;
  name: string;
  clerkUserId: string;
  description: string | null;
  durationInMinutes: number;
  slug: string;
  isActive: boolean;
  price: number;
  translations?: unknown;
};

interface EventBookingListProps {
  userId: string;
  username: string;
  /** The language the expert writes in (expertContentOptions). */
  contentOptions: ContentOptions;
}

type BookingPageTranslations = Awaited<ReturnType<typeof getTranslations<'BookingPage'>>>;

async function getCalendarStatus(clerkUserId: string) {
  try {
    logger.info('Checking calendar status', { userId: clerkUserId });

    const calendarService = GoogleCalendarService.getInstance();
    const hasValidTokens = await calendarService.hasValidTokens(clerkUserId);

    if (!hasValidTokens) {
      logger.info('No valid calendar tokens', { userId: clerkUserId });
      return { isConnected: false, error: 'Calendar not connected' };
    }

    const now = new Date();
    // Just check a single day to minimize API overhead
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    await calendarService.getCalendarEventTimes(clerkUserId, {
      start: now,
      end: tomorrow,
    });

    logger.info('Calendar connected successfully', { userId: clerkUserId });
    return { isConnected: true, error: null };
  } catch (error) {
    logger.error('Calendar status check failed', {
      userId: clerkUserId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { isConnected: false, error: 'Calendar access error' };
  }
}

/**
 * Returns the next available slot for an event (at most one), used for the
 * "next available" badge. Evaluation stops at the first valid slot instead of
 * computing the full two-month window, which used to dominate the profile
 * page's render CPU (once per event card).
 */
async function getNextAvailableTimeForEvent(event: Event) {
  try {
    const now = new Date();

    // Fetch scheduling settings for the user
    let timeSlotInterval = 15; // Default fallback value
    let bookingWindowDays = DEFAULT_BOOKING_WINDOW_DAYS;
    let minimumNotice = DEFAULT_MINIMUM_NOTICE;
    try {
      const settings = await getSchedulingSettings(event.clerkUserId);

      if (settings?.timeSlotInterval) {
        timeSlotInterval = settings.timeSlotInterval;
      }
      if (settings?.bookingWindowDays) {
        bookingWindowDays = settings.bookingWindowDays;
      }
      if (settings?.minimumNotice) {
        minimumNotice = settings.minimumNotice;
      }
    } catch (error) {
      logger.error('Error fetching scheduling settings', {
        eventId: event.id,
        error: error instanceof Error ? error.message : String(error),
      });
      // Continue with the default value
    }

    // Calculate start time that's properly aligned with the time slot interval
    const startTime: Date = (() => {
      // Get minutes since the epoch
      const nowMinutes = Math.floor(now.getTime() / 60000);
      // Round up to the next interval
      const roundedMinutes = Math.ceil(nowMinutes / timeSlotInterval) * timeSlotInterval;
      // Convert back to milliseconds for a Date object
      return new Date(roundedMinutes * 60000);
    })();

    // Same window as the booking page ([eventSlug]/page.tsx): the expert's booking
    // window counted from the first bookable day. A fixed 2-month search here
    // advertised "next available" slots the booking page then refused to offer.
    const endDate = endOfDay(
      addDays(startOfDay(addMinutes(now, minimumNotice)), bookingWindowDays),
    );

    const calendarService = GoogleCalendarService.getInstance();
    const calendarEvents = await calendarService.getCalendarEventTimes(event.clerkUserId, {
      start: startTime,
      end: endDate,
    });

    const timeSlots = [];
    let currentTime = startTime;
    while (currentTime < endDate) {
      timeSlots.push(new Date(currentTime));
      currentTime = new Date(currentTime.getTime() + timeSlotInterval * 60000);
    }

    return await getValidTimesFromSchedule(timeSlots, event, calendarEvents, undefined, {
      limit: 1,
      requestCached: true,
    });
  } catch (error) {
    logger.error('Error fetching valid times for event', {
      eventId: event.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

function EventCard({
  event: storedEvent,
  username,
  nextAvailable,
  t,
  locale,
  contentOptions,
}: {
  event: Event;
  username: string;
  nextAvailable: Date | null;
  t: BookingPageTranslations;
  locale: string;
  contentOptions: ContentOptions;
}) {
  // Name and description in the visitor's language (per-field fallback).
  const event = localizeContent(storedEvent, EVENT_TRANSLATABLE_FIELDS, locale, contentOptions);

  const price =
    event.price === 0
      ? t('list.free')
      : new Intl.NumberFormat(getIntlLocale(locale), {
          style: 'currency',
          currency: 'EUR',
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        }).format(event.price / 100);

  return (
    <Card className="overflow-hidden border-2 transition-colors duration-200 hover:border-eleva-primary/50">
      <div className="flex flex-col lg:flex-row">
        <EventCardDetails
          name={event.name}
          description={event.description}
          nameLang={contentLang(storedEvent.translations, 'name', locale, contentOptions)}
          descriptionLang={contentLang(
            storedEvent.translations,
            'description',
            locale,
            contentOptions,
          )}
          durationInMinutes={event.durationInMinutes}
          t={t}
        />
        <div className="flex flex-col justify-between bg-eleva-neutral-100/50 p-6 lg:w-72 lg:border-l lg:p-8">
          <div>
            <div className="mb-1 text-lg font-semibold">{t('list.session')}</div>
            <div className="mb-4 text-3xl font-bold">{price}</div>
            <NextAvailableTimeClient
              date={nextAvailable}
              eventName={event.name}
              eventSlug={event.slug}
              username={username}
            />
          </div>

          <Button className="w-full py-6 text-lg font-semibold" asChild>
            <Link
              href={{
                pathname: '/[username]/[eventSlug]',
                params: { username, eventSlug: event.slug },
              }}
            >
              {t('list.seeTimes')}
            </Link>
          </Button>
        </div>
      </div>
    </Card>
  );
}

function EventCardDetails({
  name,
  description,
  nameLang,
  descriptionLang,
  durationInMinutes,
  t,
}: {
  name: string;
  description: string | null;
  /** `lang` when the text is not in the page's language. */
  nameLang?: string;
  descriptionLang?: string;
  durationInMinutes: number;
  t: BookingPageTranslations;
}) {
  return (
    <div className="flex-grow bg-eleva-neutral-100/50 p-6 lg:p-8">
      <div className="mb-4 inline-block rounded-full bg-eleva-neutral-900 px-3 py-1 text-sm font-medium text-white">
        {t('list.videoCallBadge', { minutes: durationInMinutes })}
      </div>

      <h3 className="mb-2 text-2xl font-bold" lang={nameLang}>
        {name}
      </h3>

      {description ? (
        <details className="group mb-4">
          <summary className="cursor-pointer list-none">
            <div
              className="prose text-base text-muted-foreground group-open:line-clamp-none group-[:not([open])]:line-clamp-[6]"
              lang={descriptionLang}
            >
              <ReactMarkdown>{description}</ReactMarkdown>
            </div>
            {description.split('\n').length > 6 && (
              <div className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-eleva-primary/10 px-2.5 py-1.5 text-sm font-medium text-eleva-primary hover:bg-eleva-primary/15">
                <span className="group-open:hidden">{t('list.readMore')}</span>
                <span className="hidden group-open:inline">{t('list.showLess')}</span>
                <ChevronDown className="h-4 w-4 transition-transform duration-200 group-open:rotate-180" />
              </div>
            )}
          </summary>
        </details>
      ) : (
        <p className="mb-4 text-base text-muted-foreground">{t('list.noDescription')}</p>
      )}

      <div className="mb-1 flex items-center gap-2">
        <span className="font-semibold">{t('list.duration')}:</span>
        <span className="text-muted-foreground">
          {t('durationMinutes', { minutes: durationInMinutes })}
        </span>
      </div>
    </div>
  );
}

function LoadingEventCard() {
  return (
    <Card className="overflow-hidden border-2">
      <div className="flex flex-col lg:flex-row">
        <div className="flex-grow p-6 lg:p-8">
          <Skeleton className="mb-4 h-7 w-32 rounded-full" />
          <Skeleton className="mb-4 h-8 w-3/4" />
          <Skeleton className="mb-4 h-20 w-full" />
          <Skeleton className="h-6 w-40" />
        </div>

        <div className="flex flex-col justify-between bg-eleva-neutral-100/50 p-6 lg:w-72 lg:border-l lg:p-8">
          <div>
            <Skeleton className="mb-2 h-6 w-20" />
            <Skeleton className="mb-4 h-10 w-24" />
            <Skeleton className="mb-6 h-5 w-40" />
          </div>
          <Skeleton className="h-14 w-full" />
        </div>
      </div>
    </Card>
  );
}

async function EventsList({
  userId,
  username,
  t,
  locale,
  contentOptions,
}: {
  userId: string;
  username: string;
  t: BookingPageTranslations;
  locale: string;
  contentOptions: ContentOptions;
}) {
  logger.info('Loading events', { userId, username });

  // Intentionally not wrapped in try/catch - getCalendarStatus handles errors internally and returns error states;
  // any unexpected thrown errors will propagate to React error boundaries for centralized handling
  const calendarStatus = await getCalendarStatus(userId);
  logger.info('Calendar status retrieved', { userId, isConnected: calendarStatus.isConnected });

  if (!calendarStatus.isConnected) {
    logger.info('Calendar not connected, showing access message', {
      userId,
      error: calendarStatus.error,
    });
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>{t('unavailable.title')}</CardTitle>
          <CardDescription>
            {calendarStatus.error === 'Calendar not connected'
              ? t('unavailable.descriptionNoName')
              : t('unavailable.error')}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  logger.info('Fetching events from database', { userId });
  const events = await db.query.EventTable.findMany({
    where: ({ clerkUserId: userIdCol, isActive }, { eq, and }) =>
      and(eq(userIdCol, userId), eq(isActive, true)),
    orderBy: ({ order }, { asc }) => asc(order),
  });

  logger.info('Events retrieved', { userId, eventCount: events.length });

  const tPacks = await getTranslations({ locale, namespace: 'SessionPacks' });

  if (events.length === 0) {
    logger.info('No events found, returning 404', { userId });
    return notFound();
  }

  const packs = await db.query.SessionPackTable.findMany({
    where: ({ clerkUserId: userIdCol, isActive }, { eq, and }) =>
      and(eq(userIdCol, userId), eq(isActive, true)),
    with: {
      event: {
        columns: {
          name: true,
          description: true,
          slug: true,
          price: true,
          durationInMinutes: true,
          translations: true,
        },
      },
    },
    orderBy: ({ createdAt }, { desc }) => desc(createdAt),
  });

  return (
    <div className="space-y-6">
      {events.map((event) => (
        <Suspense key={event.id} fallback={<LoadingEventCard />}>
          <EventCardWithAvailability
            event={event}
            username={username}
            t={t}
            locale={locale}
            contentOptions={contentOptions}
          />
        </Suspense>
      ))}

      {packs.length > 0 && (
        <div className="mt-12 space-y-6">
          <div className="flex items-center gap-2">
            <Package className="h-6 w-6" />
            <h2 className="text-2xl font-bold">{tPacks('title')}</h2>
          </div>
          <p className="text-muted-foreground">{tPacks('description')}</p>
          <div className="space-y-6">
            {packs.map((storedPack) => {
              // Pack and service text in the visitor's language.
              const pack = localizeContent(
                storedPack,
                PACK_TRANSLATABLE_FIELDS,
                locale,
                contentOptions,
              );
              const event = localizeContent(
                storedPack.event,
                EVENT_TRANSLATABLE_FIELDS,
                locale,
                contentOptions,
              );
              return (
                <PackPurchaseCard
                  key={pack.id}
                  pack={{
                    id: pack.id,
                    name: pack.name,
                    description: pack.description,
                    sessionsCount: pack.sessionsCount,
                    price: pack.price,
                    expirationDays: pack.expirationDays,
                    event: {
                      name: event.name,
                      slug: event.slug,
                      price: event.price,
                      durationInMinutes: event.durationInMinutes,
                    },
                  }}
                  langs={{
                    name: contentLang(storedPack.translations, 'name', locale, contentOptions),
                    description: contentLang(
                      storedPack.translations,
                      'description',
                      locale,
                      contentOptions,
                    ),
                    eventName: contentLang(
                      storedPack.event.translations,
                      'name',
                      locale,
                      contentOptions,
                    ),
                  }}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Renders an event card with availability information.
 *
 * Gracefully degrades by showing the card without availability if fetching times fails.
 * This intentional error handling ensures a single event's availability error doesn't
 * break the entire event list, providing a better user experience.
 *
 * @param event - The event to display
 * @param username - The username of the event owner
 */
async function EventCardWithAvailability({
  event,
  username,
  t,
  locale,
  contentOptions,
}: {
  event: Event;
  username: string;
  t: BookingPageTranslations;
  locale: string;
  contentOptions: ContentOptions;
}) {
  logger.info('Loading availability for event', { eventId: event.id, eventName: event.name });

  // Handle availability load errors here for graceful degradation - continue with empty availability
  // so the UI can still render the event card. This prevents a single event's error from breaking the entire list.
  let validTimes: Date[] = [];
  try {
    validTimes = await getNextAvailableTimeForEvent(event);
    logger.info('Valid times retrieved', { eventId: event.id, timeCount: validTimes.length });
  } catch (error) {
    logger.error('Error loading availability for event', {
      eventId: event.id,
      eventName: event.name,
      error: error instanceof Error ? error.message : String(error),
    });
    // Continue with empty validTimes, will show card without availability
  }

  const nextAvailable = validTimes.length > 0 ? validTimes[0] : null;
  return (
    <EventCard
      event={event}
      username={username}
      nextAvailable={nextAvailable}
      t={t}
      locale={locale}
      contentOptions={contentOptions}
    />
  );
}

export async function EventBookingList({
  userId,
  username,
  contentOptions,
}: EventBookingListProps) {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: 'BookingPage' });

  return (
    <div className="mx-auto max-w-4xl">
      {/* h2: the profile page's h1 is the expert's name. */}
      <h2 className="mb-12 font-serif text-4xl font-normal tracking-tight text-eleva-primary">
        {t('list.heading')}
      </h2>
      <Suspense fallback={<LoadingEventCard />}>
        <EventsList
          userId={userId}
          username={username}
          t={t}
          locale={locale}
          contentOptions={contentOptions}
        />
      </Suspense>
    </div>
  );
}
