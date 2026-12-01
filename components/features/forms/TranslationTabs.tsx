'use client';

import { LANGUAGE_NATIVE_NAMES } from '@/components/features/i18n/languages';
import { StatusBadge, type StatusTone } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  type ContentLocale,
  contentLocaleTag,
  type ContentTranslations,
  type LocaleTranslation,
} from '@/lib/i18n/content';
import { cn } from '@/lib/utils';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useId, useState } from 'react';

// Tiptap loads only on the client, and only for a tab with a rich text field.
const RichTextEditor = dynamic(() => import('@/components/shared/rich-text/RichTextEditor'), {
  ssr: false,
  loading: () => <Skeleton className="h-36 w-full" aria-hidden />,
});

type RichTextOptions = {
  variant?: 'full' | 'simple' | 'minimal';
  features?: {
    images?: boolean;
    tables?: boolean;
    colors?: boolean;
    alignment?: boolean;
    typography?: boolean;
    links?: boolean;
  };
};

export type TranslationField<F extends string> = {
  name: F;
  label: string;
  kind: 'input' | 'textarea' | 'richText';
  /** Same limit as the original field. */
  maxLength?: number;
  /** Shows "12/160" under the field. */
  showCount?: boolean;
  rows?: number;
  richText?: RichTextOptions;
};

type TranslationState = 'auto' | 'edited' | 'empty';

const STATE_TONES: Record<TranslationState, StatusTone> = {
  auto: 'warning',
  edited: 'success',
  empty: 'neutral',
};

function hasText(entry: LocaleTranslation<string> | undefined, fields: readonly string[]) {
  return fields.some((field) => {
    const value = entry?.[field];
    return typeof value === 'string' && value.trim() !== '';
  });
}

function stateOf(
  entry: LocaleTranslation<string> | undefined,
  fields: readonly string[],
): TranslationState {
  if (!hasText(entry, fields)) return 'empty';
  return entry?.status === 'auto' ? 'auto' : 'edited';
}

type FieldErrors = Partial<Record<string, Partial<Record<string, { message?: string }>>>>;

