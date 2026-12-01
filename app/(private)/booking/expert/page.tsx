import { ExpertForm } from '@/components/features/forms/ExpertForm';
import { ProfilePublishToggle } from '@/components/features/profile/ProfilePublishToggle';
import { db } from '@/drizzle/db';
import { ProfileTable } from '@/drizzle/schema';
import type { profileFormSchema } from '@/schema/profile';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import type { z } from 'zod';

type ExpertFormValues = z.infer<typeof profileFormSchema> & {
  isVerified?: boolean;
  isTopExpert?: boolean;
  profilePicture: string;
  username?: string;
};

export default async function ProfilePage() {
  // The booking layout already requires a signed-in expert.
  const { userId } = await auth();
  if (!userId) redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);

  // Read only: the profile row is created by the first save, and the setup
  // step is marked there too, so nothing is written while the page renders.
  const profile = await db.query.ProfileTable.findFirst({
    where: eq(ProfileTable.clerkUserId, userId),
  });

  if (!profile) {
    const emptyProfile = {
      clerkUserId: userId,
      socialLinks: [],
      headline: undefined,
      profilePicture: '',
      shortBio: undefined,
      longBio: undefined,
      firstName: '',
      lastName: '',
      isVerified: false,
      isTopExpert: false,
      primaryCategoryId: undefined,
      secondaryCategoryId: undefined,
    };

    return (
      <div className="container max-w-4xl py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold">My Profile</h1>
          <p className="text-muted-foreground">Manage your public profile information</p>
        </div>
        <div className="mb-8 rounded-lg border bg-card p-6 shadow-sm">
          <ProfilePublishToggle initialPublishedStatus={false} />
        </div>
        <ExpertForm initialData={emptyProfile as unknown as ExpertFormValues} />
      </div>
    );
  }

  // Transform existing profile data
  const transformedProfile = {
    ...profile,
    socialLinks: profile.socialLinks || [],
    headline: profile.headline || undefined,
    profilePicture: profile.profilePicture || '',
    shortBio: profile.shortBio || undefined,
    longBio: profile.longBio || undefined,
    firstName: profile.firstName || '',
    lastName: profile.lastName || '',
    isVerified: profile.isVerified || false,
    isTopExpert: profile.isTopExpert || false,
    primaryCategoryId: profile.primaryCategoryId || undefined,
    secondaryCategoryId: profile.secondaryCategoryId || undefined,
  };

  // Default to unpublished if no profile exists yet
  const isPublished = profile?.published ?? false;

  return (
    <div className="container py-6">
      <div className="mb-6 flex flex-col justify-between gap-4 md:flex-row">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Expert Profile</h1>
          <p className="text-muted-foreground">Manage your public expert profile information</p>
        </div>
        <ProfilePublishToggle initialPublishedStatus={isPublished} />
      </div>
      <div className="space-y-4">
        <ExpertForm initialData={transformedProfile as ExpertFormValues} />
      </div>
    </div>
  );
}
