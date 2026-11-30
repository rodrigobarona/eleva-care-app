'use client';

import {
  createSessionNoteExtensions,
  SESSION_NOTE_EDITOR_CLASS,
  SessionNoteEditor,
} from '@/components/features/appointments/SessionNoteEditor';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { editorContentOf, type SessionNoteDto } from '@/lib/session-notes/format';
import {
  createNoteSaver,
  type NoteSaver,
  type NoteSaveState,
} from '@/lib/session-notes/note-saver';
import { cn } from '@/lib/utils';
import { useEditor } from '@tiptap/react';
import { format, isToday } from 'date-fns';
import { AlertTriangle, Check, CloudOff, FileEdit, Loader2 } from 'lucide-react';
import React from 'react';

interface RecordDialogProps {
  meetingId: string;
  guestName: string;
  guestEmail: string;
  appointmentDate: Date;
  /** Text of the button that opens the dialog. */
  triggerLabel?: string;
}

/** Runs before the dialog closes; resolves false to keep it open. */
type CloseGuard = () => Promise<boolean>;

/**
 * The expert's private notes for one session: a rich-text editor that saves
 * by itself while typing, and before the dialog closes.
 */
export function RecordDialog({
  meetingId,
  guestName,
  guestEmail,
  appointmentDate,
  triggerLabel = 'Notes',
}: RecordDialogProps) {
  const [open, setOpen] = React.useState(false);
  const closeGuardRef = React.useRef<CloseGuard | null>(null);
  const closingRef = React.useRef(false);

  const handleOpenChange = async (next: boolean) => {
    if (next) {
      setOpen(true);
      return;
    }
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      const canClose = closeGuardRef.current ? await closeGuardRef.current() : true;
      if (canClose) setOpen(false);
    } finally {
      closingRef.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => void handleOpenChange(next)}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <FileEdit className="mr-2 h-4 w-4" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex h-[92dvh] w-[96vw] max-w-4xl flex-col gap-0 overflow-hidden p-0"
        // Clicking outside shouldn't throw the expert out of their writing.
        onInteractOutside={(event) => event.preventDefault()}
      >
        {open && (
          <NoteLoader
            meetingId={meetingId}
            guestName={guestName}
            guestEmail={guestEmail}
            appointmentDate={appointmentDate}
            setCloseGuard={(guard) => {
              closeGuardRef.current = guard;
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type LoaderProps = Omit<RecordDialogProps, 'triggerLabel'> & {
  setCloseGuard: (guard: CloseGuard | null) => void;
};

/**
 * Loads the note before creating the editor, so the editor always starts with
 * the saved text. (The old editor could start empty and save over the note.)
 */
function NoteLoader(props: LoaderProps) {
  const { meetingId } = props;
  const [state, setState] = React.useState<
    { status: 'loading' } | { status: 'error' } | { status: 'ready'; note: SessionNoteDto | null }
  >({ status: 'loading' });
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    fetch(`/api/appointments/${meetingId}/records`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Load failed (${response.status})`);
        const data = (await response.json()) as { note: SessionNoteDto | null };
        setState({ status: 'ready', note: data.note });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error('[session-notes] Load failed:', error);
        setState({ status: 'error' });
      });
    return () => controller.abort();
  }, [meetingId, attempt]);

  if (state.status === 'ready') return <NoteWorkspace {...props} note={state.note} />;

  return (
    <>
      <NoteHeader {...props} status={null} />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        {state.status === 'loading' ? (
          <>
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Opening your notes…</p>
          </>
        ) : (
          <>
            <CloudOff className="h-6 w-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              Your notes couldn&apos;t be loaded. Check your connection and try again.
            </p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          </>
        )}
      </div>
    </>
  );
}

type WorkspaceProps = LoaderProps & { note: SessionNoteDto | null };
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
  const saverRef = React.useRef<NoteSaver | null>(null);
  const [saveState, setSaveState] = React.useState<SaveState>({
    status: 'saved',
    savedAt: note ? new Date(note.lastModifiedAt) : null,
  });
  const [lastSavedAt, setLastSavedAt] = React.useState<Date | null>(
    note ? new Date(note.lastModifiedAt) : null,
  );

  const editor = useEditor({
    extensions: createSessionNoteExtensions(),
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
        return window.confirm('Your latest changes are not saved yet. Close anyway and lose them?');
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
        status={<SaveStatus state={saveState} lastSavedAt={lastSavedAt} onRetry={saveNow} />}
      />
      {saveState.status === 'conflict' && (
        <div className="flex flex-col gap-3 border-b bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              These notes were changed in another window or device (
              {format(new Date(saveState.theirs.lastModifiedAt), 'MMM d, HH:mm')}). Your latest
              changes are not saved.
            </span>
          </p>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={() => keepMine(saveState.theirs)}>
              Keep my version
            </Button>
            <Button size="sm" variant="outline" onClick={() => takeTheirs(saveState.theirs)}>
              Use the other version
            </Button>
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {editor ? (
          <SessionNoteEditor editor={editor} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>
    </div>
  );
}

function NoteHeader({
  guestName,
  guestEmail,
  appointmentDate,
  status,
}: Pick<RecordDialogProps, 'guestName' | 'guestEmail' | 'appointmentDate'> & {
  status: React.ReactNode;
}) {
  return (
    <DialogHeader className="flex-none space-y-0 border-b py-3 pl-4 pr-12 text-left sm:pl-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <DialogTitle className="truncate text-base">Session notes · {guestName}</DialogTitle>
          <DialogDescription className="truncate text-xs">
            {format(appointmentDate, 'EEE, d MMM yyyy')} · {guestEmail} · Private to you
          </DialogDescription>
        </div>
        {status}
      </div>
    </DialogHeader>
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
  const base = 'flex items-center gap-1.5 text-xs';
  switch (state.status) {
    case 'saving':
      return (
        <span className={cn(base, 'text-muted-foreground')} role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Saving…
        </span>
      );
    case 'unsaved':
      return (
        <span className={cn(base, 'text-muted-foreground')} role="status">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          Editing…
        </span>
      );
    case 'error':
      return (
        <span className={cn(base, 'text-red-600')} role="status">
          <CloudOff className="h-3.5 w-3.5" />
          Not saved, retrying in {Math.round(state.retryInMs / 1000)}s
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onRetry}>
            Retry now
          </Button>
        </span>
      );
    case 'conflict':
      return (
        <span className={cn(base, 'text-amber-700')} role="status">
          <AlertTriangle className="h-3.5 w-3.5" />
          Changed elsewhere
        </span>
      );
    default:
      return (
        <span className={cn(base, 'text-green-700')} role="status">
          <Check className="h-3.5 w-3.5" />
          {lastSavedAt
            ? `Saved ${format(lastSavedAt, isToday(lastSavedAt) ? 'HH:mm' : 'd MMM, HH:mm')}`
            : 'Saved'}
        </span>
      );
  }
}
