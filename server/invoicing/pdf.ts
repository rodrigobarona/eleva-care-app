import { fetchToconlinePdf } from '@/lib/integrations/toconline/client';
import { getPrintUrl } from '@/lib/integrations/toconline/read';

import type { DownloadableFeeInvoice } from './invoices';

export type InvoiceFileKind = 'invoice' | 'receipt';

/** "FT ELEVA/90" → "FT-ELEVA-90.pdf". */
export function pdfFileName(documentNo: string, fallback: string): string {
  const safe = documentNo
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${safe || fallback}.pdf`;
}

/**
 * Fetches the PDF of an invoice (or of its receipt) from TOConline. Null
 * when the invoice has no receipt.
 */
export async function downloadFeeInvoicePdf(
  invoice: DownloadableFeeInvoice,
  kind: InvoiceFileKind,
): Promise<{ file: ArrayBuffer; fileName: string } | null> {
  if (kind === 'receipt') {
    if (!invoice.toconlineReceiptId) return null;
    const url = await getPrintUrl(invoice.toconlineReceiptId, 'Receipt');
    return {
      file: await fetchToconlinePdf(url),
      fileName: pdfFileName(invoice.toconlineReceiptNo ?? '', 'recibo'),
    };
  }
  const url = await getPrintUrl(invoice.toconlineDocumentId, 'Document');
  return {
    file: await fetchToconlinePdf(url),
    fileName: pdfFileName(invoice.toconlineDocumentNo, 'fatura'),
  };
}
