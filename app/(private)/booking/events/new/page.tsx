import { EventForm } from '@/components/features/forms/EventForm';
import { translationLocalesFor } from '@/components/features/i18n/languages';
import { PageContainer, PageHeader } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getContentLanguages } from '@/server/actions/profile';
import { auth } from '@clerk/nextjs/server';
import { getTranslations } from 'next-intl/server';

export default async function NewEventPage() {
  const { userId, redirectToSignIn } = await auth();
  if (userId == null) return redirectToSignIn();

  const [t, { contentLocale, languages }] = await Promise.all([
    getPrivateLocale().then((locale) => getTranslations({ locale, namespace: 'app.events' })),
    getContentLanguages(userId),
  ]);

  return (
    <PageContainer>
      <PageHeader title={t('new.title')} description={t('new.description')} />
      <EventForm translationLocales={translationLocalesFor(languages, contentLocale)} />
    </PageContainer>
  );
}
