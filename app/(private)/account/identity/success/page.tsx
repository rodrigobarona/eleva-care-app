import { PageContainer, PageHeader } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getUserByClerkId } from '@/server/actions/user-sync';
import { DEFAULT_BILLING_COUNTRY } from '@/server/billing';
import { auth } from '@clerk/nextjs/server';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';

import { IdentitySuccess } from './success-client';

export const dynamic = 'force-dynamic';

export default async function IdentitySuccessPage() {
  const { userId } = await auth();
  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  const [locale, user] = await Promise.all([getPrivateLocale(), getUserByClerkId(userId)]);
  const t = await getTranslations({ locale, namespace: 'app.billing' });

  return (
    <PageContainer width="narrow">
      <PageHeader title={t('identity.title')} description={t('success.description')} />
      <IdentitySuccess country={user?.country || DEFAULT_BILLING_COUNTRY} />
    </PageContainer>
  );
}
