import { ADMIN_SUBSCRIBER_ID, sendWorkflowEmail } from './send';

/**
 * Notification triggers. These used to go through Novu Cloud; they now run the
 * workflow locally and send the email with Resend (see ./send.ts). The
 * function names and options are kept so callers didn't have to change.
 */

/** A recipient: an email, or an id we can resolve to one (see resolveRecipientEmail). */
export type SubscriberPayloadDto = {
  subscriberId: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  avatar?: string;
  locale?: string;
  data?: Record<string, unknown>;
};

export interface TriggerWorkflowOptions {
  workflowId: string;
  to: {
    subscriberId: string;
    email?: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    avatar?: string;
    data?: Record<string, string | number | boolean>;
  };
  payload?: Record<string, unknown>;
  overrides?: {
    email?: {
      from?: string;
      subject?: string;
    };
    sms?: Record<string, unknown>;
    push?: Record<string, unknown>;
  };
  actor?: {
    subscriberId: string;
    data?: Record<string, string | number | boolean>;
  };
  /**
   * Idempotency key: the same id for the same workflow is sent at most once
   * within 24 hours (webhook retries, overlapping cron runs).
   */
  transactionId?: string;
}

/** The admin alert recipient id (ADMIN_ALERT_EMAIL / SUPPORT_EMAIL). */
export { ADMIN_SUBSCRIBER_ID };

/**
 * Sends a workflow email. Returns `{ success, error }`.
 */
export async function triggerNovuWorkflow(
  workflowId: string,
  subscriber: SubscriberPayloadDto,
  payload: object,
  transactionId?: string,
) {
  const result = await sendWorkflowEmail({
    workflowId,
    to: subscriber,
    payload: payload as Record<string, unknown>,
    idempotencyKey: transactionId,
  });
  return result.ok ? { success: true } : { success: false, error: result.error };
}

/**
 * Sends a workflow email. Returns the result, or null when it wasn't sent
 * (the reason is logged and reported to Sentry).
 */
export async function triggerWorkflow(options: TriggerWorkflowOptions) {
  const result = await sendWorkflowEmail({
    workflowId: options.workflowId,
    to: options.to,
    payload: options.payload,
    idempotencyKey: options.transactionId,
    subjectOverride: options.overrides?.email?.subject,
  });
  return result.ok ? result : null;
}

/** Email delivery configuration, for health checks and diagnostics. */
export function getEmailStatus() {
  const hasApiKey = Boolean(process.env.RESEND_API_KEY);
  const hasFromAddress = Boolean(process.env.RESEND_EMAIL_BOOKINGS_FROM);
  const hasAdminAddress = Boolean(process.env.ADMIN_ALERT_EMAIL || process.env.SUPPORT_EMAIL);
  return {
    provider: 'resend' as const,
    initialized: hasApiKey && hasFromAddress,
    config: { hasApiKey, hasFromAddress, hasAdminAddress },
  };
}

interface ClerkUser {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email_addresses?: Array<{ email_address: string }>;
  email?: string;
  phone_numbers?: Array<{ phone_number: string }>;
  image_url?: string;
  username?: string | null;
  public_metadata?: Record<string, unknown>;
  unsafe_metadata?: Record<string, unknown>;
}

/**
 * Build subscriber data from Clerk user data
 * @param user - Clerk user object from webhook
 * @returns Formatted recipient data
 *
 * @example
 * ```typescript
 * const subscriber = buildNovuSubscriberFromClerk({
 *   id: 'user_abc123',
 *   first_name: 'Jane',
 *   last_name: 'Doe',
 *   email_addresses: [{ email_address: 'jane@example.com' }],
 * });
 * // Returns: { subscriberId: 'user_abc123', firstName: 'Jane', ... }
 * ```
 */
export function buildNovuSubscriberFromClerk(user: ClerkUser): SubscriberPayloadDto {
  return {
    subscriberId: user.id,
    firstName: user.first_name ?? undefined,
    lastName: user.last_name ?? undefined,
    email: user.email_addresses?.[0]?.email_address || user.email || undefined,
    phone: user.phone_numbers?.[0]?.phone_number || undefined,
    locale: 'en_US', // Can be enhanced with user preferences
    avatar: user.image_url || undefined,
    data: {
      clerkUserId: user.id,
      username: user.username ?? '',
      hasPublicMetadata: Boolean(user.public_metadata),
      hasUnsafeMetadata: Boolean(user.unsafe_metadata),
    },
  };
}

/**
 * Mapping of Clerk events to Novu workflow IDs
 * Updated to use standardized workflow IDs from config/novu-workflows.ts
 */
export const CLERK_EVENT_TO_WORKFLOW_MAPPINGS = {
  // User lifecycle events
  // CRITICAL: Only trigger welcome workflow on user creation, NOT on updates
  // user.updated events happen frequently (profile changes, metadata updates, etc.)
  // and should NOT re-trigger welcome emails
  'user.created': 'user-lifecycle', // Uses eventType: 'welcome'
  // ❌ REMOVED: 'user.updated': 'user-lifecycle' - was causing duplicate welcome emails!
  // 'user.deleted': 'user-lifecycle', // Commented out - no need to notify on deletion

  // Session events
  'session.created': 'security-auth', // Uses eventType: 'recent-login'
  // Note: session.removed and session.ended are filtered out to avoid notification spam

  // Email events (if you want to track these)
  'email.created': {
    magic_link_sign_in: 'security-auth', // Uses eventType: 'magic-link-login'
    magic_link_sign_up: 'user-lifecycle', // Uses eventType: 'magic-link-registration'
    reset_password_code: 'security-auth', // Uses eventType: 'password-reset'
    verification_code: 'security-auth', // Uses eventType: 'email-verification'
  },
} as const;

export interface ClerkEventData {
  slug?: string;
  id?: string;
  [key: string]: unknown;
}

/**
 * Get workflow ID from Clerk event type
 * @param eventType - Clerk webhook event type
 * @param eventData - Event data for email events with slugs
 * @returns Workflow ID or undefined if not mapped
 *
 * @example
 * ```typescript
 * const workflowId = getWorkflowFromClerkEvent('user.created');
 * // Returns: 'user-lifecycle'
 *
 * const emailWorkflow = getWorkflowFromClerkEvent('email.created', { slug: 'magic_link_sign_in' });
 * // Returns: 'security-auth'
 * ```
 */
export function getWorkflowFromClerkEvent(
  eventType: string,
  eventData?: ClerkEventData,
): string | undefined {
  const mapping =
    CLERK_EVENT_TO_WORKFLOW_MAPPINGS[eventType as keyof typeof CLERK_EVENT_TO_WORKFLOW_MAPPINGS];

  if (!mapping) return undefined;

  // Handle email events with slugs
  if (eventType === 'email.created' && eventData?.slug && typeof mapping === 'object') {
    return mapping[eventData.slug as keyof typeof mapping];
  }

  return typeof mapping === 'string' ? mapping : undefined;
}
