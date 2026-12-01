import { PROFILE_TRANSLATABLE_FIELDS } from '@/lib/i18n/content';
import { z } from 'zod';

import {
  contentLocaleSchema,
  contentTranslationsSchema,
  languagesSchema,
} from './content-translations';

const MAX_FILE_SIZE = 4.5 * 1024 * 1024; // 4.5MB in bytes

/** Same limits as the original fields (and their form inputs). */
export const PROFILE_FIELD_MAX_LENGTHS = { shortBio: 160, longBio: 2000 } as const;

/** Headline and bios in the other languages the expert offers. */
export const profileTranslationsSchema = contentTranslationsSchema(
  PROFILE_TRANSLATABLE_FIELDS,
  PROFILE_FIELD_MAX_LENGTHS,
);

const socialLinkSchema = z.object({
  name: z.enum(['instagram', 'twitter', 'linkedin', 'youtube', 'tiktok']),
  url: z.string().refine((val) => {
    if (!val) return true; // Allow empty strings
    if (val.startsWith('http')) {
      try {
        new URL(val);
        return true;
      } catch {
        return false;
      }
    }
    // If not a URL, validate as username
    const username = val.replace(/^@/, '').trim();
    return /^[a-zA-Z0-9._-]*$/.test(username);
  }, 'Invalid URL or username format'),
});

export const profileFormSchema = z.object({
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  profilePicture: z
    .string()
    .refine((val) => !val || val.startsWith('http') || val.startsWith('blob:'), {
      message: 'Profile picture must be a valid URL',
    })
    .refine((val): val is string => !val.startsWith('blob:') || val.length <= MAX_FILE_SIZE, {
      message: 'File size must be less than 4.5MB',
      params: { maxSize: MAX_FILE_SIZE },
    })
    .nullable()
    .optional(),
  headline: z.string().min(2, 'Headline must be at least 2 characters').optional(),
  shortBio: z
    .string()
    .max(PROFILE_FIELD_MAX_LENGTHS.shortBio, 'Short bio must be less than 160 characters')
    .optional(),
  longBio: z
    .string()
    .max(PROFILE_FIELD_MAX_LENGTHS.longBio, 'Long bio must be less than 2000 characters')
    .optional(),
  primaryCategoryId: z.string().uuid('Invalid category ID').min(1, 'Primary category is required'),
  secondaryCategoryId: z.string().uuid('Invalid category ID').optional().or(z.literal('')),
  socialLinks: z.array(socialLinkSchema),
  /** Languages the expert offers; omitted = unchanged. */
  languages: languagesSchema.optional(),
  /** The language headline, bios and services are written in; omitted = unchanged. */
  contentLocale: contentLocaleSchema.optional(),
  /** Omitted = unchanged (see normalizeTranslations for what's stored). */
  translations: profileTranslationsSchema.optional(),
  isVerified: z.boolean().default(false),
  isTopExpert: z.boolean().default(false),
});

export const profileActionSchema = profileFormSchema.extend({
  clerkUserId: z.string().min(1, 'Required'),
});
