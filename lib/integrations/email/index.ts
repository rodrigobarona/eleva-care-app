/**
 * Email integration: React Email templates rendered by our workflows
 * (config/email-workflows.ts) and sent with Resend. Replaced Novu.
 */

// Email service exports
export * from './email-service';

export { sendWorkflowEmail, resolveRecipientEmail } from './send';

export {
  // Workflow triggers (names kept from the Novu days)
  triggerWorkflow,
  triggerNovuWorkflow,
  ADMIN_SUBSCRIBER_ID,
  // Recipient builders
  buildNovuSubscriberFromClerk,
  buildNovuSubscriberFromStripe,
  // Event to workflow mappers
  getWorkflowFromClerkEvent,
  getWorkflowFromStripeEvent,
  // Stripe payload transformation
  transformStripePayloadForNovu,
  // Diagnostics
  getEmailStatus,
  // Constants
  CLERK_EVENT_TO_WORKFLOW_MAPPINGS,
  STRIPE_EVENT_TO_WORKFLOW_MAPPINGS,
} from './trigger';

// Type exports
export type { StripeWebhookPayload, TriggerWorkflowOptions } from './trigger';
