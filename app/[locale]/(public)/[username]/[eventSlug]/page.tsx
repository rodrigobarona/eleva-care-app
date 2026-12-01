import { getProfileAccessData, ProfileAccessControl } from '@/components/auth/ProfileAccessControl';
import { BookingContentProvider } from '@/components/features/booking/BookingContentContext';
import { BookingLoadingSkeleton } from '@/components/features/booking/BookingLoadingSkeleton';
import {
  BookingRequestDialog,
  BookingRequestForm,
} from '@/components/features/booking/BookingRequestForm';
import { getSessionLanguagesLabel } from '@/components/features/booking/SessionLanguages';
import { MeetingForm } from '@/components/features/forms/MeetingForm';
import { Button } from '@/components/ui/button';
import { CardContent } from '@/components/ui/card';
import { db } from '@/drizzle/db';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import {
  DEFAULT_AFTER_EVENT_BUFFER,
  DEFAULT_BEFORE_EVENT_BUFFER,
  DEFAULT_BOOKING_WINDOW_DAYS,
  DEFAULT_MINIMUM_NOTICE,
  DEFAULT_TIME_SLOT_INTERVAL,
} from '@/lib/constants/scheduling';
import { EVENT_TRANSLATABLE_FIELDS, localizeContent } from '@/lib/i18n/content';
import { Link } from '@/lib/i18n/navigation';
import {
  contentLang,
  expertContentOptions,
  expertLanguages,
  expertRouteLocales,
} from '@/lib/i18n/public-content';
import type { Locale } from '@/lib/i18n/routing';
import { getIntlLocale } from '@/lib/i18n/utils';
import { generatePageMetadata } from '@/lib/seo/metadata-utils';
import { hasTimedCalendarConflict } from '@/lib/utils/server/calendar-conflicts';
import {
  type PrivateBookingTokenPayload,
  verifyPrivateBookingToken,
} from '@/lib/utils/server/private-booking-token';
import { getValidTimesFromSchedule } from '@/lib/utils/server/scheduling';
import { getPublicBlockedDates } from '@/server/blocked-dates-public';
import GoogleCalendarService from '@/server/googleCalendar';
import { getBookingRequestMode } from '@/server/schedulingSettings';
import {
  addDays,
  addMinutes,
  endOfDay,
  type NearestMinutes,
  roundToNearestMinutes,
  setHours,
  setMinutes,
  startOfDay,
} from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { CalendarClock } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import { notFound, unstable_rethrow } from 'next/navigation';
import { cache, type ReactNode, Suspense } from 'react';

// Note: Route is dynamic by default with cacheComponents enabled in Next.js 16

