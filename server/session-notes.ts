import { db } from '@/drizzle/db';
import { MeetingTable, RecordTable } from '@/drizzle/schema';
import { parseStoredNote, serializeNoteDoc, type SessionNoteDto } from '@/lib/session-notes/format';
import { decryptRecord, encryptRecord } from '@/lib/utils/encryption';
import type { JSONContent } from '@tiptap/core';
import { and, eq, sql } from 'drizzle-orm';
import 'server-only';

/**
 * One note per session, written by the expert who owns the session.
 * Stored encrypted in the `records` table; `version` goes up on every save
 * and guards against two windows overwriting each other.
 */

type RecordRow = typeof RecordTable.$inferSelect;

/**
 * The expert's session and its note, in one query. `meeting` is undefined if
 * the session isn't the expert's; `record` is null when there is no note yet.
 * Older code could create several rows for one session; the most recently
 * edited one is the note.
 */
async function findOwnMeetingWithNote(expertId: string, meetingId: string) {
  const [row] = await db
    .select({ guestEmail: MeetingTable.guestEmail, record: RecordTable })
    .from(MeetingTable)
    .leftJoin(
      RecordTable,
      and(eq(RecordTable.meetingId, MeetingTable.id), eq(RecordTable.expertId, expertId)),
    )
    .where(and(eq(MeetingTable.id, meetingId), eq(MeetingTable.clerkUserId, expertId)))
    .orderBy(
      sql`${RecordTable.lastModifiedAt} desc nulls last`,
      sql`${RecordTable.createdAt} desc nulls last`,
    )
    .limit(1);
  return row ? { meeting: { guestEmail: row.guestEmail }, record: row.record } : undefined;
}

function toDto(record: RecordRow): SessionNoteDto {
  return {
    id: record.id,
    version: record.version,
    lastModifiedAt: record.lastModifiedAt.toISOString(),
    content: parseStoredNote(decryptRecord(record.encryptedContent)),
  };
}

/** The session's note (null if none yet), or `not_found` if it isn't the expert's session. */
export async function getSessionNote({
  expertId,
  meetingId,
}: {
  expertId: string;
  meetingId: string;
}): Promise<{ status: 'not_found' } | { status: 'ok'; note: SessionNoteDto | null }> {
  const found = await findOwnMeetingWithNote(expertId, meetingId);
  if (!found) return { status: 'not_found' };
  return { status: 'ok', note: found.record ? toDto(found.record) : null };
}

export type SaveSessionNoteResult =
  | { status: 'not_found' }
  | { status: 'conflict'; note: SessionNoteDto }
  | {
      status: 'saved';
      note: Omit<SessionNoteDto, 'content'>;
      previousVersion: number | null;
    };

/**
 * Saves the note on top of `baseVersion`, the version the editor last loaded
 * or saved (null when it started without a note). If the note changed since,
 * nothing is written and the current note comes back as a conflict.
 */
export async function saveSessionNote({
  expertId,
  meetingId,
  doc,
  baseVersion,
}: {
  expertId: string;
  meetingId: string;
  doc: JSONContent;
  baseVersion: number | null;
}): Promise<SaveSessionNoteResult> {
  const found = await findOwnMeetingWithNote(expertId, meetingId);
  if (!found) return { status: 'not_found' };
  const { meeting, record: current } = found;
  const encryptedContent = encryptRecord(serializeNoteDoc(doc));
  const now = new Date();

  if (!current) {
    if (baseVersion !== null) {
      // The editor had a note that no longer exists: save it again as new.
      console.warn('[session-notes] Saved note missing, creating it again', { meetingId });
    }
    const [created] = await db
      .insert(RecordTable)
      .values({
        meetingId,
        expertId,
        guestEmail: meeting.guestEmail,
        encryptedContent,
        lastModifiedAt: now,
      })
      .returning();
    return {
      status: 'saved',
      note: {
        id: created.id,
        version: created.version,
        lastModifiedAt: created.lastModifiedAt.toISOString(),
      },
      previousVersion: null,
    };
  }

  if (baseVersion !== current.version) {
    return { status: 'conflict', note: toDto(current) };
  }

  // The version check in WHERE makes the compare-and-save atomic.
  const [updated] = await db
    .update(RecordTable)
    .set({ encryptedContent, lastModifiedAt: now, version: current.version + 1 })
    .where(and(eq(RecordTable.id, current.id), eq(RecordTable.version, current.version)))
    .returning();

  if (!updated) {
    const latest = (await findOwnMeetingWithNote(expertId, meetingId))?.record;
    return latest ? { status: 'conflict', note: toDto(latest) } : { status: 'not_found' };
  }

  return {
    status: 'saved',
    note: {
      id: updated.id,
      version: updated.version,
      lastModifiedAt: updated.lastModifiedAt.toISOString(),
    },
    previousVersion: current.version,
  };
}
