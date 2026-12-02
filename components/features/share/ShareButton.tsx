'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { Check, Facebook, Link2, Linkedin, Mail, Share2, Twitter } from 'lucide-react';
import { useTranslations } from 'next-intl';

/**
 * "Share" for public pages. On phones it opens the system share sheet (with
 * WhatsApp, Instagram, Messages…); elsewhere a menu with the main networks,
 * email and copy link. Shares the page's clean URL: no query string, so a
 * private booking token is never passed on. The link preview itself is the
 * page's share card (lib/og).
 */
export function ShareButton({
  title,
  text,
  variant = 'icon',
  className,
}: {
  /** What's shared, e.g. "Patricia Mota on Eleva Care". */
  title: string;
  /** Optional line added after the title in messages (e.g. the expert's headline). */
  text?: string;
  variant?: 'icon' | 'pill';
  className?: string;
}) {
  const t = useTranslations('Share');
  const [open, setOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  // The page's clean URL, known once mounted (the menu's links are built on the server too).
  const [pageUrl, setPageUrl] = React.useState('');
  React.useEffect(() => setPageUrl(`${window.location.origin}${window.location.pathname}`), []);
  const url = () => pageUrl;
  const shareText = text ? `${title} · ${text}` : title;
  const message = () => `${shareText}\n${url()}`;

  // Touch devices get the system share sheet; desktop browsers' share dialogs
  // are thin, so they get the menu.
  const canShareNatively = () =>
    typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches;

  const nativeShare = () => {
    navigator.share({ title, text: shareText, url: url() }).catch(() => {
      // Dismissed by the user: nothing to do.
    });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt(t('copyLink'), url());
    }
  };

  const links = [
    {
      label: 'WhatsApp',
      icon: WhatsAppIcon,
      href: () => `https://wa.me/?text=${encodeURIComponent(message())}`,
    },
    {
      label: 'LinkedIn',
      icon: Linkedin,
      href: () =>
        `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url())}`,
    },
    {
      label: 'Facebook',
      icon: Facebook,
      href: () => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url())}`,
    },
    {
      label: 'X',
      icon: Twitter,
      href: () =>
        `https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(url())}`,
    },
    {
      label: t('email'),
      icon: Mail,
      href: () =>
        `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(message())}`,
    },
  ];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={variant === 'icon' ? 'secondary' : 'outline'}
          size={variant === 'icon' ? 'icon' : 'sm'}
          aria-label={t('share')}
          className={cn(
            variant === 'icon' &&
              'rounded-full bg-white/90 text-eleva-neutral-900 shadow-sm backdrop-blur hover:bg-white',
            variant === 'pill' && 'rounded-full',
            className,
          )}
          onClick={(event) => {
            // Must be decided synchronously: preventing the default keeps the menu closed.
            if (!canShareNatively()) return;
            event.preventDefault();
            nativeShare();
          }}
        >
          <Share2 aria-hidden />
          {variant === 'pill' && t('share')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1.5">
        <ul className="flex flex-col">
          {links.map(({ label, icon: Icon, href }) => (
            <li key={label}>
              <a
                href={href()}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-eleva-neutral-900 hover:bg-eleva-neutral-100"
              >
                <Icon className="size-4 text-eleva-primary" aria-hidden />
                {label}
              </a>
            </li>
          ))}
          <li className="mt-1 border-t border-eleva-neutral-200 pt-1">
            <button
              type="button"
              onClick={copy}
              className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm text-eleva-neutral-900 hover:bg-eleva-neutral-100"
            >
              {copied ? (
                <Check className="size-4 text-eleva-primary" aria-hidden />
              ) : (
                <Link2 className="size-4 text-eleva-primary" aria-hidden />
              )}
              <span aria-live="polite">{copied ? t('copied') : t('copyLink')}</span>
            </button>
          </li>
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.8-1.2.2-.6.2-1.1.1-1.2l-.4-.3Z" />
    </svg>
  );
}
