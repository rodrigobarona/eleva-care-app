import { EmptyState, SectionHeading } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getPaymentTransfer } from '@/server/admin/payment-transfers';
import { ArrowLeft, SearchX } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';

import { requireAdmin } from '../../require-admin';
import { TransferDetailsClient } from './transfer-details-client';

type Props = { params: Promise<{ transferId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ transferId }, locale] = await Promise.all([params, getPrivateLocale()]);
  const t = await getTranslations({ locale, namespace: 'app.admin.transfer' });
  return { title: t('metaTitle', { id: transferId }) };
}

/** Transfer ids are serial integers; anything else can't match one. */
function parseTransferId(value: string) {
  return /^\d+$/.test(value) ? Number(value) : null;
}

export default async function TransferDetailsPage({ params }: Props) {
  await requireAdmin();
  const [{ transferId }, locale] = await Promise.all([params, getPrivateLocale()]);
  const id = parseTransferId(transferId);
  const [t, transfer] = await Promise.all([
    getTranslations({ locale, namespace: 'app.admin.transfer' }),
    id === null ? null : getPaymentTransfer(id),
  ]);

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Button variant="link" asChild className="h-auto p-0 text-eleva-neutral-900/60">
          <Link href="/admin/payments">
            <ArrowLeft aria-hidden />
            {t('back')}
          </Link>
        </Button>
        <SectionHeading title={t('title', { id: transferId })} description={t('description')} />
      </div>

      {transfer ? (
        <TransferDetailsClient transfer={transfer} />
      ) : (
        <EmptyState
          icon={SearchX}
          title={t('notFound.title')}
          description={t('notFound.description')}
        />
      )}
    </div>
  );
}
