import * as React from 'react';
import { ELEVA_COLORS, ELEVA_TYPOGRAPHY } from '@/emails/utils/brand-constants';
import type { EmailContext } from '@/emails/utils/i18n';
import { Column, Img, Link, Row, Section } from '@react-email/components';

export interface EmailHeaderProps {
  variant?: 'default' | 'minimal' | 'branded';
  showLogo?: boolean;
  showNavigation?: boolean;
  theme?: 'light' | 'dark';
  emailContext?: EmailContext;
  userContext?: {
    displayName?: string;
  };
}

const DEFAULT_BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care';

/**
 * Shared Email Header Component for Eleva Care.
 *
 * The colour logo on white, like the website header. Every variant renders
 * the same calm header — `branded` no longer paints a teal bar; it is kept
 * as a prop value so existing templates keep compiling.
 */
export function EmailHeader({
  variant = 'default',
  showLogo = true,
  showNavigation = false,
  theme = 'light',
  emailContext,
  userContext,
}: EmailHeaderProps) {
  const isDark = theme === 'dark';
  const logoSrc = isDark
    ? `${DEFAULT_BASE_URL}/eleva-logo-white.png`
    : `${DEFAULT_BASE_URL}/eleva-logo-color.png`;

  const themeColors = emailContext?.theme?.colors;
  const textColor = themeColors?.text.secondary || ELEVA_COLORS.neutral.light;

  const sectionStyle: React.CSSProperties = {
    padding: variant === 'minimal' ? '24px 32px 0 32px' : '32px 32px 0 32px',
  };

  const linkStyle: React.CSSProperties = {
    color: textColor,
    textDecoration: 'none',
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    fontSize: '14px',
  };

  return (
    <Section style={sectionStyle}>
      <Row>
        <Column style={{ textAlign: 'left', verticalAlign: 'middle' }}>
          {showLogo && (
            <Link
              href={DEFAULT_BASE_URL}
              style={{ display: 'inline-block', textDecoration: 'none' }}
            >
              {/* Source image is 1801×357; 120px wide keeps the ratio. */}
              <Img
                src={logoSrc}
                alt="Eleva Care"
                width="120"
                height="24"
                style={{ display: 'block', outline: 'none', border: 'none', height: 'auto' }}
              />
            </Link>
          )}
        </Column>

        {(userContext?.displayName || showNavigation) && (
          <Column style={{ textAlign: 'right', verticalAlign: 'middle' }}>
            {userContext?.displayName && (
              <span style={{ ...linkStyle, fontWeight: '500' }}>{userContext.displayName}</span>
            )}
            {showNavigation && (
              <span style={{ display: 'block', marginTop: '4px' }}>
                <Link
                  href={`${DEFAULT_BASE_URL}/dashboard`}
                  style={{ ...linkStyle, marginRight: '16px' }}
                >
                  Dashboard
                </Link>
                <Link href={`${DEFAULT_BASE_URL}/support`} style={linkStyle}>
                  Support
                </Link>
              </span>
            )}
          </Column>
        )}
      </Row>
    </Section>
  );
}
