'use client';

import { cn } from '@/lib/utils';
import { Download, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

type InvoiceDownloadButtonProps = {
  invoiceId: string;
  /** The receipt that marks the invoice as paid, instead of the invoice. */
  kind?: 'invoice' | 'receipt';
  /** Visible text, e.g. the invoice number. */
  label: string;
  /** Read by screen readers, e.g. "Download invoice FT ELEVA/90 (PDF)". */
  ariaLabel: string;
  /** Shown when TOConline can't provide the file right now. */
  errorMessage: string;
  className?: string;
};

function fileNameFrom(response: Response, fallback: string): string {
  const match = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '');
  return match?.[1] ?? fallback;
}

/**
 * Downloads the PDF of a service-fee invoice. The file comes from TOConline
 * through the app, so a failure shows a message instead of an error page.
 */
export function InvoiceDownloadButton({
  invoiceId,
  kind = 'invoice',
  label,
  ariaLabel,
  errorMessage,
  className,
}: InvoiceDownloadButtonProps) {
  const [isDownloading, setIsDownloading] = useState(false);

  async function download() {
    setIsDownloading(true);
    try {
      const response = await fetch(
        `/api/invoices/${invoiceId}/pdf${kind === 'receipt' ? '?kind=receipt' : ''}`,
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = fileNameFrom(response, `${kind}.pdf`);
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(errorMessage);
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={download}
      disabled={isDownloading}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium text-eleva-primary underline-offset-4 hover:underline',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eleva-primary/40 disabled:opacity-60',
        className,
      )}
    >
      {isDownloading ? (
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <Download className="size-3.5" aria-hidden />
      )}
      {label}
    </button>
  );
}
