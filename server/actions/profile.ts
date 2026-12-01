import { db } from '@/drizzle/db';
import { ProfileTable } from '@/drizzle/schema';
import { HOME_EXPERTS_CACHE_TAG } from '@/lib/constants/cache-tags';
import {
  type ContentLocale,
  isContentLocale,
  PROFILE_TRANSLATABLE_FIELDS,
} from '@/lib/i18n/content';
import { isOwnBlobUrl } from '@/lib/utils/blob-ownership';
import { DEFAULT_CONTENT_LANGUAGES, normalizeTranslations } from '@/schema/content-translations';
import { profileFormSchema } from '@/schema/profile';
import { markStepComplete } from '@/server/actions/expert-setup';
import { del } from '@vercel/blob';
import { eq } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import type { z } from 'zod';

/**
 * Type definition for the profile form values, derived from the Zod schema
 */
type ProfileFormValues = z.infer<typeof profileFormSchema>;

/**
 * What an expert may change on their own profile. The Verified and Top Expert
 * badges are granted by Eleva, so they are never read from the request (a
 * request could otherwise award them, and the form's defaults reset them).
 */
const expertProfileUpdateSchema = profileFormSchema.omit({ isVerified: true, isTopExpert: true });

/**
 * Updates an expert's profile information, including profile picture and social media links.
 *
 * This function performs several operations:
 * 1. Retrieves the existing profile to handle profile picture updates
 * 2. Manages blob storage for profile pictures (deleting old ones if necessary)
 * 3. Normalizes social media links to full URLs
 * 4. Validates and saves the updated profile data
 *
 * @param userId - The Clerk user ID of the expert
 * @param data - The profile data to be updated, including:
 *   - firstName: Expert's first name
 *   - lastName: Expert's last name
 *   - headline: Professional headline
 *   - shortBio: Brief biography
 *   - profilePicture: URL of the profile picture
 *   - socialLinks: Array of social media links
 * @returns Object indicating success or failure of the operation
 *
 * @example
 * const result = await updateProfile("user_123", {
 *   firstName: "John",
 *   lastName: "Doe",
 *   headline: "Expert Consultant",
 *   shortBio: "15+ years of experience in consulting",
 *   profilePicture: "https://example.com/picture.jpg",
 *   socialLinks: [
 *     { name: "twitter", url: "@johndoe" },
 *     { name: "linkedin", url: "johndoe" }
 *   ]
 * });
 *
 * if (result.error) {
 *   console.error("Profile update failed:", result.error);
 * }
 */
