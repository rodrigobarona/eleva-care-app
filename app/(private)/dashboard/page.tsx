import { createClientFormatter } from '@/components/features/clients/client-format';
import {
  buildAgendaView,
  buildMonthView,
  greetingFor,
} from '@/components/features/dashboard/dashboard-view';
import {
  AgendaCard,
  AgendaCardSkeleton,
  DashboardGreeting,
  MonthCard,
  MonthCardSkeleton,
} from '@/components/features/dashboard/ExpertDashboard';
import { createEarningsFormatter } from '@/components/features/earnings/earnings-format';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';

export const dynamic = 'force-dynamic';

type SectionProps = { userId: string; timezone: string; locale: string; now: Date };

/** Runs a loader; a failure is logged and shown as a message, not a page error. */
async function load<T>(label: string, loader: () => Promise<T>): Promise<T | null> {
  try {
    return await loader();
  } catch (error) {
    console.error(`[dashboard] ${label} failed to load:`, error);
    return null;
  }
}

async function AgendaSection({ userId, timezone, locale, now }: SectionProps) {
  const agenda = await load('Agenda', () =>
    getExpertAgenda({ clerkUserId: userId, timezone, now }),
  );
  if (!agenda) {
    return (
      <SectionError className="lg:col-span-2" message="Today's sessions couldn't be loaded." />
    );
  }
  const format = createClientFormatter({ locale, timeZone: timezone, now });
  return (
    <AgendaCard
      agenda={buildAgendaView(agenda, format, now)}
      todayHeading={format.dayHeading(now)}
    />
  );
}

async function MonthSection({ userId, timezone, locale, now }: SectionProps) {
  const data = await load('Month earnings', () =>
    getMonthEarnings({ clerkUserId: userId, timezone, now }),
  );
  if (!data) return <SectionError message="This month's earnings couldn't be loaded." />;
  const format = createClientFormatter({ locale, timeZone: timezone, now });
  const earningsFormat = createEarningsFormatter({
    locale,
    timeZone: timezone,
    currency: data.summary.currency,
  });
  return <MonthCard month={buildMonthView(data, format, earningsFormat)} />;
}

function SectionError({ message, className }: { message: string; className?: string }) {
  return (
    <Card className={className}>
      <CardContent className="py-8 text-center text-sm text-muted-foreground">
        {message} Reload the page to try again.
      </CardContent>
    </Card>
  );
}

/** Until the setup checklist is live (next step), the existing prompts. */
function SetupPrompts({
  setupCompleted,
  profilePublished,
}: {
  setupCompleted: boolean;
  profilePublished: boolean;
}) {
  if (!setupCompleted) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-semibold">Finish setting up your account</h2>
          <p className="text-sm text-muted-foreground">
            Complete your profile, availability and payments to start receiving bookings.
          </p>
        </div>
        <Button asChild>
          <Link href="/setup">Continue setup</Link>
        </Button>
      </div>
    );
  }
  if (!profilePublished) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-blue-100 bg-blue-50 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
          <div>
            <h2 className="font-semibold text-blue-900">Setup complete. Ready to go live?</h2>
            <p className="text-sm text-blue-800">
              Publish your profile so clients can find and book you.
            </p>
          </div>
        </div>
        <Button asChild>
          <Link href="/booking/expert">Publish your profile</Link>
        </Button>
      </div>
    );
  }
  return null;
}

export default async function DashboardPage() {
  const { userId } = await auth();
  if (!userId) return null;

  // Cached (Redis) like the sidebar: no Clerk API call on every visit.
  const user = await getCachedUserById(userId);
  const firstName = user?.firstName ?? null;

  if (!isExpertRole(user?.publicMetadata?.role)) {
    return (
      <div className="container max-w-6xl py-8">
        <h1 className="text-2xl font-bold tracking-tight">
          {firstName ? `Welcome, ${firstName}` : 'Welcome'}
        </h1>
        <p className="mt-1 text-muted-foreground">
          Connect with experts, schedule appointments and manage your care in one place.
        </p>
      </div>
    );
  }

  const now = new Date();
  const [locale, timezone, profile, events] = await Promise.all([
    getPrivateLocale(),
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
  const sectionProps: SectionProps = { userId, timezone, locale, now };

  return (
    <div className="container max-w-6xl space-y-6 py-8">
      <DashboardGreeting
        greeting={greetingFor(format.hourOf(now), firstName)}
        todayLabel={format.longDay(now)}
        links={{
          profileUrl: `${ENV_HELPERS.getBaseUrl()}/${username}`,
          username,
          events,
        }}
      />

      <SetupPrompts
        setupCompleted={setupCompleted}
        profilePublished={profile?.published ?? false}
      />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Suspense fallback={<AgendaCardSkeleton />}>
          <AgendaSection {...sectionProps} />
        </Suspense>
        <Suspense fallback={<MonthCardSkeleton />}>
          <MonthSection {...sectionProps} />
        </Suspense>
      </div>
    </div>
  );
}
