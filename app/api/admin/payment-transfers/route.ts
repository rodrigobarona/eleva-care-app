import { db } from '@/drizzle/db';
import { PaymentTransferTable } from '@/drizzle/schema';
import { adminAuthMiddleware } from '@/lib/auth/admin-middleware';
import { PAYMENT_TRANSFER_STATUSES } from '@/lib/constants/payment-transfers';
import {
  DEFAULT_TRANSFERS_LIMIT,
  InvalidTransferStatusError,
  listPaymentTransfers,
} from '@/server/admin/payment-transfers';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * GET endpoint to list and filter payment transfers
 * This can only be used by administrators
 */
export async function GET(request: NextRequest) {
  // Check admin authentication
  const authResponse = await adminAuthMiddleware();
  if (authResponse) return authResponse;

  try {
    const searchParams = request.nextUrl.searchParams;
    const result = await listPaymentTransfers({
      status: searchParams.get('status') || undefined,
      expertId: searchParams.get('expertId') || undefined,
      startDate: searchParams.get('startDate') || undefined,
      endDate: searchParams.get('endDate') || undefined,
      eventId: searchParams.get('eventId') || undefined,
      sortBy: searchParams.get('sortBy') || 'scheduledTransferTime',
      sortDirection: (searchParams.get('sortDirection') as 'asc' | 'desc') || 'desc',
      page: Number.parseInt(searchParams.get('page') || '1', 10),
      limit: Number.parseInt(searchParams.get('limit') || String(DEFAULT_TRANSFERS_LIMIT), 10),
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof InvalidTransferStatusError) {
      return NextResponse.json(
        {
          error: 'Invalid status format',
          details: `Valid statuses are: ${PAYMENT_TRANSFER_STATUSES.join(', ')}`,
        },
        { status: 400 },
      );
    }
    console.error('Error fetching payment transfers:', error);
    return NextResponse.json(
      { error: 'Failed to fetch payment transfers', details: (error as Error).message },
      { status: 500 },
    );
  }
}

/**
 * PATCH endpoint to update a payment transfer
 * This can only be used by administrators
 */
export async function PATCH(request: NextRequest) {
  // Check admin authentication
  const authResponse = await adminAuthMiddleware();
  if (authResponse) return authResponse;

  try {
    // Get userId for audit logging
    const { userId } = await auth();

    // Get transfer ID and update data from request body
    const body = await request.json();
    const { transferId, requiresApproval, adminNotes } = body;

    if (!transferId || typeof transferId !== 'number') {
      return NextResponse.json(
        { error: 'Invalid request. Transfer ID is required.' },
        { status: 400 },
      );
    }

    // Check if the transfer exists
    const transfer = await db.query.PaymentTransferTable.findFirst({
      where: eq(PaymentTransferTable.id, transferId),
    });

    if (!transfer) {
      return NextResponse.json({ error: 'Transfer not found' }, { status: 404 });
    }

    // Only allow updates to certain fields
    const updates: Record<string, unknown> = {
      updated: new Date(),
      adminUserId: userId,
    };

    if (typeof requiresApproval === 'boolean') {
      updates.requiresApproval = requiresApproval;
    }

    if (adminNotes !== undefined) {
      updates.adminNotes = adminNotes;
    }

    // Update the transfer
    await db
      .update(PaymentTransferTable)
      .set(updates)
      .where(eq(PaymentTransferTable.id, transferId));

    console.log(`Admin ${userId} updated transfer ${transferId}`);

    return NextResponse.json({
      success: true,
      message: 'Transfer updated successfully',
      transferId,
    });
  } catch (error) {
    console.error('Error updating transfer:', error);
    return NextResponse.json(
      { error: 'Failed to update transfer', details: (error as Error).message },
      { status: 500 },
    );
  }
}
