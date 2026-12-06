'use client';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import type { SessionNoteDto } from '@/lib/session-notes/format';
import { fetchSessionNote } from '@/lib/session-notes/load-note';
import { FileEdit } from 'lucide-react';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import React from 'react';

import { NoteHeader, NoteStatusScreen, type NoteSubject, NoteSubjectContext } from './NoteHeader';
import type { CloseGuard } from './RecordDialogBody';

interface RecordDialogProps {
  meetingId: string;
  guestName: string;
  guestEmail: string;
  appointmentDate: Date;
  /** Text of the button that opens the dialog ("Notes" by default). */
  triggerLabel?: string;
  /** Timezone for the session date in the header; the browser's when omitted. */
  timeZone?: string;
}

/** Shown while the editor's code downloads: the same screen as while the note loads. */
function BodyLoading() {
  const subject = React.useContext(NoteSubjectContext);
  return (
    <>
      {subject ? <NoteHeader {...subject} status={null} /> : null}
      <NoteStatusScreen status="loading" />
    </>
  );
}

// The editor (Tiptap) is only needed once the dialog opens.
const RecordDialogBody = dynamic(
  () => import('./RecordDialogBody').then((module) => module.RecordDialogBody),
  { ssr: false, loading: BodyLoading },
);

/** If the editor's code can't be downloaded (offline, new deploy), say so in the dialog. */
class BodyErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[session-notes] Editor failed to load:', error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * The expert's private notes for one session: a rich-text editor that saves
 * by itself while typing, and before the dialog closes.
 */
export function RecordDialog({
  meetingId,
  guestName,
  guestEmail,
  appointmentDate,
  triggerLabel,
  timeZone,
}: RecordDialogProps) {
  const t = useTranslations('app.bookings.notes');
  const [open, setOpen] = React.useState(false);
  const closeGuardRef = React.useRef<CloseGuard | null>(null);
  const closingRef = React.useRef(false);
  // The note request starts when the dialog opens, alongside the editor's
  // code download, instead of after it.
  const [noteLoad, setNoteLoad] = React.useState<Promise<SessionNoteDto | null> | null>(null);
  const loadControllerRef = React.useRef<AbortController | null>(null);

  const cancelNoteLoad = React.useCallback(() => {
    loadControllerRef.current?.abort();
    loadControllerRef.current = null;
    setNoteLoad(null);
  }, []);

  React.useEffect(() => () => loadControllerRef.current?.abort(), []);
  const subject = React.useMemo<NoteSubject>(
    () => ({ guestName, guestEmail, appointmentDate, timeZone }),
    [guestName, guestEmail, appointmentDate, timeZone],
  );

  const handleOpenChange = async (next: boolean) => {
    if (next) {
      loadControllerRef.current?.abort();
      const controller = new AbortController();
      loadControllerRef.current = controller;
      const load = fetchSessionNote(meetingId, controller.signal);
      // The body reports failures; this only avoids an unhandled rejection
      // if the dialog closes before the body subscribes.
      load.catch(() => {});
      setNoteLoad(load);
      setOpen(true);
      return;
    }
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      const canClose = closeGuardRef.current ? await closeGuardRef.current() : true;
      if (canClose) {
        setOpen(false);
        cancelNoteLoad();
      }
    } finally {
      closingRef.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => void handleOpenChange(next)}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <FileEdit aria-hidden />
          {triggerLabel ?? t('open')}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex h-[92dvh] w-[96vw] max-w-4xl flex-col gap-0 overflow-hidden p-0"
        // Clicking outside shouldn't throw the expert out of their writing.
        onInteractOutside={(event) => event.preventDefault()}
      >
        {open && (
          <NoteSubjectContext.Provider value={subject}>
            <BodyErrorBoundary
              fallback={
                <>
                  <NoteHeader {...subject} status={null} />
                  {/* A failed download is cached until the page reloads. */}
                  <NoteStatusScreen status="error" onRetry={() => window.location.reload()} />
                </>
              }
            >
              <RecordDialogBody
                meetingId={meetingId}
                {...subject}
                initialLoad={noteLoad ?? undefined}
                setCloseGuard={(guard) => {
                  closeGuardRef.current = guard;
                }}
              />
            </BodyErrorBoundary>
          </NoteSubjectContext.Provider>
        )}
      </DialogContent>
    </Dialog>
  );
}
