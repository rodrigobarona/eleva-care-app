import { createClientFormatter } from '@/components/features/clients/client-format';
import { BookingRequestsCard } from '@/components/features/dashboard/BookingRequestsCard';
import { BookingRequestsPromo } from '@/components/features/dashboard/BookingRequestsPromo';
import { ChristmasNoteCard } from '@/components/features/dashboard/ChristmasNoteCard';
import {
  buildAgendaView,
  buildBookingRequestViews,
  buildMonthView,
  buildOpenSlotsView,
  type DashboardTranslator,
  greetingFor,
} from '@/components/features/dashboard/dashboard-view';
import {
  NeedsAttention,
  SetupChecklistCard,
} from '@/components/features/dashboard/DashboardGuides';
import {
  type DashboardBookingLinks,
  DashboardQuickActions,
} from '@/components/features/dashboard/DashboardQuickActions';
import {
  AgendaCard,
  AgendaCardSkeleton,
  DashboardSection,
  MonthCard,
  MonthCardSkeleton,
  OpenSlotsCardSkeleton,
} from '@/components/features/dashboard/ExpertDashboard';
import { FirstBookingCard } from '@/components/features/dashboard/FirstBookingCard';
import { OpenSlotsCard } from '@/components/features/dashboard/OpenSlotsCard';
import { SectionError } from '@/components/features/dashboard/SectionError';
import { createEarningsFormatter } from '@/components/features/earnings/earnings-format';
import { Callout, PageContainer, PageHeader } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import { ProfileTable } from '@/drizzle/schema';
import { isExpertRole } from '@/lib/auth/roles';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { CHRISTMAS_2026, isChristmasCampaignOpen } from '@/lib/campaigns/christmas-2026';
import {
  countCompletedSetupSteps,
  EXPERT_SETUP_STEPS,
  type ExpertSetupStep,
} from '@/lib/expert-setup-steps';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getIntlLocale } from '@/lib/i18n/utils';
import { getExpertChristmasNote } from '@/server/campaigns/christmas-2026';
import { getBookableEvents } from '@/server/clients';
import { getExpertAgenda, getMonthEarnings } from '@/server/dashboard';
import {
  getFirstBookingStatus,
  getNeedsAttention,
  getOpenBookingRequests,
  getOpenSlots,
  OPEN_SLOTS_DAYS,
} from '@/server/dashboard-insights';
import { getExpertTimezone } from '@/server/earnings';
import { getBookingRequestMode } from '@/server/schedulingSettings';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { Rocket } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Suspense } from 'react';

export const dynamic = 'force-dynamic';

type SectionProps = {
  userId: string;
  timezone: string;
  locale: string;
  now: Date;
  t: DashboardTranslator;
};

/** Runs a loader; a failure is logged and shown as a message, not a page error. */
async function load<T>(label: string, loader: () => Promise<T>): Promise<T | null> {
  try {
    return await loader();
  } catch (error) {
    console.error(`[dashboard] ${label} failed to load:`, error);
    return null;
  }
}

async function AgendaSection({ userId, timezone, locale, now, t }: SectionProps) {
  const agenda = await load('Agenda', () =>
    getExpertAgenda({ clerkUserId: userId, timezone, now }),
  );
  if (!agenda) {
    return <SectionError className="lg:col-span-2" title={t('agenda.error')} />;
  }
  const format = createClientFormatter({ locale, timeZone: timezone, now });
  return (
    <AgendaCard
      agenda={{ ...buildAgendaView(agenda, format, now, t), timeZone: timezone }}
      todayHeading={format.dayHeading(now)}
      t={t}
    />
  );
}

async function MonthSection({ userId, timezone, locale, now, t }: SectionProps) {
  const data = await load('Month earnings', () =>
    getMonthEarnings({ clerkUserId: userId, timezone, now }),
  );
  if (!data) return <SectionError title={t('month.error')} />;
  const format = createClientFormatter({ locale, timeZone: timezone, now });
  const earningsFormat = createEarningsFormatter({
    locale,
    timeZone: timezone,
    currency: data.summary.currency,
  });
  return <MonthCard month={buildMonthView(data, format, earningsFormat, t)} t={t} />;
}

