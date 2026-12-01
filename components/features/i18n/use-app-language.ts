'use client';

import type { ContentLocale } from '@/lib/i18n/content';
import { setPreferredLocale } from '@/server/actions/locale';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { toast } from 'sonner';

import { contentLocaleFromAppLocale } from './languages';

/**
 * The expert area's language and a setter that saves the choice and
 * re-renders the app in it.
 */
export function useAppLanguage() {
  const t = useTranslations('app.common.appLanguage');
  const router = useRouter();
  const current = contentLocaleFromAppLocale(useLocale());
  const [isPending, startTransition] = useTransition();

  const change = (next: ContentLocale) => {
    if (next === current) return;
    startTransition(async () => {
      try {
        const result = await setPreferredLocale(next);
        if (!result.ok) {
          toast.error(t('error'));
          return;
        }
        router.refresh();
      } catch (error) {
        console.error('Failed to change the app language:', error);
        toast.error(t('error'));
      }
    });
  };

  return { current, change, isPending };
}
