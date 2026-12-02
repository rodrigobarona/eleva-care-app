'use client';

import { Button } from '@/components/ui/button';
import { adminConfirmBillingProfile, adminSyncFeeInvoices } from '@/server/actions/invoicing';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { toast } from 'sonner';

/** Reads the fee invoices from TOConline again and stores the new ones. */
export function SyncInvoicesButton() {
  const t = useTranslations('app.admin.invoices.connection');
  const router = useRouter();
  const [isSyncing, startSync] = useTransition();

  const sync = () =>
    startSync(async () => {
      const result = await adminSyncFeeInvoices();
      if (!result.ok) {
        toast.error(t(`errors.${result.error}`));
        return;
      }
      toast.success(t('synced', { found: result.found, added: result.added }));
      if (result.unlinked > 0) toast.warning(t('syncedUnlinked', { count: result.unlinked }));
      router.refresh();
    });

  return (
    <Button type="button" variant="outline" size="sm" onClick={sync} disabled={isSyncing}>
      {isSyncing ? t('syncing') : t('sync')}
    </Button>
  );
}

/** Marks an expert's invoice details as checked by this admin. */
export function ConfirmDetailsButton({
  clerkUserId,
  expertName,
  seenAt,
}: {
  clerkUserId: string;
  expertName: string;
  /** When the details shown on the page were last saved (ISO). */
  seenAt: string;
}) {
  const t = useTranslations('app.admin.invoices.details');
  const router = useRouter();
  const [isConfirming, startConfirm] = useTransition();

  const confirm = () =>
    startConfirm(async () => {
      const result = await adminConfirmBillingProfile({ clerkUserId, seenAt });
      if (result.ok) toast.success(t('confirmed'));
      else toast.error(t(`errors.${result.error}`));
      router.refresh();
    });

  return (
    <Button
      type="button"
      size="sm"
      onClick={confirm}
      disabled={isConfirming}
      aria-label={t('confirmLabel', { name: expertName })}
    >
      {isConfirming ? t('confirming') : t('confirm')}
    </Button>
  );
}
