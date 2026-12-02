/**
 * @jest-environment node
 */
import {
  fetchToconlinePdf,
  resetToconlineToken,
  toconlineGet,
} from '@/lib/integrations/toconline/client';
import { ToconlineError } from '@/lib/integrations/toconline/config';

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit?]>();

/** The test setup replaces the global Response, so answers are built by hand. */
function answer({
  status = 200,
  headers = {},
  body,
}: {
  status?: number;
  headers?: Record<string, string>;
  /** JSON unless it is a string or bytes, which are sent as they are. */
  body?: unknown;
}) {
  const text =
    typeof body === 'string'
      ? body
      : body instanceof Uint8Array
        ? new TextDecoder().decode(body)
        : JSON.stringify(body ?? null);
  const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(text);
  let sent = false;
  const cancel = jest.fn(async () => {});
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => text,
    body: {
      cancel,
      getReader: () => ({
        read: async () => {
          if (sent) return { done: true as const, value: undefined };
          sent = true;
          return { done: false as const, value: bytes };
        },
        cancel,
      }),
    },
  } as unknown as Response & { body: { cancel: jest.Mock } };
}

const signInRedirect = () =>
  answer({
    status: 302,
    headers: { location: 'https://oauth.example/callback?code=the-code' },
  });
const token = (value = 'token-1') =>
  answer({ body: { access_token: value, expires_in: 14400, token_type: 'Bearer' } });
const json = (body: unknown, status = 200) => answer({ body, status });

function queue(...responses: Response[]) {
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
}

const urlsCalled = () => fetchMock.mock.calls.map(([url]) => url);
const headersOf = (call: number) =>
  (fetchMock.mock.calls[call][1]?.headers ?? {}) as Record<string, string>;

async function kindOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error instanceof ToconlineError ? error.kind : 'other';
  }
  return 'no error';
}

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  resetToconlineToken();
  Object.assign(process.env, {
    TOCONLINE_API_BASE_URL: 'https://api33.toconline.pt',
    TOCONLINE_OAUTH_BASE_URL: 'https://app33.toconline.pt/oauth',
    TOCONLINE_CLIENT_ID: 'client',
    TOCONLINE_CLIENT_SECRET: 'secret',
    TOCONLINE_OAUTH_REDIRECT: 'https://oauth.example/callback',
  });
});

