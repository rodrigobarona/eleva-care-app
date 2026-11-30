import { isExpert } from '@/lib/auth/roles.server';
import { isValidCustomerId } from '@/lib/utils/customerUtils';
import { getClientDetail } from '@/server/clients';
import { auth } from '@clerk/nextjs/server';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

/**
 * GET /api/customers/[id]: one client of the logged-in expert, found by the
 * opaque id from the list (emails match whatever their casing).
 */
export async function GET(_request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await props.params;
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!(await isExpert())) {
      return NextResponse.json({ error: 'Forbidden: Expert role required' }, { status: 403 });
    }

    if (!isValidCustomerId(id)) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    const result = await getClientDetail({ clerkUserId: userId, clientId: id });
    if (!result) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    return NextResponse.json({ customer: result.client, timezone: result.timezone });
  } catch (error) {
    console.error('Error fetching customer details:', error);
    return NextResponse.json({ error: 'Failed to fetch customer details' }, { status: 500 });
  }
}
