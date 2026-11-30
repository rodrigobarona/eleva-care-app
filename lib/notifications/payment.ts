import { NOTIFICATION_TYPE_ACCOUNT_UPDATE } from '@/lib/constants/notifications';
import { formatCurrency } from '@/lib/utils/formatters';

import { createUserNotification } from './core';

/**
 * Upcoming payout. No email: this was an in-app notice (the Novu inbox is
 * gone), and experts see upcoming money on the dashboard and Earnings. The
 * one payout email goes out when the money reaches the bank (`payout.paid`,
 * app/api/webhooks/stripe/handlers/payout.ts).
 */
export async function createUpcomingPayoutNotification(params: {
  userId: string;
  amount: number;
  currency: string;
  payoutDate: Date;
  sessionDate?: Date;
  eventId: string;
  expert?: {
    email?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  };
}) {
  console.log('[payout] Upcoming payout (no email sent)', {
    userId: params.userId,
    amount: formatCurrency(params.amount, params.currency),
    payoutDate: params.payoutDate.toISOString(),
    eventId: params.eventId,
  });
  return true;
}

/**
 * Money released to the expert's Stripe balance or a bank payout created. No
 * email: experts used to get two or three "Payout sent" emails per session
 * from here, before the money had reached their bank. They get one email when
 * it does (`payout.paid`, app/api/webhooks/stripe/handlers/payout.ts).
 */
export async function createPayoutCompletedNotification(params: {
  userId: string;
  amount: number;
  currency: string;
  eventId: string;
  expertName?: string;
  clientName?: string;
  serviceName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  payoutId?: string;
  expertEmail?: string;
}) {
  console.log('[payout] Payout progress (no email sent)', {
    userId: params.userId,
    amount: formatCurrency(params.amount, params.currency),
    eventId: params.eventId,
    payoutId: params.payoutId,
  });
  return true;
}

/**
 * Create a notification when there's an issue with a payout
 * This should be called when a transfer fails
 */
export async function createPayoutFailedNotification({
  userId,
  amount,
  currency,
  errorMessage,
}: {
  userId: string;
  amount: number;
  currency: string;
  errorMessage: string;
}) {
  const formattedAmount = formatCurrency(amount, currency);

  try {
    return await createUserNotification({
      userId,
      type: NOTIFICATION_TYPE_ACCOUNT_UPDATE,
      data: {
        userName: 'Expert', // Default username for payment notifications
        title: 'Payment Issue: Action Required',
        message: `We encountered an issue sending your payment of ${formattedAmount}. Error: ${errorMessage}. Please check your Stripe account settings.`,
        actionUrl: '/account/billing',
        amount: formattedAmount,
        errorMessage,
      },
    });
  } catch (error) {
    console.error('Failed to create payout failed notification:', error);
    return null;
  }
}
