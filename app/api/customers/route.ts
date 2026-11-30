import { isExpert } from '@/lib/auth/roles.server';
import { getClients } from '@/server/clients';
import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

/**
 * GET /api/customers: the logged-in expert's clients (one per email), with
 * what they paid by the earnings page's rules and their next/last session.
 */
export async function GET() {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!(await isExpert())) {
      return NextResponse.json({ error: 'Forbidden: Expert role required' }, { status: 403 });
    }

    const { clients, timezone } = await getClients({ clerkUserId: userId });
    return NextResponse.json({ customers: clients, timezone });
  } catch (error) {
    console.error('Error fetching customers:', error);
    return NextResponse.json({ error: 'Failed to fetch customers' }, { status: 500 });
  }
}
