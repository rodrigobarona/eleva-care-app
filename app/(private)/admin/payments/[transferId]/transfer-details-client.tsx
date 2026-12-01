'use client';

import { Callout, Panel, PanelHeader } from '@/components/shared/page';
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
import { Textarea } from '@/components/ui/textarea';
import { cn, formatCurrency } from '@/lib/utils';
import type { PaymentTransfer } from '@/server/admin/payment-transfers';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  type LucideIcon,
  ShieldAlert,
  ThumbsUp,
  User,
  XCircle,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { TransferStatusBadge, useDateTimeFormatter } from '../transfer-status';

const STATUS_ICONS: Record<string, LucideIcon> = {
  PENDING: Clock,
  APPROVED: ThumbsUp,
  COMPLETED: CheckCircle2,
  FAILED: XCircle,
};

const TIMELINE_TONES = {
  info: 'bg-eleva-primary/10 text-eleva-primary',
  neutral: 'bg-eleva-neutral-900/5 text-eleva-neutral-900/70',
  success: 'bg-eleva-success/10 text-eleva-success',
  warning: 'bg-eleva-warning/10 text-eleva-warning',
  danger: 'bg-eleva-danger/10 text-eleva-danger',
} as const;

/** Reads the API's error message, falling back to a translated one. */
async function apiError(response: Response, fallback: string) {
  try {
    const body = await response.json();
    return typeof body.error === 'string' ? body.error : fallback;
  } catch {
    return fallback;
  }
}

function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-sm font-medium text-eleva-neutral-900/60">{label}</p>
      <div className="mt-0.5 text-sm text-eleva-neutral-900">{children}</div>
    </div>
  );
}

function TimelineItem({
  icon: Icon,
  tone,
  title,
  time,
  children,
}: {
  icon: LucideIcon;
  tone: keyof typeof TIMELINE_TONES;
  title: ReactNode;
  time: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-4">
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full',
          TIMELINE_TONES[tone],
        )}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-eleva-neutral-900">{title}</p>
        <p className="text-sm text-eleva-neutral-900/60">{time}</p>
        {children}
      </div>
    </li>
  );
}

