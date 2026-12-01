import { PACK_TRANSLATABLE_FIELDS } from '@/lib/i18n/content';
import { z } from 'zod';

import { contentTranslationsSchema } from './content-translations';

/**
 * Validation messages are keys under `app.packs.validation` (messages/app/packs),
 * translated where they're shown (PackForm). The server action only reports
 * "invalid data", so the keys never reach users untranslated.
 */
export const PACK_VALIDATION_KEYS = [
  'eventRequired',
  'nameRequired',
  'nameTooLong',
  'descriptionTooLong',
  'sessionsInvalid',
  'sessionsMin',
  'sessionsMax',
  'priceRequired',
  'expirationInvalid',
  'expirationMin',
  'expirationMax',
] as const;

export type PackValidationKey = (typeof PACK_VALIDATION_KEYS)[number];

export function isPackValidationKey(value: unknown): value is PackValidationKey {
  return PACK_VALIDATION_KEYS.includes(value as PackValidationKey);
}

/** Same limits as the original name and description. */
export const PACK_FIELD_MAX_LENGTHS = { name: 100, description: 500 } as const;

/** Name and description in the other languages the expert offers. */
export const packTranslationsSchema = contentTranslationsSchema(
  PACK_TRANSLATABLE_FIELDS,
  PACK_FIELD_MAX_LENGTHS,
);

export const packFormSchema = z.object({
  eventId: z.string().uuid('eventRequired' satisfies PackValidationKey),
  name: z
    .string()
    .min(1, 'nameRequired' satisfies PackValidationKey)
    .max(PACK_FIELD_MAX_LENGTHS.name, 'nameTooLong' satisfies PackValidationKey),
  description: z
    .string()
    .max(PACK_FIELD_MAX_LENGTHS.description, 'descriptionTooLong' satisfies PackValidationKey)
    .optional(),
  sessionsCount: z.coerce
    .number({ invalid_type_error: 'sessionsInvalid' satisfies PackValidationKey })
    .int('sessionsInvalid' satisfies PackValidationKey)
    .min(2, 'sessionsMin' satisfies PackValidationKey)
    .max(50, 'sessionsMax' satisfies PackValidationKey),
  // Price in cents (the form converts the euro amount the expert types).
  price: z
    .number({ invalid_type_error: 'priceRequired' satisfies PackValidationKey })
    .min(1, 'priceRequired' satisfies PackValidationKey),
  currency: z.literal('eur'),
  isActive: z.boolean().default(true),
  expirationDays: z.coerce
    .number({ invalid_type_error: 'expirationInvalid' satisfies PackValidationKey })
    .int('expirationInvalid' satisfies PackValidationKey)
    .min(30, 'expirationMin' satisfies PackValidationKey)
    .max(365, 'expirationMax' satisfies PackValidationKey)
    .default(180),
  stripeProductId: z.string().optional(),
  stripePriceId: z.string().optional(),
  /** Omitted = unchanged (see normalizeTranslations for what's stored). */
  translations: packTranslationsSchema.optional(),
});
