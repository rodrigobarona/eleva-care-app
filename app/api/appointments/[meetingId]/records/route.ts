import { isNoteDoc, MAX_NOTE_BYTES } from '@/lib/session-notes/format';
import { logAuditEvent } from '@/lib/utils/server/audit';
import { getSessionNote, saveSessionNote } from '@/server/session-notes';
import type { AuditEventMetadata, AuditEventType } from '@/types/audit';
import { auth } from '@clerk/nextjs/server';
import type { JSONContent } from '@tiptap/core';
import { headers } from 'next/headers';
import { after, NextResponse } from 'next/server';
import { z } from 'zod';

/**
 * The expert's note for one session.
 *
 * GET returns `{ note }` (null when there is none yet).
 * PUT saves `{ doc, baseVersion }`: `doc` is the editor's JSON document and
 * `baseVersion` the version the editor last loaded or saved (null if none).
 * A 409 with the current note means it changed elsewhere in the meantime.
 */

type Params = { params: Promise<{ meetingId: string }> };

const saveSchema = z.object({
  doc: z.custom<JSONContent>(isNoteDoc, 'Invalid note document'),
  baseVersion: z.number().int().positive().nullable(),
});

/**
 * Records an audit event once the response has been sent, so the expert
 * doesn't wait on the audit database (which may be waking up from idle).
 */
async function audit(
  userId: string,
  action: AuditEventType,
  resourceId: string,
  oldValues: Record<string, unknown> | null,
  newValues: AuditEventMetadata,
) {
  const headersList = await headers();
  const ipAddress = headersList.get('x-forwarded-for') ?? 'Unknown';
  const userAgent = headersList.get('user-agent') ?? 'Unknown';
  after(async () => {
    try {
      await logAuditEvent(
        userId,
        action,
        'medical_record',
        resourceId,
        oldValues,
        newValues,
        ipAddress,
        userAgent,
      );
    } catch (error) {
      // Never fail the request because the audit log is unavailable.
      console.error(`Error logging audit event ${action}:`, error);
    }
  });
}

export async function GET(_request: Request, props: Params) {
  const { meetingId } = await props.params;
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const result = await getSessionNote({ expertId: userId, meetingId });
    if (result.status === 'not_found') {
      return NextResponse.json({ error: 'Meeting not found or unauthorized' }, { status: 404 });
    }

    await audit(userId, 'READ_MEDICAL_RECORDS_FOR_MEETING', meetingId, null, {
      meetingId,
      expertId: userId,
      recordsFetched: result.note ? 1 : 0,
      recordIds: result.note ? [result.note.id] : [],
    });

    return NextResponse.json({ note: result.note });
  } catch (error) {
    console.error('Error fetching session note:', error);
    await audit(userId, 'FAILED_READ_MEDICAL_RECORDS', meetingId, null, {
      meetingId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return NextResponse.json({ error: 'Failed to fetch the note' }, { status: 500 });
  }
}

export async function PUT(request: Request, props: Params) {
  const { meetingId } = await props.params;
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const raw = await request.text();
  if (raw.length > MAX_NOTE_BYTES) {
    return NextResponse.json({ error: 'The note is too long' }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid note' }, { status: 400 });
  }

  try {
    const result = await saveSessionNote({
      expertId: userId,
      meetingId,
      doc: parsed.data.doc,
      baseVersion: parsed.data.baseVersion,
    });

    if (result.status === 'not_found') {
      return NextResponse.json({ error: 'Meeting not found or unauthorized' }, { status: 404 });
    }
    if (result.status === 'conflict') {
      return NextResponse.json({ error: 'conflict', note: result.note }, { status: 409 });
    }

    const created = result.previousVersion === null;
    await audit(
      userId,
      created ? 'CREATE_MEDICAL_RECORD' : 'UPDATE_MEDICAL_RECORD',
      result.note.id,
      created ? null : { oldVersion: result.previousVersion },
      {
        recordId: result.note.id,
        meetingId,
        expertId: userId,
        newVersion: result.note.version,
        contentProvided: true,
      },
    );

    return NextResponse.json({ note: result.note });
  } catch (error) {
    console.error('Error saving session note:', error);
    await audit(userId, 'FAILED_UPDATE_MEDICAL_RECORD', meetingId, null, {
      meetingId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return NextResponse.json({ error: 'Failed to save the note' }, { status: 500 });
  }
}