export function TransferDetailsClient({ transfer }: { transfer: PaymentTransfer }) {
  const t = useTranslations('app.admin.transfer');
  const tCommon = useTranslations('app.common');
  const router = useRouter();
  const { intlLocale, formatDateTime } = useDateTimeFormatter();
  const [isApproving, startApproving] = useTransition();
  const [isSaving, startSaving] = useTransition();
  const [notes, setNotes] = useState(transfer.adminNotes || '');
  const [requiresApproval, setRequiresApproval] = useState(Boolean(transfer.requiresApproval));
  const [openDialog, setOpenDialog] = useState(false);

  const money = (amount: number) => formatCurrency(amount, transfer.currency, intlLocale);
  const retryCount = transfer.retryCount ?? 0;
  const StatusIcon = STATUS_ICONS[transfer.status];

  const handleApprove = () => {
    startApproving(async () => {
      try {
        const response = await fetch('/api/admin/payment-transfers/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transferId: transfer.id, notes: notes.trim() || undefined }),
        });
        if (!response.ok) throw new Error(await apiError(response, t('approveError')));

        toast.success(t('approved'));
        router.refresh();
      } catch (error) {
        console.error('Error approving transfer:', error);
        toast.error(error instanceof Error ? error.message : t('approveError'));
      } finally {
        setOpenDialog(false);
      }
    });
  };

  const handleSaveSettings = () => {
    startSaving(async () => {
      try {
        const response = await fetch('/api/admin/payment-transfers', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transferId: transfer.id,
            requiresApproval,
            adminNotes: notes.trim() || null,
          }),
        });
        if (!response.ok) throw new Error(await apiError(response, t('settingsError')));

        toast.success(t('settingsSaved'));
        router.refresh();
      } catch (error) {
        console.error('Error updating transfer settings:', error);
        toast.error(error instanceof Error ? error.message : t('settingsError'));
      }
    });
  };

  return (
    <div className="space-y-6">
      {transfer.status === 'FAILED' ? (
        <Callout tone="danger" title={t('failedTitle')}>
          {t('failedDescription', { error: transfer.stripeErrorMessage || t('unknownError') })}
          {retryCount > 0 ? ` (${t('retryAttempts', { count: retryCount })})` : null}
        </Callout>
      ) : null}

      {transfer.requiresApproval && transfer.status === 'PENDING' ? (
        <Callout tone="warning" icon={ShieldAlert} title={t('approvalTitle')}>
          {t('approvalDescription')}
        </Callout>
      ) : null}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Transfer details */}
        <Panel className="space-y-5">
          <PanelHeader
            title={t('details.title')}
            description={t('details.description')}
            actions={
              <TransferStatusBadge
                status={transfer.status}
                icon={StatusIcon ? <StatusIcon className="size-3" aria-hidden /> : undefined}
              />
            }
          />
          <div className="grid grid-cols-2 gap-4">
            <Field label={t('details.id')}>{transfer.id}</Field>
            <Field label={t('details.status')}>{transfer.status}</Field>
            <Field label={t('details.amount')}>
              <span className="font-semibold tabular-nums">{money(transfer.amount)}</span>
            </Field>
            <Field label={t('details.platformFee')}>
              <span className="tabular-nums">{money(transfer.platformFee)}</span>
            </Field>
            <Field label={t('details.sessionTime')}>
              {formatDateTime(transfer.sessionStartTime)}
            </Field>
            <Field label={t('details.scheduledTransfer')}>
              {formatDateTime(transfer.scheduledTransferTime)}
            </Field>
          </div>

          {transfer.guestName || transfer.guestEmail || transfer.serviceName ? (
            <div className="grid grid-cols-2 gap-4 border-t border-eleva-neutral-200 pt-5">
              {transfer.guestName ? (
                <Field label={t('details.customer')}>{transfer.guestName}</Field>
              ) : null}
              {transfer.guestEmail ? (
                <Field label={t('details.customerEmail')}>
                  <span className="break-all">{transfer.guestEmail}</span>
                </Field>
              ) : null}
              {transfer.serviceName ? (
                <Field label={t('details.service')}>{transfer.serviceName}</Field>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-4 border-t border-eleva-neutral-200 pt-5">
            <Field label={t('details.paymentIntentId')}>
              <span className="break-all font-mono text-xs">{transfer.paymentIntentId}</span>
            </Field>
            {transfer.transferId ? (
              <Field label={t('details.transferId')}>
                <span className="break-all font-mono text-xs">{transfer.transferId}</span>
              </Field>
            ) : null}
          </div>
        </Panel>

        {/* Expert and actions */}
        <Panel className="flex flex-col gap-5">
          <PanelHeader title={t('expert.title')} description={t('expert.description')} />
          <div>
            <p className="mb-2 flex items-center gap-1 text-sm font-medium text-eleva-neutral-900/60">
              <User className="size-4" aria-hidden />
              {t('expert.details')}
            </p>
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="inline font-medium">{t('expert.expertId')}:</dt>{' '}
                <dd className="inline break-all font-mono text-xs">{transfer.expertClerkUserId}</dd>
              </div>
              <div>
                <dt className="inline font-medium">{t('expert.connectAccount')}:</dt>{' '}
                <dd className="inline break-all font-mono text-xs">
                  {transfer.expertConnectAccountId}
                </dd>
              </div>
              <div>
                <dt className="inline font-medium">{t('expert.eventId')}:</dt>{' '}
                <dd className="inline break-all font-mono text-xs">{transfer.eventId}</dd>
              </div>
            </dl>
          </div>

          <div className="space-y-2 border-t border-eleva-neutral-200 pt-5">
            <Label htmlFor="transfer-notes">{t('expert.notes')}</Label>
            <Textarea
              id="transfer-notes"
              placeholder={t('expert.notesPlaceholder')}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className="max-h-32"
            />
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="transfer-requires-approval"
              checked={requiresApproval}
              onCheckedChange={(checked) => setRequiresApproval(checked === true)}
            />
            <Label htmlFor="transfer-requires-approval">{t('expert.requiresApproval')}</Label>
          </div>

          <div className="mt-auto flex flex-wrap justify-between gap-2 border-t border-eleva-neutral-200 pt-5">
            <Button variant="outline" onClick={handleSaveSettings} loading={isSaving}>
              {isSaving ? tCommon('saving') : t('saveSettings')}
            </Button>

            {transfer.status === 'PENDING' ? (
              <Dialog open={openDialog} onOpenChange={setOpenDialog}>
                <DialogTrigger asChild>
                  <Button disabled={isApproving}>{t('approve')}</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{t('approveDialog.title')}</DialogTitle>
                    <DialogDescription>{t('approveDialog.description')}</DialogDescription>
                  </DialogHeader>
                  <div className="py-2">
                    <p className="mb-2 text-sm font-medium">{t('approveDialog.details')}</p>
                    <ul className="space-y-1 text-sm">
                      <li>
                        <span className="text-eleva-neutral-900/60">{t('details.amount')}:</span>{' '}
                        {money(transfer.amount)}
                      </li>
                      <li>
                        <span className="text-eleva-neutral-900/60">{t('expert.expertId')}:</span>{' '}
                        {transfer.expertClerkUserId}
                      </li>
                      <li>
                        <span className="text-eleva-neutral-900/60">
                          {t('details.sessionTime')}:
                        </span>{' '}
                        {formatDateTime(transfer.sessionStartTime)}
                      </li>
                    </ul>
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => setOpenDialog(false)}
                      disabled={isApproving}
                    >
                      {tCommon('cancel')}
                    </Button>
                    <Button onClick={handleApprove} loading={isApproving}>
                      {isApproving ? t('approving') : t('approve')}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            ) : null}
          </div>
        </Panel>
      </div>

      {/* Timeline */}
      <Panel className="space-y-5">
        <PanelHeader title={t('timeline.title')} />
        <ol className="space-y-4">
          <TimelineItem
            icon={CreditCard}
            tone="info"
            title={t('timeline.paymentReceived')}
            time={formatDateTime(transfer.created)}
          />

          {transfer.adminUserId ? (
            <TimelineItem
              icon={User}
              tone="neutral"
              title={t('timeline.adminUpdated')}
              time={formatDateTime(transfer.updated)}
            >
              {transfer.adminNotes ? (
                <p className="mt-1 rounded-md bg-eleva-neutral-900/5 p-2 text-sm">
                  {transfer.adminNotes}
                </p>
              ) : null}
            </TimelineItem>
          ) : null}

          {transfer.status === 'COMPLETED' && transfer.transferId ? (
            <TimelineItem
              icon={Banknote}
              tone="success"
              title={t('timeline.fundsTransferred')}
              time={formatDateTime(transfer.updated)}
            >
              <p className="mt-1 text-sm font-medium">
                {t('details.transferId')}:{' '}
                <span className="font-mono text-xs">{transfer.transferId}</span>
              </p>
            </TimelineItem>
          ) : null}

          {transfer.status === 'FAILED' ? (
            <TimelineItem
              icon={AlertCircle}
              tone="danger"
              title={t('timeline.failed')}
              time={formatDateTime(transfer.updated)}
            >
              <div className="mt-1 rounded-md bg-eleva-danger/5 p-2 text-sm text-eleva-danger">
                {transfer.stripeErrorCode ? (
                  <span className="block font-mono text-xs">
                    {t('timeline.errorCode', { code: transfer.stripeErrorCode })}
                  </span>
                ) : null}
                {transfer.stripeErrorMessage}
              </div>
              <p className="mt-2 text-sm">{t('retryAttempts', { count: retryCount })}</p>
            </TimelineItem>
          ) : null}

          {transfer.status === 'PENDING' ? (
            <TimelineItem
              icon={Clock}
              tone="warning"
              title={t('timeline.scheduled')}
              time={formatDateTime(transfer.scheduledTransferTime)}
            >
              {transfer.requiresApproval ? (
                <p className="mt-1 text-sm text-eleva-warning">{t('timeline.requiresApproval')}</p>
              ) : null}
            </TimelineItem>
          ) : null}
        </ol>
      </Panel>
    </div>
  );
}
