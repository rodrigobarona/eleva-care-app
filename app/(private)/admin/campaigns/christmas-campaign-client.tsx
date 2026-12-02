'use client';

import { EmailPreviewDialog } from '@/components/features/campaigns/EmailPreviewDialog';
import {
  EmptyState,
  Panel,
  SectionHeading,
  StatusBadge,
  type StatusTone,
} from '@/components/shared/page';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  CAMPAIGN_LOCALES,
  type CampaignLocale,
  CHRISTMAS_NOTE_MAX_LENGTH,
} from '@/lib/campaigns/christmas-2026';
import {
  adminPreviewRecipient,
  adminSaveChristmasNote,
  adminSendChristmasCampaign,
  adminSendChristmasTest,
  adminSetRecipientExcluded,
  adminSetRecipientLanguage,
} from '@/server/actions/christmas-campaign';
import type {
  CampaignExpert,
  ChristmasCampaignData,
  RecipientStatus,
} from '@/server/campaigns/christmas-2026';
import { Eye, Loader2, Pencil, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import React from 'react';
import { toast } from 'sonner';

import { useDateTimeFormatter } from '../payments/transfer-status';

const RECIPIENT_TONES: Record<RecipientStatus, StatusTone> = {
  ready: 'info',
  waiting: 'warning',
  excluded: 'neutral',
  sending: 'info',
  sent: 'success',
  failed: 'danger',
};
const NOTE_TONES: Record<'draft' | 'approved' | 'declined' | 'none', StatusTone> = {
  draft: 'warning',
  approved: 'success',
  declined: 'neutral',
  none: 'neutral',
};
const SUMMARY_STATUSES = ['ready', 'waiting', 'excluded', 'sent', 'failed'] as const;
const ALL = 'all';
const ERROR_KEYS = [
  'notAuthorized',
  'notFound',
  'invalid',
  'notesRequired',
  'noApprovedNotes',
  'noRecipient',
  'noAdminEmail',
  'failed',
] as const;
const isErrorKey = (error: string): error is (typeof ERROR_KEYS)[number] =>
  (ERROR_KEYS as readonly string[]).includes(error);

type NoteIntent = 'draft' | 'approve' | 'decline';
type Result = { ok: true } | { ok: false; error: string };

export function ChristmasCampaignClient({
  data,
  plannedSend,
}: {
  data: ChristmasCampaignData;
  /** "Thursday, 18 December, 10:00" (Lisbon). */
  plannedSend: string;
}) {
  const t = useTranslations('app.admin.campaigns');
  const { formatDateTime } = useDateTimeFormatter();
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);

  const [editing, setEditing] = React.useState<CampaignExpert | null>(null);
  const [draft, setDraft] = React.useState<Record<CampaignLocale, string>>({ pt: '', en: '' });

  const [preview, setPreview] = React.useState<{
    open: boolean;
    title: string;
    description?: string;
    html: string | null;
  }>({ open: false, title: '', html: null });

  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [statusFilter, setStatusFilter] = React.useState<RecipientStatus | typeof ALL>(ALL);
  const [search, setSearch] = React.useState('');

  const { recipients, experts, unsubscribedCount } = data;
  const expertsById = React.useMemo(
    () => new Map(experts.map((expert) => [expert.clerkUserId, expert])),
    [experts],
  );
  // What "Send" will send: ready recipients, plus failed ones (retried).
  const ready = recipients.filter(
    (recipient) => recipient.status === 'ready' || recipient.status === 'failed',
  );
  const testable = recipients.filter((recipient) => recipient.approvedExpertIds.length > 0);
  const [testEmail, setTestEmail] = React.useState<string>(testable[0]?.email ?? '');

  const counts = (status: RecipientStatus) => {
    const list = recipients.filter((recipient) => recipient.status === status);
    return {
      total: list.length,
      pt: list.filter((recipient) => recipient.language === 'pt').length,
      en: list.filter((recipient) => recipient.language === 'en').length,
    };
  };

  const visibleRecipients = recipients.filter((recipient) => {
    if (statusFilter !== ALL && recipient.status !== statusFilter) return false;
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return (
      recipient.email.includes(query) ||
      (recipient.firstName ?? '').toLowerCase().includes(query) ||
      recipient.expertIds.some((id) => expertsById.get(id)?.name.toLowerCase().includes(query))
    );
  });

  const errorMessage = (error: string) =>
    isErrorKey(error) ? t(`errors.${error}`) : t('errors.generic', { message: error });

  /** Runs an action, shows its error or success, and reloads the page's data. */
  const run = async (key: string, action: () => Promise<Result>, success?: string) => {
    setBusy(key);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(errorMessage(result.error));
        return false;
      }
      if (success) toast.success(success);
      router.refresh();
      return true;
    } catch {
      toast.error(t('errors.failed'));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const saveNote = async (expert: CampaignExpert, intent: NoteIntent, notes = draft) => {
    const ok = await run(
      `note:${expert.clerkUserId}`,
      () =>
        adminSaveChristmasNote({
          expertClerkUserId: expert.clerkUserId,
          intent,
          notePt: notes.pt,
          noteEn: notes.en,
        }),
      t(`experts.saved.${intent}`, { name: expert.name }),
    );
    if (ok) setEditing(null);
  };

  const notesOf = (expert: CampaignExpert) => ({
    pt: expert.note?.notePt ?? '',
    en: expert.note?.noteEn ?? '',
  });

  const openEdit = (expert: CampaignExpert) => {
    setDraft(notesOf(expert));
    setEditing(expert);
  };

  const openPreview = async (email: string) => {
    setPreview({ open: true, title: t('recipients.previewTitle', { email }), html: null });
    const result = await adminPreviewRecipient({ email });
    if (!result.ok) {
      setPreview((current) => ({ ...current, open: false }));
      toast.error(errorMessage(result.error));
      return;
    }
    setPreview({
      open: true,
      title: t('recipients.previewTitle', { email }),
      description: [
        result.from ? t('recipients.from', { from: result.from }) : t('recipients.fromMissing'),
        t('recipients.subject', { subject: result.subject }),
      ].join(' · '),
      html: result.html,
    });
  };

  const sendTest = async () => {
    setBusy('test');
    try {
      const result = await adminSendChristmasTest({ email: testEmail || undefined });
      if (result.ok) {
        toast.success(t('send.testSent', { to: result.to, recipient: result.recipientEmail }));
      } else {
        toast.error(errorMessage(result.error));
      }
    } catch {
      toast.error(t('errors.failed'));
    } finally {
      setBusy(null);
    }
  };

  const sendAll = async () => {
    setConfirmOpen(false);
    setBusy('send');
    try {
      const result = await adminSendChristmasCampaign();
      if (result.ok) {
        const { sent, failed, skipped } = result.summary;
        const message = t('send.done', { sent, failed, skipped });
        if (failed > 0) toast.warning(message, { duration: 15000 });
        else toast.success(message, { duration: 15000 });
      } else {
        toast.error(errorMessage(result.error));
      }
      router.refresh();
    } catch {
      toast.error(t('errors.failed'));
    } finally {
      setBusy(null);
    }
  };

  const expertNames = (ids: string[], approved: string[]) =>
    ids.map((id) => {
      const name = expertsById.get(id)?.name ?? id;
      return approved.includes(id) ? name : `${name} (${t('recipients.notApproved')})`;
    });

  return (
    <div className="space-y-10">
      <SectionHeading
        title={t('christmas.title')}
        description={t('christmas.description', { date: plannedSend })}
      />

      {/* Summary */}
      <section aria-labelledby="campaign-summary" className="space-y-3">
        <h3 id="campaign-summary" className="sr-only">
          {t('summary.title')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {SUMMARY_STATUSES.map((status) => {
            const count = counts(status);
            return (
              <Panel key={status} className="space-y-1 sm:p-4">
                <p className="text-xs text-eleva-neutral-900/60">
                  {t(`recipients.status.${status}`)}
                </p>
                <p className="text-2xl font-medium text-eleva-neutral-900">{count.total}</p>
                <p className="text-xs text-eleva-neutral-900/60">
                  {t('summary.byLanguage', { pt: count.pt, en: count.en })}
                </p>
              </Panel>
            );
          })}
          <Panel className="space-y-1 sm:p-4">
            <p className="text-xs text-eleva-neutral-900/60">{t('summary.unsubscribed')}</p>
            <p className="text-2xl font-medium text-eleva-neutral-900">{unsubscribedCount}</p>
            <p className="text-xs text-eleva-neutral-900/60">{t('summary.unsubscribedHint')}</p>
          </Panel>
        </div>
      </section>

      {/* Sending */}
      <section aria-labelledby="campaign-send" className="space-y-3">
        <SectionHeading
          id="campaign-send"
          title={t('send.title')}
          description={t('send.description')}
        />
        <Panel className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="campaign-test-recipient">{t('send.testRecipient')}</Label>
              <Select
                value={testEmail}
                onValueChange={setTestEmail}
                disabled={testable.length === 0}
              >
                <SelectTrigger id="campaign-test-recipient" className="w-full sm:w-80">
                  <SelectValue placeholder={t('send.testRecipientPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {testable.map((recipient) => (
                    <SelectItem key={recipient.email} value={recipient.email}>
                      {recipient.firstName ? `${recipient.firstName} · ` : ''}
                      {recipient.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              disabled={busy !== null || testable.length === 0}
              onClick={sendTest}
            >
              {busy === 'test' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {t('send.test')}
            </Button>
          </div>
          <Button
            disabled={busy !== null || ready.length === 0}
            onClick={() => setConfirmOpen(true)}
          >
            {busy === 'send' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            {busy === 'send' ? t('send.sending') : t('send.all', { count: ready.length })}
          </Button>
        </Panel>
      </section>

      {/* Experts */}
      <section aria-labelledby="campaign-experts" className="space-y-3">
        <SectionHeading
          id="campaign-experts"
          title={t('experts.title')}
          description={t('experts.description')}
        />
        {experts.length === 0 ? (
          <EmptyState title={t('experts.empty')} />
        ) : (
          <Panel variant="list">
            {experts.map((expert) => {
              const status = expert.note?.status ?? 'none';
              const noteBusy = busy === `note:${expert.clerkUserId}`;
              return (
                <div key={expert.clerkUserId} className="space-y-3 px-4 py-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-eleva-neutral-900">{expert.name}</span>
                        <StatusBadge tone={NOTE_TONES[status]}>
                          {t(`experts.status.${status}`)}
                        </StatusBadge>
                      </p>
                      <p className="text-sm text-eleva-neutral-900/60">
                        {t('experts.clients', { count: expert.clientCount })}
                        {expert.note?.status === 'approved' && expert.note.approvedAt
                          ? ` · ${t(
                              expert.note.approvedBy === expert.clerkUserId
                                ? 'experts.approvedByExpert'
                                : 'experts.approvedByAdmin',
                              { date: formatDateTime(expert.note.approvedAt) },
                            )}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null}
                        onClick={() => openEdit(expert)}
                      >
                        <Pencil className="size-3.5" aria-hidden />
                        {t('experts.edit')}
                      </Button>
                      {status !== 'approved' && (
                        <Button
                          size="sm"
                          disabled={busy !== null || !expert.note}
                          onClick={() => saveNote(expert, 'approve', notesOf(expert))}
                        >
                          {noteBusy ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          ) : null}
                          {t('experts.approve')}
                        </Button>
                      )}
                      {status !== 'declined' && expert.note && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy !== null}
                          onClick={() => saveNote(expert, 'decline', notesOf(expert))}
                        >
                          {t('experts.decline')}
                        </Button>
                      )}
                      {(status === 'approved' || status === 'declined') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy !== null}
                          onClick={() => saveNote(expert, 'draft', notesOf(expert))}
                        >
                          {t('experts.reset')}
                        </Button>
                      )}
                    </div>
                  </div>
                  {expert.note ? (
                    <div className="grid gap-3 text-sm md:grid-cols-2">
                      {CAMPAIGN_LOCALES.map((locale) => (
                        <div key={locale} className="rounded-md bg-eleva-neutral-100/60 p-3">
                          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-eleva-neutral-900/50">
                            {t(`languages.${locale}`)}
                          </p>
                          <p className="whitespace-pre-line text-eleva-neutral-900/80">
                            {(locale === 'pt' ? expert.note?.notePt : expert.note?.noteEn) || (
                              <span className="italic text-eleva-neutral-900/50">
                                {t('experts.emptyNote')}
                              </span>
                            )}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-eleva-neutral-900/60">{t('experts.noNote')}</p>
                  )}
                </div>
              );
            })}
          </Panel>
        )}
      </section>

      {/* Recipients */}
      <section aria-labelledby="campaign-recipients" className="space-y-3">
        <SectionHeading
          id="campaign-recipients"
          title={t('recipients.title')}
          description={t('recipients.description', { count: recipients.length })}
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('recipients.search')}
            aria-label={t('recipients.search')}
            className="sm:max-w-xs"
          />
          <Select
            value={statusFilter}
            onValueChange={(value) => setStatusFilter(value as RecipientStatus | typeof ALL)}
          >
            <SelectTrigger className="sm:w-48" aria-label={t('recipients.filter')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('recipients.allStatuses')}</SelectItem>
              {(Object.keys(RECIPIENT_TONES) as RecipientStatus[]).map((status) => (
                <SelectItem key={status} value={status}>
                  {t(`recipients.status.${status}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {visibleRecipients.length === 0 ? (
          <EmptyState title={t('recipients.empty')} />
        ) : (
          <Panel variant="list" className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('recipients.columns.name')}</TableHead>
                  <TableHead>{t('recipients.columns.email')}</TableHead>
                  <TableHead>{t('recipients.columns.experts')}</TableHead>
                  <TableHead>{t('recipients.columns.language')}</TableHead>
                  <TableHead>{t('recipients.columns.status')}</TableHead>
                  <TableHead className="text-right">{t('recipients.columns.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRecipients.map((recipient) => {
                  const rowBusy = busy === `recipient:${recipient.email}`;
                  const sent = recipient.status === 'sent';
                  return (
                    <TableRow key={recipient.email}>
                      <TableCell className="whitespace-nowrap">
                        {recipient.firstName ?? (
                          <span className="text-eleva-neutral-900/40">—</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{recipient.email}</TableCell>
                      <TableCell className="min-w-48 text-sm">
                        {expertNames(recipient.expertIds, recipient.approvedExpertIds).join(', ')}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={recipient.languageOverride ?? 'auto'}
                          disabled={busy !== null || sent}
                          onValueChange={(value) =>
                            run(`recipient:${recipient.email}`, () =>
                              adminSetRecipientLanguage({
                                email: recipient.email,
                                locale: value === 'auto' ? null : (value as CampaignLocale),
                              }),
                            )
                          }
                        >
                          <SelectTrigger
                            className="h-8 w-40"
                            aria-label={t('recipients.columns.language')}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="auto">
                              {t('recipients.languageAuto', {
                                language: t(`languages.${recipient.detectedLanguage}`),
                              })}
                            </SelectItem>
                            {CAMPAIGN_LOCALES.map((locale) => (
                              <SelectItem key={locale} value={locale}>
                                {t(`languages.${locale}`)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusBadge tone={RECIPIENT_TONES[recipient.status]}>
                          {t(`recipients.status.${recipient.status}`)}
                        </StatusBadge>
                        {recipient.sentAt && sent ? (
                          <p className="mt-1 text-xs text-eleva-neutral-900/50">
                            {formatDateTime(recipient.sentAt)}
                          </p>
                        ) : null}
                        {recipient.error && recipient.status === 'failed' ? (
                          <p
                            className="mt-1 max-w-56 truncate text-xs text-red-700"
                            title={recipient.error}
                          >
                            {recipient.error}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy !== null || recipient.approvedExpertIds.length === 0}
                            onClick={() => openPreview(recipient.email)}
                          >
                            <Eye className="size-3.5" aria-hidden />
                            {t('recipients.preview')}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy !== null || sent}
                            onClick={() =>
                              run(`recipient:${recipient.email}`, () =>
                                adminSetRecipientExcluded({
                                  email: recipient.email,
                                  excluded: recipient.status !== 'excluded',
                                }),
                              )
                            }
                          >
                            {rowBusy ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden />
                            ) : null}
                            {recipient.status === 'excluded'
                              ? t('recipients.include')
                              : t('recipients.exclude')}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Panel>
        )}
      </section>

      {/* Edit an expert's note */}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && busy === null && setEditing(null)}
      >
        <DialogContent className="sm:max-w-2xl">
          {editing && (
            <>
              <DialogHeader>
                <DialogTitle>{t('experts.editTitle', { name: editing.name })}</DialogTitle>
                <DialogDescription>{t('experts.editDescription')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                {CAMPAIGN_LOCALES.map((locale) => (
                  <div key={locale} className="space-y-1.5">
                    <Label htmlFor={`admin-note-${locale}`}>{t(`languages.${locale}`)}</Label>
                    <Textarea
                      id={`admin-note-${locale}`}
                      rows={5}
                      maxLength={CHRISTMAS_NOTE_MAX_LENGTH}
                      value={draft[locale]}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, [locale]: event.target.value }))
                      }
                    />
                    <p className="text-right text-xs text-eleva-neutral-900/50">
                      {draft[locale].length} / {CHRISTMAS_NOTE_MAX_LENGTH}
                    </p>
                  </div>
                ))}
              </div>
              <DialogFooter className="gap-2 sm:gap-0">
                <Button
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => saveNote(editing, 'draft')}
                >
                  {t('experts.saveDraft')}
                </Button>
                <Button disabled={busy !== null} onClick={() => saveNote(editing, 'approve')}>
                  {t('experts.saveApprove')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <EmailPreviewDialog
        open={preview.open}
        onOpenChange={(open) => setPreview((current) => ({ ...current, open }))}
        title={preview.title}
        description={preview.description}
        html={preview.html}
      />

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('send.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('send.confirmDescription', { count: ready.length })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('send.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={sendAll}>
              {t('send.confirm', { count: ready.length })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
