import { getProfileAccessData, ProfileAccessControl } from '@/components/auth/ProfileAccessControl';
import { EventBookingList } from '@/components/features/booking/EventBookingList';
import { SessionLanguages } from '@/components/features/booking/SessionLanguages';
import { ProfileColumnSkeleton } from '@/components/features/profile/ProfilePageLoadingSkeleton';
import { ShareButton } from '@/components/features/share/ShareButton';
import { db } from '@/drizzle/db';
import {
  CATEGORY_TRANSLATABLE_FIELDS,
  localizeContent,
  PROFILE_TRANSLATABLE_FIELDS,
} from '@/lib/i18n/content';
import {
  CATEGORY_CONTENT_OPTIONS,
  contentLang,
  type ContentOptions,
  expertContentOptions,
  expertLanguages,
} from '@/lib/i18n/public-content';
import type { Locale } from '@/lib/i18n/routing';
import { getExpertCardData } from '@/lib/og/data';
import { expertCardPath } from '@/lib/og/urls';
import { generateUserProfileMetadata } from '@/lib/seo/metadata-utils';
import { auth } from '@clerk/nextjs/server';
import { Instagram, Linkedin, Music, Twitter, Youtube } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Image from 'next/image';
import { notFound, unstable_rethrow } from 'next/navigation';
import React from 'react';
import ReactMarkdown from 'react-markdown';

const SOCIAL_ICONS = {
  instagram: Instagram,
  twitter: Twitter,
  linkedin: Linkedin,
  youtube: Youtube,
  tiktok: Music, // Using Music icon for TikTok since there's no TikTok icon in Lucide
} as const;

type Category = { name: string; description?: string | null; translations?: unknown };

/** A category (primary or secondary) in the visitor's language. */
function localizeCategory(category: unknown, locale: string) {
  if (!category) return null;
  const row = category as Category;
  return {
    name: localizeContent(row, CATEGORY_TRANSLATABLE_FIELDS, locale, CATEGORY_CONTENT_OPTIONS).name,
    lang: contentLang(row.translations, 'name', locale, CATEGORY_CONTENT_OPTIONS),
  };
}

// ProfileSkeleton moved to reusable component: ProfileColumnSkeleton
// Import from @/components/molecules/ProfilePageLoadingSkeleton

// Updated PageProps type with proper next params - params as Promise
interface PageProps {
  params: Promise<{
    username: string;
    locale: string;
  }>;
}

// Generate dynamic metadata for user profiles with OG images
export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const params = await props.params;
  const { username, locale } = params;

  try {
    // Use the centralized utility to get profile data
    const data = await getProfileAccessData(username);

    // Throw notFound() here rather than only in the page body: the page is wrapped
    // in loading.tsx's Suspense boundary, so a notFound() thrown during streaming
    // ships a 200 "soft 404". Metadata resolves before streaming for crawlers,
    // which makes unknown paths (e.g. /help, /contact) return a real 404.
    if (!data) {
      notFound();
    }

    const { user } = data;

    // Get full profile data with relations for metadata
    const fullProfile = await db.query.ProfileTable.findFirst({
      where: ({ clerkUserId }, { eq }) => eq(clerkUserId, user.id),
      with: {
        primaryCategory: true,
        secondaryCategory: true,
      },
    });

    const t = await getTranslations({ locale, namespace: 'seo' });

    // Check if profile is published - if not, return generic metadata
    if (!fullProfile?.published) {
      // Get current authenticated user to check if they're the profile owner
      const { userId: currentUserId } = await auth();

      // If profile is not published and user is not the owner, return generic metadata
      if (!currentUserId || currentUserId !== user.id) {
        return {
          title: t('profile.unavailableTitle'),
          description: t('profile.unavailableDescription'),
        };
      }
    }

    // The expert's text in the visitor's language (see lib/i18n/content.ts)
    const profile = fullProfile
      ? localizeContent(
          fullProfile,
          PROFILE_TRANSLATABLE_FIELDS,
          locale,
          expertContentOptions(fullProfile),
        )
      : undefined;

    const bio = profile?.shortBio || profile?.longBio || undefined;
    // The share card's content version busts social networks' image caches.
    const card = await getExpertCardData(username, locale as Locale);

    return await generateUserProfileMetadata({
      locale: locale as Locale,
      username,
      firstName: profile?.firstName ?? user.firstName ?? username,
      lastName: profile?.lastName ?? user.lastName ?? '',
      bio,
      ogImage: { path: expertCardPath(username, { locale, version: card?.version }) },
    });
  } catch (error) {
    unstable_rethrow(error);
    console.error('Error generating metadata for user profile:', error);

    // Fallback metadata
    const t = await getTranslations({ locale, namespace: 'seo' });
    return {
      title: t('profile.fallbackTitle', { username }),
      description: t('profile.fallbackDescription'),
    };
  }
}

