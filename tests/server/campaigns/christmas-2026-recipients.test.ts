import {
  absoluteHttpsUrl,
  campaignLocaleFrom,
  campaignLocaleFromTimezone,
  type ClientTouch,
  expertProfileUrl,
  extractFirstName,
  groupClientTouches,
  noteText,
  recipientStatus,
  resolveRecipientLanguage,
} from '@/server/campaigns/christmas-2026';

jest.mock('server-only', () => ({}));
jest.mock('@/drizzle/db', () => ({ db: {} }));
jest.mock('@/lib/cache/clerk-cache', () => ({ getCachedUsersByIds: jest.fn() }));
jest.mock('@/lib/integrations/email/email', () => ({ sendEmail: jest.fn() }));
jest.mock('@react-email/render', () => ({ render: jest.fn(), toPlainText: jest.fn() }));
jest.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));

const touch = (overrides: Partial<ClientTouch>): ClientTouch => ({
  email: 'ana@example.com',
  name: 'Ana Silva',
  expertId: 'user_patricia',
  at: new Date('2026-06-01T10:00:00Z'),
  locale: null,
  metadataLocale: null,
  timezone: null,
  ...overrides,
});

describe('language', () => {
  it('maps stored locales to pt or en', () => {
    expect(campaignLocaleFrom('pt')).toBe('pt');
    expect(campaignLocaleFrom('br')).toBe('pt');
    expect(campaignLocaleFrom('pt-BR')).toBe('pt');
    expect(campaignLocaleFrom('pt_PT')).toBe('pt');
    expect(campaignLocaleFrom('es')).toBe('en');
    expect(campaignLocaleFrom('en')).toBe('en');
    expect(campaignLocaleFrom('')).toBeNull();
    expect(campaignLocaleFrom(null)).toBeNull();
  });

  it('maps timezones: Portugal and Brazil → pt, others → en', () => {
    expect(campaignLocaleFromTimezone('Europe/Lisbon')).toBe('pt');
    expect(campaignLocaleFromTimezone('Atlantic/Azores')).toBe('pt');
    expect(campaignLocaleFromTimezone('Atlantic/Madeira')).toBe('pt');
    expect(campaignLocaleFromTimezone('America/Sao_Paulo')).toBe('pt');
    expect(campaignLocaleFromTimezone('America/Manaus')).toBe('pt');
    expect(campaignLocaleFromTimezone('Europe/London')).toBe('en');
    expect(campaignLocaleFromTimezone('Europe/Madrid')).toBe('en');
    expect(campaignLocaleFromTimezone(null)).toBeNull();
  });

  it('uses the locale, then Stripe metadata, then the timezone, then pt', () => {
    expect(resolveRecipientLanguage([touch({ locale: 'en', timezone: 'Europe/Lisbon' })])).toBe(
      'en',
    );
    expect(
      resolveRecipientLanguage([touch({ metadataLocale: 'es', timezone: 'Europe/Lisbon' })]),
    ).toBe('en');
    expect(resolveRecipientLanguage([touch({ timezone: 'Europe/Berlin' })])).toBe('en');
    expect(resolveRecipientLanguage([touch({ timezone: 'America/Sao_Paulo' })])).toBe('pt');
    expect(resolveRecipientLanguage([touch({})])).toBe('pt');
  });

  it('prefers the most recent booking with a language over an older one', () => {
    const touches = [
      touch({ locale: 'pt', at: new Date('2026-01-01T00:00:00Z') }),
      touch({ locale: 'en', at: new Date('2026-05-01T00:00:00Z') }),
    ];
    expect(resolveRecipientLanguage(touches)).toBe('en');
    // A locale on an older booking beats a timezone on a newer one.
    expect(
      resolveRecipientLanguage([
        touch({ locale: 'br', at: new Date('2026-01-01T00:00:00Z') }),
        touch({ timezone: 'Europe/London', at: new Date('2026-05-01T00:00:00Z') }),
      ]),
    ).toBe('pt');
  });

  it("lets the admin's override win", () => {
    expect(resolveRecipientLanguage([touch({ locale: 'pt' })], 'en')).toBe('en');
  });
});

describe('extractFirstName', () => {
  it('takes the first word', () => {
    expect(extractFirstName('Ana Maria Silva')).toBe('Ana');
    expect(extractFirstName('  Joana  ')).toBe('Joana');
    expect(extractFirstName('Ana-Rita Costa')).toBe('Ana-Rita');
  });

  it('capitalises all-lowercase and all-uppercase names', () => {
    expect(extractFirstName('ana silva')).toBe('Ana');
    expect(extractFirstName('MARIA')).toBe('Maria');
    expect(extractFirstName('ana-rita')).toBe('Ana-Rita');
    expect(extractFirstName('McKenzie')).toBe('McKenzie');
  });

  it('drops empty names and email addresses', () => {
    expect(extractFirstName('')).toBeNull();
    expect(extractFirstName('   ')).toBeNull();
    expect(extractFirstName(null)).toBeNull();
    expect(extractFirstName('ana@example.com')).toBeNull();
    expect(extractFirstName('12345')).toBeNull();
  });
});

