'use client';

/**
 * The session-notes dialog's contents: loads the note, then the Tiptap editor
 * that saves by itself. Loaded with next/dynamic only when the dialog opens
 * (see RecordDialog), so pages listing sessions don't ship the editor.
 */
import {
  createSessionNoteExtensions,
  SESSION_NOTE_EDITOR_CLASS,
  SessionNoteEditor,
} from '@/components/features/appointments/SessionNoteEditor';
import { Button } from '@/components/ui/button';
import { editorContentOf, type SessionNoteDto } from '@/lib/session-notes/format';
import { fetchSessionNote } from '@/lib/session-notes/load-note';
import {
  createNoteSaver,
  type NoteSaver,
  type NoteSaveState,
} from '@/lib/session-notes/note-saver';
import { cn } from '@/lib/utils';
import { useEditor } from '@tiptap/react';
import { AlertTriangle, Check, CloudOff, Loader2, Printer } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import React from 'react';
import { toast } from 'sonner';

import { NoteHeader, NoteStatusScreen, type NoteSubject, useNoteDates } from './NoteHeader';
import { printSessionNote } from './print-session-note';

/** Runs before the dialog closes; resolves false to keep it open. */
export type CloseGuard = () => Promise<boolean>;

export type RecordDialogBodyProps = NoteSubject & {
  meetingId: string;
  setCloseGuard: (guard: CloseGuard | null) => void;
  /** The note request the dialog started when it opened, if any. */
  initialLoad?: Promise<SessionNoteDto | null>;
};

/**
 * Loads the note before creating the editor, so the editor always starts with
 * the saved text. (The old editor could start empty and save over the note.)
 */
export function RecordDialogBody({ initialLoad, ...props }: RecordDialogBodyProps) {
  const { meetingId } = props;
  const [state, setState] = React.useState<
    { status: 'loading' } | { status: 'error' } | { status: 'ready'; note: SessionNoteDto | null }
  >({ status: 'loading' });
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setState({ status: 'loading' });
    // The first load uses the request the dialog started when it opened;
    // "Try again" starts a new one.
    const load =
      attempt === 0 && initialLoad ? initialLoad : fetchSessionNote(meetingId, controller.signal);
    load
      .then((note) => {
        if (!cancelled) setState({ status: 'ready', note });
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('[session-notes] Load failed:', error);
        setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [meetingId, attempt, initialLoad]);

  if (state.status === 'ready') return <NoteWorkspace {...props} note={state.note} />;

  return (
    <>
      <NoteHeader {...props} status={null} />
      <NoteStatusScreen status={state.status} onRetry={() => setAttempt((value) => value + 1)} />
    </>
  );
}

type WorkspaceProps = RecordDialogBodyProps & { note: SessionNoteDto | null };
type SaveState = NoteSaveState<SessionNoteDto>;

const snapshotOf = (editor: { getJSON: () => unknown }) => JSON.stringify(editor.getJSON());

async function sendNote(
  meetingId: string,
  snapshot: string,
  baseVersion: number | null,
): Promise<{ ok: true; version: number; savedAt: Date } | { ok: false; conflict: SessionNoteDto }> {
  const body = JSON.stringify({ doc: JSON.parse(snapshot), baseVersion });
  const response = await fetch(`/api/appointments/${meetingId}/records`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
    // Lets a save started while the page closes finish (browsers cap this at 64 KB).
    keepalive: body.length < 60_000,
  });
  if (response.status === 409) {
    const data = (await response.json()) as { note: SessionNoteDto };
    return { ok: false, conflict: data.note };
  }
  if (!response.ok) throw new Error(`Save failed (${response.status})`);
  const data = (await response.json()) as { note: { version: number; lastModifiedAt: string } };
  return { ok: true, version: data.note.version, savedAt: new Date(data.note.lastModifiedAt) };
}

