import { translationLocalesFor } from '@/components/features/i18n/languages';
import { PageContainer, PageHeader, SettingsSkeleton } from '@/components/shared/page';
import { db } from '@/drizzle/db';
import { MeetingTable } from '@/drizzle/schema';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getContentLanguages } from '@/server/actions/profile';
import { auth } from '@clerk/nextjs/server';
import { and, count, eq } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import dynamic from 'next/dynamic';
import { notFound } from 'next/navigation';

// Client-side form, loaded separately; shows the form's shape meanwhile.
const ClientEventFormWrapper = dynamic(
  () => import('@/components/features/forms/EventFormWrapper').then((mod) => mod.EventFormWrapper),
  { loading: () => <SettingsSkeleton sections={4} /> },
);

export default async function EditEventPage(props: { params: Promise<{ eventSlug: string }> }) {
  const params = await props.params;
  const { eventSlug } = params;
  const { userId, redirectToSignIn } = await auth();

  if (userId == null) return redirectToSignIn();

  // Fetch data without try/catch around JSX, let error boundaries handle errors
  const [event, t, { contentLocale, languages }] = await Promise.all([
    db.query.EventTable.findFirst({
      where: ({ slug, clerkUserId }, { and, eq }) =>
        and(eq(clerkUserId, userId), eq(slug, eventSlug)),
    }),
    getPrivateLocale().then((locale) => getTranslations({ locale, namespace: 'app.events' })),
    getContentLanguages(userId),
  ]);

  if (event == null) {
    return notFound();
  }

  // Bookings decide whether "Delete" deletes or turns the event off.
  const [meetings] = await db
    .select({ total: count() })
    .from(MeetingTable)
    .where(and(eq(MeetingTable.eventId, event.id), eq(MeetingTable.clerkUserId, userId)));

  return (
    <PageContainer>
      <PageHeader title={t('edit.title')} description={t('edit.description')} />
      <ClientEventFormWrapper
        event={event}
        meetingsCount={meetings?.total ?? 0}
        translationLocales={translationLocalesFor(languages, contentLocale)}
      />
    </PageContainer>
  );
}
