'use client';

import { Callout } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import type { ClientInvoiceData } from '@/lib/payments/client-billing-details';
import { Copy, ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { toast } from 'sonner';

type Translator = ReturnType<typeof useTranslations<'app.common.clientInvoice'>>;

function describe(data: ClientInvoiceData, t: Translator): string {
  const values = { service: data.serviceName, date: data.date };
  return data.kind === 'pack' ? t('packDescription', values) : t('sessionDescription', values);
}

/** The lines an expert pastes into their invoicing software, in the app's language. */
export function clientInvoiceText(data: ClientInvoiceData, t: Translator): string {
  return [
    t('text.client', { value: data.clientName }),
    // The tax number and address are the payer's: say so when it isn't the client.
    data.paymentName && t('text.paymentName', { value: data.paymentName }),
    // Without a number the invoice goes to "Consumidor final".
    data.taxId ? t('text.taxId', { value: data.taxId }) : t('text.consumer'),
    data.address && t('text.address', { value: data.address }),
    t('text.description', { value: describe(data, t) }),
    t('text.amount', { value: data.amount }),
    data.refunded && t('text.refunded', { value: data.refunded }),
  ]
    .filter(Boolean)
    .join('\n');
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2 sm:grid-cols-3">
      <dt className="text-sm text-eleva-neutral-900/60">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-eleva-neutral-900 sm:col-span-2">
        {children}
      </dd>
    </div>
  );
}

/**
 * "Invoice data" on a paid session or pack sale: what the client gave at
 * checkout for their invoice (tax number, address), with a text to copy into
 * the expert's own invoicing software.
 */
export function ClientInvoiceDataDialog({ data }: { data: ClientInvoiceData }) {
  const t = useTranslations('app.common.clientInvoice');
  const text = clientInvoiceText(data, t);
  const missing = <span className="text-eleva-neutral-900/50">{t('notGiven')}</span>;

  const copy = (value: string) => {
    // No clipboard without HTTPS or permission: the text stays selectable.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(value))
      .then(
        () => toast.success(t('copied')),
        () => toast.error(t('copyFailed')),
      );
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t('openLabel', { name: data.clientName })}
        >
          <ReceiptText aria-hidden />
          {t('open')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description', { name: data.clientName })}</DialogDescription>
        </DialogHeader>

        <dl className="divide-y divide-eleva-neutral-200">
          <Row label={t('fields.client')}>{data.clientName}</Row>
          <Row label={t('fields.taxId')}>
            {data.taxId ? (
              <span className="inline-flex items-center gap-2">
                <span className="tabular-nums">{data.taxId}</span>
                <button
                  type="button"
                  onClick={() => copy(data.taxId ?? '')}
                  aria-label={t('copyTaxId')}
                  className="rounded p-1 text-eleva-neutral-900/60 hover:text-eleva-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eleva-primary/40"
                >
                  <Copy className="size-3.5" aria-hidden />
                </button>
              </span>
            ) : (
              missing
            )}
          </Row>
          {data.paymentName && <Row label={t('fields.paymentName')}>{data.paymentName}</Row>}
          <Row label={t('fields.address')}>{data.address ?? missing}</Row>
          <Row label={t('fields.description')}>{describe(data, t)}</Row>
          <Row label={t('fields.amount')}>{data.amount}</Row>
          {data.refunded && <Row label={t('fields.refunded')}>{data.refunded}</Row>}
        </dl>

        {!data.taxId && <Callout tone="info">{t('consumerHint')}</Callout>}

        <div className="space-y-2">
          <p className="text-sm font-medium text-eleva-neutral-900">{t('textLabel')}</p>
          <pre className="select-all whitespace-pre-wrap break-words rounded-lg border border-eleva-neutral-200 bg-eleva-neutral-100/60 p-3 font-sans text-sm text-eleva-neutral-900">
            {text}
          </pre>
          <div className="flex justify-end">
            <Button type="button" size="sm" onClick={() => copy(text)}>
              <Copy aria-hidden />
              {t('copy')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