function NoteWorkspace({ note, setCloseGuard, ...headerProps }: WorkspaceProps) {
  const { meetingId } = headerProps;
  const t = useTranslations('app.bookings.notes');
  const dates = useNoteDates(headerProps.timeZone);
  const saverRef = React.useRef<NoteSaver | null>(null);
  const [saveState, setSaveState] = React.useState<SaveState>({
    status: 'saved',
    savedAt: note ? new Date(note.lastModifiedAt) : null,
  });
  const [lastSavedAt, setLastSavedAt] = React.useState<Date | null>(
    note ? new Date(note.lastModifiedAt) : null,
  );
  const editor = useEditor({
    extensions: createSessionNoteExtensions({ placeholder: t('placeholder') }),
    content: note ? editorContentOf(note.content) : '',
    immediatelyRender: false,
    autofocus: 'end',
    editorProps: { attributes: { class: SESSION_NOTE_EDITOR_CLASS } },
    onUpdate: () => saverRef.current?.changed(),
  });

  React.useEffect(() => {
    if (!editor) return;
    let stop: (() => void) | null = null;

    const start = () => {
      const saver = createNoteSaver<SessionNoteDto>({
        getSnapshot: () => snapshotOf(editor),
        send: (snapshot, baseVersion) => sendNote(meetingId, snapshot, baseVersion),
        onStateChange: (state) => {
          setSaveState(state);
          if (state.status === 'saved' && state.savedAt) setLastSavedAt(state.savedAt);
        },
        initialSnapshot: snapshotOf(editor),
        initialVersion: note?.version ?? null,
      });
      saverRef.current = saver;

      setCloseGuard(async () => {
        if (!saver.hasUnsavedChanges()) return true;
        if (await saver.flush()) return true;
        return window.confirm(t('confirmClose'));
      });

      // Leaving or reloading the page: save, and ask the browser to confirm.
      const onBeforeUnload = (event: BeforeUnloadEvent) => {
        if (!saver.hasUnsavedChanges()) return;
        void saver.flush();
        event.preventDefault();
      };
      // Switching tab or app (or locking the phone): save right away.
      const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden' && saver.hasUnsavedChanges()) {
          void saver.flush();
        }
      };
      window.addEventListener('beforeunload', onBeforeUnload);
      document.addEventListener('visibilitychange', onVisibilityChange);

      stop = () => {
        window.removeEventListener('beforeunload', onBeforeUnload);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        setCloseGuard(null);
        saver.destroy();
        saverRef.current = null;
      };
    };

    // Start from the document as the editor settles it on "create" (it may
    // add an empty line after a table, for example), so opening a note
    // never counts as an edit.
    const onCreate = () => {
      editor.off('create', onCreate);
      start();
    };
    if (editor.isInitialized) start();
    else editor.on('create', onCreate);

    return () => {
      editor.off('create', onCreate);
      stop?.();
    };
    // The note is read once, when the editor starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, meetingId]);

  const saveNow = () => void saverRef.current?.flush();

  const locale = useLocale();
  const [printing, setPrinting] = React.useState(false);
  const printNote = async () => {
    if (!editor || printing) return;
    setPrinting(true);
    try {
      const { guestName, guestEmail, appointmentDate } = headerProps;
      const sessionDay = dates.sessionDay(appointmentDate);
      await printSessionNote({
        html: editor.getHTML(),
        title: t('printHeading', { name: guestName }),
        heading: t('printHeading', { name: guestName }),
        meta: t('printMeta', { date: sessionDay, email: guestEmail }),
        footer: t('printFooter', { date: dates.full(new Date()) }),
        lang: locale,
      });
    } catch (error) {
      console.error('[session-notes] Print failed:', error);
      toast.error(t('printFailed'));
    } finally {
      setPrinting(false);
    }
  };

  const keepMine = (theirs: SessionNoteDto) => void saverRef.current?.keepMine(theirs.version);
  const takeTheirs = (theirs: SessionNoteDto) => {
    if (!editor || !saverRef.current) return;
    editor.commands.setContent(editorContentOf(theirs.content), { emitUpdate: false });
    saverRef.current.takeTheirs(theirs.version, snapshotOf(editor));
    setLastSavedAt(new Date(theirs.lastModifiedAt));
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          saveNow();
        }
      }}
    >
      <NoteHeader
        {...headerProps}
        status={
          <div className="flex items-center gap-3">
            <SaveStatus state={saveState} lastSavedAt={lastSavedAt} onRetry={saveNow} />
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs"
              disabled={!editor || printing}
              onClick={() => void printNote()}
              title={t('printHint')}
              aria-label={t('printHint')}
            >
              {printing ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Printer className="size-3.5" aria-hidden />
              )}
              <span className="hidden sm:inline">{t('print')}</span>
            </Button>
          </div>
        }
      />
      {saveState.status === 'conflict' && (
        <div className="flex flex-col gap-3 border-b border-eleva-warning/25 bg-eleva-warning/5 px-4 py-3 text-sm text-eleva-neutral-900 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-eleva-warning" aria-hidden />
            <span>
              {t('conflict', { date: dates.dayTime(new Date(saveState.theirs.lastModifiedAt)) })}
            </span>
          </p>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={() => keepMine(saveState.theirs)}>
              {t('keepMine')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => takeTheirs(saveState.theirs)}>
              {t('useTheirs')}
            </Button>
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {editor ? (
          <SessionNoteEditor editor={editor} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-5 animate-spin text-eleva-neutral-900/50" aria-hidden />
          </div>
        )}
      </div>
    </div>
  );
}

function SaveStatus({
  state,
  lastSavedAt,
  onRetry,
}: {
  state: SaveState;
  lastSavedAt: Date | null;
  onRetry: () => void;
}) {
  const t = useTranslations('app.bookings.notes.status');
  const dates = useNoteDates();
  const base = 'flex items-center gap-1.5 text-xs';
  switch (state.status) {
    case 'saving':
      return (
        <span className={cn(base, 'text-eleva-neutral-900/60')} role="status">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {t('saving')}
        </span>
      );
    case 'unsaved':
      return (
        <span className={cn(base, 'text-eleva-neutral-900/60')} role="status">
          <span className="size-1.5 rounded-full bg-eleva-warning" aria-hidden />
          {t('editing')}
        </span>
      );
    case 'error':
      return (
        <span className={cn(base, 'text-eleva-danger')} role="status">
          <CloudOff className="size-3.5" aria-hidden />
          {t('error', { seconds: Math.round(state.retryInMs / 1000) })}
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onRetry}>
            {t('retryNow')}
          </Button>
        </span>
      );
    case 'conflict':
      return (
        <span className={cn(base, 'text-eleva-warning')} role="status">
          <AlertTriangle className="size-3.5" aria-hidden />
          {t('conflict')}
        </span>
      );
    default:
      return (
        <span className={cn(base, 'text-eleva-success')} role="status">
          <Check className="size-3.5" aria-hidden />
          {lastSavedAt ? t('savedAt', { time: dates.savedAt(lastSavedAt) }) : t('saved')}
        </span>
      );
  }
}
