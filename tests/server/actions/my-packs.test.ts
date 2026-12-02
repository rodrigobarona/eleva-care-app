import { db } from '@/drizzle/db';
import { triggerWorkflow } from '@/lib/integrations/email';
import { RateLimitCache } from '@/lib/redis/manager';
import { verifyMyPacksToken } from '@/lib/utils/server/my-packs-token';
import { requestMyPacksLink } from '@/server/actions/my-packs';

// Uses the global `jest` (not the @jest/globals import) so next/jest hoists
// these mocks above the imports.
jest.mock('server-only', () => ({}));
jest.mock('@/config/env', () => ({
  ENV_CONFIG: { PRIVATE_BOOKING_LINK_SECRET: 'test-secret', CLERK_SECRET_KEY: '' },
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));
jest.mock('@/lib/integrations/email', () => ({ triggerWorkflow: jest.fn() }));
jest.mock('@/lib/redis/manager', () => ({
  RateLimitCache: { checkRateLimit: jest.fn(), recordAttempt: jest.fn() },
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
jest.mock('next/headers', () => ({
  headers: jest.fn(async () => new Map([['x-forwarded-for', '203.0.113.7, 10.0.0.1']])),
}));

const trigger = triggerWorkflow as unknown as jest.Mock;
const checkRateLimit = RateLimitCache.checkRateLimit as unknown as jest.Mock;
const recordAttempt = RateLimitCache.recordAttempt as unknown as jest.Mock;

function form(email: string, locale = 'pt') {
  const data = new FormData();
  data.set('email', email);
  data.set('locale', locale);
  return data;
}

/** Runs the action and what it scheduled with `after`; returns where it redirected. */
async function submit(data: FormData): Promise<string> {
  let destination = '';
  try {
    await requestMyPacksLink(data);
  } catch (error) {
    destination = (error as Error).message.replace('REDIRECT:', '');
  }
  for (const callback of mockAfterCallbacks.splice(0)) await callback();
  return destination;
}

describe('requestMyPacksLink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAfterCallbacks.length = 0;
    checkRateLimit.mockResolvedValue({ allowed: true });
    recordAttempt.mockResolvedValue(undefined);
    trigger.mockResolvedValue({ ok: true });
    (db.select as unknown as jest.Mock).mockClear();
  });

  it('emails a signed link to an address that has packs', async () => {
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);

    expect(await submit(form(' Marta@Example.com '))).toBe('/pt/my-packs?status=sent');

    expect(trigger).toHaveBeenCalledTimes(1);
    const call = trigger.mock.calls[0][0];
    expect(call.workflowId).toBe('my-packs-link');
    expect(call.to.email).toBe('marta@example.com');
    expect(call.payload.locale).toBe('pt');

    const url = new URL(call.payload.myPacksUrl);
    expect(url.pathname).toBe('/pt/my-packs');
    expect(verifyMyPacksToken(url.searchParams.get('token'))).toEqual({
      email: 'marta@example.com',
    });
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

  it('refuses when the address or the IP asked too often, without sending', async () => {
    mockLimit.mockResolvedValue([{ id: 'purchase_1' }]);
    checkRateLimit
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: false });

    expect(await submit(form('marta@example.com'))).toBe('/pt/my-packs?status=limited');
    expect(recordAttempt).not.toHaveBeenCalled();
    expect(trigger).not.toHaveBeenCalled();
  });

  it('counts each request against the address (hashed) and the IP', async () => {
    mockLimit.mockResolvedValue([]);

    await submit(form('marta@example.com'));

    const keys = recordAttempt.mock.calls.map(([key]) => key as string);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^my-packs-link:email:[a-f0-9]{64}$/);
    expect(keys[1]).toBe('my-packs-link:ip:203.0.113.7');
    expect(keys.join(' ')).not.toContain('marta');
  });

  it('goes back to the form for something that is not an email', async () => {
    expect(await submit(form('not-an-email'))).toBe('/pt/my-packs');
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(trigger).not.toHaveBeenCalled();
  });

  it('falls back to the default locale for an unknown one', async () => {
    mockLimit.mockResolvedValue([]);
    expect(await submit(form('marta@example.com', '../evil'))).toBe('/en/my-packs?status=sent');
  });
});
