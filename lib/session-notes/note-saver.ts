/**
 * Autosave engine for a session note, independent of React and the editor.
 *
 * Guarantees:
 * - Edits are never dropped: an edit made while a save is in flight is saved
 *   right after it (the old hook skipped it and showed "saved").
 * - One save at a time, in order, each based on the version the server
 *   returned last; the server rejects a save based on an older version
 *   (another window or device changed the note) and autosave stops until the
 *   expert chooses which version to keep.
 * - Failed saves retry with backoff; the text stays in the editor meanwhile.
 * - Saving never writes back into the editor, so typing is never undone.
 */

export type NoteSaveState<TConflict> =
  | { status: 'saved'; savedAt: Date | null }
  | { status: 'unsaved' }
  | { status: 'saving' }
  | { status: 'error'; retryInMs: number }
  | { status: 'conflict'; theirs: TConflict };

export type NoteSendResult<TConflict> =
  | { ok: true; version: number; savedAt: Date }
  | { ok: false; conflict: TConflict };

export type NoteSaverOptions<TConflict> = {
  /** The editor's current content, serialized; compared to detect changes. */
  getSnapshot: () => string;
  /** Saves a snapshot on top of `baseVersion` (null: no note saved yet). Throws on failure. */
  send: (snapshot: string, baseVersion: number | null) => Promise<NoteSendResult<TConflict>>;
  onStateChange: (state: NoteSaveState<TConflict>) => void;
  /** The snapshot and version the editor was opened with. */
  initialSnapshot: string;
  initialVersion: number | null;
  /** Quiet time after the last keystroke before saving. */
  debounceMs?: number;
  /** Longest time continuous typing can go unsaved. */
  maxWaitMs?: number;
  retryDelaysMs?: number[];
};

export type NoteSaver = {
  /** Call on every edit. */
  changed: () => void;
  /** Saves now (and waits for a save in flight). Resolves true when everything is saved. */
  flush: () => Promise<boolean>;
  /** True while something typed isn't saved on the server yet. */
  hasUnsavedChanges: () => boolean;
  /** After a conflict: keep the editor's text, saving it over the other version. */
  keepMine: (theirVersion: number) => Promise<boolean>;
  /** After a conflict: the editor now shows the other version (`snapshot`). */
  takeTheirs: (theirVersion: number, snapshot: string) => void;
  destroy: () => void;
};

const DEFAULT_RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000];

export function createNoteSaver<TConflict>({
  getSnapshot,
  send,
  onStateChange,
  initialSnapshot,
  initialVersion,
  debounceMs = 1_000,
  maxWaitMs = 8_000,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
}: NoteSaverOptions<TConflict>): NoteSaver {
  let version = initialVersion;
  let savedSnapshot = initialSnapshot;
  let inFlight: Promise<boolean> | null = null;
  let inConflict = false;
  let destroyed = false;
  let retryAttempt = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const emit = (state: NoteSaveState<TConflict>) => {
    if (!destroyed) onStateChange(state);
  };

  const clearTimers = () => {
    for (const timer of [debounceTimer, maxWaitTimer, retryTimer]) {
      if (timer) clearTimeout(timer);
    }
    debounceTimer = null;
    maxWaitTimer = null;
    retryTimer = null;
  };

  const schedule = () => {
    if (destroyed || inConflict) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => void run(false), debounceMs);
    maxWaitTimer ??= setTimeout(() => void run(false), maxWaitMs);
  };

  const saveOnce = async (snapshot: string): Promise<boolean> => {
    emit({ status: 'saving' });
    try {
      const result = await send(snapshot, version);
      if (!result.ok) {
        inConflict = true;
        clearTimers();
        emit({ status: 'conflict', theirs: result.conflict });
        return false;
      }
      version = result.version;
      savedSnapshot = snapshot;
      retryAttempt = 0;
      if (getSnapshot() === savedSnapshot) {
        emit({ status: 'saved', savedAt: result.savedAt });
      } else {
        // Typed while saving: save that too.
        emit({ status: 'unsaved' });
        schedule();
      }
      return true;
    } catch (error) {
      console.error('[session-notes] Save failed:', error);
      const delay = retryDelaysMs[Math.min(retryAttempt, retryDelaysMs.length - 1)];
      retryAttempt += 1;
      emit({ status: 'error', retryInMs: delay });
      if (!destroyed) retryTimer = setTimeout(() => void run(false), delay);
      return false;
    }
  };

  /**
   * Saves the current text. With `untilClean`, keeps saving until nothing
   * typed is left unsaved (closing the dialog, Cmd+S); autosave doesn't, so
   * typing during a save waits for the next quiet moment.
   */
  async function run(untilClean: boolean): Promise<boolean> {
    clearTimers();
    // One save at a time; whoever wakes first starts the next one.
    while (inFlight) await inFlight;
    if (inConflict || destroyed) return false;

    const snapshot = getSnapshot();
    if (snapshot === savedSnapshot) {
      emit({ status: 'saved', savedAt: null });
      return true;
    }

    const save = saveOnce(snapshot).finally(() => {
      inFlight = null;
    });
    inFlight = save;
    const ok = await save;
    if (!ok || !untilClean || getSnapshot() === savedSnapshot) return ok;
    return run(true);
  }

  const flush = () => run(true);

  return {
    changed: () => {
      if (destroyed || inConflict) return;
      if (!inFlight) emit({ status: 'unsaved' });
      schedule();
    },
    flush,
    hasUnsavedChanges: () => Boolean(inFlight) || getSnapshot() !== savedSnapshot,
    keepMine: (theirVersion) => {
      inConflict = false;
      version = theirVersion;
      // Force a save even if the text happens to match what was last saved here.
      savedSnapshot = '\u0000';
      return flush();
    },
    takeTheirs: (theirVersion, snapshot) => {
      inConflict = false;
      version = theirVersion;
      savedSnapshot = snapshot;
      emit({ status: 'saved', savedAt: null });
    },
    destroy: () => {
      destroyed = true;
      clearTimers();
    },
  };
}
