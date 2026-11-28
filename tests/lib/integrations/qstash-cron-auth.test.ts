import { isAuthorizedCronRequest } from '@/lib/integrations/qstash/cron-auth';
import { Receiver } from '@upstash/qstash';

// '@upstash/qstash' resolves to tests/__mocks__/@upstash__qstash.ts (see
// jest.config.ts); its Receiver is spied on to control verification.
const mockVerify = jest.spyOn(Receiver.prototype, 'verify');

const URL = 'https://eleva.care/api/cron/process-pending-payouts';

const mockSetNx = jest.fn();
jest.mock('@/lib/redis/manager', () => ({
  redisManager: { setNx: (...args: unknown[]) => mockSetNx(...args) },
}));

/** Unsigned-looking JWT whose payload carries the given claims (verify is mocked). */
function jwtFor(claims: Record<string, unknown>) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `header.${payload}.sig`;
}
const validJwt = () =>
  jwtFor({
    sub: 'https://eleva.care/api/cron/process-pending-payouts',
    jti: 'msg-1',
    exp: Math.floor(Date.now() / 1000) + 300,
  });

function request(headers: Record<string, string>, body?: string) {
  return new Request(URL, { method: body ? 'POST' : 'GET', headers, body });
}

describe('isAuthorizedCronRequest', () => {
  const env = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSetNx.mockResolvedValue(true);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env = {
      ...env,
      CRON_API_KEY: 'api-key-123',
      CRON_SECRET: 'cron-secret-456',
      QSTASH_CURRENT_SIGNING_KEY: 'sig_current',
      QSTASH_NEXT_SIGNING_KEY: 'sig_next',
      ENABLE_CRON_FALLBACK: 'false',
      NODE_ENV: 'production',
      CRON_FALLBACK_TOKEN: 'fallback-789',
    };
  });

  afterAll(() => {
    process.env = env;
  });

  it('accepts the CRON_API_KEY', async () => {
    await expect(isAuthorizedCronRequest(request({ 'x-api-key': 'api-key-123' }))).resolves.toBe(
      true,
    );
  });

  it('accepts the legacy CRON_SECRET header only when the job allows it', async () => {
    const req = () => request({ 'x-cron-secret': 'cron-secret-456' });
    await expect(isAuthorizedCronRequest(req())).resolves.toBe(false);
    await expect(isAuthorizedCronRequest(req(), { allowLegacyCronSecret: true })).resolves.toBe(
      true,
    );
  });

  it('rejects a wrong API key', async () => {
    await expect(isAuthorizedCronRequest(request({ 'x-api-key': 'nope' }))).resolves.toBe(false);
  });

  it('rejects a spoofed Upstash user agent with a fake signature header', async () => {
    mockVerify.mockRejectedValue(new Error('invalid signature'));

    await expect(
      isAuthorizedCronRequest(
        request({ 'user-agent': 'Upstash-QStash', 'upstash-signature': 'fake' }),
      ),
    ).resolves.toBe(false);
  });

  it('accepts a QStash signature issued for this endpoint, checking the body', async () => {
    mockVerify.mockResolvedValue(true);
    const signature = validJwt();

    await expect(
      isAuthorizedCronRequest(request({ 'upstash-signature': signature }, '{"run":1}')),
    ).resolves.toBe(true);
    expect(mockVerify).toHaveBeenCalledWith({ signature, body: '{"run":1}' });
  });

  it('rejects a valid signature issued for another endpoint', async () => {
    mockVerify.mockResolvedValue(true);
    const signature = jwtFor({ sub: 'https://eleva.care/api/qstash', jti: 'msg-2' });

    await expect(
      isAuthorizedCronRequest(request({ 'upstash-signature': signature })),
    ).resolves.toBe(false);
  });

  it('rejects a replayed signature', async () => {
    mockVerify.mockResolvedValue(true);
    mockSetNx.mockResolvedValue(false);

    await expect(
      isAuthorizedCronRequest(request({ 'upstash-signature': validJwt() })),
    ).resolves.toBe(false);
  });

  it('rejects signatures when the signing keys are not configured', async () => {
    mockVerify.mockResolvedValue(true);
    process.env.QSTASH_NEXT_SIGNING_KEY = '';

    await expect(
      isAuthorizedCronRequest(request({ 'upstash-signature': validJwt() })),
    ).resolves.toBe(false);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it('only accepts the fallback token when enabled, in production', async () => {
    const req = () => request({ 'x-api-key': 'fallback-789' });
    await expect(isAuthorizedCronRequest(req())).resolves.toBe(false);

    process.env.ENABLE_CRON_FALLBACK = 'true';
    await expect(isAuthorizedCronRequest(req())).resolves.toBe(true);

    (process.env as Record<string, string>).NODE_ENV = 'development';
    await expect(isAuthorizedCronRequest(req())).resolves.toBe(false);
  });

  it('rejects everything when no secrets are configured', async () => {
    mockVerify.mockResolvedValue(true);
    for (const key of [
      'CRON_API_KEY',
      'CRON_SECRET',
      'QSTASH_CURRENT_SIGNING_KEY',
      'QSTASH_NEXT_SIGNING_KEY',
      'CRON_FALLBACK_TOKEN',
    ]) {
      process.env[key] = '';
    }

    await expect(
      isAuthorizedCronRequest(
        request({ 'x-api-key': '', 'x-cron-secret': '', 'upstash-signature': validJwt() }),
        { allowLegacyCronSecret: true },
      ),
    ).resolves.toBe(false);
  });
});
