'use server';

import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { UserTable } from '@/drizzle/schema';
import { getAuthorizedExpertId } from '@/lib/auth/roles.server';
import { eq } from 'drizzle-orm';
import Stripe from 'stripe';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
});

/**
 * Synchronizes a user's verified identity with their Stripe Connect account.
 * This helps streamline the verification process by reusing the Stripe Identity verification.
 * Includes retry logic for improved reliability.
 *
 * @returns An object with success status and a message
 */
export async function syncIdentityToConnect() {
  try {
    // Expert-only: actions are callable from any URL, so check the role here.
    const userId = await getAuthorizedExpertId();
    if (!userId) {
      return { success: false, message: 'Not authorized: expert account required' };
    }

    // Import the sync function
    const { syncIdentityVerificationToConnect } = await import('@/lib/integrations/stripe');

    // Implement retry logic with exponential backoff
    const maxRetries = 3;
    let lastError = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(
          `Syncing identity verification attempt ${attempt}/${maxRetries} for user ${userId}`,
        );
        const result = await syncIdentityVerificationToConnect(userId);

        if (result.success) {
          console.log(`Successfully synced identity verification on attempt ${attempt}`, {
            userId,
            verificationStatus: result.verificationStatus,
          });

          return {
            success: true,
            message: 'Identity verification successfully synced to Connect account',
            attempt,
          };
        }

        // Store the error and retry
        lastError = new Error(result.message || 'Sync failed with unknown reason');
        console.warn(`Sync attempt ${attempt} failed: ${result.message}`);

        // If not the last attempt, wait before retrying (exponential backoff)
        if (attempt < maxRetries) {
          const delayMs = 2 ** attempt * 500; // 1s, 2s, 4s backoff
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      } catch (error) {
        lastError = error;
        console.error(`Error during sync attempt ${attempt}:`, error);

        // If not the last attempt, wait before retrying
        if (attempt < maxRetries) {
          const delayMs = 2 ** attempt * 500; // 1s, 2s, 4s backoff
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }

    // If we get here, all attempts failed
    console.error(`Failed to sync identity after ${maxRetries} attempts`, {
      userId,
      lastError,
    });

    // Return the most recent error
    return {
      success: false,
      message:
        lastError instanceof Error
          ? lastError.message
          : 'Failed to sync identity verification after multiple attempts',
      attempts: maxRetries,
    };
  } catch (error) {
    console.error('Error in syncIdentityToConnect:', error);
    return {
      success: false,
      message: error instanceof Error ? error.message : 'An unknown error occurred',
    };
  }
}

/**
 * Creates a refund for a connected account charge with proper application fee handling.
 *
 * @param chargeId - The ID of the charge to refund
 * @param amount - Optional partial refund amount in cents (full refund if not provided)
 * @param reason - Optional refund reason
 * @returns Promise with refund result
 */
export async function createConnectRefund(
  chargeId: string,
  amount?: number,
  reason?: 'duplicate' | 'fraudulent' | 'requested_by_customer',
) {
  try {
    // Expert-only: actions are callable from any URL, so check the role here.
    const userId = await getAuthorizedExpertId();
    if (!userId) {
      return { success: false, message: 'Not authorized: expert account required' };
    }

    // Get user's connected account ID
    const dbUser = await db.query.UserTable.findFirst({
      where: eq(UserTable.clerkUserId, userId),
    });

    if (!dbUser?.stripeConnectAccountId) {
      return { success: false, message: 'No connected Stripe account found' };
    }

    // Create refund with application fee refund enabled
    const refund = await stripe.refunds.create(
      {
        charge: chargeId,
        refund_application_fee: true, // Refunds the platform fee
        ...(amount && { amount }), // Partial refund if amount specified
        ...(reason && { reason }),
      },
      {
        stripeAccount: dbUser.stripeConnectAccountId,
      },
    );

    console.log('Refund created successfully:', {
      refundId: refund.id,
      chargeId,
      amount: refund.amount,
      status: refund.status,
      userId,
    });

    return {
      success: true,
      message: 'Refund processed successfully',
      refund: {
        id: refund.id,
        amount: refund.amount,
        currency: refund.currency,
        status: refund.status,
      },
    };
  } catch (error) {
    console.error('Failed to create refund:', error);
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Failed to process refund',
    };
  }
}
