import { db } from '@/drizzle/db';
import { EmailUnsubscribeTable } from '@/drizzle/schema';
import { CHRISTMAS_2026 } from '@/lib/campaigns/christmas-2026';
import {
  normalizeUnsubscribeEmail,
  verifyUnsubscribeToken,
} from '@/lib/utils/server/unsubscribe-token';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Unsubscribe from Eleva's marketing emails (campaigns); booking and payment
 * emails are not affected.
 *
 * - GET shows a page with a "Confirm" button. It never unsubscribes: mail
 *   security scanners open links before people do.
 * - POST (the button, or a mail app's RFC 8058 one-click request with body
 *   `List-Unsubscribe=One-Click`) checks the signed token and records the
 *   address in `email_unsubscribes`.
 *
 * `e` (email) and `t` (token) come from the query or the form; `l` (pt|en)
 * picks the page's language.
 */

type PageLocale = 'pt' | 'en';
type PageState = 'confirm' | 'done' | 'invalid' | 'error';

const COPY = {
  pt: {
    title: 'Cancelar subscrição',
    confirmHeading: 'Deixar de receber estas mensagens?',
    confirmBody: (email: string) =>
      `O endereço ${email} deixará de receber mensagens como a de Natal da Eleva Care. Continuará a receber os emails das suas marcações e pagamentos.`,
    confirmButton: 'Confirmar cancelamento',
    doneHeading: 'Subscrição cancelada',
    doneBody: (email: string) =>
      `Não voltaremos a enviar mensagens destas para ${email}. Agradecemos a sua confiança.`,
    invalidHeading: 'Este link não é válido',
    invalidBody:
      'Pode estar incompleto. Abra novamente o link do email ou escreva-nos para support@eleva.care.',
    errorHeading: 'Algo correu mal',
    errorBody: 'Não foi possível cancelar a subscrição agora. Tente novamente daqui a pouco.',
    home: 'Ir para a Eleva Care',
    homeUrl: 'https://eleva.care/pt',
  },
  en: {
    title: 'Unsubscribe',
    confirmHeading: 'Stop getting these messages?',
    confirmBody: (email: string) =>
      `${email} will no longer get messages like Eleva Care's Christmas note. You'll still get the emails about your bookings and payments.`,
    confirmButton: 'Confirm unsubscribe',
    doneHeading: "You're unsubscribed",
    doneBody: (email: string) =>
      `We won't send messages like this to ${email} again. Thank you for being with us.`,
    invalidHeading: "This link isn't valid",
    invalidBody:
      'It may be incomplete. Open the link from the email again, or write to us at support@eleva.care.',
    errorHeading: 'Something went wrong',
    errorBody: "We couldn't unsubscribe you right now. Please try again in a moment.",
    home: 'Go to Eleva Care',
    homeUrl: 'https://eleva.care',
  },
} as const;

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );
}

function pageLocale(value: string | null | undefined): PageLocale {
  return value === 'en' ? 'en' : 'pt';
}

