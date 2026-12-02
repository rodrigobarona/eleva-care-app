import { PageContainer } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { AdminHeader } from './admin-header';
import { requireAdmin } from './require-admin';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireAdmin();
  const t = await getTranslations({ locale: await getPrivateLocale(), namespace: 'app.admin' });

  return (
    <PageContainer>
      <AdminHeader
        fallback={{ title: t('title'), description: t('description') }}
        sections={(['users', 'categories', 'payments', 'invoices', 'campaigns'] as const).map(
          (section) => ({
            href: `/admin/${section}`,
            title: t(`sections.${section}.title`),
            description: t(`sections.${section}.description`),
          }),
        )}
      />
      {children}
    </PageContainer>
  );
}
