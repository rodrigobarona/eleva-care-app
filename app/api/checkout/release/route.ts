import { db } from '@/drizzle/db';
import { SlotReservationTable } from '@/drizzle/schema';
import { stripe } from '@/lib/integrations/stripe';
import { eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

const releaseSchema = z.object({
  sessionId: z.string().regex(/^cs_(test|live)_[A-Za-z0-9]+$/),
});

/**
 * Releases the slot a booking checkout was holding, when the client comes
 * back from Stripe with "cancel". Only an open booking checkout is closed:
 * a completed one (paid, or a Multibanco voucher) keeps its booking and hold.
 * The checkout id is only known to the client who opened it.
 */
export async function POST(request: NextRequest) {
  const parsed = releaseSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const { sessionId } = parsed.data;

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    // Booking checkouts only (pack purchases have their own flow).
    if (!session.metadata?.meeting || session.metadata.type === 'pack_purchase') {
      return NextResponse.json({ released: false }, { status: 404 });
    }

    if (session.status !== 'open') {
      return NextResponse.json({ released: false, status: session.status });
    }

    await stripe.checkout.sessions.expire(sessionId);
    // The checkout.session.expired webhook does this too; doing it here frees
    // the slot without waiting for it.
    await db
      .delete(SlotReservationTable)
      .where(eq(SlotReservationTable.stripeSessionId, sessionId));

    return NextResponse.json({ released: true });
  } catch (error) {
    if ((error as { code?: string })?.code === 'resource_missing') {
      return NextResponse.json({ released: false }, { status: 404 });
    }
    console.error('Failed to release a cancelled checkout:', {
      sessionId,
      error: error instanceof Error ? error.message : error,
    });
    return NextResponse.json({ error: 'Could not release the checkout' }, { status: 500 });
  }
}
