/** Shared values for booking requests ("ask for a time"). Client-safe. */

export const BOOKING_REQUEST_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type BookingRequestDay = (typeof BOOKING_REQUEST_DAYS)[number];

export const BOOKING_REQUEST_TIMES = ['morning', 'afternoon', 'evening'] as const;
export type BookingRequestTime = (typeof BOOKING_REQUEST_TIMES)[number];

/** When clients may ask an expert for a time (expert setting, off by default). */
export const BOOKING_REQUEST_MODES = ['off', 'when_full', 'always'] as const;
export type BookingRequestMode = (typeof BOOKING_REQUEST_MODES)[number];

/** Email language for an expert, from their country (as the reminder emails do). */
export function expertEmailLocale(country: string | null | undefined): string {
  switch (country?.toUpperCase()) {
    case 'PT':
      return 'pt';
    case 'BR':
      return 'br';
    case 'ES':
      return 'es';
    default:
      return 'en';
  }
}