describe('toconlineGet', () => {
  it('signs in without a person, then calls the API with the token', async () => {
    queue(signInRedirect(), token(), json({ data: [] }));

    await expect(toconlineGet('/api/taxes?filter[tax_code]=NOR')).resolves.toEqual({ data: [] });

    const [authorizeUrl, tokenUrl, apiUrl] = urlsCalled();
    expect(authorizeUrl).toBe(
      'https://app33.toconline.pt/oauth/auth?response_type=code&client_id=client&redirect_uri=https%3A%2F%2Foauth.example%2Fcallback&scope=commercial',
    );
    expect(fetchMock.mock.calls[0][1]?.redirect).toBe('manual');
    expect(tokenUrl).toBe('https://app33.toconline.pt/oauth/token');
    expect(fetchMock.mock.calls[1][1]?.method).toBe('POST');
    expect(headersOf(1).Authorization).toBe(
      `Basic ${Buffer.from('client:secret').toString('base64')}`,
    );
    expect(`${fetchMock.mock.calls[1][1]?.body}`).toBe(
      'grant_type=authorization_code&code=the-code&redirect_uri=https%3A%2F%2Foauth.example%2Fcallback',
    );
    expect(apiUrl).toBe('https://api33.toconline.pt/api/taxes?filter[tax_code]=NOR');
    expect(fetchMock.mock.calls[2][1]?.method).toBe('GET');
    expect(headersOf(2)).toEqual({
      Authorization: 'Bearer token-1',
      Accept: 'application/vnd.api+json',
      'Content-Type': 'application/vnd.api+json',
    });
  });

  it('only ever sends GET to the API', async () => {
    queue(signInRedirect(), token(), json({}), json({}));
    await toconlineGet('/api/a');
    await toconlineGet('/api/v1/b', { format: 'json' });

    const apiCalls = fetchMock.mock.calls.filter(([url]) => url.startsWith('https://api33.'));
    expect(apiCalls).toHaveLength(2);
    expect(apiCalls.every(([, init]) => init?.method === 'GET')).toBe(true);
    expect(headersOf(3).Accept).toBe('application/json');
  });

  it('reuses the token for later calls', async () => {
    queue(signInRedirect(), token(), json({ a: 1 }), json({ b: 2 }));
    await toconlineGet('/api/a');
    await toconlineGet('/api/b');
    expect(urlsCalled().filter((url) => url.includes('/oauth/'))).toHaveLength(2);
  });

  it('signs in once when two calls start together', async () => {
    queue(signInRedirect(), token(), json({ a: 1 }), json({ b: 2 }));
    await Promise.all([toconlineGet('/api/a'), toconlineGet('/api/b')]);
    expect(urlsCalled().filter((url) => url.includes('/oauth/'))).toHaveLength(2);
  });

  it('renews a rejected token once', async () => {
    queue(
      signInRedirect(),
      token('old'),
      json({ error: 'expired' }, 401),
      signInRedirect(),
      token('new'),
      json({ ok: true }),
    );
    await expect(toconlineGet('/api/a')).resolves.toEqual({ ok: true });
    expect(headersOf(5).Authorization).toBe('Bearer new');
  });

  it('signs in again once when two calls are rejected together', async () => {
    queue(
      signInRedirect(),
      token('old'),
      json({}, 401),
      json({}, 401),
      signInRedirect(),
      token('new'),
      json({ a: 1 }),
      json({ b: 2 }),
    );
    await Promise.all([toconlineGet('/api/a'), toconlineGet('/api/b')]);

    expect(urlsCalled().filter((url) => url.includes('/oauth/'))).toHaveLength(4);
    expect(headersOf(6).Authorization).toBe('Bearer new');
    expect(headersOf(7).Authorization).toBe('Bearer new');
  });

  it('lets go of an answer it will not read before trying again', async () => {
    const rejected = json({ error: 'expired' }, 401);
    const busy = json({}, 429);
    queue(signInRedirect(), token(), rejected, signInRedirect(), token(), json({ ok: true }));
    await toconlineGet('/api/a');
    expect(rejected.body.cancel).toHaveBeenCalledTimes(1);

    jest.useFakeTimers();
    try {
      queue(busy, json({ ok: true }));
      const again = toconlineGet('/api/v1/a', { format: 'json' });
      await jest.advanceTimersByTimeAsync(3000);
      await again;
      expect(busy.body.cancel).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('tells an answer that stalled from one that is not JSON', async () => {
    const stalled = {
      ...json({}),
      text: () => Promise.reject(Object.assign(new Error('late'), { name: 'TimeoutError' })),
    } as unknown as Response;
    queue(signInRedirect(), token(), stalled);
    expect(await kindOf(toconlineGet('/api/a'))).toBe('timeout');

    queue(answer({ body: 'not json' }));
    expect(await kindOf(toconlineGet('/api/a'))).toBe('invalid_response');
  });

  it('gives up when the new token is rejected too', async () => {
    queue(signInRedirect(), token(), json({}, 401), signInRedirect(), token(), json({}, 401));
    expect(await kindOf(toconlineGet('/api/a'))).toBe('auth');
  });

  it('waits once when asked to slow down, then reports it', async () => {
    jest.useFakeTimers();
    try {
      queue(signInRedirect(), token(), json({}, 429), json({ ok: true }));
      const first = toconlineGet('/api/v1/a', { format: 'json' });
      await jest.advanceTimersByTimeAsync(3000);
      await expect(first).resolves.toEqual({ ok: true });

      queue(json({}, 429), json({}, 429));
      const second = kindOf(toconlineGet('/api/v1/a', { format: 'json' }));
      await jest.advanceTimersByTimeAsync(3000);
      expect(await second).toBe('rate_limited');
    } finally {
      jest.useRealTimers();
    }
  });

  it('turns failures into typed errors that carry no secrets', async () => {
    queue(signInRedirect(), token(), json({ error: 'boom' }, 500));
    const error = (await toconlineGet('/api/customers/17?include=x').catch(
      (caught: unknown) => caught,
    )) as ToconlineError;
    expect(error).toBeInstanceOf(ToconlineError);
    expect(error.kind).toBe('provider');
    expect(error.status).toBe(500);
    expect(error.message).toBe('TOConline answered 500 for /api/customers/17');

    fetchMock.mockResolvedValueOnce(answer({ body: '<html>' }));
    expect(await kindOf(toconlineGet('/api/a'))).toBe('invalid_response');

    fetchMock.mockRejectedValueOnce(Object.assign(new Error('late'), { name: 'TimeoutError' }));
    expect(await kindOf(toconlineGet('/api/a'))).toBe('timeout');

    fetchMock.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await kindOf(toconlineGet('/api/a'))).toBe('provider');
  });

  it('fails clearly when sign-in gives no code or no token', async () => {
    queue(answer({}));
    expect(await kindOf(toconlineGet('/api/a'))).toBe('auth');

    queue(signInRedirect(), json({ error: 'invalid_client' }, 401));
    expect(await kindOf(toconlineGet('/api/a'))).toBe('auth');
  });

  it('refuses paths outside the API and missing settings', async () => {
    expect(await kindOf(toconlineGet('/oauth/token'))).toBe('provider');
    delete process.env.TOCONLINE_CLIENT_SECRET;
    expect(await kindOf(toconlineGet('/api/a'))).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchToconlinePdf', () => {
  const pdf = () =>
    answer({
      body: new TextEncoder().encode('%PDF-1.4 content'),
      headers: { 'content-type': 'application/pdf' },
    });

  it('downloads a PDF from TOConline without sending credentials', async () => {
    queue(pdf());
    const file = await fetchToconlinePdf('https://app33.toconline.pt/public-file/abc');
    expect(new TextDecoder().decode(file)).toBe('%PDF-1.4 content');
    expect(fetchMock.mock.calls[0][1]?.headers).toBeUndefined();
    expect(fetchMock.mock.calls[0][1]?.redirect).toBe('error');
  });

  it('refuses links to other sites, plain HTTP and nonsense', async () => {
    expect(await kindOf(fetchToconlinePdf('https://evil.example/file.pdf'))).toBe(
      'invalid_response',
    );
    expect(await kindOf(fetchToconlinePdf('http://app33.toconline.pt/file'))).toBe(
      'invalid_response',
    );
    expect(await kindOf(fetchToconlinePdf('https://app33.toconline.pt.evil.example/f'))).toBe(
      'invalid_response',
    );
    expect(await kindOf(fetchToconlinePdf('nonsense'))).toBe('invalid_response');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a PDF, and reports a failed download', async () => {
    queue(answer({ body: '<html>Sign in</html>' }));
    expect(await kindOf(fetchToconlinePdf('https://app33.toconline.pt/public-file/abc'))).toBe(
      'invalid_response',
    );
    queue(answer({ body: 'gone', status: 404 }));
    expect(await kindOf(fetchToconlinePdf('https://app33.toconline.pt/public-file/abc'))).toBe(
      'provider',
    );
  });

  it('reports a file that stalls or drops after the headers arrived', async () => {
    const failing = (error: Error) =>
      ({
        ...pdf(),
        body: { getReader: () => ({ read: () => Promise.reject(error), cancel: async () => {} }) },
      }) as unknown as Response;

    queue(failing(Object.assign(new Error('late'), { name: 'TimeoutError' })));
    expect(await kindOf(fetchToconlinePdf('https://app33.toconline.pt/public-file/abc'))).toBe(
      'timeout',
    );
    queue(failing(new Error('terminated')));
    expect(await kindOf(fetchToconlinePdf('https://app33.toconline.pt/public-file/abc'))).toBe(
      'provider',
    );
  });

  it('stops reading a file that is too large, whatever its headers say', async () => {
    const declared = answer({ body: '%PDF', headers: { 'content-length': `${11 * 1024 * 1024}` } });
    queue(declared);
    expect(await kindOf(fetchToconlinePdf('https://app33.toconline.pt/public-file/abc'))).toBe(
      'invalid_response',
    );
    expect(declared.body.cancel).toHaveBeenCalled();

    // No Content-Length: the pieces are counted as they arrive.
    const piece = new Uint8Array(6 * 1024 * 1024);
    const reads = jest.fn(async () => ({ done: false as const, value: piece }));
    const cancel = jest.fn(async () => {});
    queue({
      ...pdf(),
      body: { getReader: () => ({ read: reads, cancel }) },
    } as unknown as Response);
    expect(await kindOf(fetchToconlinePdf('https://app33.toconline.pt/public-file/abc'))).toBe(
      'invalid_response',
    );
    expect(reads).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
