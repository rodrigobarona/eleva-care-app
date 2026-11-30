import {
  NOTIFICATION_TYPE_ACCOUNT_UPDATE,
  NOTIFICATION_TYPE_SECURITY_ALERT,
  NOTIFICATION_TYPE_SYSTEM_MESSAGE,
  NOTIFICATION_TYPE_VERIFICATION_HELP,
  type NotificationType,
} from '@/lib/constants/notifications';
import { triggerWorkflow } from '@/lib/integrations/email';

export interface CreateNotificationParams {
  userId: string;
  type: NotificationType;
  data?: Record<string, unknown>;
}

/**
 * Emails a notification to a user (workflows in config/email-workflows.ts)
 *
 * @param params Notification parameters
 * @returns Whether the email was sent (or had already been sent).
 */
export async function createUserNotification(params: CreateNotificationParams): Promise<boolean> {
  try {
    const { userId, type, data = {} } = params;
    let result: Awaited<ReturnType<typeof triggerWorkflow>> = null;

    // Map the notification type to its email workflow
    switch (type) {
      case NOTIFICATION_TYPE_VERIFICATION_HELP:
        result = await triggerWorkflow({
          workflowId: 'security-auth',
          to: {
            subscriberId: userId,
            ...(data.email ? { email: data.email as string } : {}),
            ...(data.firstName ? { firstName: data.firstName as string } : {}),
          },
          payload: {
            eventType: 'account-verification',
            userId,
            verificationUrl: (data.verificationUrl as string) || undefined,
            ...data,
          },
        });
        break;

      case NOTIFICATION_TYPE_ACCOUNT_UPDATE:
        // ACCOUNT_UPDATE is exclusively used for expert-side notifications
        // (payment failure / refund / connect-account changes). Routing
        // through `user-lifecycle` would trigger its welcome-email step
        // and ship a "Welcome to Eleva Care!" body for events that have
        // nothing to do with onboarding — that was the original placeholder-
        // leak bug class. The right destination is `expert-management`
        // with `notificationType: 'account-update'`, which renders
        // `ExpertNotificationEmail` (a generic branded notification card)
        // and uses the supplied `message` / `actionUrl` verbatim.
        result = await triggerWorkflow({
          workflowId: 'expert-management',
          to: {
            subscriberId: userId,
            ...(data.email ? { email: data.email as string } : {}),
            ...(data.firstName ? { firstName: data.firstName as string } : {}),
          },
          payload: {
            notificationType: 'account-update',
            expertName: (data.userName as string) || (data.firstName as string) || 'Expert',
            message: (data.message as string) || (data.title as string) || 'Account update',
            actionUrl: (data.actionUrl as string) || undefined,
            actionText: (data.actionText as string) || undefined,
            locale: (data.locale as string) || 'en',
          },
        });
        break;

      case NOTIFICATION_TYPE_SECURITY_ALERT:
        result = await triggerWorkflow({
          workflowId: 'security-auth',
          to: {
            subscriberId: userId,
            ...(data.email ? { email: data.email as string } : {}),
            ...(data.firstName ? { firstName: data.firstName as string } : {}),
          },
          payload: {
            eventType: 'security-alert',
            userId,
            alertType: (data.alertType as string) || undefined,
            message: (data.message as string) || 'Security alert notification',
            ...data,
          },
        });
        break;

      case NOTIFICATION_TYPE_SYSTEM_MESSAGE:
        result = await triggerWorkflow({
          workflowId: 'security-auth',
          to: {
            subscriberId: userId,
            ...(data.email ? { email: data.email as string } : {}),
            ...(data.firstName ? { firstName: data.firstName as string } : {}),
          },
          payload: {
            eventType: 'security-alert',
            userId,
            alertType: 'system',
            message: (data.message as string) || 'System message',
            ...data,
          },
        });
        break;

      default:
        console.warn(`No workflow mapping for notification type: ${type}. Notification not sent.`);
        return false;
    }

    if (!result) {
      // The reason was logged and sent to Sentry by the email sender.
      console.error(`Notification email not sent for type: ${type}, user: ${userId}`);
      return false;
    }
    console.log(`Notification email sent for type: ${type}, user: ${userId}`);
    return true;
  } catch (novuError) {
    console.error('Error triggering notification workflow:', novuError);
    return false;
  }
}
