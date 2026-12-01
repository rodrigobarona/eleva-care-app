import { ErrorState } from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import {
  InvalidTransferStatusError,
  listPaymentTransfers,
  type PaymentTransferFilters,
} from '@/server/admin/payment-transfers';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '../require-admin';
import { PaymentTransfersClient } from './payment-transfers-client';

type SearchParams = { [key: string]: string | string[] | undefined };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({
    locale: await getPrivateLocale(),
    namespace: 'app.admin.payments',
  });
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** The URL's filters, with this page's defaults (10 per page, newest first). */
function filtersFrom(params: SearchParams): PaymentTransferFilters {
  return {
    status: first(params.status) || undefined,
    expertId: first(params.expertId) || undefined,
    startDate: first(params.startDate) || undefined,
    endDate: first(params.endDate) || undefined,
    eventId: first(params.eventId) || undefined,
    sortBy: first(params.sortBy) || 'scheduledTransferTime',
    sortDirection: first(params.sortDirection) === 'asc' ? 'asc' : 'desc',
    page: Number.parseInt(first(params.page) || '1', 10),
    limit: Number.parseInt(first(params.limit) || '10', 10),
  };
}

export default async function PaymentTransfersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireAdmin();
  const [params, locale] = await Promise.all([searchParams, getPrivateLocale()]);
  const t = await getTranslations({ locale, namespace: 'app.admin.payments' });

  const result = await listPaymentTransfers(filtersFrom(params)).then(
    (data) => ({ data, error: null }),
    (error: unknown) => ({ data: null, error }),
  );

  if (!result.data) {
    const invalidStatus = result.error instanceof InvalidTransferStatusError;
    if (!invalidStatus) console.error('Error loading payment transfers:', result.error);
    return (
      <ErrorState variant="section" title={invalidStatus ? t('invalidStatus') : t('loadError')} />
    );
  }

  return <PaymentTransfersClient data={result.data} />;
}
