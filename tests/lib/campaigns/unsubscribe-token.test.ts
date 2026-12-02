import {
  buildUnsubscribeUrl,
  listUnsubscribeHeaders,
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from '@/lib/utils/server/unsubscribe-token';

jest.mock('server-only', () => ({}));
jest.mock('@/config/env', () => ({
  ENV_CONFIG: {
    UNSUBSCRIBE_SECRET: 'test-unsubscribe-secret',
    PRIVATE_BOOKING_LINK_SECRET: '',
    CLERK_SECRET_KEY: '',
  },
  ENV_HELPERS: { getBaseUrl: () => 'https://eleva.care' },
}));

describe('unsubscribe tokens', () => {
  it('verifies a token for the address it was signed for (case and spaces ignored)', () => {
    const token = signUnsubscribeToken('Ana@Example.com ');
    expect(verifyUnsubscribeToken('ana@example.com', token)).toBe(true);
    expect(verifyUnsubscribeToken(' ANA@example.com', token)).toBe(true);
  });

  it('refuses another address, a tampered token, or missing values', () => {
    const token = signUnsubscribeToken('ana@example.com');
    expect(verifyUnsubscribeToken('maria@example.com', token)).toBe(false);
    expect(verifyUnsubscribeToken('ana@example.com', `${token.slice(0, -1)}x`)).toBe(false);
    expect(verifyUnsubscribeToken('ana@example.com', 'short')).toBe(false);
    expect(verifyUnsubscribeToken('ana@example.com', '')).toBe(false);
    expect(verifyUnsubscribeToken(null, token)).toBe(false);
  });

  it('builds the link and the List-Unsubscribe headers', () => {
    const url = buildUnsubscribeUrl('Ana@Example.com', { locale: 'en' });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://eleva.care/api/unsubscribe');
    expect(parsed.searchParams.get('e')).toBe('ana@example.com');
    expect(parsed.searchParams.get('l')).toBe('en');
    expect(verifyUnsubscribeToken('ana@example.com', parsed.searchParams.get('t'))).toBe(true);

    expect(listUnsubscribeHeaders(url)).toEqual({
      'List-Unsubscribe': `<${url}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });
});
