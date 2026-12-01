import { PageContainer, PageHeader } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getTranslations } from 'next-intl/server';

import { IdentityVerification } from './identity-client';

export default async function IdentityPage() {
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.billing.identity' });

  return (
    <PageContainer width="narrow">
      <PageHeader title={t('title')} description={t('description')} />
      <IdentityVerification />
    </PageContainer>
  );
}
