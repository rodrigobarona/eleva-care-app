import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { UserTable } from '@/drizzle/schema';
import { isExpert } from '@/lib/auth/roles.server';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { z } from 'zod';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
  apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
});

/**
 * Stripe requires `external_account_collection` to be the same for every
 * component in one account session, so each page gets a session with only
 * the components it renders.
 * - earnings: read-only balance and payouts (no bank account editing)
 * - billing: onboarding, account details and requirement banners, where the
 *   expert adds or changes their bank account
 */
const SESSION_COMPONENTS = {
  earnings: {
    balances: {
      enabled: true,
      features: {
        edit_payout_schedule: false,
        external_account_collection: false,
        standard_payouts: false,
      },
    },
    payouts_list: { enabled: true },
  },
  billing: {
    // Express accounts: Stripe collects requirements and bank details, and
    // asks the expert to sign in to Stripe (default authentication kept).
    account_onboarding: {
      enabled: true,
      features: { external_account_collection: true },
    },
    account_management: {
      enabled: true,
      features: { external_account_collection: true },
    },
    notification_banner: {
      enabled: true,
      features: { external_account_collection: true },
    },
  },
} satisfies Record<string, Stripe.AccountSessionCreateParams.Components>;

const sessionRequestSchema = z.object({
  scope: z.enum(['earnings', 'billing']),
});

export async function POST(request: NextRequest) {
  const parsed = sessionRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const { userId } = await auth();

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await isExpert())) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const user = await db.query.UserTable.findFirst({
    where: eq(UserTable.clerkUserId, userId),
    columns: {
      stripeConnectAccountId: true,
    },
  });

  if (!user?.stripeConnectAccountId) {
    return NextResponse.json({ error: 'No Stripe Connect account found' }, { status: 404 });
  }

  try {
    const accountSession = await stripe.accountSessions.create({
      account: user.stripeConnectAccountId,
      components: SESSION_COMPONENTS[parsed.data.scope],
    });

    return NextResponse.json(
      {
        clientSecret: accountSession.client_secret,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error('Failed to create Stripe account session:', error);
    return NextResponse.json(
      {
        error: 'Failed to initialize Stripe Connect widgets',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    );
  }
}