/** Problems that would cost bookings or payouts; nothing when all is well. */
async function AttentionSection({ userId, timezone, locale, now, t }: SectionProps) {
  const items = await load('Needs attention', () => getNeedsAttention(userId, now.toISOString()));
  if (!items?.length) return null;
  const format = createClientFormatter({ locale, timeZone: timezone, now });
  return <NeedsAttention items={items} t={t} formatDay={format.shortDay} />;
}

/** Clients who asked for a time; nothing when there are none. */
async function RequestsSection({ userId, timezone, locale, now, t }: SectionProps) {
  const requests = await load('Booking requests', () => getOpenBookingRequests(userId));
  if (!requests?.length) return null;
  const format = createClientFormatter({ locale, timeZone: timezone, now });
  return (
    <BookingRequestsCard
      timeZone={timezone}
      requests={buildBookingRequestViews(requests, format, {
        locale,
        expertTimeZone: timezone,
        t,
      })}
    />
  );
}

/** The next free times for the main service, each copyable as a booking link. */
async function OpenSlotsSection({
  userId,
  timezone,
  locale,
  now,
  t,
  username,
}: SectionProps & { username: string }) {
  let data: Awaited<ReturnType<typeof getOpenSlots>>;
  try {
    data = await getOpenSlots(userId, now.toISOString());
  } catch (error) {
    console.error('[dashboard] Open slots failed to load:', error);
    return <SectionError title={t('openSlots.error')} />;
  }
  if (!data) return null;
  // Without Google Calendar the times could clash with other plans; "Needs
  // attention" already asks to reconnect it.
  if (data.calendarError) return <SectionError title={t('openSlots.calendarError')} />;
  const format = createClientFormatter({ locale, timeZone: timezone, now });
  const view = buildOpenSlotsView(data, format, {
    bookingUrl: `${ENV_HELPERS.getBaseUrl()}/${username}/${data.event.slug}`,
    timeZone: timezone,
    windowDays: OPEN_SLOTS_DAYS,
  });
  return (
    <DashboardSection
      id="dashboard-open-slots"
      title={t('openSlots.title')}
      link={{ href: '/booking/schedule', label: t('openSlots.calendar') }}
    >
      <OpenSlotsCard view={view} />
    </DashboardSection>
  );
}

/**
 * The expert's note in the Christmas email to their clients, until the
 * campaign closes or all their clients have it.
 */
async function ChristmasSection({ userId, locale, now, t }: SectionProps) {
  if (!isChristmasCampaignOpen(now)) return null;
  let data: Awaited<ReturnType<typeof getExpertChristmasNote>>;
  try {
    data = await getExpertChristmasNote(userId);
  } catch (error) {
    console.error('[dashboard] Christmas note failed to load:', error);
    return <SectionError title={t('christmas.error')} />;
  }
  if (!data || data.clientCount === 0 || data.pendingCount === 0) return null;
  const sendDate = new Intl.DateTimeFormat(getIntlLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: CHRISTMAS_2026.plannedSendTimeZone,
  }).format(CHRISTMAS_2026.plannedSendAt);
  return (
    <ChristmasNoteCard
      status={data.note.status}
      notePt={data.note.notePt}
      noteEn={data.note.noteEn}
      clientCount={data.clientCount}
      sendDate={sendDate}
    />
  );
}

/** Suggests "ask for a time" while the expert has it off. */
async function RequestsPromoSection({ userId, now }: SectionProps) {
  const mode = await load('Booking request mode', () => getBookingRequestMode(userId));
  if (mode !== 'off') return null;
  // More relevant when nobody can book: shares the cached open-slots lookup.
  const slots = await getOpenSlots(userId, now.toISOString()).catch(() => null);
  const fullyBooked = Boolean(slots && slots.slots.length === 0 && !slots.nextOpening);
  return <BookingRequestsPromo fullyBooked={fullyBooked} />;
}

