'use client';

import { EmailPreviewDialog } from '@/components/features/campaigns/EmailPreviewDialog';
import { Panel, SectionHeading, StatusBadge, type StatusTone } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type { CampaignNoteStatus } from '@/drizzle/schema';
import { type CampaignLocale, CHRISTMAS_NOTE_MAX_LENGTH } from '@/lib/campaigns/christmas-2026';
import {
  type CampaignActionResult,
  previewChristmasNote,
  saveChristmasNote,
  setChristmasNoteDeclined,
} from '@/server/actions/christmas-campaign';
import { Eye, Gift } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import React from 'react';
import { toast } from 'sonner';

const STATUS_TONE: Record<CampaignNoteStatus, StatusTone> = {
  draft: 'warning',
  approved: 'success',
  declined: 'neutral',
};

/**
 * The expert's note in the Christmas email to their clients: edit it (pt and
 * en), preview the email, approve it, or say not to send it.
 */
export function ChristmasNoteCard({
  status,
  notePt,
  noteEn,
  clientCount,
  sendDate,
}: {
  status: CampaignNoteStatus;
  notePt: string;
  noteEn: string;
  clientCount: number;
  /** "Thursday, 18 December", in the expert's language. */
  sendDate: string;
}) {
  const t = useTranslations('app.dashboard.christmas');
  const router = useRouter();
  const [notes, setNotes] = React.useState<Record<CampaignLocale, string>>({
    pt: notePt,
    en: noteEn,
  });
  const [tab, setTab] = React.useState<CampaignLocale>('pt');
  const [busy, setBusy] = React.useState<null | 'approve' | 'draft' | 'decline'>(null);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewHtml, setPreviewHtml] = React.useState<string | null>(null);

  const declined = status === 'declined';
  // Trimmed: the server saves notes trimmed.
  const dirty = notes.pt.trim() !== notePt.trim() || notes.en.trim() !== noteEn.trim();

  const run = async (
    kind: 'approve' | 'draft' | 'decline',
    action: () => Promise<CampaignActionResult>,
  ) => {
    setBusy(kind);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(t(`errors.${result.error}`));
        return;
      }
      toast.success(
        kind === 'approve'
          ? t('approvedToast')
          : kind === 'draft'
            ? t('savedToast')
            : declined
              ? t('undoneToast')
              : t('declinedToast'),
      );
      router.refresh();
    } catch {
      toast.error(t('errors.failed'));
    } finally {
      setBusy(null);
    }
  };

  const save = (intent: 'approve' | 'draft') => {
    if (intent === 'approve' && (!notes.pt.trim() || !notes.en.trim())) {
      toast.error(t('errors.notesRequired'));
      return;
    }
    void run(intent, () => saveChristmasNote({ intent, notePt: notes.pt, noteEn: notes.en }));
  };

  const openPreview = async () => {
    setPreviewHtml(null);
    setPreviewOpen(true);
    const result = await previewChristmasNote({ locale: tab, notePt: notes.pt, noteEn: notes.en });
    if (result.ok) {
      setPreviewHtml(result.html);
    } else {
      setPreviewOpen(false);
      toast.error(t(`errors.${result.error}`));
    }
  };

  return (
    <section aria-labelledby="christmas-note-title" className="space-y-3">
      <SectionHeading
        id="christmas-note-title"
        title={t('title')}
        description={t('description', { date: sendDate, count: clientCount })}
        actions={<StatusBadge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</StatusBadge>}
      />
      <Panel className="space-y-4">
        {declined ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-eleva-neutral-900/70">
              {t('declinedHint', { date: sendDate })}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => run('decline', () => setChristmasNoteDeclined(false))}
            >
              {t('undoDecline')}
            </Button>
          </div>
        ) : (
          <>
            <Tabs value={tab} onValueChange={(value) => setTab(value as CampaignLocale)}>
              <TabsList>
                <TabsTrigger value="pt">{t('tabs.pt')}</TabsTrigger>
                <TabsTrigger value="en">{t('tabs.en')}</TabsTrigger>
              </TabsList>
              {(['pt', 'en'] as const).map((locale) => (
                <TabsContent key={locale} value={locale} className="space-y-1.5">
                  <Label htmlFor={`christmas-note-${locale}`} className="sr-only">
                    {t(`noteLabel.${locale}`)}
                  </Label>
                  <Textarea
                    id={`christmas-note-${locale}`}
                    value={notes[locale]}
                    maxLength={CHRISTMAS_NOTE_MAX_LENGTH}
                    rows={5}
                    onChange={(event) =>
                      setNotes((current) => ({ ...current, [locale]: event.target.value }))
                    }
                  />
                  <p className="text-right text-xs text-eleva-neutral-900/50">
                    {t('characters', {
                      count: notes[locale].length,
                      max: CHRISTMAS_NOTE_MAX_LENGTH,
                    })}
                  </p>
                </TabsContent>
              ))}
            </Tabs>

            {status === 'approved' && !dirty && (
              <p className="flex items-center gap-2 text-sm text-eleva-neutral-900/70">
                <Gift className="size-4 shrink-0 text-eleva-primary" aria-hidden />
                {t('approvedHint', { date: sendDate })}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                disabled={busy !== null || (status === 'approved' && !dirty)}
                onClick={() => save('approve')}
              >
                {t('approve')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null || (!dirty && status === 'draft')}
                onClick={() => save('draft')}
              >
                {t('saveDraft')}
              </Button>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={openPreview}>
                <Eye className="size-4" aria-hidden />
                {t('preview')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto text-eleva-neutral-900/60"
                disabled={busy !== null}
                onClick={() => run('decline', () => setChristmasNoteDeclined(true))}
              >
                {t('decline')}
              </Button>
            </div>
          </>
        )}
      </Panel>

      <EmailPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title={t('previewTitle')}
        description={t('previewDescription', { name: tab === 'pt' ? 'Ana' : 'Anna' })}
        html={previewHtml}
      />
    </section>
  );
}
