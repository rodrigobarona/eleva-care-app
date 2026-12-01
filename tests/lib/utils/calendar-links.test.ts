import { googleCalendarUrl, icsDataUrl, outlookCalendarUrl } from '@/lib/utils/calendar-links';

const event = {
  title: 'Physio, follow-up; 45 min',
  description: 'Line one\nLine two',
  start: new Date('2026-12-07T08:00:00.000Z'),
  end: new Date('2026-12-07T08:45:00.000Z'),
  location: 'https://meet.google.com/abc-defg-hij',
  uid: 'meeting-1',
};

describe('calendar links', () => {
  it('builds a Google Calendar link in UTC', () => {
    const url = new URL(googleCalendarUrl(event));
    expect(url.searchParams.get('dates')).toBe('20261207T080000Z/20261207T084500Z');
    expect(url.searchParams.get('text')).toBe(event.title);
    expect(url.searchParams.get('location')).toBe(event.location);
  });

  it('builds an Outlook link', () => {
    const url = new URL(outlookCalendarUrl(event));
    expect(url.searchParams.get('startdt')).toBe('2026-12-07T08:00:00.000Z');
    expect(url.searchParams.get('subject')).toBe(event.title);
  });

  it('escapes text in the .ics file', () => {
    const ics = decodeURIComponent(icsDataUrl(event).split(',').slice(1).join(','));
    expect(ics).toContain(String.raw`SUMMARY:Physio\, follow-up\; 45 min`);
    expect(ics).toContain(String.raw`DESCRIPTION:Line one\nLine two`);
    expect(ics).toContain('DTSTART:20261207T080000Z');
    expect(ics).toContain('UID:meeting-1@eleva.care');
    expect(ics.split('\r\n')[0]).toBe('BEGIN:VCALENDAR');
  });

  it('omits the location when there is none', () => {
    const ics = decodeURIComponent(icsDataUrl({ ...event, location: null }));
    expect(ics).not.toContain('LOCATION:');
    expect(
      new URL(googleCalendarUrl({ ...event, location: null })).searchParams.has('location'),
    ).toBe(false);
  });
});
