import { createClientFormatter } from '@/components/features/clients/client-format';
import {
  buildAgendaView,
  buildMonthView,
  type DashboardTranslator,
  greetingFor,
} from '@/components/features/dashboard/dashboard-view';
import { DashboardQuickActions } from '@/components/features/dashboard/DashboardQuickActions';
import {
  AgendaCard,
  AgendaCardSkeleton,
  MonthCard,
  MonthCardSkeleton,
} from '@/components/features/dashboard/ExpertDashboard';
import { SectionError } from '@/components/features/dashboard/SectionError';
import { createEarningsFormatter } from '@/components/features/earnings/earnings-format';
import { Callout, PageContainer, PageHeader } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import { ProfileTable } from '@/drizzle/schema';
import { isExpertRole } from '@/lib/auth/roles';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getBookableEvents } from '@/server/clients';
import { getExpertAgenda, getMonthEarnings } from '@/server/dashboard';
import { getExpertTimezone } from '@/server/earnings';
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

/** Until the setup checklist is live (next step), the existing prompts. */
function SetupPrompts({
  setupCompleted,
  profilePublished,
  t,
}: {
  setupCompleted: boolean;
  profilePublished: boolean;
  t: DashboardTranslator;
}) {
  if (!setupCompleted) {
    return (
      <Callout
        title={t('setup.finishTitle')}
        action={
          <Button asChild size="sm">
            <Link href="/setup">{t('setup.continue')}</Link>
          </Button>
        }
      >
        {t('setup.finishDescription')}
      </Callout>
    );
  }
  if (!profilePublished) {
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
  return null;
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
  const [timezone, profile, events] = await Promise.all([
    getExpertTimezone(userId),
    db.query.ProfileTable.findFirst({
      where: eq(ProfileTable.clerkUserId, userId),
      columns: { published: true },
    }),
    getBookableEvents(userId),
  ]);
  const format = createClientFormatter({ locale, timeZone: timezone, now });

  const expertSetup = user?.unsafeMetadata?.expertSetup as Record<string, boolean> | undefined;
  const setupCompleted =
    user?.unsafeMetadata?.setupComplete === true ||
    Boolean(expertSetup && Object.values(expertSetup).every(Boolean));
  const username = user?.username ?? userId;
  const sectionProps: SectionProps = { userId, timezone, locale, now, t };

  return (
    <PageContainer>
      <PageHeader
        title={greetingFor(format.hourOf(now), firstName, t)}
        description={format.longDay(now)}
        actions={
          <DashboardQuickActions
            links={{
              profileUrl: `${ENV_HELPERS.getBaseUrl()}/${username}`,
              username,
              events,
            }}
          />
        }
      />

      <SetupPrompts
        setupCompleted={setupCompleted}
        profilePublished={profile?.published ?? false}
        t={t}
      />

      <div className="grid items-start gap-8 lg:grid-cols-3">
        <Suspense fallback={<AgendaCardSkeleton />}>
          <AgendaSection {...sectionProps} />
        </Suspense>
        <Suspense fallback={<MonthCardSkeleton />}>
          <MonthSection {...sectionProps} />
        </Suspense>
      </div>
    </PageContainer>
  );
}
