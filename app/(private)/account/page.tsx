import { AccountForm } from '@/components/features/forms/AccountForm';
import { AppLanguageSection } from '@/components/features/i18n/AppLanguageSection';
import { PageContainer, PageHeader, SettingsStack } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { auth } from '@clerk/nextjs/server';
import { getTranslations } from 'next-intl/server';

export default async function PersonalInformationPage() {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) return redirectToSignIn();

  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.account.personal' });

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      <SettingsStack>
        {/* Client form: Clerk's user object drives the avatar and name updates. */}
        <AccountForm />
        {/* Saved on its own, as soon as it's picked (not with the form). */}
        <AppLanguageSection />
      </SettingsStack>
    </PageContainer>
  );
}
