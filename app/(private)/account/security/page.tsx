import { SecuritySettings } from '@/components/features/account/security';
import { PageContainer, PageHeader } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { auth } from '@clerk/nextjs/server';
import { getTranslations } from 'next-intl/server';

export default async function SecurityPage() {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) return redirectToSignIn();

  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.account.security' });

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      <SecuritySettings />
    </PageContainer>
  );
}
