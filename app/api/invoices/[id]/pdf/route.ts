import { isAdmin } from '@/lib/auth/roles.server';
import { ToconlineError } from '@/lib/integrations/toconline/config';
import { getDownloadableFeeInvoice } from '@/server/invoicing/invoices';
import { downloadFeeInvoicePdf } from '@/server/invoicing/pdf';
import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const idSchema = z.string().uuid();

/**
 * The PDF of a service-fee invoice, or of its receipt with `?kind=receipt`.
 * Only the expert the invoice was issued to, or an admin, can download it.
 * The file is fetched from TOConline on each request and never stored.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const id = idSchema.safeParse((await params).id);
  const invoice = id.success ? await getDownloadableFeeInvoice(id.data) : null;
  // Someone else's invoice answers like one that doesn't exist.
  if (!invoice || (invoice.expertClerkUserId !== userId && !(await isAdmin()))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const kind = new URL(request.url).searchParams.get('kind') === 'receipt' ? 'receipt' : 'invoice';
  try {
    const download = await downloadFeeInvoicePdf(invoice, kind);
    if (!download) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    return new Response(download.file, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${download.fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (!(error instanceof ToconlineError)) throw error;
    console.error(`[invoicing] PDF download failed (${error.kind}): ${error.message}`);
    return error.kind === 'rate_limited'
      ? NextResponse.json({ error: 'busy' }, { status: 503, headers: { 'Retry-After': '30' } })
      : NextResponse.json({ error: 'unavailable' }, { status: 502 });
  }
}
