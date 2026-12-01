import { PageContainer, PageHeader } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { AdminTabs } from './admin-tabs';
import { requireAdmin } from './require-admin';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireAdmin();
  const t = await getTranslations({ locale: await getPrivateLocale(), namespace: 'app.admin' });

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      <AdminTabs
        label={t('tabs.label')}
        tabs={[
          { label: t('tabs.users'), href: '/admin/users' },
          { label: t('tabs.categories'), href: '/admin/categories' },
          { label: t('tabs.payments'), href: '/admin/payments' },
        ]}
      />
      {children}
    </PageContainer>
  );
}
