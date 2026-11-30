import type { JSONContent } from '@tiptap/core';

/**
 * How a session note is stored (before encryption).
 *
 * Notes are saved as the editor's own JSON document, wrapped in a small
 * envelope. JSON is lossless: tables, highlights, task check marks, empty
 * lines and line breaks come back exactly as written. Notes written by the
 * old editor were saved as Markdown and are still read as Markdown; they
 * become JSON the first time they are edited.
 */
export const NOTE_FORMAT = 'tiptap-json' as const;
const NOTE_FORMAT_VERSION = 1;

/** Largest note accepted by the API (serialized JSON, in bytes). */
export const MAX_NOTE_BYTES = 1_000_000;

export type StoredNoteContent =
  | { format: typeof NOTE_FORMAT; doc: JSONContent }
  | { format: 'markdown'; markdown: string };

/** A session note as the API returns it. */
export type SessionNoteDto = {
  id: string;
  version: number;
  lastModifiedAt: string;
  content: StoredNoteContent;
};

export function isNoteDoc(value: unknown): value is JSONContent {
  if (typeof value !== 'object' || value === null) return false;
  const doc = value as { type?: unknown; content?: unknown };
  return doc.type === 'doc' && (doc.content === undefined || Array.isArray(doc.content));
}

export function serializeNoteDoc(doc: JSONContent): string {
  return JSON.stringify({ format: NOTE_FORMAT, v: NOTE_FORMAT_VERSION, doc });
}

/** Reads a stored note: the JSON envelope, or Markdown from the old editor. */
export function parseStoredNote(raw: string): StoredNoteContent {
  if (raw.trimStart().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { format?: unknown; doc?: unknown };
      if (parsed.format === NOTE_FORMAT && isNoteDoc(parsed.doc)) {
        return { format: NOTE_FORMAT, doc: parsed.doc };
      }
    } catch {
      // Not JSON: Markdown that happens to start with "{".
    }
  }
  return { format: 'markdown', markdown: raw };
}

/** What to give the editor as its content. */
export function editorContentOf(content: StoredNoteContent): JSONContent | string {
  return content.format === NOTE_FORMAT ? content.doc : content.markdown;
}
