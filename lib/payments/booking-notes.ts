/**
 * Guest notes travel from the booking form to the Stripe webhook in the
 * checkout metadata. Stripe limits each metadata value to 500 characters, so
 * the notes get their own keys (`notes_0`, `notes_1`, …) instead of being
 * packed into the `meeting` JSON, where long notes made checkout creation fail.
 */

export const MAX_GUEST_NOTES_LENGTH = 1500;

const CHUNK_SIZE = 500;
const KEY_PREFIX = 'notes_';

/** Splits notes into metadata entries (none when empty). */
export function guestNotesToMetadata(notes: string | undefined | null): Record<string, string> {
  const text = (notes ?? '').trim().slice(0, MAX_GUEST_NOTES_LENGTH);
  const entries: Record<string, string> = {};
  for (let index = 0; index * CHUNK_SIZE < text.length; index += 1) {
    entries[`${KEY_PREFIX}${index}`] = text.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE);
  }
  return entries;
}

/**
 * Joins the notes back together. Falls back to `legacyNotes` (the `notes`
 * field of the `meeting` JSON used by checkouts created before this change).
 */
export function guestNotesFromMetadata(
  metadata: Record<string, string> | null | undefined,
  legacyNotes?: string,
): string | undefined {
  const parts: string[] = [];
  for (let index = 0; metadata?.[`${KEY_PREFIX}${index}`] !== undefined; index += 1) {
    parts.push(metadata[`${KEY_PREFIX}${index}`] as string);
  }
  const notes = parts.length > 0 ? parts.join('') : legacyNotes;
  return notes ? notes : undefined;
}
