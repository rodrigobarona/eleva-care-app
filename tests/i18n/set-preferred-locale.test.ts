import { setPreferredLocale } from '@/server/actions/locale';
import { auth } from '@clerk/nextjs/server';

jest.mock('server-only', () => ({}));

const mockSetCookie = jest.fn();
jest.mock('next/headers', () => ({
  cookies: async () => ({ set: mockSetCookie, get: () => undefined }),
}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));

const mockWhere = jest.fn().mockResolvedValue(undefined);
const mockSet = jest.fn(() => ({ where: mockWhere }));
jest.mock('@/drizzle/db', () => ({ db: { update: jest.fn(() => ({ set: mockSet })) } }));

describe('setPreferredLocale', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (auth as unknown as jest.Mock).mockResolvedValue({ userId: 'user_123' });
  });

  it('saves the language on the user and in a long-lived cookie', async () => {
    await expect(setPreferredLocale('br')).resolves.toEqual({ ok: true });
    expect(mockSet).toHaveBeenCalledWith({ locale: 'br' });
    expect(mockSetCookie).toHaveBeenCalledWith(
      'ELEVA_LOCALE_PREF',
      'pt-BR',
      expect.objectContaining({ maxAge: 31536000, path: '/', sameSite: 'lax' }),
    );
  });

  it('rejects unknown languages', async () => {
    await expect(setPreferredLocale('fr')).resolves.toEqual({
      ok: false,
      error: 'invalidLocale',
    });
    expect(mockSet).not.toHaveBeenCalled();
    expect(mockSetCookie).not.toHaveBeenCalled();
  });

  it('requires a signed-in user', async () => {
    (auth as unknown as jest.Mock).mockResolvedValue({ userId: null });
    await expect(setPreferredLocale('pt')).resolves.toEqual({ ok: false, error: 'notSignedIn' });
    expect(mockSetCookie).not.toHaveBeenCalled();
  });
});
