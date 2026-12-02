import { z } from 'zod';

/**
 * The details Eleva needs to invoice an expert for the service fee: who the
 * invoice is made out to (a person or their company), the tax number, the
 * address and the mailbox that receives invoices. Shared by the form and the
 * server action, so both apply the same rules.
 */

/** EU member states first, then the other countries experts work from. */
export const BILLING_COUNTRIES = [
  'PT',
  'ES',
  'FR',
  'DE',
  'IT',
  'NL',
  'BE',
  'LU',
  'IE',
  'AT',
  'DK',
  'SE',
  'FI',
  'PL',
  'CZ',
  'SK',
  'HU',
  'RO',
  'BG',
  'HR',
  'SI',
  'EE',
  'LV',
  'LT',
  'GR',
  'CY',
  'MT',
  'GB',
  'CH',
  'NO',
  'BR',
  'US',
] as const;

export type BillingCountry = (typeof BILLING_COUNTRIES)[number];

export function isBillingCountry(value: string): value is BillingCountry {
  return (BILLING_COUNTRIES as readonly string[]).includes(value);
}

/** Tax number as stored: no spaces, dots or dashes, upper case. */
export function normalizeTaxId(value: string): string {
  return value.replace(/[\s.\-]/g, '').toUpperCase();
}

/**
 * A Portuguese NIF: nine digits whose last one is the control digit
 * (modulo 11 over the first eight, weights 9 to 2).
 */
export function isValidPortugueseNif(value: string): boolean {
  const nif = normalizeTaxId(value).replace(/^PT/, '');
  if (!/^\d{9}$/.test(nif) || nif[0] === '0') return false;
  let sum = 0;
  for (let index = 0; index < 8; index++) sum += Number(nif[index]) * (9 - index);
  const remainder = sum % 11;
  const control = remainder < 2 ? 0 : 11 - remainder;
  return control === Number(nif[8]);
}

/**
 * The number Portuguese invoicing software uses for an unnamed private
 * customer ("Consumidor final"). Its control digit is right, but it belongs
 * to nobody.
 */
export const GENERIC_CONSUMER_NIF = '999999990';

/** A tax number that identifies a person or company (never the generic consumer one). */
export function isValidTaxId(value: string, country: string): boolean {
  const taxId = normalizeTaxId(value);
  if (country === 'PT') {
    return isValidPortugueseNif(taxId) && taxId.replace(/^PT/, '') !== GENERIC_CONSUMER_NIF;
  }
  return /^[A-Z0-9]{4,20}$/.test(taxId);
}

export function isValidPostcode(value: string, country: string): boolean {
  const postcode = value.trim();
  if (country === 'PT') return /^\d{4}-\d{3}$/.test(postcode);
  return postcode.length >= 2 && postcode.length <= 12;
}

export type BillingProfileMessages = {
  required: string;
  tooLong: string;
  email: string;
  taxId: string;
  taxIdPt: string;
  postcode: string;
  postcodePt: string;
};

/** Message keys; the form passes translated strings instead. */
const DEFAULT_MESSAGES: BillingProfileMessages = {
  required: 'required',
  tooLong: 'tooLong',
  email: 'email',
  taxId: 'taxId',
  taxIdPt: 'taxIdPt',
  postcode: 'postcode',
  postcodePt: 'postcodePt',
};

export function createBillingProfileSchema(messages: BillingProfileMessages = DEFAULT_MESSAGES) {
  const field = (max: number) =>
    z.string().trim().min(1, messages.required).max(max, messages.tooLong);

  return (
    z
      .object({
        legalName: z.string().trim().min(2, messages.required).max(160, messages.tooLong),
        taxId: field(24).transform(normalizeTaxId),
        addressLine: field(200),
        postcode: field(12),
        city: field(80),
        country: z.enum(BILLING_COUNTRIES, { errorMap: () => ({ message: messages.required }) }),
        invoiceEmail: z.string().trim().toLowerCase().email(messages.email).max(254),
      })
      .superRefine((value, context) => {
        if (!isValidTaxId(value.taxId, value.country)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['taxId'],
            message: value.country === 'PT' ? messages.taxIdPt : messages.taxId,
          });
        }
        if (!isValidPostcode(value.postcode, value.country)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['postcode'],
            message: value.country === 'PT' ? messages.postcodePt : messages.postcode,
          });
        }
      })
      // "PT 515 001 708" is the same number as "515001708", and is stored like it.
      .transform((value) =>
        value.country === 'PT' ? { ...value, taxId: value.taxId.replace(/^PT/, '') } : value,
      )
  );
}

export const billingProfileSchema = createBillingProfileSchema();

/** The form's values (before trimming and normalizing). */
export type BillingProfileInput = z.input<typeof billingProfileSchema>;
export type BillingProfileValues = z.output<typeof billingProfileSchema>;

export const BILLING_PROFILE_STATUSES = ['pending', 'confirmed'] as const;
export type BillingProfileStatus = (typeof BILLING_PROFILE_STATUSES)[number];

/** Where the details first came from. */
export const BILLING_PROFILE_SOURCES = ['expert', 'toconline', 'admin'] as const;
export type BillingProfileSource = (typeof BILLING_PROFILE_SOURCES)[number];

/** True when nothing is missing or malformed, e.g. for details copied from TOConline. */
export function isBillingProfileComplete(profile: BillingProfileInput): boolean {
  return billingProfileSchema.safeParse(profile).success;
}

export const FEE_INVOICE_STATUSES = ['issued', 'voided'] as const;
export type FeeInvoiceStatus = (typeof FEE_INVOICE_STATUSES)[number];
