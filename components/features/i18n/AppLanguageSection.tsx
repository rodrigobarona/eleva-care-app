'use client';

import { SettingsSection } from '@/components/shared/page';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { contentLocaleTag, isContentLocale } from '@/lib/i18n/content';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

import { APP_LANGUAGES, LANGUAGE_NATIVE_NAMES } from './languages';
import { useAppLanguage } from './use-app-language';

/** Account → Personal information: the language of the expert area. */
export function AppLanguageSection() {
  const t = useTranslations('app.common.appLanguage');
  const id = useId();
  const { current, change, isPending } = useAppLanguage();

  return (
    <SettingsSection id="language" title={t('title')} description={t('description')}>
      <div className="space-y-2">
        <Label htmlFor={id} className="text-sm font-medium text-eleva-neutral-900">
          {t('label')}
        </Label>
        <Select
          value={current}
          disabled={isPending}
          onValueChange={(value) => {
            if (isContentLocale(value)) change(value);
          }}
        >
          <SelectTrigger id={id} className="border-eleva-neutral-200 sm:w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {APP_LANGUAGES.map((locale) => (
              <SelectItem key={locale} value={locale} lang={contentLocaleTag(locale)}>
                {LANGUAGE_NATIVE_NAMES[locale]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-eleva-neutral-900/60" aria-live="polite">
          {isPending ? t('changing') : t('hint')}
        </p>
      </div>
    </SettingsSection>
  );
}
