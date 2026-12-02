import { GET } from '@/app/api/my-packs/open/route';
import {
  createMyPacksToken,
  MY_PACKS_COOKIE,
  verifyMyPacksToken,
} from '@/lib/utils/server/my-packs-token';

jest.mock('server-only', () => ({}));
jest.mock('@/config/env', () => ({
  ENV_CONFIG: { PRIVATE_BOOKING_LINK_SECRET: 'test-secret', CLERK_SECRET_KEY: '' },
}));

type MockRedirect = {
  location: string;
  status: number;
  headers: Map<string, string>;
  cookies: { set: jest.Mock; delete: jest.Mock };
};

jest.mock('next/server', () => ({
  NextResponse: {
    redirect: (url: URL, status: number) => ({
      location: url.toString(),
      status,
      headers: new Map<string, string>(),
      cookies: { set: jest.fn(), delete: jest.fn() },
    }),
  },
}));

function open(query: string) {
  const url = new URL(`https://eleva.care/api/my-packs/open${query}`);
  const request = { nextUrl: url, url: url.toString() };
  return GET(request as never) as unknown as Promise<MockRedirect>;
}

const HOUR_MS = 3_600_000;

describe('GET /api/my-packs/open', () => {
  it('moves a valid token into an http-only cookie and redirects to the clean page', async () => {
    const token = createMyPacksToken(
      { scope: 'email', email: 'marta@example.com' },
      new Date(Date.now() + 400 * 24 * HOUR_MS),
    );

    const response = await open(`?locale=pt&token=${token}`);

    expect(response.status).toBe(303);
    expect(response.location).toBe('https://eleva.care/pt/my-packs');
    expect(response.location).not.toContain(token);
    expect(response.headers.get('Cache-Control')).toBe('no-store');

    expect(response.cookies.set).toHaveBeenCalledTimes(1);
    const [name, value, options] = response.cookies.set.mock.calls[0];
    expect(name).toBe(MY_PACKS_COOKIE);
    expect(verifyMyPacksToken(value)).toMatchObject({ email: 'marta@example.com' });
    expect(options).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    // A long-lived link keeps the page open for a day at most.
    expect(options.maxAge).toBe(24 * 60 * 60);
  });

  it('keeps the cookie no longer than the link itself', async () => {
    const token = createMyPacksToken(
      { scope: 'purchase', purchaseId: 'purchase_1' },
      new Date(Date.now() + HOUR_MS),
    );

    const response = await open(`?locale=pt-BR&token=${token}`);

    expect(response.location).toBe('https://eleva.care/pt-BR/my-packs');
    const [, , options] = response.cookies.set.mock.calls[0];
    expect(options.maxAge).toBeGreaterThan(3590);
    expect(options.maxAge).toBeLessThanOrEqual(3600);
  });

  it.each([
    ['an expired link', () => createMyPacksToken({ scope: 'email', email: 'a@b.pt' }, new Date(0))],
    ['a tampered link', () => 'abc.def'],
    ['no token', () => ''],
  ])('forgets any opened packs for %s and says the link is not valid', async (_name, makeToken) => {
    const response = await open(`?locale=es&token=${makeToken()}`);

    expect(response.location).toBe('https://eleva.care/es/my-packs?status=invalid-link');
    expect(response.cookies.set).not.toHaveBeenCalled();
    // Packs opened earlier would otherwise show instead of the notice.
    expect(response.cookies.delete).toHaveBeenCalledWith(MY_PACKS_COOKIE);
  });

  it('uses the site language for a locale it does not know', async () => {
    const response = await open('?locale=//evil.example&token=x');
    expect(response.location).toBe('https://eleva.care/en/my-packs?status=invalid-link');
  });
});