// Updated PageProps type with proper next params - both params and searchParams as Promises
interface PageProps {
  params: Promise<{
    username: string;
    eventSlug: string;
    locale: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// Define EventType to avoid conflict with DOM Event
type EventType = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  durationInMinutes: number;
  clerkUserId: string;
  isActive: boolean;
  order: number;
  price: number;
  currency: string;
  stripeProductId: string | null;
  stripePriceId: string | null;
  createdAt: Date;
  updatedAt: Date;
  translations?: unknown;
};

/** The service's name and description as the visitor sees them. */
type EventDisplay = {
  name: string;
  description: string | null;
  /** `lang` when the text is not in the page's language. */
  nameLang?: string;
  descriptionLang?: string;
};

/** Name and description in the visitor's language, per-field fallback. */
function getEventDisplay(
  event: EventType,
  profile: BookingPageData['profile'],
  locale: string,
): EventDisplay {
  const options = expertContentOptions(profile);
  const localized = localizeContent(event, EVENT_TRANSLATABLE_FIELDS, locale, options);
  return {
    name: localized.name,
    description: localized.description,
    nameLang: contentLang(event.translations, 'name', locale, options),
    descriptionLang: contentLang(event.translations, 'description', locale, options),
  };
}

type BookingPageTranslations = Awaited<ReturnType<typeof getTranslations<'BookingPage'>>>;

/**
 * Expert, profile and event for a booking page visit. Wrapped in React
 * `cache()` so generateMetadata and the page share one lookup per request.
 *
 * A valid private booking token unlocks one exact slot and allows booking
 * even when the event is inactive and the slot is outside availability.
 */
const getBookingPageData = cache(
  async (username: string, eventSlug: string, inviteToken: string | undefined) => {
    const data = await getProfileAccessData(username);
    if (!data) return null;

    const { user, profile } = data;
    const invitePayload = inviteToken ? verifyPrivateBookingToken(inviteToken) : null;
    const isValidInvite = Boolean(invitePayload && invitePayload.clerkUserId === user.id);

    const event = await db.query.EventTable.findFirst({
      where: ({ clerkUserId: userIdCol, isActive, slug }, { eq, and }) =>
        isValidInvite
          ? and(eq(userIdCol, user.id), eq(slug, eventSlug))
          : and(eq(isActive, true), eq(userIdCol, user.id), eq(slug, eventSlug)),
    });

    // Ensure the token was issued for this exact event; otherwise treat it as a
    // normal (non-invite) visit rather than honoring a mismatched link.
    const validInvite =
      event && isValidInvite && invitePayload?.eventId === event.id ? invitePayload : null;

    return { user, profile, event: event ?? null, validInvite };
  },
);

type BookingPageData = NonNullable<Awaited<ReturnType<typeof getBookingPageData>>>;

/** The name the profile page shows: profile name first, then the Clerk account. */
function getExpertName(
  { profile, user }: Pick<BookingPageData, 'profile' | 'user'>,
  fallback: string,
): string {
  const profileName = `${profile?.firstName ?? ''} ${profile?.lastName ?? ''}`.trim();
  if (profileName) return profileName;
  const clerkName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
  return clerkName || user.fullName || fallback;
}

function getInviteToken(searchParams: Record<string, string | string[] | undefined>) {
  return typeof searchParams.invite === 'string' ? searchParams.invite : undefined;
}

/** Plain-text summary of a markdown event description for meta tags. */
function toMetaDescription(markdown: string, maxLength = 155): string {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links -> text
    .replace(/[#>*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { username, eventSlug, locale } = await props.params;
  const inviteToken = getInviteToken(await props.searchParams);
  const t = await getTranslations({ locale, namespace: 'BookingPage' });

  try {
    const data = await getBookingPageData(username, eventSlug, inviteToken);

    // Throw notFound() here rather than only in the page body: the page streams
    // behind loading.tsx, so a notFound() thrown while streaming ships a 200
    // "soft 404". Metadata resolves first, which makes unknown events a real 404.
    if (!data?.event) notFound();

    const { user, profile, event } = data;

    // Unpublished profiles are only visible to their owner: don't describe them.
    if (!profile?.published) {
      return {
        title: t('metadata.unavailableTitle'),
        description: t('metadata.unavailableDescription'),
        robots: { index: false, follow: false },
      };
    }

    const expertName = getExpertName(data, t('expertFallbackName'));
    const display = getEventDisplay(event, profile, locale);
    const description = display.description ? toMetaDescription(display.description) : '';
    const price =
      event.price > 0
        ? new Intl.NumberFormat(getIntlLocale(locale), {
            style: 'currency',
            currency: event.currency.toUpperCase(),
          }).format(event.price / 100)
        : undefined;

    return await generatePageMetadata({
      locale: locale as Locale,
      path: `/${username}/${eventSlug}`,
      title: `${display.name} · ${expertName} | Eleva Care`,
      description:
        description ||
        t('metadata.fallbackDescription', { event: display.name, expert: expertName }),
      ogImage: {
        type: 'event',
        data: {
          title: display.name,
          expertName,
          expertImage: profile.profilePicture || user.imageUrl || undefined,
          duration: t('durationMinutes', { minutes: event.durationInMinutes }),
          price,
        },
      },
      type: 'website',
      // Private invite links and inactive (invite-only) events must not be indexed.
      noIndex: Boolean(inviteToken) || !event.isActive,
      // hreflang: only the languages the expert offers
      alternateLocales: expertRouteLocales(expertLanguages(profile)),
    });
  } catch (error) {
    unstable_rethrow(error);
    console.error('[BookEventPage] Error generating metadata:', error);
    return { title: 'Eleva Care', robots: { index: false, follow: true } };
  }
}

export default async function BookEventPage(props: PageProps) {
  const { username, eventSlug, locale } = await props.params;
  const inviteToken = getInviteToken(await props.searchParams);

  return (
    <ProfileAccessControl username={username} context="BookEventPage" additionalPath={eventSlug}>
      <BookEventPageContent
        username={username}
        eventSlug={eventSlug}
        locale={locale}
        inviteToken={inviteToken}
      />
    </ProfileAccessControl>
  );
}

// Separate component for the actual content
async function BookEventPageContent({
  username,
  eventSlug,
  locale,
  inviteToken,
}: {
  username: string;
  eventSlug: string;
  locale: string;
  inviteToken?: string;
}) {
  // Shared with generateMetadata via cache(); the user exists because
  // ProfileAccessControl validated it.
  const data = await getBookingPageData(username, eventSlug, inviteToken);
  if (!data?.event) {
    return notFound();
  }

  const { user, profile, event, validInvite } = data;

  // Use cached Clerk user lookup instead of direct API call
  const calendarUser = await getCachedUserById(user.id);

  // Handle case where user is not found
  if (!calendarUser) {
    return notFound();
  }

  const [t, sessionLanguagesLabel] = await Promise.all([
    getTranslations({ locale, namespace: 'BookingPage' }),
    getSessionLanguagesLabel(expertLanguages(profile), locale),
  ]);
  const expertName = getExpertName({ profile, user: calendarUser }, t('expertFallbackName'));
  const display = getEventDisplay(event, profile, locale);

  return (
    <div className="mx-auto mt-10 flex max-w-5xl flex-col items-center justify-center p-4 md:mt-0 md:h-dvh md:p-6">
      <CardContent className="p-0 pt-8">
        {/* Use Suspense to wrap the availability-dependent component */}
        <Suspense fallback={<CalendarLoadingSkeleton />}>
          <BookingContentProvider
            value={{
              sessionLanguagesLabel,
              titleLang: display.nameLang,
              descriptionLang: display.description ? display.descriptionLang : undefined,
            }}
          >
            <CalendarWithAvailability
              userId={user.id}
              eventId={event.id}
              username={username}
              eventSlug={eventSlug}
              price={event.price}
              event={event}
              display={display}
              expertName={expertName}
              expertImageUrl={
                profile?.profilePicture || calendarUser.imageUrl || '/placeholder-avatar.jpg'
              }
              locale={locale}
              t={t}
              inviteToken={validInvite ? inviteToken : undefined}
              invitePayload={validInvite}
            />
          </BookingContentProvider>
        </Suspense>
      </CardContent>
    </div>
  );
}

// New component to handle availability data fetching
async function CalendarWithAvailability({
  userId,
  eventId,
  username,
  eventSlug,
  price,
  event,
  display,
  expertName,
  expertImageUrl,
  locale,
  t,
  inviteToken,
  invitePayload,
}: {
  userId: string;
  eventId: string;
  username: string;
  eventSlug: string;
  price: number;
  /** Scheduling fields; shown text comes from `display`. */
  event: EventType;
  display: EventDisplay;
  expertName: string;
  expertImageUrl: string;
  locale: string;
  t: BookingPageTranslations;
  inviteToken?: string;
  invitePayload?: PrivateBookingTokenPayload | null;
}) {
  const calendarService = GoogleCalendarService.getInstance();

  // "Ask for a time" is the expert's choice (off by default).
  const [hasValidTokens, requestMode] = await Promise.all([
    calendarService.hasValidTokens(userId),
    getBookingRequestMode(userId).catch(() => 'off' as const),
  ]);
  const requestForm =
    requestMode === 'off' ? undefined : (
      <BookingRequestForm eventId={eventId} expertName={expertName} />
    );
  if (!hasValidTokens) {
    return (
      <BookingUnavailable
        eventName={display.name}
        eventNameLang={display.nameLang}
        expertName={expertName}
        title={t('unavailable.title')}
        description={
          requestForm
            ? t('unavailable.requestDescription', { expert: expertName })
            : t('unavailable.description', { expert: expertName })
        }
        request={requestForm}
        action={
          <OtherServicesButton
            username={username}
            label={t('noSlots.cta')}
            subtle={!!requestForm}
          />
        }
      />
    );
  }

  // Private booking link: offer exactly the shared slot, bypassing the weekly
  // schedule, blocked dates, minimum notice, and event buffers (buffers are
  // display-only in MeetingForm; real enforcement lives in
  // getValidTimesFromSchedule, which invites intentionally skip). We still honor
  // real conflicts (existing meetings / Google Calendar busy) so the expert
  // can't be double-booked.
  if (invitePayload) {
    const slotStart = new Date(invitePayload.startTime);
    const slotEnd = addMinutes(slotStart, event.durationInMinutes);

    const hasConflict = await hasTimedCalendarConflict(userId, slotStart, slotEnd);

    if (hasConflict) {
      return (
        <BookingUnavailable
          eventName={display.name}
          eventNameLang={display.nameLang}
          expertName={expertName}
          title={t('slotTaken.title')}
          description={
            requestForm
              ? t('slotTaken.requestDescription', { expert: expertName })
              : t('slotTaken.description', { expert: expertName })
          }
          request={requestForm}
          action={
            <OtherServicesButton
              username={username}
              label={t('noSlots.cta')}
              subtle={!!requestForm}
            />
          }
        />
      );
    }

    return (
      <MeetingForm
        validTimes={[slotStart]}
        eventId={eventId}
        clerkUserId={userId}
        price={price}
        username={username}
        eventSlug={eventSlug}
        expertName={expertName}
        expertImageUrl={expertImageUrl}
        eventTitle={display.name}
        eventDescription={display.description || t('defaultEventDescription')}
        eventDuration={event.durationInMinutes}
        eventLocation="Google Meet"
        locale={locale}
        blockedDates={[]}
        inviteToken={inviteToken}
        invitedGuestEmail={invitePayload.guestEmail}
        lockedSlot
      />
    );
  }

  // Fetch scheduling settings for the user
  let timeSlotInterval = DEFAULT_TIME_SLOT_INTERVAL;
  let bookingWindowDays = DEFAULT_BOOKING_WINDOW_DAYS;
  let minimumNotice = DEFAULT_MINIMUM_NOTICE;
  let beforeEventBuffer = DEFAULT_BEFORE_EVENT_BUFFER;
  let afterEventBuffer = DEFAULT_AFTER_EVENT_BUFFER;
  try {
    const settings = await db.query.schedulingSettings.findFirst({
      where: ({ userId: userIdCol }, { eq }) => eq(userIdCol, userId),
    });

    if (settings?.timeSlotInterval) {
      timeSlotInterval = settings.timeSlotInterval;
    }
    if (settings?.bookingWindowDays) {
      bookingWindowDays = settings.bookingWindowDays;
    }
    if (settings?.minimumNotice) {
      minimumNotice = settings.minimumNotice;
    }
    if (settings?.beforeEventBuffer) {
      beforeEventBuffer = settings.beforeEventBuffer;
    }
    if (settings?.afterEventBuffer) {
      afterEventBuffer = settings.afterEventBuffer;
    }
  } catch (error) {
    console.error('[CalendarWithAvailability] Error fetching scheduling settings:', error);
    // Continue with the default values
  }

  const now = new Date();
  const useDayGranularity = minimumNotice >= 1440; // 24 hours or more

  // Calculate the earliest possible time based on minimum notice
  const earliestPossibleTime = addMinutes(now, minimumNotice);

  // For day-level granularity (>= 24 hours notice), start from the beginning of each day
  // after the minimum notice period
  let startDate: Date;

  if (useDayGranularity) {
    // For notice periods >= 24 hours, use the start of the next day
    const earliestDay = startOfDay(earliestPossibleTime);
    startDate = setMinutes(setHours(earliestDay, 0), 0);
  } else {
    // For shorter notice periods, use exact time with rounding
    const roundingInterval = timeSlotInterval <= 30 ? timeSlotInterval : 30;

    if (timeSlotInterval <= 30) {
      startDate = new Date(
        formatInTimeZone(
          roundToNearestMinutes(earliestPossibleTime, {
            nearestTo: roundingInterval as NearestMinutes,
            roundingMethod: 'ceil',
          }),
          'UTC',
          "yyyy-MM-dd'T'HH:mm:ssX",
        ),
      );
    } else {
      const roundedTo30 = roundToNearestMinutes(earliestPossibleTime, {
        nearestTo: 30 as NearestMinutes,
        roundingMethod: 'ceil',
      });

      const minutes = roundedTo30.getMinutes();
      const extraMinutes = minutes % timeSlotInterval;

      if (extraMinutes > 0) {
        roundedTo30.setMinutes(minutes + (timeSlotInterval - extraMinutes));
      }

      startDate = new Date(formatInTimeZone(roundedTo30, 'UTC', "yyyy-MM-dd'T'HH:mm:ssX"));
    }
  }

  const endDate = new Date(
    formatInTimeZone(
      endOfDay(addDays(startDate, bookingWindowDays)),
      'UTC',
      "yyyy-MM-dd'T'HH:mm:ssX",
    ),
  );

  // Get calendar events and calculate valid times
  const calendarEvents = await calendarService.getCalendarEventTimes(userId, {
    start: startDate,
    end: endDate,
  });

  // Generate time slots based on the configured interval
  const timeSlots = [];
  let currentTime = new Date(startDate);

  // For day-level granularity, ensure we start from the beginning of the day
  if (useDayGranularity) {
    currentTime = setMinutes(setHours(startOfDay(currentTime), 0), 0);
  }

  while (currentTime < endDate) {
    timeSlots.push(new Date(currentTime));
    currentTime = new Date(currentTime.getTime() + timeSlotInterval * 60000);
  }

  const cookieStore = await cookies();
  const bookingEmailCookie = cookieStore.get('eleva_booking_email')?.value;
  const returningGuestEmail = bookingEmailCookie
    ? decodeURIComponent(bookingEmailCookie)
    : undefined;

  const validTimes = await getValidTimesFromSchedule(
    timeSlots,
    event,
    calendarEvents,
    returningGuestEmail,
  );

  if (validTimes.length === 0) {
    return (
      <BookingUnavailable
        eventName={display.name}
        eventNameLang={display.nameLang}
        expertName={expertName}
        title={t('noSlots.title')}
        description={
          requestForm
            ? t('noSlots.requestDescription', { expert: expertName })
            : t('noSlots.description', { expert: expertName })
        }
        request={requestForm}
        action={
          <OtherServicesButton
            username={username}
            label={t('noSlots.cta')}
            subtle={!!requestForm}
          />
        }
      />
    );
  }

  // Fetch blocked dates for this user
  const blockedDates = await getPublicBlockedDates(userId);

  // Enhanced MeetingForm with better metadata and buffer times
  return (
    <>
      <MeetingForm
        validTimes={validTimes}
        eventId={eventId}
        clerkUserId={userId}
        price={price}
        username={username}
        eventSlug={eventSlug}
        expertName={expertName}
        expertImageUrl={expertImageUrl}
        eventTitle={display.name}
        eventDescription={display.description || t('defaultEventDescription')}
        eventDuration={event.durationInMinutes}
        eventLocation="Google Meet"
        locale={locale}
        beforeEventBuffer={beforeEventBuffer}
        afterEventBuffer={afterEventBuffer}
        blockedDates={blockedDates}
      />
      {/* None of the open times suit: ask the expert for another one (if they allow it). */}
      {requestMode === 'always' && (
        <BookingRequestDialog eventId={eventId} expertName={expertName} />
      )}
    </>
  );
}

// Use the reusable booking loading skeleton
function CalendarLoadingSkeleton() {
  return <BookingLoadingSkeleton />;
}

function OtherServicesButton({
  username,
  label,
  subtle,
}: {
  username: string;
  label: string;
  /** Secondary to the request form. */
  subtle?: boolean;
}) {
  return (
    <Button asChild variant={subtle ? 'ghost' : 'default'}>
      <Link href={{ pathname: '/[username]', params: { username } }}>{label}</Link>
    </Button>
  );
}

/**
 * Shown instead of the booking calendar when nothing can be booked: no open
 * times, the private link's slot was taken, or the expert's calendar is
 * disconnected. Keeps the event title as the page's h1.
 */
function BookingUnavailable({
  eventName,
  eventNameLang,
  expertName,
  title,
  description,
  request,
  action,
}: {
  eventName: string;
  eventNameLang?: string;
  expertName: string;
  title: string;
  description: string;
  /** "Ask for a time" form, so the page isn't a dead end. */
  request?: ReactNode;
  action: ReactNode;
}) {
  return (
    <section className="mx-auto w-full max-w-lg rounded-lg border border-eleva-neutral-200 bg-white p-8 text-center">
      <p className="text-sm text-eleva-neutral-900/60">{expertName}</p>
      <h1
        className="mt-1 font-serif text-3xl font-normal tracking-tight text-eleva-primary"
        lang={eventNameLang}
      >
        {eventName}
      </h1>
      <div className="mx-auto mt-8 flex size-12 items-center justify-center rounded-full bg-eleva-neutral-100">
        <CalendarClock className="size-6 text-eleva-primary" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-medium text-eleva-neutral-900">{title}</h2>
      <p className="mt-2 text-eleva-neutral-900/70">{description}</p>
      {request && <div className="mt-6 border-t border-eleva-neutral-200 pt-6">{request}</div>}
      <div className={request ? 'mt-4 flex justify-center' : 'mt-6 flex justify-center'}>
        {action}
      </div>
    </section>
  );
}