describe('groupClientTouches', () => {
  it('makes one recipient per address, experts most recent first, without repeats', () => {
    const { recipients } = groupClientTouches([
      touch({ email: 'Ana@Example.com ', expertId: 'user_a', at: new Date('2026-01-01') }),
      touch({ email: 'ana@example.com', expertId: 'user_b', at: new Date('2026-03-01') }),
      touch({ email: 'ana@example.com', expertId: 'user_a', at: new Date('2026-02-01') }),
      touch({ email: 'maria@example.com', name: 'Maria', expertId: 'user_a' }),
    ]);
    expect(recipients.map((recipient) => recipient.email).sort()).toEqual([
      'ana@example.com',
      'maria@example.com',
    ]);
    const ana = recipients.find((recipient) => recipient.email === 'ana@example.com')!;
    expect(ana.expertIds).toEqual(['user_b', 'user_a']);
  });

  it('uses the most recent usable name', () => {
    const { recipients } = groupClientTouches([
      touch({ name: 'Ana Silva', at: new Date('2026-01-01') }),
      touch({ name: 'ana@example.com', at: new Date('2026-04-01') }),
      touch({ name: 'Anita', at: new Date('2026-03-01') }),
    ]);
    expect(recipients[0].firstName).toBe('Anita');
  });

  it('drops invalid, Eleva, staff and expert-less addresses', () => {
    const { recipients } = groupClientTouches(
      [
        touch({ email: 'not-an-email' }),
        touch({ email: 'no-email@eleva.care' }),
        touch({ email: 'team@eleva.care' }),
        touch({ email: 'expert@example.com' }),
        touch({ email: 'pack@example.com', expertId: null }),
        touch({ email: 'client@example.com' }),
      ],
      { staffEmails: new Set(['expert@example.com']) },
    );
    expect(recipients.map((recipient) => recipient.email)).toEqual(['client@example.com']);
  });

  it('drops and counts unsubscribed addresses', () => {
    const { recipients, unsubscribedCount } = groupClientTouches(
      [
        touch({ email: 'gone@example.com' }),
        touch({ email: 'Gone@example.com', expertId: 'user_b' }),
        touch({ email: 'stays@example.com' }),
      ],
      { unsubscribed: new Set(['gone@example.com']) },
    );
    expect(recipients.map((recipient) => recipient.email)).toEqual(['stays@example.com']);
    expect(unsubscribedCount).toBe(1);
  });
});

describe('recipientStatus', () => {
  it('reads the row, then the approvals', () => {
    expect(recipientStatus(null, 1)).toBe('ready');
    expect(recipientStatus(undefined, 0)).toBe('waiting');
    expect(recipientStatus({ excluded: true, sendStatus: null }, 1)).toBe('excluded');
    expect(recipientStatus({ excluded: false, sendStatus: 'sent' }, 1)).toBe('sent');
    expect(recipientStatus({ excluded: true, sendStatus: 'sent' }, 1)).toBe('sent');
    expect(recipientStatus({ excluded: false, sendStatus: 'failed' }, 1)).toBe('failed');
    expect(recipientStatus({ excluded: false, sendStatus: 'sending' }, 1)).toBe('sending');
    // A client of several experts waits until every one has approved or declined.
    expect(recipientStatus(null, 1, 1)).toBe('waiting');
    expect(recipientStatus(null, 2, 0)).toBe('ready');
  });
});

describe('expert details', () => {
  it('builds localized profile URLs', () => {
    expect(expertProfileUrl('patimota', 'pt', 'https://eleva.care')).toBe(
      'https://eleva.care/pt/patimota',
    );
    expect(expertProfileUrl('patimota', 'en', 'https://eleva.care/')).toBe(
      'https://eleva.care/patimota',
    );
  });

  it('keeps only absolute https photo URLs', () => {
    expect(absoluteHttpsUrl('https://img.example.com/a.jpg', 'https://eleva.care')).toBe(
      'https://img.example.com/a.jpg',
    );
    expect(absoluteHttpsUrl('/photos/a.jpg', 'https://eleva.care')).toBe(
      'https://eleva.care/photos/a.jpg',
    );
    expect(absoluteHttpsUrl('/photos/a.jpg', 'http://localhost:3000')).toBeNull();
    expect(absoluteHttpsUrl('http://img.example.com/a.jpg', 'https://eleva.care')).toBeNull();
    expect(absoluteHttpsUrl(null, 'https://eleva.care')).toBeNull();
  });

  it('falls back to the default note when the expert left it empty', () => {
    expect(noteText({ notePt: '  ', noteEn: 'Mine' }, 'pt')).toMatch(/^Agradeço a confiança/);
    expect(noteText({ notePt: 'Minha', noteEn: 'Mine' }, 'en')).toBe('Mine');
    expect(noteText(null, 'en')).toMatch(/^Thank you for the trust/);
  });
});
