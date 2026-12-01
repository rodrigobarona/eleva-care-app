import { languageAlternates, localizedUrl } from '@/lib/i18n/public-content';
import { type Locale, locales } from '@/lib/i18n/routing';
import {
  constructEventImage,
  constructGenericImage,
  constructUserProfileImage,
  type EventImageProps,
  type GenericImageProps,
  type UserProfileImageProps,
} from '@/lib/og-images/components';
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
  image?: {
    url: string;
    width: number;
    height: number;
    alt: string;
  };
  ogImage?: {
    type: 'profile' | 'generic' | 'event';
    data: UserProfileImageProps | GenericImageProps | EventImageProps;
  };
  keywords?: string[];
  type?: 'website' | 'article';
  noIndex?: boolean;
  /**
   * Locales listed as hreflang alternates (plus `x-default`). Defaults to every
   * locale; expert pages pass only the languages the expert offers.
   */
  alternateLocales?: readonly Locale[];
}

/** OpenGraph locale (language_TERRITORY) for a route locale. */
const OG_LOCALES: Record<Locale, string> = {
  en: 'en_US',
  es: 'es_ES',
  pt: 'pt_PT',
  'pt-BR': 'pt_BR',
};

/** The OG image route renders its labels in this locale. */
function withImageLocale(url: string, locale: Locale): string {
  return `${url}${url.includes('?') ? '&' : '?'}locale=${encodeURIComponent(locale)}`;
}

/**
 * Generate comprehensive metadata for a page following Next.js best practices
 * Includes alternates, canonical URLs, OpenGraph, Twitter, and robots configuration
 */
export async function generatePageMetadata(config: SEOConfig): Promise<Metadata> {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  const t = await getTranslations({ locale: config.locale, namespace: 'seo' });

  const currentUrl = localizedUrl(baseUrl, config.locale, config.path);
  const alternateLocales = config.alternateLocales ?? locales;

  // Generate dynamic OG image if specified, otherwise use default
  let image;

  if (config.ogImage) {
    let ogImageUrl: string;
    let altText: string;

    switch (config.ogImage.type) {
      case 'profile': {
        const profileData = config.ogImage.data as UserProfileImageProps;
        ogImageUrl = constructUserProfileImage(profileData);
        altText = t('profile.imageAlt', { name: profileData.name });
        break;
      }
      case 'generic': {
        const genericData = config.ogImage.data as GenericImageProps;
        ogImageUrl = constructGenericImage(genericData);
        altText = genericData.title;
        break;
      }
      case 'event': {
        const eventData = config.ogImage.data as EventImageProps;
        ogImageUrl = constructEventImage(eventData);
        altText = t('event.imageAlt', { event: eventData.title, expert: eventData.expertName });
        break;
      }
      default:
        ogImageUrl = '/img/eleva-care-share.png';
        altText = config.title;
    }

    image = {
      url: `${baseUrl}${ogImageUrl.startsWith('/api/og/') ? withImageLocale(ogImageUrl, config.locale) : ogImageUrl}`,
      width: 1200,
      height: 630,
      alt: altText,
    };
  } else if (config.image) {
    image = {
      ...config.image,
      url: config.image.url.startsWith('http') ? config.image.url : `${baseUrl}${config.image.url}`,
    };
  } else {
    // Default image configuration
    image = {
      url: `${baseUrl}/img/eleva-care-share.png`,
      width: 1200,
      height: 680,
      alt: t('defaultImageAlt'),
    };
  }

  const ogLocale = OG_LOCALES[config.locale] ?? OG_LOCALES.en;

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

    // OpenGraph configuration
    openGraph: {
      title: config.ogTitle || config.title,
      description: config.ogDescription || config.description,
      siteName: config.siteName || 'Eleva Care',
      url: currentUrl,
      type: config.type || 'website',
      locale: ogLocale,
      alternateLocale: alternateLocales
        .map((locale) => OG_LOCALES[locale])
        .filter((locale) => locale && locale !== ogLocale),
      images: [
        {
          url: image.url,
          width: image.width,
          height: image.height,
          alt: image.alt,
        },
      ],
    },

    // Twitter configuration
    twitter: {
      card: 'summary_large_image',
      title: config.ogTitle || config.title,
      description: config.ogDescription || config.description,
      images: [image.url],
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
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * Generate metadata for user profile pages with dynamic OG image. Pass the
 * expert's text already in the page's language (see lib/i18n/content.ts).
 */
export async function generateUserProfileMetadata({
  locale,
  username,
  name,
  bio,
  image,
  headline,
  specialties,
  alternateLocales,
}: {
  locale: Locale;
  username: string;
  name: string;
  bio?: string;
  image?: string;
  headline?: string;
  specialties?: string[];
  /** The expert's languages as route locales (hreflang). */
  alternateLocales?: readonly Locale[];
}): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'seo' });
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
    ogImage: {
      type: 'profile',
      data: {
        name,
        username,
        headline,
        image,
        specialties,
      },
    },
    type: 'website',
    alternateLocales,
  });
}

/**
 * Generate metadata for generic pages with dynamic OG image
 */
export function generateGenericPageMetadata(
  locale: Locale,
  path: string,
  title: string,
  description: string,
  variant: 'primary' | 'secondary' | 'accent' = 'primary',
  keywords?: string[],
): Promise<Metadata> {
  return generatePageMetadata({
    locale,
    path,
    title,
    description,
    keywords,
    ogImage: {
      type: 'generic',
      data: {
        title,
        description,
        variant,
      },
    },
    type: 'website',
  });
}

/**
 * Generate metadata for event pages with dynamic OG image. Pass the event's
 * text already in the page's language.
 */
export async function generateEventMetadata({
  locale,
  username,
  eventSlug,
  title,
  expertName,
  description,
  expertImage,
  duration,
  price,
  alternateLocales,
  noIndex,
}: {
  locale: Locale;
  username: string;
  eventSlug: string;
  title: string;
  expertName: string;
  description?: string;
  expertImage?: string;
  duration?: string;
  price?: string;
  alternateLocales?: readonly Locale[];
  noIndex?: boolean;
}): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'seo' });

  return generatePageMetadata({
    locale,
    path: `/${username}/${eventSlug}`,
    title: t('event.title', { event: title, expert: expertName }),
    description: description || t('event.description', { event: title, expert: expertName }),
    keywords: [
      'healthcare consultation',
      'expert appointment',
      'women health',
      'pregnancy',
      'postpartum',
    ],
    ogImage: {
      type: 'event',
      data: {
        title,
        expertName,
        expertImage,
        duration,
        price,
      },
    },
    type: 'website',
    alternateLocales,
    noIndex,
  });
}
