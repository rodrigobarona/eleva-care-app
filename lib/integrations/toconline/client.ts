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

/** Forgets the token and any sign-in under way (tests). */
export function resetToconlineToken(): void {
  cachedToken = null;
  pendingToken = null;
}

/**
 * Forgets a token TOConline rejected. Only that one: a renewal already under
 * way, or a newer token another request obtained, stays in place.
 */
function forgetToken(token: string): void {
  if (cachedToken?.token === token) cachedToken = null;
}

/** A failure while the answer was still arriving, as a typed error. */
function transportError(error: unknown, what: string): ToconlineError {
  const name = error instanceof Error ? error.name : '';
  return name === 'TimeoutError' || name === 'AbortError'
    ? new ToconlineError('timeout', `TOConline did not send ${what} in time`)
    : new ToconlineError('provider', `${what} from TOConline could not be read`);
}

/** Lets go of an answer nobody will read, so its connection is free for the retry. */
async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

/**
 * The parsed JSON of an answer, or undefined when it isn't JSON. A body that
 * stalls or drops is a transport failure, not a malformed answer.
 */
async function readJson(response: Response, what: string): Promise<unknown> {
  const text = await response.text().catch((error: unknown) => {
    throw transportError(error, what);
  });
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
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
  await discard(authorizeResponse);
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
  const body = (await readJson(tokenResponse, 'the sign-in answer')) as
    | { access_token?: unknown; expires_in?: unknown }
    | null
    | undefined;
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
    if (response.status === 401) forgetToken(token);
    if (response.status === 401 && !renewed) {
      renewed = true;
      await discard(response);
      continue;
    }
    // TOConline sends no Retry-After; one short wait covers a brief burst.
    if (response.status === 429 && !waited) {
      waited = true;
      await discard(response);
      await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
      continue;
    }
    break;
  }
  if (!response.ok) {
    await discard(response);
    if (response.status === 401) {
      throw new ToconlineError('auth', 'TOConline rejected the token', 401);
    }
    if (response.status === 429) {
      throw new ToconlineError('rate_limited', 'TOConline asked to slow down', 429);
    }
    throw new ToconlineError(
      'provider',
      `TOConline answered ${response.status} for ${path.split('?')[0]}`,
      response.status,
    );
  }
  const body = await readJson(response, 'its answer');
  if (body === undefined) {
    throw new ToconlineError('invalid_response', 'TOConline did not answer with JSON');
  }
  return body;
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
    await discard(response);
    throw new ToconlineError(
      'provider',
      `TOConline answered ${response.status} for the file`,
      response.status,
    );
  }
  if (Number(response.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) {
    await discard(response);
    throw new ToconlineError('invalid_response', 'The TOConline file is too large');
  }

  const file = await readCapped(response);
  const start = new Uint8Array(file, 0, Math.min(4, file.byteLength));
  if (file.byteLength <= 4 || String.fromCharCode(...start) !== '%PDF') {
    throw new ToconlineError('invalid_response', 'The TOConline file is not a PDF');
  }
  return file;
}

/**
 * Reads a file a piece at a time and stops at the size limit: a missing or
 * wrong Content-Length must not let a huge answer fill the memory.
 */
async function readCapped(response: Response): Promise<ArrayBuffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new ToconlineError('invalid_response', 'TOConline sent an empty file');

  const pieces: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    // The body can still stall or drop after the headers arrived.
    const { done, value } = await reader.read().catch((error: unknown) => {
      throw transportError(error, 'the file');
    });
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FILE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new ToconlineError('invalid_response', 'The TOConline file is too large');
    }
    pieces.push(value);
  }

  const file = new Uint8Array(size);
  let offset = 0;
  for (const piece of pieces) {
    file.set(piece, offset);
    offset += piece.byteLength;
  }
  return file.buffer;
}