export default async function UserLayout(props: PageProps) {
  const params = await props.params;
  const { username, locale } = params;

  return (
    <ProfileAccessControl username={username} context="UserLayout">
      <UserLayoutContent username={username} locale={locale} />
    </ProfileAccessControl>
  );
}

// Separate component for the actual content
async function UserLayoutContent({ username, locale }: { username: string; locale: string }) {
  console.log(`[UserLayoutContent] Loading page for username: ${username}, locale: ${locale}`);

  // Get user data - we know it exists because ProfileAccessControl validated it
  const data = await getProfileAccessData(username);
  if (!data) {
    return notFound(); // This shouldn't happen due to ProfileAccessControl
  }

  const { user } = data;
  console.log(`[UserLayoutContent] Found user: ${user.id} for username: ${username}`);

  return (
    <div className="container max-w-7xl pb-10 pt-32">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[400px_1fr]">
        {/* Left Column - Profile Info with Suspense */}
        <React.Suspense fallback={<ProfileColumnSkeleton />}>
          <ProfileInfo
            username={username}
            locale={locale}
            clerkUserId={user.id}
            clerkUserImageUrl={user.imageUrl}
            clerkUserFullName={user.fullName}
          />
        </React.Suspense>

        {/* Right Column - Content */}
        <div className="space-y-6">
          <EventBookingList
            userId={user.id}
            username={username}
            contentOptions={expertContentOptions(data.profile)}
          />
        </div>
      </div>
    </div>
  );
}

// Separate component for profile info
interface ProfileInfoProps {
  username: string; // Keep username for potential future use or logging
  locale: string;
  clerkUserId: string;
  clerkUserImageUrl: string;
  clerkUserFullName: string | null;
}

