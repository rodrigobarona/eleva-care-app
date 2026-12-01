import { PackForm } from '@/components/features/forms/PackForm';
import { translationLocalesFor } from '@/components/features/i18n/languages';
import { PageContainer, PageHeader } from '@/components/shared/page';
import { db } from '@/drizzle/db';
import { EventTable, SessionPackTable } from '@/drizzle/schema';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getContentLanguages } from '@/server/actions/profile';
import { auth } from '@clerk/nextjs/server';
import { and, eq, gt } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';

export default async function EditPackPage({ params }: { params: Promise<{ packId: string }> }) {
  const { packId } = await params;
  const { userId } = await auth();

  if (!userId) {
    redirect(process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL || '/');
  }

  const [t, pack, events, { contentLocale, languages }] = await Promise.all([
    getPrivateLocale().then((locale) => getTranslations({ locale, namespace: 'app.packs.edit' })),
    db.query.SessionPackTable.findFirst({
      where: and(eq(SessionPackTable.id, packId), eq(SessionPackTable.clerkUserId, userId)),
    }),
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

  if (!pack) {
    notFound();
  }

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      <PackForm
        events={events}
        translationLocales={translationLocalesFor(languages, contentLocale)}
        pack={{
          id: pack.id,
          eventId: pack.eventId,
          name: pack.name,
          description: pack.description ?? undefined,
          sessionsCount: pack.sessionsCount,
          price: pack.price,
          currency: pack.currency as 'eur',
          isActive: pack.isActive,
          expirationDays: pack.expirationDays ?? 180,
          stripeProductId: pack.stripeProductId ?? undefined,
          stripePriceId: pack.stripePriceId ?? undefined,
          translations: pack.translations ?? {},
        }}
      />
    </PageContainer>
  );
}