/** Setup done, profile not published yet. */
function PublishPrompt({ t }: { t: DashboardTranslator }) {
  return (
    <Callout
      tone="success"
      icon={Rocket}
      title={t('setup.readyTitle')}
      action={
        <Button asChild size="sm">
          <Link href="/booking/expert">{t('setup.publish')}</Link>
        </Button>
      }
    >
      {t('setup.readyDescription')}
    </Callout>
  );
}

export default async function DashboardPage() {
  const { userId } = await auth();
  if (!userId) return null;

  // Cached (Redis) like the sidebar: no Clerk API call on every visit.
  const [user, locale] = await Promise.all([getCachedUserById(userId), getPrivateLocale()]);
  const t = await getTranslations({ locale, namespace: 'app.dashboard' });
  const firstName = user?.firstName ?? null;

  if (!isExpertRole(user?.publicMetadata?.role)) {
    return (
      <PageContainer>
        <PageHeader
          title={firstName ? t('welcome.titleName', { name: firstName }) : t('welcome.title')}
          description={t('welcome.description')}
        />
      </PageContainer>
    );
  }

  const now = new Date();
  const [timezone, profile, events, firstBooking, tSetup] = await Promise.all([
    getExpertTimezone(userId),
    db.query.ProfileTable.findFirst({
      where: eq(ProfileTable.clerkUserId, userId),
      columns: { published: true },
    }),
    getBookableEvents(userId),
    getFirstBookingStatus(userId),
    getTranslations({ locale, namespace: 'app.setup' }),
  ]);
  const format = createClientFormatter({ locale, timeZone: timezone, now });

  const expertSetup = (user?.unsafeMetadata?.expertSetup ?? {}) as Partial<
    Record<ExpertSetupStep, boolean>
  >;
  // Every step must be done (not just the steps recorded so far).
  const setupCompleted =
    user?.unsafeMetadata?.setupComplete === true ||
    countCompletedSetupSteps(expertSetup) === EXPERT_SETUP_STEPS.length;
  const published = profile?.published ?? false;
  const username = user?.username ?? userId;
  const sectionProps: SectionProps = { userId, timezone, locale, now, t };
  const links: DashboardBookingLinks = {
    profileUrl: `${ENV_HELPERS.getBaseUrl()}/${username}`,
    username,
    events,
  };

  return (
    <PageContainer>
      <PageHeader
        title={greetingFor(format.hourOf(now), firstName, t)}
        description={format.longDay(now)}
        actions={<DashboardQuickActions links={links} />}
      />

      {setupCompleted && (
        <Suspense fallback={null}>
          <AttentionSection {...sectionProps} />
        </Suspense>
      )}

      <Suspense fallback={null}>
        <RequestsSection {...sectionProps} />
      </Suspense>

      <Suspense fallback={null}>
        <ChristmasSection {...sectionProps} />
      </Suspense>

      {!setupCompleted ? (
        <SetupChecklistCard status={expertSetup} t={t} tSetup={tSetup} />
      ) : !published ? (
        <PublishPrompt t={t} />
      ) : !firstBooking.hasBooking ? (
        <FirstBookingCard links={links} hasPack={firstBooking.hasPack} />
      ) : null}

      {setupCompleted && published && (
        <Suspense fallback={null}>
          <RequestsPromoSection {...sectionProps} />
        </Suspense>
      )}

      <div className="grid items-start gap-8 lg:grid-cols-3">
        <Suspense fallback={<AgendaCardSkeleton />}>
          <AgendaSection {...sectionProps} />
        </Suspense>
        <div className="min-w-0 space-y-8">
          <Suspense fallback={<MonthCardSkeleton />}>
            <MonthSection {...sectionProps} />
          </Suspense>
          {setupCompleted && (
            <Suspense fallback={<OpenSlotsCardSkeleton />}>
              <OpenSlotsSection {...sectionProps} username={username} />
            </Suspense>
          )}
        </div>
      </div>
    </PageContainer>
  );
}
