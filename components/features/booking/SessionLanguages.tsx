import { formatLanguageList, sessionLanguages } from '@/lib/i18n/public-content';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { Languages } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

/**
 * "Sessions in Portuguese, English and Spanish" for an expert's languages, in
 * the page's language. European and Brazilian Portuguese are listed once.
 */
export async function getSessionLanguagesLabel(
  languages: readonly string[],
  locale: string,
): Promise<string | null> {
  const codes = sessionLanguages(languages);
  if (codes.length === 0) return null;
  const t = await getTranslations({ locale, namespace: 'experts' });
  const names = codes.map((code) => t(`languageNames.${code}`));
  return t('sessionsIn', { languages: formatLanguageList(names, getIntlLocale(locale)) });
}

/** The expert's session languages, as a small line with an icon. */
export async function SessionLanguages({
  languages,
  locale,
  className,
}: {
  languages: readonly string[];
  locale: string;
  className?: string;
}) {
  const label = await getSessionLanguagesLabel(languages, locale);
  if (!label) return null;

  return (
    <p className={cn('flex items-center gap-2 text-sm text-eleva-neutral-900/70', className)}>
      <Languages className="size-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </p>
  );
}
