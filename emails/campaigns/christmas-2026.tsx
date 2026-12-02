/* eslint-disable @next/next/no-img-element, @next/next/no-page-custom-font -- email HTML, not a Next.js page */
import {
  type CampaignLocale,
  christmasPreheader,
  christmasSubject,
} from '@/lib/campaigns/christmas-2026';
import { Body, Head, Html } from '@react-email/components';
import { render, toPlainText } from '@react-email/render';
import React from 'react';

/**
 * Christmas 2026 thank-you to a past client, with a note from each expert
 * they saw (pt-PT or en). A faithful React Email version of the approved
 * drafts in `_docs/campaigns/christmas-2026/christmas-{pt,en}.html`: same
 * colours, fonts, layout and copy.
 */

export type ChristmasEmailExpert = {
  /** Public name, e.g. "Patricia Mota". */
  name: string;
  /** e.g. "Patricia" (signs the note and names the button). */
  firstName: string;
  /** Absolute https URL of a square photo; the photo is left out without one. */
  photoUrl?: string | null;
  /** The expert's public page in the client's language. */
  profileUrl: string;
  note: string;
};

export type ChristmasEmailProps = {
  locale: CampaignLocale;
  clientFirstName?: string | null;
  /** Most recent first; the button links to the first one's page. */
  experts: ChristmasEmailExpert[];
  unsubscribeUrl: string;
};

const SERIF = "'Lora',Georgia,'Times New Roman',serif";
const SERIF_SHORT = "'Lora',Georgia,serif";
const SANS = "'DM Sans',Helvetica,Arial,sans-serif";

const COLORS = {
  page: '#F4EDE4',
  teal: '#006D77',
  gold: '#E9C46A',
  blush: '#FFDDD2',
  text: '#33302E',
  noteBg: '#FFF6EF',
  noteBorder: '#E29578',
  noteLabel: '#9A6B57',
  noteName: '#1F2A2E',
  noteText: '#3A3532',
  divider: '#EFE6DC',
  footer: '#8A8178',
} as const;

const PT_COUNT = ['', 'uma', 'duas', 'três', 'quatro', 'cinco', 'seis'];
const EN_COUNT = ['', 'one', 'two', 'three', 'four', 'five', 'six'];

const COPY = {
  pt: {
    lang: 'pt-PT',
    siteUrl: 'https://eleva.care/pt',
    privacyUrl: 'https://eleva.care/pt/legal/privacy',
    heading: (name: string) => (name ? `Feliz Natal, ${name}` : 'Feliz Natal'),
    subheading: 'e um 2027 cheio de saúde e serenidade',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: 'Nesta altura do ano gostamos de parar, olhar para trás e agradecer.',
    introNotes: (count: number) =>
      count === 1
        ? 'Este ano houve alguém que quis deixar-lhe uma palavra especial:'
        : `Este ano, ${PT_COUNT[count] ?? count} pessoas quiseram deixar-lhe uma palavra especial:`,
    noteFrom: 'Uma mensagem de',
    quote: (note: string) => `«${note}»`,
    thanks:
      'E da nossa parte, um agradecimento sincero: por ter escolhido a Eleva Care para procurar cuidados, e pela confiança e pelo apoio que nos deu ao longo deste ano. Cada marcação, cada mensagem e cada recomendação ajudam-nos a construir um lugar onde a saúde da mulher é ouvida com tempo e com carinho.',
    wishes:
      'Desejamos-lhe um Natal tranquilo, rodeado de quem mais gosta, e um Ano Novo cheio de coisas boas. Esperamos reencontrar-nos em 2027 — estaremos sempre aqui quando precisar.',
    visit: (firstName: string) => `Visitar a página de ${firstName}`,
    signOff: 'Com carinho,',
    team: 'Toda a equipa Eleva Care',
    why: 'Recebe este email porque teve uma sessão através da Eleva Care.',
    optOut: 'Não quer receber mensagens como esta?',
    unsubscribe: 'Cancelar subscrição',
    privacy: 'Privacidade',
  },
  en: {
    lang: 'en',
    siteUrl: 'https://eleva.care',
    privacyUrl: 'https://eleva.care/legal/privacy',
    heading: (name: string) => (name ? `Merry Christmas, ${name}` : 'Merry Christmas'),
    subheading: 'and a 2027 full of health and calm',
    greeting: (name: string) => (name ? `Hello ${name},` : 'Hello,'),
    intro: 'At this time of year we like to pause, look back and say thank you.',
    introNotes: (count: number) =>
      count === 1
        ? 'And someone wanted to leave you a special note this year:'
        : `And ${EN_COUNT[count] ?? count} people wanted to leave you a special note this year:`,
    noteFrom: 'A note from',
    quote: (note: string) => `“${note}”`,
    thanks:
      "And from all of us, a heartfelt thank you: for choosing Eleva Care when you looked for care, and for the trust and support you gave us this year. Every booking, every message and every recommendation helps us build a place where women's health is listened to with time and with care.",
    wishes:
      "We wish you a peaceful Christmas with the people you love, and a New Year full of good things. We hope to see you again in 2027 — we're always here whenever you need us.",
    visit: (firstName: string) => `Visit ${firstName}’s page`,
    signOff: 'With warmth,',
    team: 'Everyone at Eleva Care',
    why: 'You’re receiving this because you had a session through Eleva Care.',
    optOut: 'Prefer not to get messages like this?',
    unsubscribe: 'Unsubscribe',
    privacy: 'Privacy',
  },
} satisfies Record<CampaignLocale, unknown>;

