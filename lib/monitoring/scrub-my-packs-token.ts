import type { ErrorEvent } from '@sentry/nextjs';

/** The signed token in a "My packs" link (`/api/my-packs/open?…&token=…`). */
const MY_PACKS_TOKEN = /(\/api\/my-packs\/open\?[^#\s"']*?\btoken=)[^&#\s"']+/g;
/** The same token, once a link was opened, in the `eleva_my_packs` cookie. */
const MY_PACKS_COOKIE = /(\beleva_my_packs=)[^;\s]*/g;

const FILTERED = '[Filtered]';

const scrubUrl = (text: string) => text.replace(MY_PACKS_TOKEN, `$1${FILTERED}`);

/**
 * Removes the token of a "My packs" link from an error event. Whoever has the
 * token can open a client's packs, so it must not sit in the error tracker.
 *
 * The token can be in the URL of the request that opens a link (`request.url`,
 * `request.query_string`, Next's `contexts.nextjs.request_path`, breadcrumbs)
 * and, after that, in the `eleva_my_packs` cookie that Sentry attaches to
 * every server error of that visitor (`request.cookies`, `request.headers`).
 */
export function scrubMyPacksToken(event: ErrorEvent): ErrorEvent {
  const request = event.request;
  if (request) {
    if (request.url) request.url = scrubUrl(request.url);
    if (request.url?.includes('/api/my-packs/open') && request.query_string) {
      if (typeof request.query_string === 'string') {
        request.query_string = request.query_string.replace(/\btoken=[^&]*/g, `token=${FILTERED}`);
      } else {
        // Object or [key, value][] form: drop it, the scrubbed URL has the rest.
        delete request.query_string;
      }
    }

    if (request.cookies?.eleva_my_packs) {
      request.cookies = { ...request.cookies, eleva_my_packs: FILTERED };
    }
    if (request.headers) {
      for (const [name, value] of Object.entries(request.headers)) {
        if (name.toLowerCase() === 'cookie' && typeof value === 'string') {
          request.headers[name] = value.replace(MY_PACKS_COOKIE, `$1${FILTERED}`);
        }
      }
    }
  }

  const nextjs = event.contexts?.nextjs as { request_path?: unknown } | undefined;
  if (typeof nextjs?.request_path === 'string') {
    nextjs.request_path = scrubUrl(nextjs.request_path);
  }

  for (const breadcrumb of event.breadcrumbs ?? []) {
    if (breadcrumb.message) breadcrumb.message = scrubUrl(breadcrumb.message);
    const url = breadcrumb.data?.url;
    if (typeof url === 'string') breadcrumb.data = { ...breadcrumb.data, url: scrubUrl(url) };
  }
  return event;
}
