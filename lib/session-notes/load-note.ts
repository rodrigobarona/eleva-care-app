import type { SessionNoteDto } from './format';

/**
 * Fetches the expert's note for one session (null when there is none yet).
 * Kept apart from the editor code so the dialog can start this request while
 * the editor is still downloading.
 */
export async function fetchSessionNote(
  meetingId: string,
  signal?: AbortSignal,
): Promise<SessionNoteDto | null> {
  const response = await fetch(`/api/appointments/${meetingId}/records`, { signal });
  if (!response.ok) throw new Error(`Load failed (${response.status})`);
  const data = (await response.json()) as { note: SessionNoteDto | null };
  return data.note;
}
