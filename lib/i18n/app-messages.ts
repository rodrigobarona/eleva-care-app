/**
 * Areas of the private (expert) app with their own message files:
 * messages/app/<area>/<en|es|pt|br>.json, exposed as `app.<area>`.
 * `billing` covers the billing and identity pages.
 */
export const APP_MESSAGE_AREAS = [
  'common',
  'nav',
  'dashboard',
  'bookings',
  'clients',
  'events',
  'packs',
  'schedule',
  'profile',
  'account',
  'billing',
  'setup',
  'admin',
  'share',
] as const;
