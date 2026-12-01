import * as React from 'react';
import { ELEVA_COLORS, ELEVA_TYPOGRAPHY } from '@/emails/utils/brand-constants';
import { Button } from '@react-email/components';

export interface EmailButtonProps {
  href: string;
  children: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'outline' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  style?: React.CSSProperties;
}

/**
 * Shared Email Button Component for Eleva Care.
 *
 * One teal primary button (like the website's primary action). `secondary`
 * and `outline` are the quiet white-with-border style for a lesser action;
 * `danger` is reserved for destructive actions.
 */
export function EmailButton({
  href,
  children,
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  style = {},
}: EmailButtonProps) {
  const sizeStyles = {
    sm: { fontSize: '14px', padding: '9px 16px' },
    md: { fontSize: '15px', padding: '12px 22px' },
    lg: { fontSize: '16px', padding: '14px 26px' },
  };

  const quiet = {
    backgroundColor: ELEVA_COLORS.surface,
    color: ELEVA_COLORS.primary,
    border: `1px solid ${ELEVA_COLORS.neutral.border}`,
  };

  const variantStyles = {
    primary: {
      backgroundColor: ELEVA_COLORS.primary,
      color: '#FFFFFF',
      border: `1px solid ${ELEVA_COLORS.primary}`,
    },
    secondary: quiet,
    outline: quiet,
    danger: {
      backgroundColor: ELEVA_COLORS.error,
      color: '#FFFFFF',
      border: `1px solid ${ELEVA_COLORS.error}`,
    },
  };

  const buttonStyles: React.CSSProperties = {
    ...sizeStyles[size],
    ...variantStyles[variant],
    borderRadius: '8px',
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    fontWeight: '500',
    lineHeight: '1.2',
    textDecoration: 'none',
    display: 'inline-block',
    textAlign: 'center',
    width: fullWidth ? '100%' : 'auto',
    boxSizing: 'border-box',
    ...style,
  };

  return (
    <Button href={href} style={buttonStyles}>
      {children}
    </Button>
  );
}
