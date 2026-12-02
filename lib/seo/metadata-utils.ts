import { languageAlternates, localizedUrl } from '@/lib/i18n/public-content';
import { type Locale, locales } from '@/lib/i18n/routing';
import { pageCardPath } from '@/lib/og/urls';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

interface SEOConfig {
  locale: Locale;
  path: string;
  title: string;
  description: string;
  ogTitle?: string;
  ogDescription?: string;
  siteName?: string;
  /**
   * The share card (see lib/og/urls.ts): a path under /api/og/ and its alt
   * text. Without one, the site page card matching `path` is used.
   */
  ogImage?: { path: string; alt: string };
  /** Open Graph `profile` fields (expert pages). */
  profile?: { firstName: string; lastName: string; username: string };
  keywords?: string[];
  type?: 'website' | 'article';
  noIndex?: boolean;
  /** Locales listed as hreflang alternates (plus `x-default`). Defaults to every locale. */
  alternateLocales?: readonly Locale[];
}

/** OpenGraph locale (language_TERRITORY) for a route locale. */
const OG_LOCALES: Record<Locale, string> = {
  en: 'en_US',
  es: 'es_ES',
  pt: 'pt_PT',
  'pt-BR': 'pt_BR',
};

/** The site page card for a path: /about → about, /legal/privacy → legal + privacy, … */
function sitePageCardPath(path: string, locale: Locale): string {
  const [section, doc] = path.split('/').filter(Boolean);
  const key = ['about', 'history', 'trust', 'legal'].includes(section ?? '') ? section : 'home';
  return pageCardPath(key, { locale, doc: key === 'legal' || key === 'trust' ? doc : null });
}

/**
 * Generate comprehensive metadata for a page following Next.js best practices
 * Includes alternates, canonical URLs, OpenGraph, Twitter, and robots configuration
 */
export async function generatePageMetadata(config: SEOConfig): Promise<Metadata> {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

  const currentUrl = localizedUrl(baseUrl, config.locale, config.path);
  const alternateLocales = config.alternateLocales ?? locales;

  const image = {
    url: `${baseUrl}${config.ogImage?.path ?? sitePageCardPath(config.path, config.locale)}`,
    width: 1200,
    height: 630,
    type: 'image/jpeg',
    alt: config.ogImage?.alt ?? config.ogTitle ?? config.title,
  };

  const ogLocale = OG_LOCALES[config.locale] ?? OG_LOCALES.en;
  const ogTitle = config.ogTitle || config.title;
  const ogDescription = config.ogDescription || config.description;
  const openGraphBase = {
    title: ogTitle,
    description: ogDescription,
    siteName: config.siteName || 'Eleva Care',
    url: currentUrl,
    locale: ogLocale,
    alternateLocale: alternateLocales
      .map((locale) => OG_LOCALES[locale])
      .filter((locale) => locale && locale !== ogLocale),
    images: [image],
  };

  return {
    metadataBase: new URL(baseUrl),
    title: config.title,
    description: config.description,
    keywords: config.keywords,

    // Canonical URL and hreflang alternates (with x-default = English)
    alternates: {
      canonical: currentUrl,
      languages: languageAlternates(baseUrl, config.path, alternateLocales),
    },

    openGraph: config.profile
      ? { ...openGraphBase, type: 'profile', ...config.profile }
      : { ...openGraphBase, type: config.type || 'website' },

    twitter: {
      card: 'summary_large_image',
      title: ogTitle,
      description: ogDescription,
      images: [{ url: image.url, alt: image.alt }],
    },

    // Robots configuration
    robots: config.noIndex
      ? {
          index: false,
          follow: false,
        }
      : {
          index: true,
          follow: true,
          googleBot: {
            index: true,
            follow: true,
            'max-video-preview': -1,
            'max-image-preview': 'large',
            'max-snippet': -1,
          },
        },
  };
}

/**
 * Generate metadata for legal documents
 */
export function generateLegalPageMetadata(
  locale: Locale,
  document: string,
  title: string,
  description: string,
): Promise<Metadata> {
  return generatePageMetadata({
    locale,
    path: `/legal/${document}`,
    title,
    description,
    keywords: ['legal', 'privacy', 'terms', 'eleva care', 'healthcare'],
    type: 'website',
  });
}

/** Plain-text excerpt of a markdown bio for meta descriptions. */
function excerpt(markdown: string, maxLength: number): string {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|]/g, '')
    .replace(/\\$/gm, '') // Markdown hard line breaks
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * Metadata for an expert's profile page. Pass the expert's text already in
 * the page's language (see lib/i18n/content.ts) and their share card.
 */
export async function generateUserProfileMetadata({
  locale,
  username,
  firstName,
  lastName,
  bio,
  ogImage,
  alternateLocales,
}: {
  locale: Locale;
  username: string;
  firstName: string;
  lastName: string;
  bio?: string;
  ogImage: { path: string };
  alternateLocales?: readonly Locale[];
}): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'seo' });
  const name = `${firstName} ${lastName}`.trim();
  const title = t('profile.title', { name });
  const description = bio
    ? t('profile.descriptionWithBio', { name, bio: excerpt(bio, 120) })
    : t('profile.description', { name });

  return generatePageMetadata({
    locale,
    path: `/${username}`,
    title,
    description,
    keywords: ['healthcare expert', 'consultation', 'pregnancy', 'postpartum', 'women health'],
    ogImage: { path: ogImage.path, alt: t('profile.imageAlt', { name }) },
    profile: { firstName, lastName, username },
    alternateLocales,
  });
}

/** Metadata for a site page; its share card follows from `path`. */
export function generateGenericPageMetadata(
  locale: Locale,
  path: string,
  title: string,
  description: string,
  keywords?: string[],
): Promise<Metadata> {
  return generatePageMetadata({ locale, path, title, description, keywords, type: 'website' });
}