async function ProfileInfo({
  username: _username, // Renamed to avoid confusion if used directly
  locale,
  clerkUserId,
  clerkUserImageUrl,
  clerkUserFullName, // Ensure this is used or remove if not needed
}: ProfileInfoProps) {
  try {
    console.log(`[ProfileInfo] Loading profile for clerkUserId: ${clerkUserId}`);

    // User data is now passed from UserLayout, no need to fetch Clerk user here.
    // The 'user' object previously fetched here is replaced by passed props.

    const [storedProfile, t, tShare] = await Promise.all([
      db.query.ProfileTable.findFirst({
        where: ({ clerkUserId: profileClerkUserId }, { eq }) => eq(profileClerkUserId, clerkUserId),
        with: {
          primaryCategory: true,
          secondaryCategory: true,
        },
      }),
      getTranslations({ locale, namespace: 'experts' }),
      getTranslations({ locale, namespace: 'Share' }),
    ]);

    console.log(
      `[ProfileInfo] Profile found: ${storedProfile ? 'yes' : 'no'} for clerkUserId: ${clerkUserId}`,
    );

    // Headline and bios in the visitor's language, falling back per field.
    const contentOptions: ContentOptions = expertContentOptions(storedProfile);
    const profile = storedProfile
      ? localizeContent(storedProfile, PROFILE_TRANSLATABLE_FIELDS, locale, contentOptions)
      : undefined;
    const langOf = (field: (typeof PROFILE_TRANSLATABLE_FIELDS)[number]) =>
      contentLang(storedProfile?.translations, field, locale, contentOptions);
    const primaryCategory = localizeCategory(profile?.primaryCategory, locale);
    const secondaryCategory = localizeCategory(profile?.secondaryCategory, locale);

    return (
      <div className="space-y-6">
        <div className="relative aspect-[18/21] w-full overflow-hidden rounded-lg">
          <Image
            src={profile?.profilePicture || clerkUserImageUrl}
            alt={clerkUserFullName || t('profilePictureAlt')}
            fill
            className="object-cover"
            priority
            sizes="(max-width: 768px) 100vw, 50vw"
          />
          {storedProfile?.published && (
            <ShareButton
              title={tShare('profileTitle', {
                name: `${storedProfile.firstName} ${storedProfile.lastName}`.trim(),
              })}
              text={profile?.headline ?? undefined}
              className="absolute right-3 top-3"
            />
          )}
          {/* Top Expert Badge */}
          {profile?.isTopExpert && (
            <div className="absolute bottom-4 left-3">
              <span className="rounded-sm bg-white px-3 py-2 text-base font-medium text-eleva-neutral-900">
                <span>{t('topExpert')}</span>
              </span>
            </div>
          )}
        </div>
        <div className="space-y-12">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-medium">
              {profile ? `${profile.firstName} ${profile.lastName}` : clerkUserFullName}
              {profile?.isVerified && (
                <Image
                  src="/img/expert-verified-icon.svg"
                  alt=""
                  className="h-5 w-5"
                  aria-hidden="true"
                  width={32}
                  height={32}
                />
              )}
            </h1>
            {profile?.headline && (
              <p
                className="text-sm font-medium text-eleva-neutral-900/60"
                lang={langOf('headline')}
              >
                {profile.headline}
              </p>
            )}
            {/* Categories */}
            {(primaryCategory || secondaryCategory) && (
              <div className="mt-2 flex flex-wrap gap-2">
                {[primaryCategory, secondaryCategory].map(
                  (category, index) =>
                    category && (
                      <span
                        key={index}
                        lang={category.lang}
                        className="rounded-full bg-eleva-neutral-100 px-3 py-1 text-sm font-medium text-eleva-neutral-900"
                      >
                        {category.name}
                      </span>
                    ),
                )}
              </div>
            )}
            {/* Languages the expert offers sessions in */}
            {storedProfile && (
              <SessionLanguages
                languages={expertLanguages(storedProfile)}
                locale={locale}
                className="mt-4"
              />
            )}
          </div>
          <div className="space-y-4">
            <h2 className="flex w-full items-center justify-between text-xl font-medium text-eleva-neutral-900">
              {t('aboutMe')}
              {profile?.socialLinks && profile.socialLinks.length > 0 && (
                <div className="flex gap-3">
                  {profile.socialLinks.map((link) => {
                    if (!link.url) return null;
                    const Icon = SOCIAL_ICONS[link.name as keyof typeof SOCIAL_ICONS];
                    return (
                      <a
                        key={link.name}
                        href={link.url}
                        target="_blank"
                        rel="noopener nofollow noreferrer"
                        className="text-muted-foreground hover:text-foreground"
                      >
                        {Icon && (
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-eleva-neutral-200 p-1">
                            <Icon className="h-5 w-5 text-eleva-neutral-900" />
                          </span>
                        )}
                        <span className="sr-only">{link.name}</span>
                      </a>
                    );
                  })}
                </div>
              )}
            </h2>
            {profile?.longBio && (
              <div
                className="prose-eleva-neutral-900 prose-font-light prose prose-base"
                lang={langOf('longBio')}
              >
                <ReactMarkdown>{profile.longBio}</ReactMarkdown>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  } catch (error) {
    console.error(`[ProfileInfo] Error loading profile for clerkUserId: ${clerkUserId}:`, error);
    // Re-throw the error to let the parent component handle it
    throw error;
  }
}
