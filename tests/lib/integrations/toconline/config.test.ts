import {
  getToconlineConfig,
  isToconlineConfigured,
  isToconlineHost,
  ToconlineError,
} from '@/lib/integrations/toconline/config';

const env = {
  TOCONLINE_API_BASE_URL: 'https://api33.toconline.pt/',
  TOCONLINE_OAUTH_BASE_URL: 'https://app33.toconline.pt/oauth/',
  TOCONLINE_CLIENT_ID: 'client',
  TOCONLINE_CLIENT_SECRET: 'secret',
  TOCONLINE_OAUTH_REDIRECT: 'https://oauth.example/callback',
};

function kindOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return error instanceof ToconlineError ? error.kind : 'other';
  }
  return 'no error';
}

describe('TOConline settings', () => {
  it('reads the settings and drops trailing slashes', () => {
    expect(getToconlineConfig(env)).toEqual({
      apiBase: 'https://api33.toconline.pt',
      oauthBase: 'https://app33.toconline.pt/oauth',
      clientId: 'client',
      clientSecret: 'secret',
      redirectUri: 'https://oauth.example/callback',
      seriesPrefix: 'ELEVA',
    });
  });

  it('accepts the older variable names', () => {
    const config = getToconlineConfig({
      TOCONLINE_API_URL: env.TOCONLINE_API_BASE_URL,
      TOCONLINE_OAUTH_URL: env.TOCONLINE_OAUTH_BASE_URL,
      TOCONLINE_CLIENT_ID: 'client',
      TOCONLINE_CLIENT_SECRET: 'secret',
      TOCONLINE_URI_REDIRECT: env.TOCONLINE_OAUTH_REDIRECT,
      TOCONLINE_SERIES_PREFIX: 'OTHER',
    });
    expect(config.apiBase).toBe('https://api33.toconline.pt');
    expect(config.seriesPrefix).toBe('OTHER');
  });

  it('says which settings are missing, without their values', () => {
    expect.assertions(3);
    try {
      getToconlineConfig({ ...env, TOCONLINE_CLIENT_SECRET: ' ', TOCONLINE_CLIENT_ID: undefined });
    } catch (error) {
      expect(error).toBeInstanceOf(ToconlineError);
      expect((error as ToconlineError).kind).toBe('not_configured');
      expect((error as ToconlineError).message).toBe(
        'Missing TOCONLINE_CLIENT_ID, TOCONLINE_CLIENT_SECRET',
      );
    }
  });

  it('refuses addresses that are not TOConline over HTTPS', () => {
    const withApi = (url: string) => () =>
      getToconlineConfig({ ...env, TOCONLINE_API_BASE_URL: url });
    expect(kindOf(withApi('http://api33.toconline.pt'))).toBe('not_configured');
    expect(kindOf(withApi('https://api33.toconline.pt.evil.example'))).toBe('not_configured');
    expect(kindOf(withApi('https://evil.example/api33.toconline.pt'))).toBe('not_configured');
    expect(kindOf(withApi('https://app33.toconline.pt'))).toBe('not_configured');
    expect(kindOf(withApi('not a url'))).toBe('not_configured');
    expect(
      kindOf(() =>
        getToconlineConfig({
          ...env,
          TOCONLINE_OAUTH_BASE_URL: 'https://api33.toconline.pt/oauth',
        }),
      ),
    ).toBe('not_configured');
  });

  it('refuses a redirect that is not an address, but accepts any site', () => {
    expect(
      kindOf(() => getToconlineConfig({ ...env, TOCONLINE_OAUTH_REDIRECT: 'not a URL' })),
    ).toBe('not_configured');
    expect(isToconlineConfigured({ ...env, TOCONLINE_OAUTH_REDIRECT: 'not a URL' })).toBe(false);
    expect(
      getToconlineConfig({ ...env, TOCONLINE_OAUTH_REDIRECT: 'https://oauth.pstmn.io/v1/callback' })
        .redirectUri,
    ).toBe('https://oauth.pstmn.io/v1/callback');
  });

  it('reports whether the app is configured', () => {
    expect(isToconlineConfigured(env)).toBe(true);
    expect(isToconlineConfigured({})).toBe(false);
  });

  it('knows TOConline hosts', () => {
    expect(isToconlineHost('app33.toconline.pt')).toBe(true);
    expect(isToconlineHost('API7.toconline.pt')).toBe(true);
    expect(isToconlineHost('toconline.pt')).toBe(false);
    expect(isToconlineHost('files.toconline.pt')).toBe(false);
    expect(isToconlineHost('app33.toconline.pt.evil.example')).toBe(false);
  });
});
