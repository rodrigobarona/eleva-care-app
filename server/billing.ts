import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getStripeConnectAccountStatus, stripe } from '@/lib/integrations/stripe';
import { ensureFullUserSynchronization } from '@/server/actions/user-sync';
import 'server-only';
import type Stripe from 'stripe';

export type BillingAccountStatus = {
  detailsSubmitted: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
};

export type BillingCustomer = {
  id: string;
  defaultPaymentMethod: string | Stripe.PaymentMethod | null;
  email: string | null;
};

export type BillingData = {
  user: {
    id: string;
    stripeConnectAccountId: string | null;
    stripeIdentityVerified: boolean;
    /** Primary Clerk email (falls back to the database email). */
    email: string;
    /** Country used for Connect onboarding and payout timing ('PT' when unset). */
    country: string;
  };
  /** Only loaded with `includeCustomer` (the API route); the page doesn't use it. */
  customer: BillingCustomer | null;
  /** Null without a Connect account or when Stripe couldn't be reached. */
  accountStatus: BillingAccountStatus | null;
};

/** The country the billing flow uses when the expert hasn't set one (same as /api/user/profile). */
export const DEFAULT_BILLING_COUNTRY = 'PT';

async function retrieveCustomer(customerId: string): Promise<BillingCustomer | null> {
  try {
    const customer = await stripe.customers.retrieve(customerId);
    if ('deleted' in customer) return null;
    return {
      id: customer.id,
      defaultPaymentMethod: customer.invoice_settings?.default_payment_method ?? null,
      email: customer.email,
    };
  } catch (error) {
    console.error('Error retrieving Stripe customer:', error);
    return null;
  }
}

async function retrieveAccountStatus(accountId: string): Promise<BillingAccountStatus | null> {
  try {
    return await getStripeConnectAccountStatus(accountId);
  } catch (error) {
    console.error('Error retrieving Stripe Connect account status:', error);
    return null;
  }
}

/**
 * Everything the billing page (and GET /api/user/billing) needs for one expert.
 *
 * Runs the user synchronization first (it may create the database user or the
 * Stripe customer), then reads the Stripe customer and the Connect account
 * status in parallel. Stripe read failures are logged and returned as null so
 * the page still renders; returns null when the user couldn't be synchronized.
 */
export async function getBillingData(
  clerkUserId: string,
  { includeCustomer = false }: { includeCustomer?: boolean } = {},
): Promise<BillingData | null> {
  const [user, clerkUser] = await Promise.all([
    ensureFullUserSynchronization(clerkUserId),
    getCachedUserById(clerkUserId),
  ]);

  if (!user) {
    console.error('Failed to synchronize user:', { clerkUserId });
    return null;
  }

  const [customer, accountStatus] = await Promise.all([
    includeCustomer && user.stripeCustomerId ? retrieveCustomer(user.stripeCustomerId) : null,
    user.stripeConnectAccountId ? retrieveAccountStatus(user.stripeConnectAccountId) : null,
  ]);

  const primaryEmail = clerkUser?.emailAddresses?.find(
    (address) => address.id === clerkUser.primaryEmailAddressId,
  )?.emailAddress;

  return {
    user: {
      id: user.id,
      stripeConnectAccountId: user.stripeConnectAccountId,
      stripeIdentityVerified: Boolean(user.stripeIdentityVerified),
      email: primaryEmail ?? user.email,
      country: user.country || DEFAULT_BILLING_COUNTRY,
    },
    customer,
    accountStatus,
  };
}
