import {
  ExpertForm,
  type ExpertFormAccount,
  type ExpertFormInitialData,
} from '@/components/features/forms/ExpertForm';
import { ProfilePublishToggle } from '@/components/features/profile/ProfilePublishToggle';
import { PageContainer, PageHeader } from '@/components/shared/page';
import { db } from '@/drizzle/db';
import { CategoryTable, ProfileTable } from '@/drizzle/schema';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';

export default async function ProfilePage() {
  // The booking layout already requires a signed-in expert.
  const { userId } = await auth();
  if (!userId) redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);

  // Read only: the profile row is created by the first save, and the setup
  // step is marked there too, so nothing is written while the page renders.
  const [profile, categories, user, locale] = await Promise.all([
    db.query.ProfileTable.findFirst({
      where: eq(ProfileTable.clerkUserId, userId),
    }),
    db
      .select({
        id: CategoryTable.id,
        name: CategoryTable.name,
        parentId: CategoryTable.parentId,
      })
      .from(CategoryTable),
    getCachedUserById(userId),
    getPrivateLocale(),
  ]);
  const t = await getTranslations({ locale, namespace: 'app.profile' });

  // Defaults for a new profile (and the "use account photo" button).
  const account: ExpertFormAccount = {
    id: userId,
    firstName: user?.firstName ?? '',
    lastName: user?.lastName ?? '',
    imageUrl: user?.imageUrl ?? '',
    username: user?.username ?? '',
  };

  const initialData: ExpertFormInitialData | null = profile
    ? {
        firstName: profile.firstName || '',
        lastName: profile.lastName || '',
        profilePicture: profile.profilePicture || '',
        headline: profile.headline || undefined,
        shortBio: profile.shortBio || undefined,
        longBio: profile.longBio || undefined,
        primaryCategoryId: profile.primaryCategoryId || undefined,
        secondaryCategoryId: profile.secondaryCategoryId || undefined,
        socialLinks: profile.socialLinks || [],
        contentLocale: profile.contentLocale,
        languages: profile.languages,
        translations: profile.translations ?? {},
        isVerified: profile.isVerified || false,
        isTopExpert: profile.isTopExpert || false,
      }
    : null;

  return (
    <PageContainer>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={<ProfilePublishToggle initialPublishedStatus={profile?.published ?? false} />}
      />
      <ExpertForm initialData={initialData} categories={categories} account={account} />
    </PageContainer>
  );
}
