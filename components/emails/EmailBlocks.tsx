import * as React from 'react';
import {
  ELEVA_CARD_STYLES,
  ELEVA_COLORS,
  ELEVA_TEXT_STYLES,
  ELEVA_TYPOGRAPHY,
} from '@/emails/utils/brand-constants';
import { Heading, Link, Section, Text } from '@react-email/components';

import { EmailButton } from './EmailButton';

/**
 * Small building blocks shared by the booking emails, so they all look like
 * the website's booking success page: one flat white panel of details, the
 * meeting link as a button plus plain text, and a short list of next steps.
 */

export interface EmailDetailItem {
  label: string;
  /** Rows whose value is empty (undefined, null, '' or whitespace) are skipped. */
  value?: React.ReactNode;
}

function hasValue(value: React.ReactNode): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

export interface EmailDetailsProps {
  title?: string;
  subtitle?: string;
  items: EmailDetailItem[];
  children?: React.ReactNode;
}

/** Flat white panel with a serif title and label/value rows. */
export function EmailDetails({ title, subtitle, items, children }: EmailDetailsProps) {
  const rows = items.filter((item) => hasValue(item.value));

  return (
    <Section style={ELEVA_CARD_STYLES.default}>
      {title && (
        <Heading as="h2" style={{ ...ELEVA_TEXT_STYLES.heading2, margin: '0' }}>
          {title}
        </Heading>
      )}
      {subtitle && (
        <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '4px 0 0 0' }}>{subtitle}</Text>
      )}

      {rows.length > 0 && (
        <table
          role="presentation"
          width="100%"
          cellPadding={0}
          cellSpacing={0}
          style={{ width: '100%', borderCollapse: 'collapse', marginTop: title ? '16px' : '0' }}
        >
          <tbody>
            {rows.map((row, index) => {
              const borderTop = index === 0 ? 'none' : `1px solid ${ELEVA_COLORS.divider}`;
              const cell: React.CSSProperties = {
                padding: '10px 0',
                borderTop,
                fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                fontSize: '14px',
                lineHeight: '1.5',
                verticalAlign: 'top',
              };
              return (
                <tr key={`${row.label}-${index}`}>
                  <td
                    style={{
                      ...cell,
                      width: '38%',
                      paddingRight: '12px',
                      color: ELEVA_COLORS.neutral.light,
                    }}
                  >
                    {row.label}
                  </td>
                  <td style={{ ...cell, color: ELEVA_COLORS.neutral.dark, fontWeight: 500 }}>
                    {row.value}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {children}
    </Section>
  );
}

export interface EmailMeetingLinkProps {
  href: string;
  buttonLabel: string;
  /** Short line before the plain-text link, e.g. "Or copy this link:". */
  copyLabel: string;
}

/** The meeting link as a teal button and as plain text underneath. */
export function EmailMeetingLink({ href, buttonLabel, copyLabel }: EmailMeetingLinkProps) {
  return (
    <Section style={{ margin: '20px 0 0 0' }}>
      <EmailButton href={href}>{buttonLabel}</EmailButton>
      <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '12px 0 0 0' }}>
        {copyLabel}{' '}
        <Link href={href} style={{ color: ELEVA_COLORS.primary, wordBreak: 'break-all' }}>
          {href}
        </Link>
      </Text>
    </Section>
  );
}

export interface EmailListProps {
  title: string;
  items: string[];
}

/** A short titled list ("What happens next"). Empty items are skipped. */
export function EmailList({ title, items }: EmailListProps) {
  const visible = items.filter((item) => item.trim().length > 0);
  if (visible.length === 0) return null;

  return (
    <Section style={{ margin: '28px 0 8px 0' }}>
      <Heading as="h2" style={{ ...ELEVA_TEXT_STYLES.heading3, margin: '0 0 8px 0' }}>
        {title}
      </Heading>
      {visible.map((item, index) => (
        <Text
          key={index}
          style={{
            ...ELEVA_TEXT_STYLES.bodyRegular,
            color: ELEVA_COLORS.neutral.medium,
            margin: '0 0 6px 0',
          }}
        >
          <span style={{ color: ELEVA_COLORS.primary }}>•</span>&nbsp;&nbsp;{item}
        </Text>
      ))}
    </Section>
  );
}
