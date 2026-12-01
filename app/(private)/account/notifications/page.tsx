import { SecurityPreferencesForm } from '@/components/features/profile/SecurityPreferencesForm';
import { PageContainer, PageHeader } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getUserSecurityPreferences } from '@/lib/integrations/clerk/security-utils';
import { auth } from '@clerk/nextjs/server';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

// auth() makes this route dynamic anyway; kept explicit.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.account.notifications' });
  return { title: t('metaTitle'), description: t('description') };
}

/** Security alert preferences, stored in the Clerk user's public metadata. */
export default async function NotificationsPage() {
  const { userId, redirectToSignIn } = await auth();
  if (userId == null) return redirectToSignIn();

  const locale = await getPrivateLocale();
  const [t, preferences] = await Promise.all([
    getTranslations({ locale, namespace: 'app.account.notifications' }),
    // Read straight from Clerk (not the Redis user cache): the form saves
    // through /api/user/security-preferences, which doesn't clear that cache.
    getUserSecurityPreferences(userId),
  ]);

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      <SecurityPreferencesForm initialPreferences={preferences} />
    </PageContainer>
  );
}
