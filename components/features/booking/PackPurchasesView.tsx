import { CancelPackDialog } from '@/components/features/cancellations/CancelPackDialog';
import {
  EmptyState,
  Panel,
  PanelRow,
  StatusBadge,
  type StatusTone,
} from '@/components/shared/page';
import { Progress } from '@/components/ui/progress';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/lib/utils/formatters';
import { Package, ShoppingBag } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

type PurchaseStatus = 'active' | 'fully_redeemed' | 'expired' | 'cancelled';

type Purchase = {
  id: string;
  buyerEmail: string;
  buyerName: string | null;
  buyerPhone: string | null;
  promotionCode: string;
  maxRedemptions: number;
  redemptionsUsed: number;
  status: PurchaseStatus;
  expiresAt: Date | null;
  createdAt: Date;
  currency: string;
  grossAmount: number;
  platformFeeAmount: number;
  netAmount: number;
  /** What the buyer got back (cents). */
  refundedAmount: number;
  packName: string;
  packSessionsCount: number;
};

interface PackPurchasesViewProps {
  purchases: Purchase[];
  /** The expert app's locale (getPrivateLocale). */
  locale: string;
}

const STATUS_TONES: Record<PurchaseStatus, StatusTone> = {
  active: 'success',
  fully_redeemed: 'neutral',
  expired: 'warning',
  cancelled: 'danger',
};

export async function PackPurchasesView({ purchases, locale }: PackPurchasesViewProps) {
  const t = await getTranslations({ locale, namespace: 'app.packs.purchases' });

  if (purchases.length === 0) {
    return (
      <EmptyState icon={ShoppingBag} title={t('emptyTitle')} description={t('emptyDescription')} />
    );
  }

  const intlLocale = getIntlLocale(locale);
  const dateFormat = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const money = (amount: number, currency: string) =>
    formatCurrency(amount, currency.toUpperCase(), intlLocale);
  const now = new Date();

  return (
    <Panel variant="list">
      {purchases.map((purchase) => {
        const remaining = purchase.maxRedemptions - purchase.redemptionsUsed;
        const progressPercent =
          purchase.maxRedemptions > 0
            ? (purchase.redemptionsUsed / purchase.maxRedemptions) * 100
            : 0;
        const isExpired = purchase.expiresAt && new Date(purchase.expiresAt) < now;
        const status: PurchaseStatus =
          isExpired && purchase.status === 'active' ? 'expired' : purchase.status;

        return (
          <PanelRow key={purchase.id} className="flex-col items-stretch gap-4 py-4">
            <div className="flex items-start gap-4">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full',
                  status === 'active'
                    ? 'bg-eleva-primary/10 text-eleva-primary'
                    : 'bg-eleva-neutral-900/5 text-eleva-neutral-900/50',
                )}
              >
                <Package className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-eleva-neutral-900">
                  {purchase.packName}
                </p>
                <p className="mt-0.5 truncate text-sm text-eleva-neutral-900/60">
                  {purchase.buyerName || purchase.buyerEmail}
                  {purchase.buyerName ? (
                    <span className="ml-1 text-xs">({purchase.buyerEmail})</span>
                  ) : null}
                  {purchase.buyerPhone ? (
                    <span className="ml-1 text-xs">· {purchase.buyerPhone}</span>
                  ) : null}
                </p>
              </div>
              <StatusBadge tone={STATUS_TONES[status]} dot={status === 'active'}>
                {t(`status.${status}`)}
              </StatusBadge>
            </div>

            <dl className="grid gap-3 text-sm sm:grid-cols-3 sm:pl-[52px]">
              <div>
                <dt className="text-eleva-neutral-900/60">{t('clientPaid')}</dt>
                <dd className="font-medium tabular-nums text-eleva-neutral-900">
                  {money(purchase.grossAmount, purchase.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-eleva-neutral-900/60">{t('youEarn')}</dt>
                <dd className="font-medium tabular-nums text-eleva-neutral-900">
                  {money(purchase.netAmount, purchase.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-eleva-neutral-900/60">{t('platformFee')}</dt>
                <dd className="font-medium tabular-nums text-eleva-neutral-900">
                  {money(purchase.platformFeeAmount, purchase.currency)}
                </dd>
              </div>
            </dl>

            <div className="space-y-2 sm:pl-[52px]">
              <div className="flex justify-between gap-4 text-sm">
                <span className="text-eleva-neutral-900/60">{t('sessionsUsed')}</span>
                <span className="font-medium tabular-nums text-eleva-neutral-900">
                  {t('usage', { used: purchase.redemptionsUsed, total: purchase.maxRedemptions })}
                  {remaining > 0 ? (
                    <span className="ml-1 font-normal text-eleva-neutral-900/60">
                      ({t('remaining', { count: remaining })})
                    </span>
                  ) : null}
                </span>
              </div>
              <Progress value={progressPercent} className="h-2" />
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-eleva-neutral-900/60 sm:pl-[52px]">
              <span>
                {t('purchased', { date: dateFormat.format(new Date(purchase.createdAt)) })}
              </span>
              {purchase.expiresAt ? (
                <span>
                  {t('expires', { date: dateFormat.format(new Date(purchase.expiresAt)) })}
                </span>
              ) : null}
              <span>
                {t('code')}: <span className="font-mono">{purchase.promotionCode}</span>
              </span>
              {purchase.refundedAmount > 0 ? (
                <span>
                  {t('refunded', { amount: money(purchase.refundedAmount, purchase.currency) })}
                </span>
              ) : null}
            </div>
            {purchase.status !== 'cancelled' ? (
              <div className="sm:pl-[52px]">
                <CancelPackDialog
                  packPurchaseId={purchase.id}
                  clientName={purchase.buyerName || purchase.buyerEmail}
                />
              </div>
            ) : null}
          </PanelRow>
        );
      })}
    </Panel>
  );
}
