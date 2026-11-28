import { findBlockedDateConflict } from '@/lib/utils/blocked-dates';

describe('findBlockedDateConflict', () => {
  const lisbon = { date: '2026-12-04', timezone: 'Europe/Lisbon' };

  it('matches an appointment on the blocked day in its timezone', () => {
    const start = new Date('2026-12-04T09:30:00Z');
    const end = new Date('2026-12-04T10:30:00Z');
    expect(findBlockedDateConflict(start, end, [lisbon])).toBe(lisbon);
  });

  it('matches an appointment ending on the blocked day', () => {
    const start = new Date('2026-12-03T23:30:00Z');
    const end = new Date('2026-12-04T00:30:00Z');
    expect(findBlockedDateConflict(start, end, [lisbon])).toBe(lisbon);
  });

  it('uses the blocked date timezone, not UTC', () => {
    // 23:30 UTC on Dec 3 is already Dec 4 in Tokyo.
    const tokyo = { date: '2026-12-04', timezone: 'Asia/Tokyo' };
    const start = new Date('2026-12-03T23:30:00Z');
    const end = new Date('2026-12-03T23:45:00Z');
    expect(findBlockedDateConflict(start, end, [tokyo])).toBe(tokyo);
    expect(findBlockedDateConflict(start, end, [lisbon])).toBeNull();
  });

  it('returns null when no blocked date matches', () => {
    const start = new Date('2026-12-05T09:30:00Z');
    const end = new Date('2026-12-05T10:30:00Z');
    expect(findBlockedDateConflict(start, end, [lisbon])).toBeNull();
  });
});
