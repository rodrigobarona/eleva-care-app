/** Expert setup steps. Client-safe: the sidebar shows progress from these. */

export type ExpertSetupStep =
  | 'profile'
  | 'availability'
  | 'events'
  | 'identity'
  | 'payment'
  | 'google_account';

/** Every setup step, in the order the setup page shows them. */
export const EXPERT_SETUP_STEPS: readonly ExpertSetupStep[] = [
  'profile',
  'availability',
  'events',
  'google_account',
  'identity',
  'payment',
];

/** Steps marked done in the user's Clerk metadata (`unsafeMetadata.expertSetup`). */
export function countCompletedSetupSteps(expertSetup: unknown): number {
  if (!expertSetup || typeof expertSetup !== 'object') return 0;
  const status = expertSetup as Record<string, unknown>;
  return EXPERT_SETUP_STEPS.filter((step) => status[step] === true).length;
}

/** Where each step is done. */
export const SETUP_STEP_HREFS: Record<ExpertSetupStep, string> = {
  profile: '/booking/expert',
  availability: '/booking/schedule',
  events: '/booking/events',
  google_account: '/account/security',
  identity: '/account/identity',
  payment: '/account/billing',
};
