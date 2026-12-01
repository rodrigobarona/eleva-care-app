import { getBillingData } from '@/server/billing';
import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

/**
 * GET /api/user/billing
 *
 * The signed-in user's billing summary. The billing page calls getBillingData
 * directly; this route stays for API clients.
 */
export async function GET() {
  let clerkUserId: string | null = null;

  try {
    const { userId } = await auth();
    clerkUserId = userId;

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const data = await getBillingData(userId, { includeCustomer: true });

    if (!data) {
      return NextResponse.json({ error: 'User synchronization failed' }, { status: 500 });
    }

    return NextResponse.json({
      user: {
        id: data.user.id,
        stripeConnectAccountId: data.user.stripeConnectAccountId,
        stripeIdentityVerified: data.user.stripeIdentityVerified,
      },
      customer: data.customer,
      accountStatus: data.accountStatus,
    });
  } catch (error) {
    console.error('Error in user billing API:', {
      error,
      clerkUserId,
      timestamp: new Date().toISOString(),
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
