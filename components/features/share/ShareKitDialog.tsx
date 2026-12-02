'use client';

import * as React from 'react';
import {
  appLocaleFromContentLocale,
  contentLocaleFromAppLocale,
  LANGUAGE_NATIVE_NAMES,
} from '@/components/features/i18n/languages';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { CONTENT_LOCALES, type ContentLocale } from '@/lib/i18n/content';
import { localizedUrl } from '@/lib/i18n/public-content';
import type { OgFormat } from '@/lib/og/brand';
import { expertCardPath, serviceCardPath } from '@/lib/og/urls';
import { cn } from '@/lib/utils';
import { Check, Download, Link2, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

type ShareTarget = { kind: 'profile' } | { kind: 'service'; eventSlug: string; eventName: string };

const FORMATS: OgFormat[] = ['og', 'square', 'story'];

/**
 * The expert's share kit: their profile's (or a service's) branded images in
 * each format and language, ready to download and post, plus the page link
 * in that language. Images come from /api/og (lib/og).
 */
export function ShareKitDialog({
  username,
  target,
  trigger,
}: {
  username: string;
  target: ShareTarget;
  trigger: React.ReactNode;
}) {
  const t = useTranslations('app.share');
  const appLocale = useLocale();
  const [language, setLanguage] = React.useState<ContentLocale>(() =>
    contentLocaleFromAppLocale(appLocale),
  );
  // Fresh images each time the kit opens (the CDN keeps cards for days).
  const [nonce, setNonce] = React.useState('');
  const [copied, setCopied] = React.useState(false);

  const locale = appLocaleFromContentLocale(language);
  const path = target.kind === 'profile' ? `/${username}` : `/${username}/${target.eventSlug}`;
  const pageUrl =
    typeof window === 'undefined' ? path : localizedUrl(window.location.origin, locale, path);

  const imagePath = (format: OgFormat) =>
    target.kind === 'profile'
      ? expertCardPath(username, { locale, format, version: nonce })
      : serviceCardPath(username, target.eventSlug, { locale, format, version: nonce });

  const fileName = (format: OgFormat) =>
    ['eleva', username, target.kind === 'service' ? target.eventSlug : null, format, locale]
      .filter(Boolean)
      .join('-') + '.jpg';

  const copy = () => {
    navigator.clipboard
      .writeText(pageUrl)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => window.prompt(t('copyLink'), pageUrl));
  };

  return (
    <Dialog onOpenChange={(open) => open && setNonce(Date.now().toString(36))}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {target.kind === 'profile'
              ? t('profileTitle')
              : t('serviceTitle', { service: target.eventName })}
          </DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="radiogroup" aria-label={t('language')} className="flex flex-wrap gap-1.5">
            {CONTENT_LOCALES.map((code) => (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={language === code}
                onClick={() => setLanguage(code)}
                className={cn(
                  'rounded-full border px-3 py-1 text-sm transition-colors',
                  language === code
                    ? 'border-eleva-primary bg-eleva-primary text-white'
                    : 'border-eleva-neutral-200 text-eleva-neutral-900 hover:bg-eleva-neutral-100',
                )}
              >
                {LANGUAGE_NATIVE_NAMES[code]}
              </button>
            ))}
          </div>
          <Button type="button" variant="outline" size="sm" onClick={copy}>
            {copied ? <Check aria-hidden /> : <Link2 aria-hidden />}
            {copied ? t('copied') : t('copyLink')}
          </Button>
        </div>

        {nonce && (
          <div className="grid gap-4 sm:grid-cols-[1.9fr_1fr_0.6fr] sm:items-end">
            {FORMATS.map((format) => (
              <CardPreview
                key={`${format}-${locale}`}
                src={imagePath(format)}
                fileName={fileName(format)}
                format={format}
                label={t(`formats.${format}`)}
                hint={t(`formatHints.${format}`)}
                downloadLabel={t('download')}
                loadingLabel={t('loading')}
              />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const ASPECT: Record<OgFormat, string> = {
  og: 'aspect-[1200/630]',
  square: 'aspect-square',
  story: 'aspect-[9/16]',
};

function CardPreview({
  src,
  fileName,
  format,
  label,
  hint,
  downloadLabel,
  loadingLabel,
}: {
  src: string;
  fileName: string;
  format: OgFormat;
  label: string;
  hint: string;
  downloadLabel: string;
  loadingLabel: string;
}) {
  const [loaded, setLoaded] = React.useState(false);
  return (
    <figure className="flex flex-col gap-2">
      <div
        className={cn(
          'relative overflow-hidden rounded-lg border border-eleva-neutral-200 bg-eleva-neutral-100',
          ASPECT[format],
        )}
      >
        {!loaded && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span className="sr-only">{loadingLabel}</span>
          </div>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element -- generated JPEG, already sized */}
        <img
          src={src}
          alt={label}
          onLoad={() => setLoaded(true)}
          className={cn(
            'size-full object-cover transition-opacity',
            loaded ? 'opacity-100' : 'opacity-0',
          )}
        />
      </div>
      <figcaption className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block text-sm font-medium text-eleva-neutral-900">{label}</span>
          <span className="block text-xs text-muted-foreground">{hint}</span>
        </span>
        <Button asChild size="icon" variant="outline" className="shrink-0">
          <a href={src} download={fileName} aria-label={`${downloadLabel}: ${label}`}>
            <Download aria-hidden />
          </a>
        </Button>
      </figcaption>
    </figure>
  );
}
