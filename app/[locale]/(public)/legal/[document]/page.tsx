import { isValidLocale } from '@/app/i18n';
import { locales } from '@/lib/i18n/routing';
import { renderMDXContent } from '@/lib/mdx/server-mdx';
import { generatePageMetadata } from '@/lib/seo/metadata-utils';
import { mdxComponents } from '@/mdx-components';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';

// Static content - cache for 24 hours
// TODO: Migrate to cacheLife('days') when next-intl supports cacheComponents
// Tracking: https://github.com/amannn/next-intl/issues/1493
export const revalidate = 86400;

interface PageProps {
  params: Promise<{ locale: string; document: string }>;
}

const validDocuments = ['terms', 'privacy', 'cookie', 'payment-policies', 'expert-agreement'];

// Create a mapping of document types to their display names
const documentDisplayNames = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  cookie: 'Cookie Policy',
  'payment-policies': 'Payment Policies',
  'expert-agreement': 'Expert Agreement',
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, document } = await params;

  if (!isValidLocale(locale) || !validDocuments.includes(document)) {
    return await generatePageMetadata({
      locale: 'en',
      path: '/legal/terms',
      title: 'Legal Document Not Found',
      description: 'The requested legal document could not be found',
    });
  }

  try {
    const t = await getTranslations({ locale, namespace: 'metadata.legal.documents' });

    // Get translations based on document type using explicit typing
    let title, description, ogTitle, ogDescription, siteName;

    switch (document) {
      case 'terms':
        title = t('terms.title');
        description = t('terms.description');
        ogTitle = t('terms.og.title');
        ogDescription = t('terms.og.description');
        siteName = t('terms.og.siteName');
        break;
      case 'privacy':
        title = t('privacy.title');
        description = t('privacy.description');
        ogTitle = t('privacy.og.title');
        ogDescription = t('privacy.og.description');
        siteName = t('privacy.og.siteName');
        break;
      case 'cookie':
        title = t('cookie.title');
        description = t('cookie.description');
        ogTitle = t('cookie.og.title');
        ogDescription = t('cookie.og.description');
        siteName = t('cookie.og.siteName');
        break;
      case 'payment-policies':
        title = t('payment-policies.title');
        description = t('payment-policies.description');
        ogTitle = t('payment-policies.og.title');
        ogDescription = t('payment-policies.og.description');
        siteName = t('payment-policies.og.siteName');
        break;
      case 'expert-agreement':
        title = t('expert-agreement.title');
        description = t('expert-agreement.description');
        ogTitle = t('expert-agreement.og.title');
        ogDescription = t('expert-agreement.og.description');
        siteName = t('expert-agreement.og.siteName');
        break;
      default:
        throw new Error(`Unknown document type: ${document}`);
    }

    return await generatePageMetadata({
      locale,
      path: `/legal/${document}`,
      title,
      description,
      ogTitle,
      ogDescription,
      siteName,
      type: 'article',
      keywords: ['legal', document, 'eleva care', 'healthcare', 'policy'],
    });
  } catch {
    console.warn(
      `No translations found for legal document ${document} in locale ${locale}, using fallback`,
    );

    const displayName =
      documentDisplayNames[document as keyof typeof documentDisplayNames] ||
      document.charAt(0).toUpperCase() + document.slice(1);

    return await generatePageMetadata({
      locale,
      path: `/legal/${document}`,
      title: `Eleva.care - ${displayName}`,
      description: `Legal information - ${displayName}`,
      keywords: ['legal', document, 'eleva care'],
    });
  }
}

export async function generateStaticParams() {
  return locales.flatMap((locale) =>
    validDocuments.map((document) => ({
      locale,
      document,
    })),
  );
}

export default async function LegalDocumentPage({ params }: PageProps) {
  const { locale, document } = await params;

  if (!isValidLocale(locale)) {
    redirect(`/legal/${document}`); // Default locale (en) has no prefix
  }

  // Must run before any next-intl API in this segment: without it next-intl reads
  // the locale from headers(), which silently makes the route dynamic (no ISR).
  setRequestLocale(locale);

  if (!validDocuments.includes(document)) {
    return notFound();
  }

  const content = await renderMDXContent({
    namespace: document,
    locale,
    fallbackLocale: 'en',
    components: mdxComponents,
  });

  if (!content) {
    return notFound();
  }

  return (
    <div className="card mx-auto max-w-4xl">
      <div className="p-6 sm:p-10">{content}</div>
    </div>
  );
}
