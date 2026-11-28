import { isAuthorizedCronRequest } from '@/lib/integrations/qstash/cron-auth';
import { Receiver } from '@upstash/qstash';

// '@upstash/qstash' resolves to tests/__mocks__/@upstash__qstash.ts (see
// jest.config.ts); its Receiver is spied on to control verification.
const mockVerify = jest.spyOn(Receiver.prototype, 'verify');

const URL = 'https://eleva.care/api/cron/process-pending-payouts';

function request(headers: Record<string, string>, body?: string) {
  return new Request(URL, { method: body ? 'POST' : 'GET', headers, body });
}

describe('isAuthorizedCronRequest', () => {
  const env = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env = {
      ...env,
      CRON_API_KEY: 'api-key-123',
      CRON_SECRET: 'cron-secret-456',
      QSTASH_CURRENT_SIGNING_KEY: 'sig_current',
      QSTASH_NEXT_SIGNING_KEY: 'sig_next',
      ENABLE_CRON_FALLBACK: 'false',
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

  it('accepts the legacy CRON_SECRET header', async () => {
    await expect(
      isAuthorizedCronRequest(request({ 'x-cron-secret': 'cron-secret-456' })),
    ).resolves.toBe(true);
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

  it('accepts a request whose QStash signature verifies, checking the body', async () => {
    mockVerify.mockResolvedValue(true);

    await expect(
      isAuthorizedCronRequest(request({ 'upstash-signature': 'jwt' }, '{"run":1}')),
    ).resolves.toBe(true);
    expect(mockVerify).toHaveBeenCalledWith({ signature: 'jwt', body: '{"run":1}' });
  });

  it('only accepts the fallback token when the fallback is enabled', async () => {
    const req = () => request({ 'x-api-key': 'fallback-789' });
    await expect(isAuthorizedCronRequest(req())).resolves.toBe(false);

    process.env.ENABLE_CRON_FALLBACK = 'true';
    await expect(isAuthorizedCronRequest(req())).resolves.toBe(true);
  });

  it('rejects everything when no secrets are configured', async () => {
    process.env.CRON_API_KEY = '';
    process.env.CRON_SECRET = '';
    await expect(isAuthorizedCronRequest(request({ 'x-api-key': '' }))).resolves.toBe(false);
  });
});