export async function updateProfile(userId: string, data: ProfileFormValues) {
  try {
    // Existing profile: to keep or replace its picture
    const existingProfile = await db.query.ProfileTable.findFirst({
      where: (profile, { eq }) => eq(profile.clerkUserId, userId),
    });

    // Transform and validate social media links
    const transformedData = {
      ...data,
      // No second category: the form sends null (its "None" option)
      secondaryCategoryId:
        data.secondaryCategoryId && data.secondaryCategoryId !== 'none'
          ? data.secondaryCategoryId
          : '',
      socialLinks: data.socialLinks.map((link) => {
        // Handle empty or undefined URLs
        if (!link.url?.trim()) {
          return { name: link.name, url: '' };
        }

        // Validate and return full URLs if provided
        if (link.url.startsWith('http')) {
          try {
            new URL(link.url); // Validate URL format
            return { name: link.name, url: link.url };
          } catch {
            return { name: link.name, url: '' };
          }
        }

        // Process username-based social media links
        const username = link.url.replace(/^@/, '').trim();
        if (!username || !/^[a-zA-Z0-9._-]+$/.test(username)) {
          return { name: link.name, url: '' };
        }

        // Convert usernames to full URLs based on platform
        switch (link.name) {
          case 'instagram':
            return {
              name: link.name,
              url: `https://instagram.com/${username}`,
            };
          case 'twitter':
            return { name: link.name, url: `https://x.com/${username}` };
          case 'linkedin':
            return {
              name: link.name,
              url: `https://linkedin.com/in/${username}`,
            };
          case 'youtube':
            return { name: link.name, url: `https://youtube.com/@${username}` };
          case 'tiktok':
            return { name: link.name, url: `https://tiktok.com/@${username}` };
          default:
            return link;
        }
      }),
      // Preserve existing profile picture if none provided
      profilePicture: data.profilePicture || existingProfile?.profilePicture || null,
    };

    // Validate transformed data against schema
    const parsedData = await expertProfileUpdateSchema.parseAsync(transformedData);
    // An empty second category is saved as null (it's a uuid column), which
    // also clears a previously chosen one.
    const validatedData = {
      ...parsedData,
      secondaryCategoryId: parsedData.secondaryCategoryId || null,
      // Omitted (an older form) = keep what's stored. Changed text is marked
      // 'edited'; the status is never shown to clients.
      translations:
        parsedData.translations === undefined
          ? undefined
          : normalizeTranslations(
              parsedData.translations,
              PROFILE_TRANSLATABLE_FIELDS,
              existingProfile?.translations,
            ),
    };

    // Upsert the profile data
    await db
      .insert(ProfileTable)
      .values({
        ...validatedData,
        clerkUserId: userId,
        socialLinks: validatedData.socialLinks as Array<{
          name: 'tiktok' | 'twitter' | 'linkedin' | 'instagram' | 'youtube';
          url: string;
        }>,
      })
      .onConflictDoUpdate({
        target: ProfileTable.clerkUserId,
        set: {
          ...validatedData,
          socialLinks: validatedData.socialLinks as Array<{
            name: 'tiktok' | 'twitter' | 'linkedin' | 'instagram' | 'youtube';
            url: string;
          }>,
        },
      });

    // Only now that the new picture is saved, delete the replaced one. Only
    // this user's own uploads: the old URL could have been set to someone
    // else's file. (An empty picture in the form keeps the old one, above.)
    const oldPicture = existingProfile?.profilePicture;
    if (
      oldPicture &&
      oldPicture !== validatedData.profilePicture &&
      isOwnBlobUrl(oldPicture, userId)
    ) {
      try {
        await del(oldPicture);
      } catch (error) {
        console.error('Failed to delete old profile picture:', error);
      }
    }

    // Check if required profile fields are filled out and mark step as complete
    if (validatedData.firstName && validatedData.lastName && validatedData.shortBio) {
      try {
        await markStepComplete('profile');
      } catch (error) {
        console.error('Failed to mark profile step as complete:', error);
      }
    }

    // Name, photo, headline and bio appear in the home page experts carousel
    revalidateTag(HOME_EXPERTS_CACHE_TAG, { expire: 0 });

    return { success: true };
  } catch (error) {
    console.error('Profile update error:', error);
    return { error: 'Failed to update profile' };
  }
}

export type ContentLanguages = {
  /** The language the expert writes their profile and services in. */
  contentLocale: ContentLocale;
  /** The languages they offer (sessions, and their profile shown in). */
  languages: ContentLocale[];
};

/**
 * The expert's content languages, for the forms that edit translations
 * (services, packs). Defaults (English, offering English + Portuguese) before
 * the profile is first saved.
 */
export async function getContentLanguages(userId: string): Promise<ContentLanguages> {
  const [profile] = await db
    .select({ contentLocale: ProfileTable.contentLocale, languages: ProfileTable.languages })
    .from(ProfileTable)
    .where(eq(ProfileTable.clerkUserId, userId))
    .limit(1);

  if (!profile) return { ...DEFAULT_CONTENT_LANGUAGES };
  const languages = (profile.languages ?? []).filter(isContentLocale);
  return {
    contentLocale: isContentLocale(profile.contentLocale)
      ? profile.contentLocale
      : DEFAULT_CONTENT_LANGUAGES.contentLocale,
    languages: languages.length > 0 ? languages : [...DEFAULT_CONTENT_LANGUAGES.languages],
  };
}
