'use client';

import {
  APP_LANGUAGES,
  appLocaleFromContentLocale,
  contentLocaleFromAppLocale,
  LANGUAGE_NATIVE_NAMES,
} from '@/components/features/i18n/languages';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { contentLocaleTag } from '@/lib/i18n/content';
import { usePathname, useRouter } from '@/lib/i18n/navigation';
import type { Locale } from '@/lib/i18n/routing';
import { cn } from '@/lib/utils';
import { Check, ChevronDown, Globe, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useTransition } from 'react';

/** Same cookie the proxy reads: unprefixed links follow it. */
function rememberLocale(locale: Locale) {
  document.cookie = `ELEVA_LOCALE=${locale};max-age=31536000;path=/;samesite=lax`;
}

/**
 * The public site's language menu. Switching stays on the same page (same
 * expert, same service, same query) in the new language, and the choice is
 * remembered for every later visit and link.
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const t = useTranslations('footer');
  const locale = useLocale() as Locale;
  const current = contentLocaleFromAppLocale(locale);
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams();
  const [isPending, startTransition] = useTransition();

  const select = (next: Locale) => {
    if (next === locale) return;
    // Before navigating: switching to English goes to an unprefixed URL, which
    // the proxy would otherwise send back to the old language.
    rememberLocale(next);
    const query = Object.fromEntries(new URLSearchParams(window.location.search));
    startTransition(() => {
      router.replace(
        // @ts-expect-error -- pathname and params come from the current route, so they match.
        { pathname, params, query },
        { locale: next, scroll: false },
      );
    });
  };

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        className={cn(
          'inline-flex h-9 items-center gap-2 rounded-full border border-eleva-neutral-200 bg-white/70 px-3 text-sm font-medium text-eleva-neutral-900 shadow-sm transition-colors',
          'hover:border-eleva-neutral-300 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eleva-primary/40 data-[state=open]:bg-white',
          className,
        )}
        aria-label={t('language')}
        disabled={isPending}
      >
        {isPending ? (
          <Loader2 className="size-4 animate-spin text-eleva-neutral-900/60" aria-hidden />
        ) : (
          <Globe className="size-4 text-eleva-neutral-900/60" aria-hidden />
        )}
        <span lang={contentLocaleTag(current)}>{LANGUAGE_NATIVE_NAMES[current]}</span>
        <ChevronDown className="size-3.5 text-eleva-neutral-900/50" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-56 rounded-xl p-1.5">
        <DropdownMenuLabel className="px-2 pb-1 pt-1.5 text-xs font-normal text-eleva-neutral-900/60">
          {t('language')}
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="mx-1" />
        {APP_LANGUAGES.map((language) => {
          const selected = language === current;
          return (
            <DropdownMenuItem
              key={language}
              lang={contentLocaleTag(language)}
              aria-current={selected ? 'true' : undefined}
              onSelect={() => select(appLocaleFromContentLocale(language))}
              className={cn(
                'cursor-pointer justify-between rounded-lg px-2.5 py-2',
                selected && 'font-medium text-eleva-primary',
              )}
            >
              {LANGUAGE_NATIVE_NAMES[language]}
              {selected && <Check className="text-eleva-primary" aria-hidden />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