/** Keeps mail apps from filling the inbox preview with the body text. */
const PREHEADER_PADDING = '\u2007\u034F'.repeat(8);

/** Decorative stars (left out of the plain-text version). */
function Stars({ style }: { style: React.CSSProperties }) {
  return (
    <p data-skip-in-text="true" style={style}>
      ✦ ✧ ✦
    </p>
  );
}

const HEAD_CSS = `
body { margin: 0; padding: 0; background: ${COLORS.page}; }
a { color: ${COLORS.teal}; }
@media (max-width: 620px) {
  .container { width: 100% !important; }
  .px { padding-left: 24px !important; padding-right: 24px !important; }
  .hero-title { font-size: 30px !important; line-height: 38px !important; }
}`;

/** Layout table: no spacing, no border, ignored by screen readers. */
function LayoutTable({
  children,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement> & { children: React.ReactNode }) {
  return (
    <table role="presentation" cellPadding={0} cellSpacing={0} border={0} {...props}>
      <tbody>{children}</tbody>
    </table>
  );
}

function ExpertNote({ expert, locale }: { expert: ChristmasEmailExpert; locale: CampaignLocale }) {
  const t = COPY[locale];
  return (
    <tr>
      <td style={{ padding: '0 0 32px' }}>
        <LayoutTable width="100%" style={{ background: COLORS.noteBg, borderRadius: '16px' }}>
          <tr>
            <td
              style={{
                padding: '28px 28px 26px',
                borderLeft: `3px solid ${COLORS.noteBorder}`,
                borderRadius: '16px',
              }}
            >
              <LayoutTable>
                <tr>
                  {expert.photoUrl ? (
                    <td width="56" valign="middle" style={{ padding: '0 14px 0 0' }}>
                      <img
                        src={expert.photoUrl}
                        width="56"
                        height="56"
                        alt={expert.name}
                        style={{
                          display: 'block',
                          width: '56px',
                          height: '56px',
                          borderRadius: '28px',
                          border: 0,
                          objectFit: 'cover',
                        }}
                      />
                    </td>
                  ) : null}
                  <td valign="middle" style={{ fontFamily: SANS }}>
                    <p
                      style={{
                        margin: 0,
                        fontSize: '12px',
                        lineHeight: '18px',
                        letterSpacing: '1.5px',
                        textTransform: 'uppercase',
                        color: COLORS.noteLabel,
                      }}
                    >
                      {t.noteFrom}
                    </p>
                    <p
                      style={{
                        margin: '2px 0 0',
                        fontFamily: SERIF_SHORT,
                        fontSize: '19px',
                        lineHeight: '26px',
                        color: COLORS.noteName,
                      }}
                    >
                      {expert.name}
                    </p>
                  </td>
                </tr>
              </LayoutTable>
              <p
                style={{
                  margin: '20px 0 0',
                  fontFamily: SERIF_SHORT,
                  fontStyle: 'italic',
                  fontSize: '18px',
                  lineHeight: '30px',
                  color: COLORS.noteText,
                  whiteSpace: 'pre-line',
                }}
              >
                {t.quote(expert.note.trim())}
              </p>
              <p
                style={{
                  margin: '14px 0 0',
                  fontFamily: SERIF_SHORT,
                  fontSize: '16px',
                  lineHeight: '24px',
                  color: COLORS.noteLabel,
                }}
              >
                — {expert.firstName}
              </p>
            </td>
          </tr>
        </LayoutTable>
      </td>
    </tr>
  );
}

export default function Christmas2026Email({
  locale,
  clientFirstName,
  experts,
  unsubscribeUrl,
}: ChristmasEmailProps) {
  const t = COPY[locale];
  const name = clientFirstName?.trim() ?? '';
  const heading = t.heading(name);
  const firstExpert = experts[0];
  const bodyText = { margin: '0 0 18px' };

  return (
    <Html lang={t.lang}>
      <Head>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
        <title>{heading}</title>
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500&family=Lora:ital,wght@0,400;0,500;1,400&display=swap"
          rel="stylesheet"
        />
        <style dangerouslySetInnerHTML={{ __html: HEAD_CSS }} />
      </Head>
      <Body style={{ margin: 0, padding: 0, background: COLORS.page }}>
        {/* Preheader: shown only in the inbox list */}
        <div
          data-skip-in-text="true"
          style={
            {
              display: 'none',
              maxHeight: 0,
              overflow: 'hidden',
              msoHide: 'all',
              fontSize: '1px',
              lineHeight: '1px',
              color: COLORS.page,
            } as React.CSSProperties
          }
        >
          {christmasPreheader(
            locale,
            experts.map((expert) => expert.name),
          )}
          {PREHEADER_PADDING}
        </div>
        <LayoutTable width="100%" style={{ background: COLORS.page }}>
          <tr>
            <td align="center" style={{ padding: '32px 12px' }}>
              <LayoutTable
                className="container"
                width="600"
                style={{ width: '600px', maxWidth: '600px' }}
              >
                {/* Logo */}
                <tr>
                  <td align="center" style={{ padding: '0 0 24px' }}>
                    <a href={t.siteUrl} data-skip-in-text="true" style={{ textDecoration: 'none' }}>
                      <img
                        src="https://eleva.care/eleva-logo-color.png"
                        width="132"
                        alt="Eleva Care"
                        style={{ display: 'block', width: '132px', height: 'auto', border: 0 }}
                      />
                    </a>
                  </td>
                </tr>

                {/* Festive header */}
                <tr>
                  <td
                    className="px"
                    align="center"
                    style={{
                      background: COLORS.teal,
                      borderRadius: '20px 20px 0 0',
                      padding: '44px 48px 40px',
                    }}
                  >
                    <Stars
                      style={{
                        margin: '0 0 18px',
                        fontFamily: "Georgia,'Times New Roman',serif",
                        fontSize: '16px',
                        letterSpacing: '10px',
                        color: COLORS.gold,
                      }}
                    />
                    <h1
                      className="hero-title"
                      style={{
                        margin: 0,
                        fontFamily: SERIF,
                        fontWeight: 400,
                        fontSize: '36px',
                        lineHeight: '44px',
                        color: '#FFFFFF',
                      }}
                    >
                      {heading}
                    </h1>
                    <p
                      style={{
                        margin: '14px 0 0',
                        fontFamily: SERIF_SHORT,
                        fontStyle: 'italic',
                        fontSize: '18px',
                        lineHeight: '28px',
                        color: COLORS.blush,
                      }}
                    >
                      {t.subheading}
                    </p>
                  </td>
                </tr>

                {/* Body */}
                <tr>
                  <td
                    className="px"
                    style={{
                      background: '#FFFFFF',
                      padding: '40px 48px 8px',
                      borderRadius: '0 0 20px 20px',
                    }}
                  >
                    <LayoutTable width="100%">
                      <tr>
                        <td
                          style={{
                            fontFamily: SANS,
                            fontSize: '16px',
                            lineHeight: '26px',
                            color: COLORS.text,
                          }}
                        >
                          <p style={bodyText}>{t.greeting(name)}</p>
                          <p style={{ margin: '0 0 28px' }}>
                            {experts.length > 0
                              ? `${t.intro} ${t.introNotes(experts.length)}`
                              : t.intro}
                          </p>
                        </td>
                      </tr>

                      {experts.map((expert, index) => (
                        <ExpertNote
                          key={`${expert.profileUrl}-${index}`}
                          expert={expert}
                          locale={locale}
                        />
                      ))}

                      <tr>
                        <td
                          style={{
                            fontFamily: SANS,
                            fontSize: '16px',
                            lineHeight: '26px',
                            color: COLORS.text,
                          }}
                        >
                          <p style={bodyText}>{t.thanks}</p>
                          <p style={{ margin: '0 0 30px' }}>{t.wishes}</p>
                        </td>
                      </tr>

                      {/* Soft button */}
                      {firstExpert ? (
                        <tr>
                          <td align="center" style={{ padding: '0 0 34px' }}>
                            <LayoutTable>
                              <tr>
                                <td
                                  align="center"
                                  style={{
                                    border: `1.5px solid ${COLORS.teal}`,
                                    borderRadius: '999px',
                                  }}
                                >
                                  <a
                                    href={firstExpert.profileUrl}
                                    style={{
                                      display: 'inline-block',
                                      padding: '12px 28px',
                                      fontFamily: SANS,
                                      fontSize: '15px',
                                      fontWeight: 500,
                                      lineHeight: '20px',
                                      color: COLORS.teal,
                                      textDecoration: 'none',
                                      borderRadius: '999px',
                                    }}
                                  >
                                    {t.visit(firstExpert.firstName)}
                                  </a>
                                </td>
                              </tr>
                            </LayoutTable>
                          </td>
                        </tr>
                      ) : null}

                      {/* Sign-off */}
                      <tr>
                        <td
                          style={{
                            borderTop: `1px solid ${COLORS.divider}`,
                            padding: '28px 0 36px',
                            fontFamily: SERIF_SHORT,
                            fontSize: '17px',
                            lineHeight: '27px',
                            color: COLORS.text,
                          }}
                        >
                          {t.signOff}
                          <br />
                          <span style={{ fontStyle: 'italic' }}>{t.team}</span>
                          <Stars
                            style={{
                              margin: '16px 0 0',
                              fontFamily: 'Georgia,serif',
                              fontSize: '14px',
                              letterSpacing: '8px',
                              color: COLORS.gold,
                            }}
                          />
                        </td>
                      </tr>
                    </LayoutTable>
                  </td>
                </tr>

                {/* Footer */}
                <tr>
                  <td
                    align="center"
                    className="px"
                    style={{
                      padding: '28px 40px 8px',
                      fontFamily: SANS,
                      fontSize: '12px',
                      lineHeight: '19px',
                      color: COLORS.footer,
                    }}
                  >
                    <p style={{ margin: '0 0 8px' }}>{t.why}</p>
                    <p style={{ margin: '0 0 8px' }}>
                      {t.optOut}{' '}
                      <a
                        href={unsubscribeUrl}
                        style={{ color: COLORS.footer, textDecoration: 'underline' }}
                      >
                        {t.unsubscribe}
                      </a>
                      {' · '}
                      <a
                        href={t.privacyUrl}
                        style={{ color: COLORS.footer, textDecoration: 'underline' }}
                      >
                        {t.privacy}
                      </a>
                    </p>
                    <p style={{ margin: 0 }}>
                      Búzios e Tartarugas, Lda. · NIF PT515001708 · Portugal
                    </p>
                  </td>
                </tr>
              </LayoutTable>
            </td>
          </tr>
        </LayoutTable>
      </Body>
    </Html>
  );
}

/** Subject, HTML and plain text of one client's email. */
export async function renderChristmasEmail(
  props: ChristmasEmailProps,
): Promise<{ subject: string; preheader: string; html: string; text: string }> {
  const html = await render(<Christmas2026Email {...props} />);
  return {
    subject: christmasSubject(props.locale, props.clientFirstName),
    preheader: christmasPreheader(
      props.locale,
      props.experts.map((expert) => expert.name),
    ),
    html,
    text: toPlainText(html),
  };
}

// Sample data for React Email preview only — never used in production rendering.
Christmas2026Email.PreviewProps = {
  locale: 'pt',
  clientFirstName: 'Ana',
  experts: [
    {
      name: 'Patricia Mota',
      firstName: 'Patricia',
      photoUrl: 'https://eleva.care/eleva-logo-color.png',
      profileUrl: 'https://eleva.care/pt/patimota',
      note: 'Agradeço a confiança que depositou em mim ao longo deste ano. Desejo-lhe um Natal sereno, rodeado de quem mais gosta, e um 2027 com muita saúde.',
    },
  ],
  unsubscribeUrl: 'https://eleva.care/api/unsubscribe?e=ana%40example.com&t=preview&l=pt',
} satisfies ChristmasEmailProps;
