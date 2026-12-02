import { scrubMyPacksToken } from '@/lib/monitoring/scrub-my-packs-token';
import type { ErrorEvent } from '@sentry/nextjs';

const LINK = 'https://eleva.care/api/my-packs/open?locale=pt&token=eyJwIjoicDEifQ.c2lnbmF0dXJl';
const SCRUBBED = 'https://eleva.care/api/my-packs/open?locale=pt&token=[Filtered]';

function event(fields: Partial<ErrorEvent>): ErrorEvent {
  return { type: undefined, ...fields } as ErrorEvent;
}

describe('scrubMyPacksToken', () => {
  it('removes the token from the request URL and query string', () => {
    const result = scrubMyPacksToken(
      event({ request: { url: LINK, query_string: 'locale=pt&token=eyJwIjoicDEifQ.c2ln' } }),
    );

    expect(result.request?.url).toBe(SCRUBBED);
    expect(result.request?.query_string).toBe('locale=pt&token=[Filtered]');
  });

  it('drops a query string given as key/value pairs', () => {
    const result = scrubMyPacksToken(
      event({ request: { url: LINK, query_string: [['token', 'abc']] } }),
    );

    expect(result.request?.query_string).toBeUndefined();
  });

  it('removes the token from breadcrumb URLs and messages', () => {
    const result = scrubMyPacksToken(
      event({
        breadcrumbs: [
          { category: 'http', data: { url: LINK, method: 'GET' } },
          { message: `GET ${LINK} 303` },
        ],
      }),
    );

    expect(result.breadcrumbs?.[0].data).toEqual({ url: SCRUBBED, method: 'GET' });
    expect(result.breadcrumbs?.[1].message).toBe(`GET ${SCRUBBED} 303`);
  });

  it("removes the token from Next's request path", () => {
    const result = scrubMyPacksToken(
      event({
        contexts: { nextjs: { request_path: '/api/my-packs/open?locale=pt&token=abc.def' } },
      }),
    );

    expect(result.contexts?.nextjs).toEqual({
      request_path: '/api/my-packs/open?locale=pt&token=[Filtered]',
    });
  });

  it('removes the opened-link cookie from any request', () => {
    const result = scrubMyPacksToken(
      event({
        request: {
          url: 'https://eleva.care/pt/some-expert',
          cookies: { eleva_my_packs: 'abc.def', ELEVA_LOCALE: 'pt' },
          headers: { cookie: 'ELEVA_LOCALE=pt; eleva_my_packs=abc.def; other=1' },
        },
      }),
    );

    expect(result.request?.cookies).toEqual({ eleva_my_packs: '[Filtered]', ELEVA_LOCALE: 'pt' });
    expect(result.request?.headers?.cookie).toBe(
      'ELEVA_LOCALE=pt; eleva_my_packs=[Filtered]; other=1',
    );
  });

  it('leaves other URLs alone', () => {
    const url = 'https://eleva.care/api/unsubscribe?token=keep-me';
    const result = scrubMyPacksToken(
      event({ request: { url, query_string: 'token=keep-me' }, breadcrumbs: [{ message: url }] }),
    );

    expect(result.request?.url).toBe(url);
    expect(result.request?.query_string).toBe('token=keep-me');
    expect(result.breadcrumbs?.[0].message).toBe(url);
  });
});
