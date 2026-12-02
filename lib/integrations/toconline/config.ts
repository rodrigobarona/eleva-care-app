/**
 * TOConline settings (Eleva's own account: the company that invoices the
 * service fee to experts). The addresses are issued per company on
 * TOConline's "Dados API" page, so they come from the environment and are
 * only checked for shape here.
 */

export type ToconlineErrorKind =
  | 'not_configured'
  | 'auth'
  | 'rate_limited'
  | 'timeout'
  | 'provider'
  | 'invalid_response';

export class ToconlineError extends Error {
  constructor(
    readonly kind: ToconlineErrorKind,
    message: string,
    /** HTTP status of the TOConline answer, when there was one. */
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ToconlineError';
  }
}

export type ToconlineConfig = {
  /** e.g. https://api33.toconline.pt (no trailing slash). */
  apiBase: string;
  /** e.g. https://app33.toconline.pt/oauth (no trailing slash). */
  oauthBase: string;
  clientId: string;
  clientSecret: string;
  /** Must match the address registered on "Dados API". Never visited. */
  redirectUri: string;
  /** Series of the fee invoices: FT ELEVA/1, RC ELEVA/1… */
  seriesPrefix: string;
};

const API_HOST = /^api\d*\.toconline\.pt$/;
const APP_HOST = /^app\d*\.toconline\.pt$/;

type Env = Record<string, string | undefined>;

function first(env: Env, ...names: string[]): string {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return '';
}

function httpsBase(value: string, host: RegExp, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ToconlineError('not_configured', `${name} is not a valid address`);
  }
  if (url.protocol !== 'https:' || !host.test(url.hostname.toLowerCase())) {
    throw new ToconlineError('not_configured', `${name} is not a TOConline address`);
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/** True for the hosts TOConline serves files and API calls from. */
export function isToconlineHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return API_HOST.test(host) || APP_HOST.test(host);
}

/** The settings, or a `not_configured` ToconlineError naming what is missing. */
export function getToconlineConfig(env: Env = process.env): ToconlineConfig {
  const values = {
    TOCONLINE_API_BASE_URL: first(env, 'TOCONLINE_API_BASE_URL', 'TOCONLINE_API_URL'),
    TOCONLINE_OAUTH_BASE_URL: first(env, 'TOCONLINE_OAUTH_BASE_URL', 'TOCONLINE_OAUTH_URL'),
    TOCONLINE_CLIENT_ID: first(env, 'TOCONLINE_CLIENT_ID'),
    TOCONLINE_CLIENT_SECRET: first(env, 'TOCONLINE_CLIENT_SECRET'),
    TOCONLINE_OAUTH_REDIRECT: first(env, 'TOCONLINE_OAUTH_REDIRECT', 'TOCONLINE_URI_REDIRECT'),
  };
  const missing = Object.entries(values)
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new ToconlineError('not_configured', `Missing ${missing.join(', ')}`);
  }

  // Any site can be the registered redirect (it is never visited), but it has to be an address.
  try {
    new URL(values.TOCONLINE_OAUTH_REDIRECT);
  } catch {
    throw new ToconlineError('not_configured', 'TOCONLINE_OAUTH_REDIRECT is not a valid address');
  }

  return {
    apiBase: httpsBase(values.TOCONLINE_API_BASE_URL, API_HOST, 'TOCONLINE_API_BASE_URL'),
    oauthBase: httpsBase(values.TOCONLINE_OAUTH_BASE_URL, APP_HOST, 'TOCONLINE_OAUTH_BASE_URL'),
    clientId: values.TOCONLINE_CLIENT_ID,
    clientSecret: values.TOCONLINE_CLIENT_SECRET,
    redirectUri: values.TOCONLINE_OAUTH_REDIRECT,
    seriesPrefix: first(env, 'TOCONLINE_SERIES_PREFIX') || 'ELEVA',
  };
}

export function isToconlineConfigured(env: Env = process.env): boolean {
  try {
    getToconlineConfig(env);
    return true;
  } catch {
    return false;
  }
}
