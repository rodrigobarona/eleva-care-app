import { PackForm } from '@/components/features/forms/PackForm';
import { translationLocalesFor } from '@/components/features/i18n/languages';
import { EmptyState, PageContainer, PageHeader } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { db } from '@/drizzle/db';
import { EventTable } from '@/drizzle/schema';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getContentLanguages } from '@/server/actions/profile';
import { auth } from '@clerk/nextjs/server';
import { and, eq, gt } from 'drizzle-orm';
import { CalendarPlus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export default async function NewPackPage() {
  const { userId } = await auth();

  if (!userId) {
    redirect(process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL || '/');
  }

  const [t, events, { contentLocale, languages }] = await Promise.all([
    getPrivateLocale().then((locale) => getTranslations({ locale, namespace: 'app.packs.new' })),
    db
      .select({
        id: EventTable.id,
        name: EventTable.name,
        price: EventTable.price,
        durationInMinutes: EventTable.durationInMinutes,
      })
      .from(EventTable)
      .where(
        and(
          eq(EventTable.clerkUserId, userId),
          eq(EventTable.isActive, true),
          gt(EventTable.price, 0),
        ),
      )
      .orderBy(EventTable.name),
    getContentLanguages(userId),
  ]);

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      {events.length === 0 ? (
        <EmptyState
          icon={CalendarPlus}
          title={t('noEventsTitle')}
          description={t('noEventsDescription')}
          action={
            <Button asChild>
              <Link href="/booking/events/new">
                <CalendarPlus aria-hidden />
                {t('createEvent')}
              </Link>
            </Button>
          }
        />
      ) : (
        <PackForm
          events={events}
          translationLocales={translationLocalesFor(languages, contentLocale)}
        />
      )}
    </PageContainer>
  );
}
