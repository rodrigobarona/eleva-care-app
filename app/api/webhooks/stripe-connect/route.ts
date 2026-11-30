/**
 * Stripe Connect Webhook Handler
 *
 * Processes Stripe Connect events for the expert marketplace:
 * - `account.updated` - Expert onboarding status changes
 * - `account.application.deauthorized` - Expert disconnects Stripe
 * - `account.external_account.*` - Bank account changes
 * - `payout.*` - Payout status (created, paid, failed)
 * - `charge.refunded` / `charge.refund.updated` - Refunds initiated from
 *   the connected account view of a destination_payment marketplace charge.
 *   Stripe fires these on the connected account (not the platform), so the
 *   main `/api/webhooks/stripe` endpoint never sees them.
 *
 * @route POST /api/webhooks/stripe-connect
 *
 * @security
 * - Verifies Stripe signature using STRIPE_CONNECT_WEBHOOK_SECRET
 * - Returns 400 for invalid signatures
 *
 * @see https://stripe.com/docs/connect/webhooks
 */
import * as Sentry from '@sentry/nextjs';
import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { StripeProcessedEventTable, UserTable } from '@/drizzle/schema';
import { claimStripeEvent, releaseStripeEvent } from '@/lib/payments/webhook-event-lock';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import Stripe from 'stripe';

import { handleChargeRefunded, handleRefundUpdated } from '../stripe/handlers/payment';
import { handlePayoutFailed, handlePayoutPaid } from '../stripe/handlers/payout';

// Route segment config
export const preferredRegion = 'auto';
/** Bounded run time; the Stripe event lock outlives it (webhook-event-lock.ts). */
export const maxDuration = 120;

// Add GET handler to quickly return 405 Method Not Allowed
export async function GET() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