interface TranslationTabsProps<F extends string> {
  /** One tab per language (the offered languages other than the original's). */
  locales: readonly ContentLocale[];
  fields: readonly TranslationField<F>[];
  value: ContentTranslations<F> | null | undefined;
  onChange: (next: ContentTranslations<F>) => void;
  /** The original text, shown as placeholders in plain text fields. */
  original?: Partial<Record<F, string | null | undefined>>;
  /** Validation errors under `translations` (react-hook-form's shape). */
  errors?: unknown;
  /** Shown instead of the tabs when there's no other language. */
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Tabs to write a form's text in the other languages the expert offers. The
 * status ("Translated automatically", "Edited by you") is only shown here, in
 * the back office: clients just see the text, or the original when a field is
 * empty. Editing a field marks that language as edited.
 */
export function TranslationTabs<F extends string>({
  locales,
  fields,
  value,
  onChange,
  original,
  errors,
  emptyMessage,
  disabled,
  className,
}: TranslationTabsProps<F>) {
  const t = useTranslations('app.common.translations');
  const id = useId();
  const translations = (value ?? {}) as ContentTranslations<F>;
  const fieldErrors = (errors ?? {}) as FieldErrors;
  const fieldNames = fields.map((field) => field.name);
  // The languages can change while editing (profile form): fall back to the
  // first tab when the selected one is gone.
  const [selected, setSelected] = useState<string | undefined>(locales[0]);
  const activeTab = selected && locales.includes(selected as ContentLocale) ? selected : locales[0];

  const update = (locale: ContentLocale, patch: Partial<LocaleTranslation<F>>) => {
    onChange({
      ...translations,
      [locale]: { ...translations[locale], ...patch },
    });
  };

  return (
    <div className={cn('space-y-3', className)}>
      <div>
        <p className="text-sm font-medium text-eleva-neutral-900">{t('title')}</p>
        <p className="mt-1 text-sm text-eleva-neutral-900/60">{t('description')}</p>
      </div>

      {locales.length === 0 ? (
        <p className="rounded-md bg-eleva-neutral-100 px-3 py-2 text-sm text-eleva-neutral-900/70">
          {emptyMessage ?? t('noOtherLanguages')}
        </p>
      ) : (
        <Tabs value={activeTab} onValueChange={setSelected}>
          <TabsList aria-label={t('tabsLabel')} className="h-auto flex-wrap justify-start">
            {locales.map((locale) => {
              const state = stateOf(translations[locale], fieldNames);
              return (
                <TabsTrigger key={locale} value={locale} className="gap-2">
                  <span lang={contentLocaleTag(locale)}>{LANGUAGE_NATIVE_NAMES[locale]}</span>
                  {state === 'auto' ? (
                    <span className="size-1.5 rounded-full bg-eleva-warning" aria-hidden />
                  ) : null}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {locales.map((locale) => {
            const entry = translations[locale];
            const state = stateOf(entry, fieldNames);
            return (
              <TabsContent
                key={locale}
                value={locale}
                className="mt-3 space-y-4 rounded-lg border border-eleva-neutral-200 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge tone={STATE_TONES[state]}>{t(`status.${state}`)}</StatusBadge>
                  {state === 'auto' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() =>
                        update(locale, { status: 'edited' } as Partial<LocaleTranslation<F>>)
                      }
                    >
                      <Check aria-hidden />
                      {t('markChecked')}
                    </Button>
                  ) : null}
                </div>

                {fields.map((field) => {
                  const inputId = `${id}-${locale}-${field.name}`;
                  const current = (entry?.[field.name] as string | undefined) ?? '';
                  const error = fieldErrors[locale]?.[field.name];
                  const set = (next: string) =>
                    update(locale, {
                      [field.name]: next,
                      status: 'edited',
                    } as Partial<LocaleTranslation<F>>);
                  const placeholder = original?.[field.name] || t('emptyPlaceholder');
                  const lang = contentLocaleTag(locale);

                  return (
                    <div key={field.name} className="space-y-2">
                      <Label
                        id={`${inputId}-label`}
                        htmlFor={field.kind === 'richText' ? undefined : inputId}
                      >
                        {field.label}
                      </Label>
                      {field.kind === 'richText' ? (
                        <div role="group" aria-labelledby={`${inputId}-label`} lang={lang}>
                          <RichTextEditor
                            variant={field.richText?.variant ?? 'simple'}
                            features={field.richText?.features}
                            value={current}
                            onChange={set}
                            placeholder={t('emptyPlaceholder')}
                          />
                        </div>
                      ) : field.kind === 'textarea' ? (
                        <Textarea
                          id={inputId}
                          lang={lang}
                          value={current}
                          onChange={(event) => set(event.target.value)}
                          placeholder={placeholder}
                          maxLength={field.maxLength}
                          rows={field.rows ?? 3}
                          disabled={disabled}
                          aria-invalid={error ? true : undefined}
                        />
                      ) : (
                        <Input
                          id={inputId}
                          lang={lang}
                          value={current}
                          onChange={(event) => set(event.target.value)}
                          placeholder={placeholder}
                          maxLength={field.maxLength}
                          disabled={disabled}
                          aria-invalid={error ? true : undefined}
                        />
                      )}
                      {field.showCount && field.maxLength ? (
                        <p className="text-right text-xs tabular-nums text-eleva-neutral-900/60">
                          {current.length}/{field.maxLength}
                        </p>
                      ) : null}
                      {error ? (
                        <p className="text-[0.8rem] font-medium text-destructive">
                          {field.maxLength ? t('tooLong', { max: field.maxLength }) : t('invalid')}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
                <p className="text-xs text-eleva-neutral-900/60">{t('privateHint')}</p>
              </TabsContent>
            );
          })}
        </Tabs>
      )}
    </div>
  );
}
