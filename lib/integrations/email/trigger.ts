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

interface StripeCustomer {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  preferred_locales?: string[] | null;
  metadata?: Record<string, string>;
}

/**
 * Build subscriber data from Stripe customer data
 * @param customer - Stripe customer object
 * @returns Formatted recipient data
 *
 * @example
 * ```typescript
 * const subscriber = buildNovuSubscriberFromStripe({
 *   id: 'cus_xyz789',
 *   name: 'John Smith',
 *   email: 'john@example.com',
 * });
 * // Returns: { subscriberId: 'cus_xyz789', firstName: 'John', lastName: 'Smith', ... }
 * ```
 */
export function buildNovuSubscriberFromStripe(customer: StripeCustomer): SubscriberPayloadDto {
  // Split the full name into first and last name
  const [firstName = '', lastName = ''] = (customer.name ?? '').split(' ');

  return {
    subscriberId: customer.id,
    email: customer.email ?? undefined,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    phone: customer.phone ?? undefined,
    locale: customer.preferred_locales?.[0] || 'en',
    avatar: undefined, // Stripe doesn't provide avatar
    data: {
      stripeCustomerId: customer.id,
      hasCustomerMetadata: Boolean(customer.metadata && Object.keys(customer.metadata).length > 0),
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

/**
 * Mapping of Stripe events to Novu workflow IDs
 * Updated to use standardized workflow IDs from config/novu-workflows.ts
 *
 * NOTE: payment_intent.succeeded is NOT mapped here because the confirmation email
 * is sent directly via Resend in handlePaymentSucceeded() to avoid duplicate emails.
 * The direct Resend email uses appointment-confirmation.tsx with full appointment details.
 */
export const STRIPE_EVENT_TO_WORKFLOW_MAPPINGS = {
  // Payment events - use universal workflow with eventType
  // NOTE: payment_intent.succeeded removed - email sent directly via Resend in handlePaymentSucceeded()
  'payment_intent.payment_failed': 'payment-universal', // Uses eventType: 'failed'
  // payment_intent.processing fires after a Multibanco voucher's payment
  // window closes — Stripe holds funds in a 4-day buffer before either
  // succeeding or failing. We want to surface this to the patient so they
  // know not to re-pay the voucher.
  'payment_intent.processing': 'payment-universal', // Uses eventType: 'pending'
  // payment_intent.canceled lets us release the slot reservation early
  // when the customer (or our cron job) explicitly cancels a pending PI.
  'payment_intent.canceled': 'payment-universal', // Uses eventType: 'cancelled'
  'charge.refunded': 'payment-universal', // Uses eventType: 'refund'

  // Subscription events - use payment universal workflow
  'customer.subscription.created': 'payment-universal', // Uses eventType: 'success'
  'customer.subscription.updated': 'payment-universal', // Uses eventType: 'success'
  'customer.subscription.deleted': 'payment-universal', // Uses eventType: 'cancelled'

  // Invoice events - use payment universal workflow.
  // `invoice.paid` is Stripe's modern event for "an invoice was paid" and
  // matches what the production webhook subscribes to (the older
  // `invoice.payment_succeeded` is still emitted but is being phased out).
  // Both keys are mapped so `getWorkflowFromStripeEvent()` resolves
  // either incoming event name (legacy webhook configs, test triggers,
  // older endpoint subscriptions). No subscription product exists yet —
  // kept here for forward compatibility when subscriptions land.
  'invoice.paid': 'payment-universal', // Uses eventType: 'success'
  'invoice.payment_succeeded': 'payment-universal', // Uses eventType: 'success' (legacy)
  'invoice.payment_failed': 'payment-universal', // Uses eventType: 'failed'

  // Dispute events - use payment universal workflow. Stripe explicitly
  // recommends listening for status changes (won/lost/closed) on top of
  // the initial `created` event so internal state stays in sync.
  'charge.dispute.created': 'payment-universal', // Uses eventType: 'disputed'
  'charge.dispute.updated': 'payment-universal', // Uses eventType: 'disputed'
  'charge.dispute.closed': 'payment-universal', // Uses eventType: 'disputed'

  // Refund object events — `refund.updated` is the modern equivalent of
  // `charge.refund.updated` and fires on Refund objects directly. Pair
  // with `charge.refunded` to catch failed refunds.
  'refund.updated': 'payment-universal', // Uses eventType: 'refunded'

  // Connect account events - use expert management workflow
  'account.updated': 'expert-management', // Uses eventType: 'connect-account-status'
  'capability.updated': 'expert-management', // Uses eventType: 'capability-updated'
} as const;

/**
 * Stripe event type → Novu payment-universal workflow eventType
 * Maps raw Stripe event types to the values expected by paymentWorkflow schema
 *
 * NOTE: payment_intent.succeeded is NOT mapped here because the confirmation email
 * is sent directly via Resend in handlePaymentSucceeded() to avoid duplicate emails.
 */
const STRIPE_TO_PAYMENT_EVENT_TYPE: Record<string, string> = {
  // NOTE: payment_intent.succeeded removed - email sent directly via Resend
  'payment_intent.payment_failed': 'failed',
  'payment_intent.processing': 'pending',
  'payment_intent.canceled': 'cancelled',
  'charge.refunded': 'refunded',
  'refund.updated': 'refunded',
  'checkout.session.completed': 'confirmed',
  'customer.subscription.created': 'confirmed',
  'customer.subscription.updated': 'confirmed',
  'customer.subscription.deleted': 'cancelled',
  // `invoice.paid` is Stripe's modern event; matches the Dashboard
  // subscription. Old `invoice.payment_succeeded` kept as fallback for
  // legacy webhook configs.
  'invoice.paid': 'success',
  'invoice.payment_succeeded': 'success',
  'invoice.payment_failed': 'failed',
  'charge.dispute.created': 'disputed',
  'charge.dispute.updated': 'disputed',
  'charge.dispute.closed': 'disputed',
};

/**
 * Stripe event type → Novu expert-management workflow notificationType
 * Maps raw Stripe event types to the values expected by expertManagementWorkflow schema
 */
const STRIPE_TO_EXPERT_NOTIFICATION_TYPE: Record<string, string> = {
  'account.updated': 'account-update',
  'capability.updated': 'account-update',
  'payout.paid': 'payout-processed',
  'payout.failed': 'account-update',
};

export interface ClerkEventData {
  slug?: string;
  id?: string;
  [key: string]: unknown;
}

/**
 * Appointment details extracted from Stripe metadata
 * Used for payment confirmation emails
 */
export interface AppointmentDetails {
  service: string;
  expert: string;
  // Patient-formatted (for patient emails)
  date: string;
  time: string;
  // Expert-formatted (for expert emails)
  expertDate?: string;
  expertTime?: string;
  // Common fields
  duration?: string;
  patientTimezone?: string;
  expertTimezone?: string;
  notes?: string;
}

/**
 * Raw Stripe webhook payload structure
 * Used as input for transformStripePayloadForNovu
 */
export interface StripeWebhookPayload {
  eventType: string;
  eventId: string;
  eventData: Record<string, unknown>;
  timestamp: number;
  source: string;
  amount?: number;
  currency?: string;
  /** Appointment details extracted from payment metadata */
  appointmentDetails?: AppointmentDetails;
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

/**
 * Get workflow ID from Stripe event type
 * @param eventType - Stripe webhook event type
 * @returns Workflow ID or undefined if not mapped
 *
 * @example
 * ```typescript
 * const workflowId = getWorkflowFromStripeEvent('payment_intent.succeeded');
 * // Returns: 'payment-universal'
 * ```
 */
export function getWorkflowFromStripeEvent(eventType: string): string | undefined {
  return STRIPE_EVENT_TO_WORKFLOW_MAPPINGS[
    eventType as keyof typeof STRIPE_EVENT_TO_WORKFLOW_MAPPINGS
  ];
}

/**
 * Transform raw Stripe webhook payload to Novu workflow-compatible format
 *
 * This function converts Stripe event data to match the expected schema
 * for each Novu workflow, handling:
 * - Event type mapping (e.g., 'payment_intent.succeeded' → 'success')
 * - Amount formatting (cents to formatted string: 7000 → "70.00")
 * - Required field extraction (customerName, expertName, etc.)
 *
 * @param workflowId - The target Novu workflow ID
 * @param stripePayload - Raw Stripe webhook payload
 * @param customer - Stripe customer object (for name/locale extraction)
 * @returns Transformed payload matching the target workflow schema
 *
 * @example
 * ```typescript
 * const payload = transformStripePayloadForNovu(
 *   'payment-universal',
 *   { eventType: 'payment_intent.succeeded', amount: 7000, ... },
 *   customer
 * );
 * // Returns: { eventType: 'success', amount: '70.00', customerName: 'John Doe', ... }
 * ```
 */
export function transformStripePayloadForNovu(
  workflowId: string,
  stripePayload: StripeWebhookPayload,
  customer: StripeCustomer | null,
): Record<string, unknown> {
  // Base payload with debugging info and locale
  const basePayload = {
    _stripeEventType: stripePayload.eventType,
    _stripeEventId: stripePayload.eventId,
    _timestamp: stripePayload.timestamp,
    locale: customer?.preferred_locales?.[0] || 'en',
  };

  switch (workflowId) {
    case 'payment-universal':
      return {
        ...basePayload,
        eventType: STRIPE_TO_PAYMENT_EVENT_TYPE[stripePayload.eventType] || 'pending',
        amount: ((stripePayload.amount || 0) / 100).toFixed(2),
        currency: (stripePayload.currency || 'eur').toUpperCase(),
        customerName: customer?.name || 'Customer',
        transactionId: String(stripePayload.eventData?.id || stripePayload.eventId),
        // Include appointment details if available (extracted from payment metadata)
        appointmentDetails: stripePayload.appointmentDetails,
      };

    case 'expert-management':
      return {
        ...basePayload,
        notificationType:
          STRIPE_TO_EXPERT_NOTIFICATION_TYPE[stripePayload.eventType] || 'account-update',
        expertName: customer?.name || 'Expert',
        amount: stripePayload.amount ? (stripePayload.amount / 100).toFixed(2) : undefined,
        currency: (stripePayload.currency || 'eur').toUpperCase(),
        message: `Account update: ${stripePayload.eventType}`,
      };

    default:
      // Passthrough for unmapped workflows - preserve original data
      return {
        ...basePayload,
        ...stripePayload,
      };
  }
}
