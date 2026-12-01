import * as React from 'react';
import { ELEVA_COLORS, ELEVA_TYPOGRAPHY } from '@/emails/utils/brand-constants';
import type { EmailContext, SupportedLocale } from '@/emails/utils/i18n';
import { Body, Container, Head, Html, Preview, Section } from '@react-email/components';

import { EmailFooter } from './EmailFooter';
import { EmailHeader } from './EmailHeader';

export interface EmailLayoutProps {
  children: React.ReactNode;
  subject: string;
  previewText?: string;
  headerVariant?: 'default' | 'minimal' | 'branded';
  footerVariant?: 'default' | 'minimal' | 'branded';
  theme?: 'light' | 'dark';
  locale?: SupportedLocale;
  emailContext?: EmailContext;
  userContext?: {
    displayName?: string;
  };
}

/**
 * Base Email Layout Component for Eleva Care.
 *
 * A very light neutral page with one white card (thin light border, no
 * shadow): logo header, content, compact footer. Matches the website: serif
 * teal headings (Lora → Georgia), DM Sans body text with system fallbacks.
 * The web fonts load only in clients that support <link> stylesheets; the
 * fallbacks keep the same feel everywhere else.
 */
export function EmailLayout({
  children,
  subject,
  previewText,
  headerVariant = 'default',
  footerVariant = 'default',
  theme = 'light',
  locale = 'en',
  emailContext,
  userContext,
}: EmailLayoutProps) {
  const isDark = theme === 'dark';

  // Use theme colors from emailContext if available, otherwise the calm defaults
  const themeColors = emailContext?.theme?.colors || {
    background: isDark ? '#1F2937' : ELEVA_COLORS.background,
    surface: isDark ? '#374151' : ELEVA_COLORS.surface,
    border: isDark ? '#4B5563' : '#E3E5E5',
  };

  return (
    <Html lang={locale === 'br' ? 'pt-BR' : locale} dir="ltr">
      <Head>
        <title>{subject}</title>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="x-apple-disable-message-reformatting" />
        <meta name="color-scheme" content={isDark ? 'dark' : 'light'} />
        <meta name="supported-color-schemes" content={isDark ? 'dark' : 'light'} />
        <meta name="format-detection" content="telephone=no,date=no,address=no,email=no" />
        {/* An email, not a Next.js page: the web fonts must be linked here. */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Lora:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </Head>

      {previewText && <Preview>{previewText}</Preview>}

      <Body
        style={{
          backgroundColor: themeColors.background,
          fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
          color: ELEVA_COLORS.neutral.dark,
          margin: 0,
          padding: '24px 12px',
        }}
      >
        <Container
          style={{
            maxWidth: '600px',
            margin: '0 auto',
            backgroundColor: themeColors.surface,
            border: `1px solid ${themeColors.border}`,
            borderRadius: '12px',
          }}
        >
          <EmailHeader
            variant={headerVariant}
            theme={theme}
            emailContext={emailContext}
            userContext={userContext}
          />

          {/* Main Content */}
          <Section className="eleva-content" style={{ padding: '24px 32px 16px 32px' }}>
            {children}
          </Section>

          <EmailFooter
            variant={footerVariant}
            theme={theme}
            emailContext={emailContext}
            locale={locale}
          />
        </Container>

        {/* Global styles for email clients */}
        <style>{`
          /* Reset styles for email clients */
          body, table, td, p, a, li, blockquote {
            -webkit-text-size-adjust: 100%;
            -ms-text-size-adjust: 100%;
          }
          
          table, td {
            mso-table-lspace: 0pt;
            mso-table-rspace: 0pt;
          }
          
          img {
            -ms-interpolation-mode: bicubic;
            border: 0;
            height: auto;
            line-height: 100%;
            outline: none;
            text-decoration: none;
          }
          
          a { color: #006D77; }
          
          /* Mobile responsive */
          @media screen and (max-width: 600px) {
            .mobile-full-width {
              width: 100% !important;
              max-width: 100% !important;
            }
            
            .mobile-padding {
              padding: 16px !important;
            }
            
            .mobile-text-center {
              text-align: center !important;
            }

            .eleva-content {
              padding: 16px 20px 8px 20px !important;
            }
          }
        `}</style>
      </Body>
    </Html>
  );
}