function renderPage({
  state,
  locale,
  email,
  token,
}: {
  state: PageState;
  locale: PageLocale;
  email: string;
  token: string;
}): string {
  const t = COPY[locale];
  const safeEmail = `<strong>${escapeHtml(email)}</strong>`;
  const [heading, body] =
    state === 'confirm'
      ? [t.confirmHeading, t.confirmBody(safeEmail)]
      : state === 'done'
        ? [t.doneHeading, t.doneBody(safeEmail)]
        : state === 'invalid'
          ? [t.invalidHeading, escapeHtml(t.invalidBody)]
          : [t.errorHeading, escapeHtml(t.errorBody)];

  const action =
    state === 'confirm'
      ? `<form method="post" action="/api/unsubscribe">
          <input type="hidden" name="e" value="${escapeHtml(email)}">
          <input type="hidden" name="t" value="${escapeHtml(token)}">
          <input type="hidden" name="l" value="${locale}">
          <button type="submit">${escapeHtml(t.confirmButton)}</button>
        </form>`
      : `<a class="home" href="${t.homeUrl}">${escapeHtml(t.home)}</a>`;

  return `<!DOCTYPE html>
<html lang="${locale === 'pt' ? 'pt-PT' : 'en'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${escapeHtml(t.title)} · Eleva Care</title>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500&family=Lora:wght@400&display=swap" rel="stylesheet">
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #F4EDE4; font-family: 'DM Sans', Helvetica, Arial, sans-serif; color: #33302E; padding: 24px; box-sizing: border-box; }
    main { width: 100%; max-width: 480px; background: #FFFFFF; border-radius: 20px; padding: 40px 32px; text-align: center; box-sizing: border-box; }
    img { width: 120px; height: auto; margin: 0 auto 28px; display: block; }
    h1 { font-family: 'Lora', Georgia, serif; font-weight: 400; font-size: 26px; line-height: 34px; color: #006D77; margin: 0 0 14px; }
    p { font-size: 15px; line-height: 24px; margin: 0 0 28px; overflow-wrap: anywhere; }
    button, .home { display: inline-block; font: inherit; font-size: 15px; font-weight: 500; border-radius: 999px; padding: 12px 28px; cursor: pointer; text-decoration: none; }
    button { background: #006D77; color: #FFFFFF; border: 0; }
    button:hover { background: #005A63; }
    .home { color: #006D77; border: 1.5px solid #006D77; }
  </style>
</head>
<body>
  <main>
    <img src="/eleva-logo-color.png" alt="Eleva Care">
    <h1>${escapeHtml(heading)}</h1>
    <p>${body}</p>
    ${action}
  </main>
</body>
</html>`;
}

function htmlResponse(html: string, status = 200) {
  return new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const locale = pageLocale(params.get('l'));
  const email = normalizeUnsubscribeEmail(params.get('e') ?? '');
  const token = params.get('t') ?? '';
  const valid = verifyUnsubscribeToken(email, token);
  return htmlResponse(
    renderPage({ state: valid ? 'confirm' : 'invalid', locale, email, token }),
    valid ? 200 : 400,
  );
}

/** The form's fields; any body that isn't a form is read as one (one-click POSTs). */
async function readForm(request: NextRequest): Promise<URLSearchParams> {
  const contentType = request.headers.get('content-type') ?? '';
  try {
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const params = new URLSearchParams();
      for (const [key, value] of form.entries()) {
        if (typeof value === 'string') params.append(key, value);
      }
      return params;
    }
    return new URLSearchParams(await request.text());
  } catch {
    return new URLSearchParams();
  }
}

export async function POST(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const form = await readForm(request);
  const oneClick = form.get('List-Unsubscribe') === 'One-Click';
  const locale = pageLocale(form.get('l') ?? query.get('l'));
  const email = normalizeUnsubscribeEmail(form.get('e') ?? query.get('e') ?? '');
  const token = form.get('t') ?? query.get('t') ?? '';

  if (!verifyUnsubscribeToken(email, token)) {
    return oneClick
      ? new NextResponse('Invalid unsubscribe link', { status: 400 })
      : htmlResponse(renderPage({ state: 'invalid', locale, email, token }), 400);
  }

  try {
    await db
      .insert(EmailUnsubscribeTable)
      .values({ email, source: CHRISTMAS_2026.unsubscribeSource })
      .onConflictDoNothing({ target: EmailUnsubscribeTable.email });
  } catch (error) {
    console.error('[unsubscribe] Failed to record unsubscribe', error);
    return oneClick
      ? new NextResponse('Could not unsubscribe', { status: 500 })
      : htmlResponse(renderPage({ state: 'error', locale, email, token }), 500);
  }

  return oneClick
    ? new NextResponse('Unsubscribed', { status: 200 })
    : htmlResponse(renderPage({ state: 'done', locale, email, token }));
}
