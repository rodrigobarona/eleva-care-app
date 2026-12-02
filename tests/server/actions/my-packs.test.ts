import { db } from '@/drizzle/db';
import { triggerWorkflow } from '@/lib/integrations/email';
import { redisManager } from '@/lib/redis/manager';
import { MY_PACKS_COOKIE, verifyMyPacksToken } from '@/lib/utils/server/my-packs-token';
import { closeMyPacks, requestMyPacksLink } from '@/server/actions/my-packs';

// Uses the global `jest` (not the @jest/globals import) so next/jest hoists
// these mocks above the imports.
jest.mock('server-only', () => ({}));
jest.mock('@/config/env', () => ({
  ENV_CONFIG: { PRIVATE_BOOKING_LINK_SECRET: 'test-secret', CLERK_SECRET_KEY: '' },
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));
jest.mock('@/lib/integrations/email', () => ({ triggerWorkflow: jest.fn() }));
const mockCheckBotId = jest.fn();
jest.mock('botid/server', () => ({
  checkBotId: (...args: unknown[]) => mockCheckBotId(...args),
}));
jest.mock('@/lib/redis/manager', () => ({
  redisManager: { incr: jest.fn(), expire: jest.fn() },
}));

const mockLimit = jest.fn();
jest.mock('@/drizzle/db', () => ({
  db: {
    select: jest.fn(() => ({
      from: jest.fn(() => ({ where: jest.fn(() => ({ limit: mockLimit })) })),
    })),
  },
}));

// `redirect` ends the action by throwing, as in Next.js.
jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

const mockAfterCallbacks: Array<() => Promise<void>> = [];
jest.mock('next/server', () => ({
  after: jest.fn((callback: () => Promise<void>) => {
    mockAfterCallbacks.push(callback);
  }),
}));
const mockDeleteCookie = jest.fn();
jest.mock('next/headers', () => ({
  headers: jest.fn(async () => new Map([['x-forwarded-for', '203.0.113.7, 10.0.0.1']])),
  cookies: jest.fn(async () => ({ delete: mockDeleteCookie })),
}));

const trigger = triggerWorkflow as unknown as jest.Mock;
const incr = redisManager.incr as unknown as jest.Mock;
const expire = redisManager.expire as unknown as jest.Mock;

/** Requests counted in the current windows: the address (hour, day) and the IP (hour). */
function counts({ emailHour = 1, emailDay = 1, ipHour = 1 }) {
  incr.mockImplementation((...args: unknown[]) => {
    const key = String(args[0]);
    if (key.includes(':email-day:')) return Promise.resolve(emailDay);
    return Promise.resolve(key.includes(':email:') ? emailHour : ipHour);
  });
}

function form(email: string, locale = 'pt') {
  const data = new FormData();
  data.set('email', email);
  data.set('locale', locale);
  return data;
}

async function redirectOf(action: Promise<never>): Promise<string> {
  try {
    await action;
  } catch (error) {
    return (error as Error).message.replace('REDIRECT:', '');
  }
  return '';
}

/** Runs the action and what it scheduled with `after`; returns where it redirected. */
async function submit(data: FormData): Promise<string> {
  const destination = await redirectOf(requestMyPacksLink(data));
  for (const callback of mockAfterCallbacks.splice(0)) await callback();
  return destination;
}

describe('requestMyPacksLink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAfterCallbacks.length = 0;
    incr.mockResolvedValue(1);
    expire.mockResolvedValue(true);
    trigger.mockResolvedValue({ ok: true });
    mockCheckBotId.mockResolvedValue({ isBot: false });
  });

  it('refuses a bot before counting, so it cannot use up an address', async () => {
    mockCheckBotId.mockResolvedValue({ isBot: true });
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);

    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=unverified');
    expect(mockCheckBotId).toHaveBeenCalledWith({ advancedOptions: { checkLevel: 'basic' } });
    expect(incr).not.toHaveBeenCalled();
    expect(trigger).not.toHaveBeenCalled();
  });

  it('still sends the link when the bot check itself fails', async () => {
    mockCheckBotId.mockRejectedValue(new Error('VERCEL_OIDC_TOKEN is not set'));
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);

    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=sent');
    expect(incr).toHaveBeenCalledTimes(3);
    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('emails a 24-hour link to an address that has packs', async () => {
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);

    expect(await submit(form(' Marta@Example.com '))).toBe('/pt/my-packs?status=sent');

    expect(trigger).toHaveBeenCalledTimes(1);
    const call = trigger.mock.calls[0][0];
    expect(call.workflowId).toBe('my-packs-link');
    expect(call.to.email).toBe('marta@example.com');
    expect(call.payload.locale).toBe('pt');

    const url = new URL(call.payload.myPacksUrl);
    expect(url.pathname).toBe('/api/my-packs/open');
    expect(url.searchParams.get('locale')).toBe('pt');
    const access = verifyMyPacksToken(url.searchParams.get('token'));
    expect(access).toMatchObject({ scope: 'email', email: 'marta@example.com' });
    const hoursLeft = (access!.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hoursLeft).toBeGreaterThan(23.9);
    expect(hoursLeft).toBeLessThanOrEqual(24);
  });

  it('answers the same and sends nothing to an address with no packs', async () => {
    mockLimit.mockResolvedValue([]);

    expect(await submit(form('stranger@example.com'))).toBe('/pt/my-packs?status=sent');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('looks the address up only after the response', async () => {
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);

    await expect(requestMyPacksLink(form('marta@example.com'))).rejects.toThrow(
      'REDIRECT:/pt/my-packs?status=sent',
    );
    expect(db.select).not.toHaveBeenCalled();
    expect(trigger).not.toHaveBeenCalled();
  });

  it('counts each request atomically against the address (hashed) and the IP', async () => {
    mockLimit.mockResolvedValue([]);

    await submit(form('marta@example.com'));

    const keys = incr.mock.calls.map(([key]) => key as string);
    expect(keys).toHaveLength(3);
    // One counter per clock window, so the key ends with the window's number.
    expect(keys[0]).toMatch(/^my-packs-link:email:[a-f0-9]{64}:\d+$/);
    expect(keys[1]).toMatch(/^my-packs-link:email-day:[a-f0-9]{64}:\d+$/);
    expect(keys[2]).toMatch(/^my-packs-link:ip:203\.0\.113\.7:\d+$/);
    expect(keys.join(' ')).not.toContain('marta');
    // Every counter gets its expiry on every request.
    expect(expire.mock.calls).toEqual([
      [keys[0], 3600],
      [keys[1], 86400],
      [keys[2], 3600],
    ]);
  });

  it('allows the third link in an hour to an address and refuses the fourth', async () => {
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);

    counts({ emailHour: 3 });
    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=sent');
    expect(trigger).toHaveBeenCalledTimes(1);

    counts({ emailHour: 4 });
    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=limited');
    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('refuses the seventh link in a day to an address', async () => {
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);

    counts({ emailDay: 6 });
    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=sent');

    counts({ emailDay: 7 });
    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=limited');
    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('refuses the eleventh request in an hour from one IP', async () => {
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);
    counts({ ipHour: 11 });

    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=limited');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('says so when what was typed is not an email, without counting it', async () => {
    expect(await submit(form('ana@gmail'))).toBe('/pt/my-packs?status=invalid');
    expect(incr).not.toHaveBeenCalled();
    expect(trigger).not.toHaveBeenCalled();
  });

  it('uses the site language for a locale it does not know', async () => {
    mockLimit.mockResolvedValue([]);
    expect(await submit(form('marta@example.com', '../evil'))).toBe('/en/my-packs?status=sent');
    expect(await submit(form('marta@example.com', 'pt-BR'))).toBe('/pt-BR/my-packs?status=sent');
  });
});

describe('closeMyPacks', () => {
  it('forgets the opened link and shows the form', async () => {
    const data = new FormData();
    data.set('locale', 'es');

    expect(await redirectOf(closeMyPacks(data))).toBe('/es/my-packs');
    expect(mockDeleteCookie).toHaveBeenCalledWith(MY_PACKS_COOKIE);
  });
});
