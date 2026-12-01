import { PageContainer, PageHeader, PageTabs } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

export default async function ScheduleLayout({ children }: { children: ReactNode }) {
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.schedule' });

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      <PageTabs
        label={t('tabsLabel')}
        tabs={[
          { label: t('tabs.availability'), href: '/booking/schedule' },
          { label: t('tabs.limits'), href: '/booking/schedule/limits' },
        ]}
      />
      {children}
    </PageContainer>
  );
}
