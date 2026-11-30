import {
  editorContentOf,
  isNoteDoc,
  parseStoredNote,
  serializeNoteDoc,
} from '@/lib/session-notes/format';
import { createNoteSaver, type NoteSaveState } from '@/lib/session-notes/note-saver';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const doc = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Lower back pain' }] }],
};

describe('session note format', () => {
  it('round-trips the editor document', () => {
    const stored = parseStoredNote(serializeNoteDoc(doc));
    expect(stored).toEqual({ format: 'tiptap-json', doc });
    expect(editorContentOf(stored)).toEqual(doc);
  });

  it('reads notes saved as Markdown by the old editor', () => {
    expect(parseStoredNote('# Session\n\n- pain 3/10')).toEqual({
      format: 'markdown',
      markdown: '# Session\n\n- pain 3/10',
    });
    // Markdown that merely starts with a brace is still Markdown.
    expect(parseStoredNote('{not json} notes').format).toBe('markdown');
    expect(parseStoredNote('{"some":"json"}').format).toBe('markdown');
  });

  it('accepts only editor documents', () => {
    expect(isNoteDoc(doc)).toBe(true);
    expect(isNoteDoc({ type: 'doc' })).toBe(true);
    expect(isNoteDoc({ type: 'paragraph' })).toBe(false);
    expect(isNoteDoc('doc')).toBe(false);
    expect(isNoteDoc({ type: 'doc', content: 'x' })).toBe(false);
  });
});

type Conflict = { version: number };

/** A fake editor and server, with saves the test resolves by hand. */
function setup({ initialVersion = 3 as number | null } = {}) {
  let text = 'a';
  const calls: Array<{
    snapshot: string;
    baseVersion: number | null;
    resolve: (version: number) => void;
    conflict: (theirs: Conflict) => void;
    fail: () => void;
  }> = [];
  const states: Array<NoteSaveState<Conflict>> = [];

  const saver = createNoteSaver<Conflict>({
    getSnapshot: () => text,
    send: (snapshot, baseVersion) =>
      new Promise((resolve, reject) => {
        calls.push({
          snapshot,
          baseVersion,
          resolve: (version) => resolve({ ok: true, version, savedAt: new Date(0) }),
          conflict: (theirs) => resolve({ ok: false, conflict: theirs }),
          fail: () => reject(new Error('offline')),
        });
      }),
    onStateChange: (state) => states.push(state),
    initialSnapshot: 'a',
    initialVersion,
    debounceMs: 1_000,
    maxWaitMs: 8_000,
    retryDelaysMs: [2_000, 5_000],
  });

  const type = (next: string) => {
    text = next;
    saver.changed();
  };
  const lastState = () => states.at(-1);

  return { saver, calls, type, lastState };
}

// Lets promise callbacks run between timer steps.
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe('note saver', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('saves once typing pauses, on top of the loaded version', async () => {
    const { calls, type, lastState } = setup();
    type('ab');
    type('abc');
    expect(lastState()).toEqual({ status: 'unsaved' });
    jest.advanceTimersByTime(999);
    expect(calls).toHaveLength(0);

    jest.advanceTimersByTime(1);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ snapshot: 'abc', baseVersion: 3 });

    calls[0].resolve(4);
    await settle();
    expect(lastState()).toEqual({ status: 'saved', savedAt: new Date(0) });
  });

  it('saves during long continuous typing', async () => {
    const { calls, type } = setup();
    for (let i = 0; i < 20; i += 1) {
      type(`a${'x'.repeat(i)}`);
      jest.advanceTimersByTime(500);
    }
    await settle();
    expect(calls.length).toBeGreaterThanOrEqual(1);
  });

  it('never drops what was typed while a save was in flight', async () => {
    const { calls, type, lastState, saver } = setup();
    type('ab');
    jest.advanceTimersByTime(1_000);
    await settle();
    expect(calls).toHaveLength(1);

    type('abc'); // typed while the first save is on its way
    calls[0].resolve(4);
    await settle();
    expect(lastState()).toEqual({ status: 'unsaved' });
    expect(saver.hasUnsavedChanges()).toBe(true);

    jest.advanceTimersByTime(1_000);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ snapshot: 'abc', baseVersion: 4 });
    calls[1].resolve(5);
    await settle();
    expect(saver.hasUnsavedChanges()).toBe(false);
  });

  it('never sends two saves at once', async () => {
    const { calls, type, saver } = setup();
    type('ab');
    const first = saver.flush();
    type('abc');
    const second = saver.flush();
    await settle();
    expect(calls).toHaveLength(1);

    calls[0].resolve(4);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1].baseVersion).toBe(4);
    calls[1].resolve(5);
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
  });

  it('flush keeps saving until everything typed is saved (closing the dialog)', async () => {
    const { calls, type, saver } = setup();
    type('ab');
    const closing = saver.flush();
    await settle();
    type('abc');
    calls[0].resolve(4);
    await settle();
    expect(calls).toHaveLength(2);
    calls[1].resolve(5);
    await expect(closing).resolves.toBe(true);
  });

  it('retries a failed save and keeps the text', async () => {
    const { calls, type, lastState, saver } = setup();
    type('ab');
    jest.advanceTimersByTime(1_000);
    await settle();
    calls[0].fail();
    await settle();
    expect(lastState()).toEqual({ status: 'error', retryInMs: 2_000 });
    expect(saver.hasUnsavedChanges()).toBe(true);

    jest.advanceTimersByTime(2_000);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ snapshot: 'ab', baseVersion: 3 });
    calls[1].resolve(4);
    await settle();
    expect(saver.hasUnsavedChanges()).toBe(false);
  });

  it('stops on a conflict until the expert chooses a version', async () => {
    const { calls, type, lastState, saver } = setup();
    type('mine');
    jest.advanceTimersByTime(1_000);
    await settle();
    calls[0].conflict({ version: 7 });
    await settle();
    expect(lastState()).toEqual({ status: 'conflict', theirs: { version: 7 } });

    type('mine, more');
    jest.advanceTimersByTime(10_000);
    await settle();
    expect(calls).toHaveLength(1); // no autosave over the other version

    const kept = saver.keepMine(7);
    await settle();
    expect(calls[1]).toMatchObject({ snapshot: 'mine, more', baseVersion: 7 });
    calls[1].resolve(8);
    await expect(kept).resolves.toBe(true);
  });

  it('using the other version leaves nothing to save', async () => {
    const { calls, type, saver } = setup();
    type('mine');
    jest.advanceTimersByTime(1_000);
    await settle();
    calls[0].conflict({ version: 7 });
    await settle();

    saver.takeTheirs(7, 'mine'); // the editor now shows their text
    expect(saver.hasUnsavedChanges()).toBe(false);
  });

  it('creates the note on the first save when there was none', async () => {
    const { calls, type } = setup({ initialVersion: null });
    type('first words');
    jest.advanceTimersByTime(1_000);
    await settle();
    expect(calls[0].baseVersion).toBeNull();
  });
});
