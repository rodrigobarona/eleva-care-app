import * as React from 'react';
import { ELEVA_COLORS, ELEVA_TYPOGRAPHY } from '@/emails/utils/brand-constants';
import { type EmailContext, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Hr, Link, Section, Text } from '@react-email/components';

export interface EmailFooterProps {
  variant?: 'default' | 'minimal' | 'branded';
  showLogo?: boolean;
  showSocialLinks?: boolean;
  /**
   * Show an unsubscribe link. Off by default: these are transactional emails
   * and the app has no unsubscribe page; pass `unsubscribeUrl` (or set this
   * to true with a URL) for marketing-style sends.
   */
  showUnsubscribe?: boolean;
  showContactInfo?: boolean;
  theme?: 'light' | 'dark';
  emailContext?: EmailContext;
  companyName?: string;
  tagline?: string;
  supportEmail?: string;
  unsubscribeUrl?: string;
  /** Language of the footer labels. Accepts regional tags (`pt-BR`). */
  locale?: SupportedLocale | string;
}

const DEFAULT_BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care';

/** Public-site path prefix per locale (routing uses `as-needed`; br = pt-BR). */
const LOCALE_PATH_PREFIX: Record<SupportedLocale, string> = {
  en: '',
  pt: '/pt',
  es: '/es',
  br: '/pt-BR',
};

const FOOTER_TRANSLATIONS: Record<
  SupportedLocale,
  {
    tagline: string;
    questions: string;
    privacy: string;
    terms: string;
    rights: string;
    unsubscribe: string;
  }
> = {
  en: {
    tagline: "Expert care for women's health",
    questions: 'Questions? Write to us at',
    privacy: 'Privacy',
    terms: 'Terms',
    rights: 'All rights reserved.',
    unsubscribe: 'Unsubscribe',
  },
  pt: {
    tagline: 'Cuidados especializados para a saúde da mulher',
    questions: 'Dúvidas? Escreva-nos para',
    privacy: 'Privacidade',
    terms: 'Termos',
    rights: 'Todos os direitos reservados.',
    unsubscribe: 'Cancelar subscrição',
  },
  br: {
    tagline: 'Cuidado especializado para a saúde da mulher',
    questions: 'Dúvidas? Escreva para',
    privacy: 'Privacidade',
    terms: 'Termos',
    rights: 'Todos os direitos reservados.',
    unsubscribe: 'Cancelar inscrição',
  },
  es: {
    tagline: 'Atención experta para la salud de la mujer',
    questions: '¿Dudas? Escríbenos a',
    privacy: 'Privacidad',
    terms: 'Términos',
    rights: 'Todos los derechos reservados.',
    unsubscribe: 'Cancelar suscripción',
  },
};

/**
 * Shared Email Footer Component for Eleva Care.
 *
 * A compact, centred footer: who we are, how to reach support, the legal
 * links and the copyright line — all in the reader's language. Every
 * variant renders this same calm footer (`branded` no longer paints a teal
 * block); the prop is kept so existing templates keep compiling.
 */
export function EmailFooter({
  variant: _variant = 'default',
  showLogo: _showLogo = true,
  showSocialLinks: _showSocialLinks = false,
  showUnsubscribe = false,
  showContactInfo = true,
  theme: _theme = 'light',
  emailContext,
  companyName = 'Eleva Care',
  tagline,
  supportEmail = 'support@eleva.care',
  unsubscribeUrl,
  locale,
}: EmailFooterProps) {
  const lang = normalizeLocale(locale ?? emailContext?.locale);
  const t = FOOTER_TRANSLATIONS[lang];
  const prefix = LOCALE_PATH_PREFIX[lang];
  const currentYear = new Date().getFullYear();

  const themeColors = emailContext?.theme?.colors;
  const muted = themeColors?.text.muted || ELEVA_COLORS.neutral.light;
  const linkColor = themeColors?.primary || ELEVA_COLORS.primary;

  const textStyle: React.CSSProperties = {
    margin: '0 0 6px 0',
    fontSize: '13px',
    lineHeight: '1.6',
    color: muted,
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    textAlign: 'center',
  };
  const quietLink: React.CSSProperties = { color: muted, textDecoration: 'underline' };

  const showUnsubscribeLink = Boolean(unsubscribeUrl) || showUnsubscribe;
  const finalUnsubscribeUrl = unsubscribeUrl || `${DEFAULT_BASE_URL}${prefix}/unsubscribe`;

  return (
    <Section style={{ padding: '0 32px 32px 32px' }}>
      <Hr
        style={{
          border: 'none',
          borderTop: `1px solid ${themeColors?.border || ELEVA_COLORS.divider}`,
          margin: '8px 0 24px 0',
        }}
      />

      <Text style={textStyle}>
        <span style={{ color: ELEVA_COLORS.neutral.medium, fontWeight: 500 }}>{companyName}</span>
        {' · '}
        {tagline ?? t.tagline}
      </Text>

      {showContactInfo && (
        <Text style={textStyle}>
          {t.questions}{' '}
          <Link
            href={`mailto:${supportEmail}`}
            style={{ color: linkColor, textDecoration: 'none', fontWeight: 500 }}
          >
            {supportEmail}
          </Link>
        </Text>
      )}

      <Text style={{ ...textStyle, margin: '0' }}>
        <Link href={`${DEFAULT_BASE_URL}${prefix}/legal/privacy`} style={quietLink}>
          {t.privacy}
        </Link>
        {' · '}
        <Link href={`${DEFAULT_BASE_URL}${prefix}/legal/terms`} style={quietLink}>
          {t.terms}
        </Link>
        {showUnsubscribeLink && (
          <>
            {' · '}
            <Link href={finalUnsubscribeUrl} style={quietLink}>
              {t.unsubscribe}
            </Link>
          </>
        )}
        {' · '}© {currentYear} {companyName}. {t.rights}
      </Text>
    </Section>
  );
}
