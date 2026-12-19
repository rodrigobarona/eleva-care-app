'use client';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { allowsPartialRefund, type CancellationReason } from '@/lib/constants/cancellations';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cancelPackAction, getPackCancellationPreview } from '@/server/actions/cancellations';
import type { PackCancellationPreview, PackRefundMode } from '@/server/cancellations';
import { Loader2, PackageX } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import {
  ChoiceButtons,
  NoteField,
  parseAmountToCents,
  PartialAmountField,
  ReasonField,
  RefundBreakdown,
  useCancellationErrorMessage,
  useMoney,
} from './cancellation-fields';

type PreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; code: string }
  | { status: 'ready'; preview: PackCancellationPreview };

/**
 * "Cancel pack" on a pack sale: the pack code stops working, and the expert
 * chooses the refund (the unused sessions when they can't provide them) and
 * whether sessions already booked with the pack still happen.
 */
export function CancelPackDialog({
  packPurchaseId,
  clientName,
}: {
  packPurchaseId: string;
  clientName: string;
}) {
  const t = useTranslations('app.common.cancellation');
  const errorMessage = useCancellationErrorMessage();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PreviewState>({ status: 'idle' });
  const [reason, setReason] = useState<CancellationReason | null>(null);
  const [mode, setMode] = useState<PackRefundMode>('unused');
  const [amountText, setAmountText] = useState('');
  const [note, setNote] = useState('');
  const [cancelUpcoming, setCancelUpcoming] = useState(true);
  const [pending, startTransition] = useTransition();

  const reset = () => {
    setState({ status: 'idle' });
    setReason(null);
    setMode('unused');
    setAmountText('');
    setNote('');
    setCancelUpcoming(true);
  };

  const handleOpenChange = (next: boolean) => {
    if (pending) return;
    setOpen(next);
    if (!next) {
      reset();
      return;
    }
    setState({ status: 'loading' });
    void getPackCancellationPreview(packPurchaseId)
      .then((result) =>
        setState(
          result.ok
            ? { status: 'ready', preview: result.preview }
            : { status: 'error', code: result.code },
        ),
      )
      .catch(() => setState({ status: 'error', code: 'ERROR' }));
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="destructiveGhost" size="sm">
          <PackageX aria-hidden />
          {t('pack.open')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('pack.title')}</DialogTitle>
          <DialogDescription>{t('pack.description', { clientName })}</DialogDescription>
        </DialogHeader>

        {state.status === 'loading' || state.status === 'idle' ? (
          <div className="flex items-center gap-2 py-6 text-sm text-eleva-neutral-900/70">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('loading')}
          </div>
        ) : state.status === 'error' ? (
          <p role="alert" className="py-4 text-sm text-eleva-danger">
            {errorMessage(state.code)}
          </p>
        ) : (
          <PackForm
            preview={state.preview}
            reason={reason}
            onReasonChange={setReason}
            mode={mode}
            onModeChange={setMode}
            amountText={amountText}
            onAmountTextChange={setAmountText}
            note={note}
            onNoteChange={setNote}
            cancelUpcoming={cancelUpcoming}
            onCancelUpcomingChange={setCancelUpcoming}
            pending={pending}
            onCancel={() => handleOpenChange(false)}
            onSubmit={(effectiveMode, refundAmount) =>
              startTransition(async () => {
                const result = await cancelPackAction({
                  packPurchaseId,
                  reason: reason!,
                  refundMode: effectiveMode,
                  refundAmount: effectiveMode === 'partial' ? refundAmount : undefined,
                  note: note.trim() || undefined,
                  cancelUpcomingSessions: cancelUpcoming,
                });
                if (!result.ok) {
                  toast.error(errorMessage(result.code));
                  return;
                }
                toast.success(t('pack.done'));
                if (!result.calendarRemoved) toast.warning(t('calendarNotRemoved'));
                setOpen(false);
                reset();
              })
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PackForm({
  preview,
  reason,
  onReasonChange,
  mode,
  onModeChange,
  amountText,
  onAmountTextChange,
  note,
  onNoteChange,
  cancelUpcoming,
  onCancelUpcomingChange,
  pending,
  onCancel,
  onSubmit,
}: {
  preview: PackCancellationPreview;
  reason: CancellationReason | null;
  onReasonChange: (reason: CancellationReason) => void;
  mode: PackRefundMode;
  onModeChange: (mode: PackRefundMode) => void;
  amountText: string;
  onAmountTextChange: (text: string) => void;
  note: string;
  onNoteChange: (note: string) => void;
  cancelUpcoming: boolean;
  onCancelUpcomingChange: (value: boolean) => void;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (mode: PackRefundMode, refundAmount: number) => void;
}) {
  const t = useTranslations('app.common.cancellation');
  const locale = useLocale();
  const money = useMoney(preview.currency);
  const dateFormat = new Intl.DateTimeFormat(getIntlLocale(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const refundable = preview.maxRefund > 0 && preview.payment !== 'free';
  // The expert can't continue: the client gets back the sessions they won't have.
  const locked = reason !== null && !allowsPartialRefund(reason);
  const effectiveMode: PackRefundMode = !refundable ? 'none' : locked ? 'unused' : mode;
  const partialCents = parseAmountToCents(amountText);
  const cancelsUpcoming = cancelUpcoming && preview.upcomingSessions.length > 0;
  const sessionsUsed = cancelsUpcoming
    ? preview.sessionsUsedIfUpcomingCancelled
    : preview.sessionsUsed;
  const unusedValue = cancelsUpcoming
    ? preview.unusedValueIfUpcomingCancelled
    : preview.unusedValue;
  const refundAmount =
    effectiveMode === 'full'
      ? preview.maxRefund
      : effectiveMode === 'unused'
        ? unusedValue
        : effectiveMode === 'partial'
          ? (partialCents ?? 0)
          : 0;
  const amountValid =
    effectiveMode !== 'partial' ||
    (partialCents !== null && partialCents >= 1 && partialCents <= preview.maxRefund);
  const noteRequired = reason === 'other';
  const canSubmit =
    reason !== null && amountValid && (!noteRequired || note.trim().length > 0) && !pending;
  const unused = Math.max(preview.sessionsTotal - sessionsUsed, 0);

  return (
    <div className="space-y-5">
      <p className="text-sm text-eleva-neutral-900/70">
        {t('pack.summary', {
          pack: preview.packName,
          used: preview.sessionsUsed,
          total: preview.sessionsTotal,
          amount: money(preview.grossAmount),
        })}
      </p>

      <ReasonField value={reason} onChange={onReasonChange} />

      {refundable ? (
        <div className="space-y-4">
          {locked ? (
            <p className="rounded-md bg-eleva-primary/5 p-3 text-sm text-eleva-neutral-900">
              {t('pack.lockedUnused', { count: unused, amount: money(unusedValue) })}
            </p>
          ) : (
            <ChoiceButtons<PackRefundMode>
              label={t('refund.label')}
              value={effectiveMode}
              onChange={onModeChange}
              options={[
                {
                  value: 'unused',
                  label: t('pack.unused', { count: unused, amount: money(unusedValue) }),
                },
                { value: 'full', label: t('refund.full', { amount: money(preview.maxRefund) }) },
                { value: 'partial', label: t('refund.partial') },
                { value: 'none', label: t('refund.none') },
              ]}
            />
          )}
          {effectiveMode === 'partial' ? (
            <PartialAmountField
              amountText={amountText}
              onAmountTextChange={onAmountTextChange}
              base={preview.grossAmount}
              max={preview.maxRefund}
              currency={preview.currency}
            />
          ) : null}
          {amountValid ? (
            <RefundBreakdown
              charge={{
                grossAmount: preview.grossAmount,
                alreadyRefunded: preview.alreadyRefunded,
                expertShare: preview.expertShare,
              }}
              refundAmount={refundAmount}
              currency={preview.currency}
              freeBalance={preview.freeBalance}
            />
          ) : null}
          {refundAmount > 0 ? (
            <p className="text-xs text-eleva-neutral-900/60">
              {preview.payment === 'multibanco'
                ? t('refund.timingMultibanco')
                : t('refund.timingCard')}
            </p>
          ) : null}
        </div>
      ) : null}

      {preview.upcomingSessions.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-eleva-neutral-200 p-3">
          <div className="flex items-start gap-2">
            <Checkbox
              id="cancel-upcoming"
              checked={cancelUpcoming}
              onCheckedChange={(checked) => onCancelUpcomingChange(checked === true)}
            />
            <Label htmlFor="cancel-upcoming" className="leading-snug">
              {t('pack.cancelUpcoming', { count: preview.upcomingSessions.length })}
            </Label>
          </div>
          <ul className="space-y-0.5 pl-6 text-sm text-eleva-neutral-900/70">
            {preview.upcomingSessions.map((session) => (
              <li key={session.meetingId}>{dateFormat.format(new Date(session.startTime))}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {preview.unlinkedSessions > 0 ? (
        <p className="rounded-md border border-eleva-warning/40 bg-eleva-warning/10 p-3 text-sm">
          {t('pack.unlinkedSessions', { count: preview.unlinkedSessions })}
        </p>
      ) : null}

      <NoteField value={note} onChange={onNoteChange} required={noteRequired} />

      <p className="text-xs text-eleva-neutral-900/60">{t('pack.whatHappens')}</p>

      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          {t('keepPack')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={!canSubmit}
          onClick={() => onSubmit(effectiveMode, refundAmount)}
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {refundAmount > 0
            ? t('pack.confirmWithRefund', { amount: money(refundAmount) })
            : t('pack.confirm')}
        </Button>
      </DialogFooter>
    </div>
  );
}
