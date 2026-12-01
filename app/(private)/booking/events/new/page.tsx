import { EventForm } from '@/components/features/forms/EventForm';
import { PageContainer, PageHeader } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getTranslations } from 'next-intl/server';

export default async function NewEventPage() {
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.events' });

  return (
    <PageContainer>
      <PageHeader title={t('new.title')} description={t('new.description')} />
      <EventForm />
    </PageContainer>
  );
}
