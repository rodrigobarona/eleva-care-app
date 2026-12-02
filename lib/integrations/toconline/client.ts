import {
  getToconlineConfig,
  isToconlineHost,
  type ToconlineConfig,
  ToconlineError,
} from './config';

/**
 * Read-only TOConline client.
 *
 * It can sign in and send GET requests, nothing else: this file has no way
 * to create, change or delete a document. Issuing invoices (phase 2) will
 * live in its own module, so nothing that imports this one can write by
 * accident.
 *
 * Sign-in is TOConline's "simplified" flow: the authorization request
 * answers with a redirect that carries the code, with no person at a screen,
 * and the code is exchanged for a token that lasts four hours.
 */

const REQUEST_TIMEOUT_MS = 15_000;
/** Refresh a little before TOConline's own expiry. */
const TOKEN_SAFETY_MS = 5 * 60 * 1000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const RATE_LIMIT_WAIT_MS = 3_000;

type CachedToken = { token: string; expiresAt: number };

let cachedToken: CachedToken | null = null;
let pendingToken: Promise<CachedToken> | null = null;

/** Forgets the token (tests, and after TOConline rejects it). */
export function resetToconlineToken(): void {
  cachedToken = null;
  pendingToken = null;
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new ToconlineError('timeout', 'TOConline did not answer in time');
    }
    throw new ToconlineError('provider', 'TOConline could not be reached');
  }
}

async function requestToken(config: ToconlineConfig): Promise<CachedToken> {
  const authorize = new URL(`${config.oauthBase}/auth`);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: 'commercial',
  }).toString();

  // The code comes in the Location header; the redirect itself is never followed.
  const authorizeResponse = await send(authorize.toString(), { redirect: 'manual' });
  const location = authorizeResponse.headers.get('location');
  let code: string | null = null;
  if (location) {
    try {
      code = new URL(location, config.redirectUri).searchParams.get('code');
    } catch {
      code = null;
    }
  }
  if (!code) {
    throw new ToconlineError(
      'auth',
      'TOConline sign-in returned no code',
      authorizeResponse.status,
    );
  }

  const tokenResponse = await send(`${config.oauthBase}/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
    }),
  });
  const body = (await tokenResponse.json().catch(() => null)) as {
    access_token?: unknown;
    expires_in?: unknown;
  } | null;
  const token = typeof body?.access_token === 'string' ? body.access_token : '';
  if (!tokenResponse.ok || !token) {
    throw new ToconlineError('auth', 'TOConline did not issue a token', tokenResponse.status);
  }

  const lifetimeSeconds =
    typeof body?.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
  return {
    token,
    expiresAt: Date.now() + Math.max(lifetimeSeconds * 1000 - TOKEN_SAFETY_MS, 60_000),
  };
}

async function getToken(config: ToconlineConfig): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.token;

  // One sign-in at a time, shared by concurrent callers.
  pendingToken ??= requestToken(config).finally(() => {
    pendingToken = null;
  });
  cachedToken = await pendingToken;
  return cachedToken.token;
}

/** `jsonapi` for `/api/...`, `json` for `/api/v1/...`. */
export type ToconlineFormat = 'jsonapi' | 'json';

/**
 * GET a TOConline API path (starting with `/api/`) and return the parsed
 * JSON. A rejected token is renewed once, and a "slow down" answer is
 * retried once after a short wait.
 */
export async function toconlineGet(
  path: string,
  { format = 'jsonapi' }: { format?: ToconlineFormat } = {},
): Promise<unknown> {
  if (!path.startsWith('/api/')) {
    throw new ToconlineError('provider', 'TOConline paths start with /api/');
  }
  const config = getToconlineConfig();
  const mediaType = format === 'jsonapi' ? 'application/vnd.api+json' : 'application/json';

  let response: Response | null = null;
  let renewed = false;
  let waited = false;
  for (;;) {
    const token = await getToken(config);
    response = await send(`${config.apiBase}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: mediaType,
        'Content-Type': mediaType,
      },
    });
    if (response.status === 401 && !renewed) {
      renewed = true;
      resetToconlineToken();
      continue;
    }
    // TOConline sends no Retry-After; one short wait covers a brief burst.
    if (response.status === 429 && !waited) {
      waited = true;
      await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
      continue;
    }
    break;
  }
  if (response.status === 401) {
    throw new ToconlineError('auth', 'TOConline rejected the token', 401);
  }
  if (response.status === 429) {
    throw new ToconlineError('rate_limited', 'TOConline asked to slow down', 429);
  }
  if (!response.ok) {
    throw new ToconlineError(
      'provider',
      `TOConline answered ${response.status} for ${path.split('?')[0]}`,
      response.status,
    );
  }
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new ToconlineError('invalid_response', 'TOConline did not answer with JSON');
  }
}

/**
 * Downloads a PDF from a link TOConline gave us (see `getPrintUrl`). Only
 * TOConline hosts are fetched, and no credentials are sent: the link itself
 * is the access.
 */
export async function fetchToconlinePdf(url: string): Promise<ArrayBuffer> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ToconlineError('invalid_response', 'TOConline gave an invalid file link');
  }
  if (parsed.protocol !== 'https:' || !isToconlineHost(parsed.hostname)) {
    throw new ToconlineError('invalid_response', 'TOConline gave a file link on another site');
  }

  const response = await send(parsed.toString(), { method: 'GET', redirect: 'error' });
  if (!response.ok) {
    throw new ToconlineError(
      'provider',
      `TOConline answered ${response.status} for the file`,
      response.status,
    );
  }
  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (declaredLength > MAX_FILE_BYTES) {
    throw new ToconlineError('invalid_response', 'The TOConline file is too large');
  }
  // The body can still stall or drop after the headers arrived.
  const file = await response.arrayBuffer().catch((error: unknown) => {
    const name = error instanceof Error ? error.name : '';
    throw name === 'TimeoutError' || name === 'AbortError'
      ? new ToconlineError('timeout', 'TOConline did not send the file in time')
      : new ToconlineError('provider', 'The TOConline file could not be read');
  });
  const start = new Uint8Array(file, 0, Math.min(4, file.byteLength));
  const isPdf =
    file.byteLength > 4 &&
    file.byteLength <= MAX_FILE_BYTES &&
    String.fromCharCode(...start) === '%PDF';
  if (!isPdf) {
    throw new ToconlineError('invalid_response', 'The TOConline file is not a PDF');
  }
  return file;
}
