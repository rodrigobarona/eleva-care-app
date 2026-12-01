import {
  guestNotesFromMetadata,
  guestNotesToMetadata,
  MAX_GUEST_NOTES_LENGTH,
} from '@/lib/payments/booking-notes';

describe('guest notes in Stripe metadata', () => {
  it('adds no keys for empty notes', () => {
    expect(guestNotesToMetadata('')).toEqual({});
    expect(guestNotesToMetadata('   ')).toEqual({});
    expect(guestNotesToMetadata(undefined)).toEqual({});
  });

  it('keeps every value within Stripe’s 500-character limit and joins back', () => {
    const notes = 'a'.repeat(499) + 'é' + 'b'.repeat(700);
    const metadata = guestNotesToMetadata(notes);
    expect(Object.keys(metadata)).toEqual(['notes_0', 'notes_1', 'notes_2']);
    for (const value of Object.values(metadata)) expect(value.length).toBeLessThanOrEqual(500);
    expect(guestNotesFromMetadata(metadata)).toBe(notes);
  });

  it('caps notes at the form limit', () => {
    const metadata = guestNotesToMetadata('x'.repeat(MAX_GUEST_NOTES_LENGTH + 50));
    expect(guestNotesFromMetadata(metadata)).toHaveLength(MAX_GUEST_NOTES_LENGTH);
  });

  it('falls back to notes inside the meeting JSON of older checkouts', () => {
    expect(guestNotesFromMetadata({ meeting: '{}' }, 'legacy note')).toBe('legacy note');
    expect(guestNotesFromMetadata({}, '')).toBeUndefined();
    expect(guestNotesFromMetadata(null)).toBeUndefined();
  });
});
