/**
 * Eleva Care Email Brand Constants
 * Centralized brand system for all email templates, kept in line with the
 * website (app/globals.css, docs/expert-app-ui.md).
 */

// Eleva Care colour palette — mirrors the website tokens in app/globals.css
// (see docs/expert-app-ui.md). Calm by design: white surfaces, teal for the
// brand and the one primary action, neutral greys for text and borders, and
// the semantic colours only for status.
export const ELEVA_COLORS = {
  // Brand (eleva-primary)
  primary: '#006D77', // Deep Teal — headings, links, primary button
  primaryLight: '#83C5BE', // Sage Green (eleva-primary-light)
  primaryDark: '#004D54', // Darker teal

  // Neutral surfaces. Kept under the old names so every template still
  // compiles; they no longer tint whole sections blue.
  secondary: '#F7F9F9', // eleva-neutral-100 — very light neutral
  secondaryDark: '#EBEDED',

  // Status (eleva-success / eleva-warning / eleva-danger). The *Light
  // variants are the 10% tints the website uses for callouts.
  success: '#1F7A54',
  successLight: '#E9F2EE',
  warning: '#A65E00',
  warningLight: '#F6EFE6',
  error: '#C42347',
  errorLight: '#F9E9ED',

  // Neutral text + borders (eleva-neutral-900 and its opacity steps)
  neutral: {
    dark: '#333333', // eleva-neutral-900 — body text
    medium: '#5C5C5C', // ~ /80 — secondary text
    light: '#707070', // ~ /70 — labels, muted text
    extraLight: '#F7F9F9', // eleva-neutral-100
    border: '#D1D1D1', // eleva-neutral-200 — panel borders
  },

  // Background system
  background: '#F7F9F9', // page behind the email card
  surface: '#FFFFFF', // the email card and panels
  overlay: 'rgba(0, 109, 119, 0.05)',
  divider: '#EBEBEB', // hairlines inside a panel

  // Interactive states
  hover: {
    primary: '#005A63',
    secondary: '#F7F9F9',
  },
} as const;

// Typography — serif headings (Lora on the website) and a clean sans body
// (DM Sans). Both carry safe fallbacks because most mail clients ignore web
// fonts: Georgia for headings, the system UI stack for text.
export const ELEVA_TYPOGRAPHY = {
  fontFamily:
    '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  headingFontFamily: 'Lora, Georgia, "Times New Roman", Times, serif',

  // Heading hierarchy — regular weight, like the website's font-serif titles
  headings: {
    h1: {
      fontSize: '26px',
      fontWeight: '400',
      lineHeight: '1.25',
      letterSpacing: '-0.01em',
    },
    h2: {
      fontSize: '21px',
      fontWeight: '400',
      lineHeight: '1.3',
      letterSpacing: '-0.01em',
    },
    h3: {
      fontSize: '18px',
      fontWeight: '400',
      lineHeight: '1.4',
    },
    h4: {
      fontSize: '16px',
      fontWeight: '500',
      lineHeight: '1.4',
    },
  },

  body: {
    large: {
      fontSize: '16px',
      lineHeight: '1.6',
      fontWeight: '400',
    },
    regular: {
      fontSize: '15px',
      lineHeight: '1.6',
      fontWeight: '400',
    },
    small: {
      fontSize: '14px',
      lineHeight: '1.5',
      fontWeight: '400',
    },
    caption: {
      fontSize: '12px',
      lineHeight: '1.5',
      fontWeight: '400',
    },
  },

  weights: {
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
  },
} as const;

// 8px grid
export const ELEVA_SPACING = {
  xs: '4px',
  sm: '8px',
  md: '16px',
  lg: '24px',
  xl: '32px',
  '2xl': '40px',
  '3xl': '48px',
  '4xl': '64px',
} as const;

export const ELEVA_RADIUS = {
  sm: '4px',
  md: '8px',
  lg: '8px',
  xl: '12px',
  full: '9999px',
} as const;

export const ELEVA_EMAIL_LAYOUT = {
  containerMaxWidth: '600px',
  contentPadding: '32px',
  sectionMargin: '24px 0',
  cardPadding: '24px',
  buttonPadding: '12px 24px',
  mobileBreakpoint: '600px',
} as const;

// Buttons — one teal primary style. `secondary` is the quiet outline used for
// a second, lesser action. `success` is kept for old call sites and renders
// as the same teal primary so a page never shows two loud button colours.
const BUTTON_BASE = {
  padding: ELEVA_EMAIL_LAYOUT.buttonPadding,
  borderRadius: ELEVA_RADIUS.md,
  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
  fontWeight: ELEVA_TYPOGRAPHY.weights.medium,
  lineHeight: '1.2',
  textDecoration: 'none',
  display: 'inline-block',
} as const;

