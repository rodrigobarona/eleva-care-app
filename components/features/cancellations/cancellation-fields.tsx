'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { CANCELLATION_REASONS, type CancellationReason } from '@/lib/constants/cancellations';
import { getIntlLocale } from '@/lib/i18n/utils';
import { splitRefund } from '@/lib/payments/cancellation-math';
import { cn } from '@/lib/utils';
import { TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

/** Formats cents in the app's language. */
export function useMoney(currency: string) {
  const locale = useLocale();
  const format = new Intl.NumberFormat(getIntlLocale(locale), {
    style: 'currency',
    currency: currency.toUpperCase(),
  });
  return (cents: number) => format.format(cents / 100);
}

/** "12,50" or "12.50" → 1250; null when it isn't an amount. */
export function parseAmountToCents(value: string): number | null {
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

export function ReasonField({
  value,
  onChange,
}: {
  value: CancellationReason | null;
  onChange: (reason: CancellationReason) => void;
}) {
  const t = useTranslations('app.common.cancellation');
  return (
    <div className="space-y-2">
      <Label htmlFor="cancellation-reason">{t('reason.label')}</Label>
      <Select
        value={value ?? undefined}
        onValueChange={(next) => onChange(next as CancellationReason)}
      >
        <SelectTrigger id="cancellation-reason">
          <SelectValue placeholder={t('reason.placeholder')} />
        </SelectTrigger>
        <SelectContent>
          {CANCELLATION_REASONS.map((reason) => (
            <SelectItem key={reason} value={reason}>
              {t(`reason.options.${reason}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function NoteField({
  value,
  onChange,
  required,
}: {
  value: string;
  onChange: (note: string) => void;
  required: boolean;
}) {
  const t = useTranslations('app.common.cancellation');
  return (
    <div className="space-y-2">
      <Label htmlFor="cancellation-note">
        {t('note.label')}
        {required ? null : (
          <span className="ml-1 font-normal text-eleva-neutral-900/60">{t('note.optional')}</span>
        )}
      </Label>
      <Textarea
        id="cancellation-note"
        value={value}
        maxLength={1000}
        rows={3}
        placeholder={t('note.placeholder')}
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="text-xs text-eleva-neutral-900/60">{t('note.help')}</p>
    </div>
  );
}

/** A row of buttons acting as a radio group. */
export function ChoiceButtons<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-eleva-neutral-900">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              'rounded-md border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eleva-primary',
              value === option.value
                ? 'border-eleva-primary bg-eleva-primary text-white'
                : 'border-eleva-neutral-200 text-eleva-neutral-900 hover:bg-eleva-neutral-100',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Amount input with quick percentages of `base`. */
export function PartialAmountField({
  amountText,
  onAmountTextChange,
  base,
  max,
  currency,
}: {
  amountText: string;
  onAmountTextChange: (text: string) => void;
  /** What the percentages are of (what the client paid). */
  base: number;
  max: number;
  currency: string;
}) {
  const t = useTranslations('app.common.cancellation');
  const money = useMoney(currency);
  const cents = parseAmountToCents(amountText);
  const invalid = amountText !== '' && (cents === null || cents < 1 || cents > max);
  return (
    <div className="space-y-2">
      <Label htmlFor="cancellation-amount">{t('refund.amountLabel')}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="cancellation-amount"
          inputMode="decimal"
          className="w-32"
          value={amountText}
          aria-invalid={invalid}
          onChange={(event) => onAmountTextChange(event.target.value)}
        />
        <span className="text-sm text-eleva-neutral-900/60">{currency.toUpperCase()}</span>
        {[25, 50, 75].map((percent) => (
          <button
            key={percent}
            type="button"
            className="rounded-md border border-eleva-neutral-200 px-2 py-1 text-xs hover:bg-eleva-neutral-100"
            onClick={() =>
              onAmountTextChange(
                (Math.min(Math.round((base * percent) / 100), max) / 100).toFixed(2),
              )
            }
          >
            {percent}%
          </button>
        ))}
      </div>
      <p className={cn('text-xs', invalid ? 'text-eleva-danger' : 'text-eleva-neutral-900/60')}>
        {t('refund.amountHelp', { max: money(max) })}
      </p>
    </div>
  );
}

/** Who gives back what, as Stripe will do it (proportional to the refund). */
export function RefundBreakdown({
  charge,
  refundAmount,
  currency,
  freeBalance,
  showKeeps = true,
}: {
  charge: { grossAmount: number; alreadyRefunded: number; expertShare: number };
  refundAmount: number;
  currency: string;
  freeBalance: number | null;
  /** Hidden for a pack session (the expert keeps the rest of the pack). */
  showKeeps?: boolean;
}) {
  const t = useTranslations('app.common.cancellation');
  const money = useMoney(currency);
  const split = splitRefund({
    grossAmount: charge.grossAmount,
    alreadyRefunded: charge.alreadyRefunded,
    refundAmount,
    expertShare: charge.expertShare,
  });
  const fromFutureEarnings =
    refundAmount > 0 && freeBalance !== null && split.expertGivesBack > Math.max(freeBalance, 0);

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg bg-eleva-neutral-100/60 p-3 text-sm">
        <dt className="text-eleva-neutral-900/70">{t('breakdown.clientGets')}</dt>
        <dd className="text-right font-medium tabular-nums">{money(split.refundAmount)}</dd>
        <dt className="text-eleva-neutral-900/70">{t('breakdown.youGiveBack')}</dt>
        <dd className="text-right tabular-nums">{money(split.expertGivesBack)}</dd>
        <dt className="text-eleva-neutral-900/70">{t('breakdown.elevaGivesBack')}</dt>
        <dd className="text-right tabular-nums">{money(split.elevaGivesBack)}</dd>
        {showKeeps ? (
          <>
            <dt className="font-medium text-eleva-neutral-900">{t('breakdown.youKeep')}</dt>
            <dd className="text-right font-medium tabular-nums">{money(split.expertKeeps)}</dd>
          </>
        ) : null}
      </dl>
      <p className="text-xs text-eleva-neutral-900/60">{t('breakdown.stripeFee')}</p>
      {fromFutureEarnings ? (
        <div
          role="alert"
          className="flex gap-2 rounded-md border border-eleva-warning/40 bg-eleva-warning/10 p-3 text-sm text-eleva-neutral-900"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-eleva-warning" aria-hidden />
          <p>
            {t('breakdown.fromFutureEarnings', {
              amount: money(split.expertGivesBack - Math.max(freeBalance ?? 0, 0)),
            })}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** Message for a failed cancellation (codes from server/cancellations.ts and its actions). */
export function useCancellationErrorMessage() {
  const t = useTranslations('app.common.cancellation.errors');
  return (code: string) => {
    switch (code) {
      case 'NOT_FOUND':
      case 'ALREADY_CANCELLED':
      case 'SESSION_STARTED':
      case 'PAYMENT_NOT_SETTLED':
      case 'DISPUTED':
      case 'FULL_REFUND_REQUIRED':
      case 'UNUSED_REFUND_REQUIRED':
      case 'AMOUNT_OUT_OF_RANGE':
      case 'IN_PROGRESS':
      case 'REFUND_REJECTED':
      case 'VALIDATION_ERROR':
      case 'UNAUTHORIZED':
        return t(code);
      default:
        return t('ERROR');
    }
  };
}
