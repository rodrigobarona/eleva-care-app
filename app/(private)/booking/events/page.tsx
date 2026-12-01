import { EventsList } from '@/components/features/booking/EventsList';
import { PageContainer, PageHeader } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { db } from '@/drizzle/db';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { auth } from '@clerk/nextjs/server';
import { CalendarPlus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export default async function EventsPage() {
  const { userId } = await auth();

  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  // Cached user lookup and events in parallel; the "events" setup step is
  // marked when an event is saved, not here.
  const [user, events, t] = await Promise.all([
    getCachedUserById(userId),
    db.query.EventTable.findMany({
      where: ({ clerkUserId }, { eq }) => eq(clerkUserId, userId),
      orderBy: ({ order }, { asc }) => asc(order),
    }),
    getPrivateLocale().then((locale) => getTranslations({ locale, namespace: 'app.events' })),
  ]);
  const username = user?.username ?? userId;

  return (
    <PageContainer>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <Button asChild>
            <Link href="/booking/events/new">
              <CalendarPlus aria-hidden />
              {t('newEvent')}
            </Link>
          </Button>
        }
      />
      <EventsList initialEvents={events} username={username} />
    </PageContainer>
  );
}
