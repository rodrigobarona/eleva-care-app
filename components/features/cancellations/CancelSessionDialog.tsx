'use client';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { allowsPartialRefund, type CancellationReason } from '@/lib/constants/cancellations';
import type { RefundMode } from '@/lib/payments/cancellation-math';
import { cancelSessionAction, getSessionCancellationPreview } from '@/server/actions/cancellations';
import type { SessionCancellationPreview } from '@/server/cancellations';
import { CalendarX2, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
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
  | { status: 'ready'; preview: SessionCancellationPreview };

/**
 * "Cancel session" on a booked session: the expert picks a reason and, for a
 * paid session, how much the client gets back (all of it when the expert
 * can't do the session). The client and the expert get an email and the
 * calendar invite is removed.
 */
export function CancelSessionDialog({
  meetingId,
  clientName,
}: {
  meetingId: string;
  clientName: string;
}) {
  const t = useTranslations('app.common.cancellation');
  const errorMessage = useCancellationErrorMessage();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PreviewState>({ status: 'idle' });
  const [reason, setReason] = useState<CancellationReason | null>(null);
  const [mode, setMode] = useState<RefundMode>('full');
  const [amountText, setAmountText] = useState('');
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();

  const reset = () => {
    setState({ status: 'idle' });
    setReason(null);
    setMode('full');
    setAmountText('');
    setNote('');
  };

  const handleOpenChange = (next: boolean) => {
    if (pending) return;
    setOpen(next);
    if (!next) {
      reset();
      return;
    }
    setState({ status: 'loading' });
    void getSessionCancellationPreview(meetingId)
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
          <CalendarX2 aria-hidden />
          {t('session.open')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('session.title')}</DialogTitle>
          <DialogDescription>{t('session.description', { clientName })}</DialogDescription>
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
          <SessionForm
            preview={state.preview}
            reason={reason}
            onReasonChange={(next) => {
              setReason(next);
              if (!allowsPartialRefund(next)) setMode('full');
            }}
            mode={mode}
            onModeChange={setMode}
            amountText={amountText}
            onAmountTextChange={setAmountText}
            note={note}
            onNoteChange={setNote}
            pending={pending}
            onCancel={() => handleOpenChange(false)}
            onSubmit={(effectiveMode, refundAmount) =>
              startTransition(async () => {
                const result = await cancelSessionAction({
                  meetingId,
                  reason: reason!,
                  refundMode: effectiveMode,
                  refundAmount: effectiveMode === 'partial' ? refundAmount : undefined,
                  note: note.trim() || undefined,
                });
                if (!result.ok) {
                  toast.error(errorMessage(result.code));
                  return;
                }
                toast.success(t('session.done'));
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

function SessionForm({
  preview,
  reason,
  onReasonChange,
  mode,
  onModeChange,
  amountText,
  onAmountTextChange,
  note,
  onNoteChange,
  pending,
  onCancel,
  onSubmit,
}: {
  preview: SessionCancellationPreview;
  reason: CancellationReason | null;
  onReasonChange: (reason: CancellationReason) => void;
  mode: RefundMode;
  onModeChange: (mode: RefundMode) => void;
  amountText: string;
  onAmountTextChange: (text: string) => void;
  note: string;
  onNoteChange: (note: string) => void;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (mode: RefundMode, refundAmount: number) => void;
}) {
  const t = useTranslations('app.common.cancellation');
  const money = useMoney(preview.currency);
  const refundable = preview.maxRefund > 0 && preview.charge !== null;
  const locked = reason !== null && !allowsPartialRefund(reason);
  const effectiveMode: RefundMode = !refundable ? 'none' : locked ? 'full' : mode;
  const partialCents = parseAmountToCents(amountText);
  const refundAmount =
    effectiveMode === 'full'
      ? preview.maxRefund
      : effectiveMode === 'partial'
        ? (partialCents ?? 0)
        : 0;
  const amountValid =
    effectiveMode !== 'partial' ||
    (partialCents !== null && partialCents >= 1 && partialCents <= preview.maxRefund);
  const noteRequired = reason === 'other';
  const canSubmit =
    reason !== null && amountValid && (!noteRequired || note.trim().length > 0) && !pending;

  return (
    <div className="space-y-5">
      <ReasonField value={reason} onChange={onReasonChange} />

      {preview.payment === 'free' ? (
        <p className="text-sm text-eleva-neutral-900/70">{t('session.free')}</p>
      ) : preview.payment === 'awaiting_payment' ? (
        <p className="text-sm text-eleva-neutral-900/70">{t('session.awaitingPayment')}</p>
      ) : !refundable ? (
        <p className="text-sm text-eleva-neutral-900/70">{t('session.nothingToRefund')}</p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-eleva-neutral-900/70">
            {preview.payment === 'pack'
              ? t('session.paidWithPack', {
                  pack: preview.packName ?? '',
                  amount: money(preview.paidAmount),
                })
              : t('session.paid', { amount: money(preview.paidAmount) })}
          </p>
          {locked ? (
            <p className="rounded-md bg-eleva-primary/5 p-3 text-sm text-eleva-neutral-900">
              {t('refund.lockedFull', { amount: money(preview.maxRefund) })}
            </p>
          ) : (
            <ChoiceButtons<RefundMode>
              label={t('refund.label')}
              value={effectiveMode}
              onChange={onModeChange}
              options={[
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
              base={preview.paidAmount}
              max={preview.maxRefund}
              currency={preview.currency}
            />
          ) : null}
          {preview.charge && amountValid ? (
            <RefundBreakdown
              charge={preview.charge}
              refundAmount={refundAmount}
              currency={preview.currency}
              freeBalance={preview.freeBalance}
              showKeeps={preview.payment !== 'pack'}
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
      )}

      <NoteField value={note} onChange={onNoteChange} required={noteRequired} />

      <p className="text-xs text-eleva-neutral-900/60">{t('session.whatHappens')}</p>

      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          {t('keep')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={!canSubmit}
          onClick={() => onSubmit(effectiveMode, refundAmount)}
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {refundAmount > 0
            ? t('session.confirmWithRefund', { amount: money(refundAmount) })
            : t('session.confirm')}
        </Button>
      </DialogFooter>
    </div>
  );
}