export const ELEVA_BUTTON_STYLES = {
  primary: {
    ...BUTTON_BASE,
    backgroundColor: ELEVA_COLORS.primary,
    color: ELEVA_COLORS.surface,
    border: `1px solid ${ELEVA_COLORS.primary}`,
  },
  secondary: {
    ...BUTTON_BASE,
    backgroundColor: ELEVA_COLORS.surface,
    color: ELEVA_COLORS.primary,
    border: `1px solid ${ELEVA_COLORS.neutral.border}`,
  },
  success: {
    ...BUTTON_BASE,
    backgroundColor: ELEVA_COLORS.primary,
    color: ELEVA_COLORS.surface,
    border: `1px solid ${ELEVA_COLORS.primary}`,
  },
} as const;

// Panels — flat white with a thin light border, no shadow, no tinted fill.
// `success` / `warning` keep a faint status-coloured border (the website's
// `border-eleva-warning/30`) so status still reads without a coloured box.
const PANEL_BASE = {
  backgroundColor: ELEVA_COLORS.surface,
  padding: ELEVA_EMAIL_LAYOUT.cardPadding,
  borderRadius: ELEVA_RADIUS.lg,
  margin: ELEVA_EMAIL_LAYOUT.sectionMargin,
} as const;

export const ELEVA_CARD_STYLES = {
  default: {
    ...PANEL_BASE,
    border: `1px solid ${ELEVA_COLORS.neutral.border}`,
  },
  branded: {
    ...PANEL_BASE,
    border: `1px solid ${ELEVA_COLORS.neutral.border}`,
  },
  success: {
    ...PANEL_BASE,
    border: '1px solid #BCD7CC',
  },
  warning: {
    ...PANEL_BASE,
    border: '1px solid #E4CFB3',
  },
} as const;

export const ELEVA_TEXT_STYLES = {
  heading1: {
    ...ELEVA_TYPOGRAPHY.headings.h1,
    fontFamily: ELEVA_TYPOGRAPHY.headingFontFamily,
    color: ELEVA_COLORS.primary,
  },
  heading2: {
    ...ELEVA_TYPOGRAPHY.headings.h2,
    fontFamily: ELEVA_TYPOGRAPHY.headingFontFamily,
    color: ELEVA_COLORS.primary,
  },
  heading3: {
    ...ELEVA_TYPOGRAPHY.headings.h3,
    fontFamily: ELEVA_TYPOGRAPHY.headingFontFamily,
    color: ELEVA_COLORS.primary,
  },
  bodyLarge: {
    ...ELEVA_TYPOGRAPHY.body.large,
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    color: ELEVA_COLORS.neutral.dark,
  },
  bodyRegular: {
    ...ELEVA_TYPOGRAPHY.body.regular,
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    color: ELEVA_COLORS.neutral.dark,
  },
  bodySmall: {
    ...ELEVA_TYPOGRAPHY.body.small,
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    color: ELEVA_COLORS.neutral.light,
  },
  caption: {
    ...ELEVA_TYPOGRAPHY.body.caption,
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    color: ELEVA_COLORS.neutral.light,
  },
  brandAccent: {
    ...ELEVA_TYPOGRAPHY.body.regular,
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    color: ELEVA_COLORS.primary,
    fontWeight: ELEVA_TYPOGRAPHY.weights.medium,
  },
  listItem: {
    ...ELEVA_TYPOGRAPHY.body.regular,
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    color: ELEVA_COLORS.neutral.dark,
    margin: '0 0 8px 0',
    paddingLeft: '8px',
  },
  divider: {
    borderColor: ELEVA_COLORS.divider,
    borderTop: `1px solid ${ELEVA_COLORS.divider}`,
    margin: '24px 0',
  },
} as const;

// Detail-row cells: muted label on the left, value in body text on the right,
// separated by hairlines.
export const createTableCellStyle = (
  isLabel: boolean = false,
  alignment: 'left' | 'center' | 'right' = 'left',
) =>
  ({
    padding: '10px 0',
    fontSize: ELEVA_TYPOGRAPHY.body.small.fontSize,
    lineHeight: '1.5',
    fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
    color: isLabel ? ELEVA_COLORS.neutral.light : ELEVA_COLORS.neutral.dark,
    fontWeight: isLabel ? ELEVA_TYPOGRAPHY.weights.normal : ELEVA_TYPOGRAPHY.weights.medium,
    textAlign: alignment,
    verticalAlign: 'top',
  }) as const;

// Dark mode color variants (for future implementation)
export const ELEVA_COLORS_DARK = {
  primary: ELEVA_COLORS.primaryLight,
  background: '#1F2937',
  surface: '#374151',
  text: {
    primary: '#F7FAFC',
    secondary: '#A0AEC0',
  },
} as const;

// Export type definitions for TypeScript
export type ElevaColors = typeof ELEVA_COLORS;
export type ElevaTypography = typeof ELEVA_TYPOGRAPHY;
export type ElevaSpacing = typeof ELEVA_SPACING;
export type ElevaButtonStyles = typeof ELEVA_BUTTON_STYLES;
export type ElevaCardStyles = typeof ELEVA_CARD_STYLES;
export type ElevaTextStyles = typeof ELEVA_TEXT_STYLES;