// Configure the request handler
export const POST = async (request: Request) => {
  let eventType = 'unknown';
  let eventId = 'unknown';
  let eventClaim: { eventId: string; token: string } | null = null;

  try {
    // Log the request info (useful for debugging)
    console.log('Received webhook request to /api/webhooks/stripe-connect');

    const body = await request.text();
    const signature = request.headers.get('stripe-signature');

    if (!process.env.STRIPE_CONNECT_WEBHOOK_SECRET) {
      console.error('Missing Stripe Connect webhook secret');
      return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
    }

    if (!signature) {
      console.error('Missing Stripe signature header');
      return NextResponse.json({ error: 'No signature' }, { status: 400 });
    }

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
      apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
    });

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        body,
        signature,
        process.env.STRIPE_CONNECT_WEBHOOK_SECRET,
      );

      eventType = event.type;
      eventId = event.id;
    } catch (err) {
      console.error('Webhook signature verification failed:', err);
      return NextResponse.json({ error: 'Webhook signature verification failed' }, { status: 400 });
    }

    console.log('Received Stripe Connect webhook event:', {
      type: event.type,
      id: event.id,
      timestamp: new Date().toISOString(),
    });

    // Skip events already processed (Stripe redelivers). Recorded only after
    // successful handling, so failed attempts are retried.
    const alreadyProcessed = await db.query.StripeProcessedEventTable.findFirst({
      where: eq(StripeProcessedEventTable.eventId, event.id),
      columns: { eventId: true },
    });
    if (alreadyProcessed) {
      console.log('Skipping already processed Connect event:', event.id);
      return NextResponse.json({ received: true, status: 'duplicate' });
    }

    // One delivery at a time per event; a concurrent duplicate is retried later.
    const claimToken = await claimStripeEvent(event.id);
    if (!claimToken) {
      return NextResponse.json({ received: false, status: 'in_progress' }, { status: 409 });
    }
    eventClaim = { eventId: event.id, token: claimToken };

    // Re-check after claiming: another delivery may have finished meanwhile.
    const processedMeanwhile = await db.query.StripeProcessedEventTable.findFirst({
      where: eq(StripeProcessedEventTable.eventId, event.id),
      columns: { eventId: true },
    });
    if (processedMeanwhile) {
      await releaseStripeEvent(event.id, claimToken);
      return NextResponse.json({ received: true, status: 'duplicate' });
    }

    // Handle the event
    switch (event.type) {
      case 'account.updated': {
        const account = event.data.object as Stripe.Account;
        await db
          .update(UserTable)
          .set({
            stripeConnectAccountId: account.id,
            stripeConnectDetailsSubmitted: account.details_submitted,
            stripeConnectChargesEnabled: account.charges_enabled,
            stripeConnectPayoutsEnabled: account.payouts_enabled,
            stripeConnectOnboardingComplete:
              account.details_submitted && account.charges_enabled && account.payouts_enabled,
            updatedAt: new Date(),
          })
          .where(eq(UserTable.stripeConnectAccountId, account.id));

        console.log('Updated Connect account status:', {
          accountId: account.id,
          detailsSubmitted: account.details_submitted,
          chargesEnabled: account.charges_enabled,
          payoutsEnabled: account.payouts_enabled,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case 'account.application.deauthorized': {
        const payload = event.data.object as { id?: string; account?: string };
        const deauthorizedAccountId =
          (typeof event.account === 'string' && event.account) ||
          (typeof payload.account === 'string' && payload.account) ||
          null;

        if (!deauthorizedAccountId) {
          console.warn('Could not resolve connected account for deauthorized event', {
            eventId: event.id,
            applicationId: payload.id,
          });
          break;
        }

        // Remove Stripe Connect account association
        await db
          .update(UserTable)
          .set({
            stripeConnectAccountId: null,
            stripeConnectDetailsSubmitted: false,
            stripeConnectChargesEnabled: false,
            stripeConnectPayoutsEnabled: false,
            stripeConnectOnboardingComplete: false,
            updatedAt: new Date(),
          })
          .where(eq(UserTable.stripeConnectAccountId, deauthorizedAccountId));

        console.log('Deauthorized Connect account:', {
          accountId: deauthorizedAccountId,
          applicationId: payload.id,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case 'account.external_account.created':
      case 'account.external_account.updated':
      case 'account.external_account.deleted': {
        const externalAccount = event.data.object as Stripe.BankAccount | Stripe.Card;
        const eventAction = event.type.split('.').pop(); // 'created', 'updated', or 'deleted'

        // Update user's bank account status
        if ('bank_name' in externalAccount && typeof externalAccount.account === 'string') {
          await db
            .update(UserTable)
            .set({
              stripeBankAccountLast4: externalAccount.last4,
              stripeBankName: externalAccount.bank_name,
              updatedAt: new Date(),
            })
            .where(eq(UserTable.stripeConnectAccountId, externalAccount.account));
        }

        console.log(`Bank account ${eventAction} for Connect account:`, {
          accountId: externalAccount.account,
          last4: externalAccount.last4,
          bankName: 'bank_name' in externalAccount ? externalAccount.bank_name : undefined,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case 'payout.created': {
        const payout = event.data.object as Stripe.Payout;
        console.log('Payout created:', {
          payoutId: payout.id,
          accountId: event.account,
          bankAccountId: payout.destination,
          amount: payout.amount,
          currency: payout.currency,
          arrivalDate: payout.arrival_date
            ? new Date(payout.arrival_date * 1000).toISOString()
            : null,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case 'payout.paid': {
        const payout = event.data.object as Stripe.Payout;
        console.log('Payout paid:', {
          payoutId: payout.id,
          accountId: event.account,
          bankAccountId: payout.destination,
          amount: payout.amount,
          currency: payout.currency,
          arrivalDate: payout.arrival_date
            ? new Date(payout.arrival_date * 1000).toISOString()
            : null,
          timestamp: new Date().toISOString(),
        });

        // Records the payout on its sessions (errors fail the webhook so Stripe
        // retries) and notifies the expert (best effort, inside the handler).
        await handlePayoutPaid(payout, event.account ?? null);
        break;
      }

      case 'charge.refunded': {
        // For destination_payment marketplace charges, refunding from the
        // connected-account view fires this event on the connected account,
        // NOT on the platform. Without this branch the platform endpoint
        // would never see the refund and the DB stays at 'succeeded'.
        const charge = event.data.object as Stripe.Charge;
        // Errors fail the webhook so Stripe retries (handler is idempotent).
        await handleChargeRefunded(charge);
        break;
      }

      case 'charge.refund.updated': {
        // Reverses our earlier refund-state assumption when a refund
        // ultimately fails or is canceled (e.g., bank rejected the credit).
        const refund = event.data.object as Stripe.Refund;
        // Errors fail the webhook so Stripe retries (handler is idempotent).
        await handleRefundUpdated(refund);
        break;
      }

      case 'payout.failed': {
        const payout = event.data.object as Stripe.Payout;

        // Update user's payout status. The expert is the Connect account the
        // event belongs to (`payout.destination` is their bank account).
        if (event.account) {
          await db
            .update(UserTable)
            .set({
              stripeConnectPayoutsEnabled: false,
              updatedAt: new Date(),
            })
            .where(eq(UserTable.stripeConnectAccountId, event.account));
        }

        console.log('Payout failed:', {
          payoutId: payout.id,
          accountId: event.account,
          bankAccountId: payout.destination,
          amount: payout.amount,
          currency: payout.currency,
          failureCode: payout.failure_code,
          failureMessage: payout.failure_message,
          timestamp: new Date().toISOString(),
        });

        // Send payout failure notification to expert
        await handlePayoutFailed(payout, event.account ?? null);
        break;
      }

      default:
        console.log(`Unhandled event type ${event.type}`);
    }

    // If recording fails, keep the claim until it expires (no immediate rerun).
    const recorded = await db
      .insert(StripeProcessedEventTable)
      .values({ eventId: event.id, eventType: event.type })
      .onConflictDoNothing()
      .then(() => true)
      .catch((err) => {
        console.warn('⚠️ Failed to record processed Connect event:', err);
        return false;
      });

    if (recorded) await releaseStripeEvent(event.id, claimToken);
    return NextResponse.json({ received: true, status: 'success' });
  } catch (error) {
    if (eventClaim) await releaseStripeEvent(eventClaim.eventId, eventClaim.token);
    console.error('Error in Stripe Connect webhook:', {
      error,
      eventType,
      eventId,
      timestamp: new Date().toISOString(),
    });
    // Stripe retries it; Sentry shows why it failed.
    Sentry.captureException(error, {
      tags: { webhook: 'stripe-connect', stripeEventType: eventType },
      extra: { eventId },
    });
    return NextResponse.json(
      { error: 'Internal server error processing webhook' },
      { status: 500 },
    );
  }
};
