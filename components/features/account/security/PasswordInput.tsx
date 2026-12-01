'use client';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

type PasswordInputProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
};

/** A password field with a show/hide toggle. */
export function PasswordInput({
  id,
  label,
  value,
  onChange,
  placeholder,
  autoComplete,
}: PasswordInputProps) {
  const t = useTranslations('app.account.security.password');
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-eleva-neutral-900">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="w-full border-eleva-neutral-200 pr-10"
          placeholder={placeholder}
          autoComplete={autoComplete}
          minLength={8}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-eleva-neutral-900/50 hover:text-eleva-neutral-900"
          aria-label={visible ? t('hide') : t('show')}
          aria-pressed={visible}
          tabIndex={-1}
        >
          <Icon className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Score 0–100 from length and character variety (Clerk requires 8+ characters). */
export function passwordStrength(password: string): number {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score += 20;
  if (password.length >= 12) score += 10;
  if (/[A-Z]/.test(password)) score += 20;
  if (/[a-z]/.test(password)) score += 20;
  if (/[0-9]/.test(password)) score += 20;
  if (/[^A-Za-z0-9]/.test(password)) score += 20;
  return Math.min(100, score);
}

const LEVELS = [
  { below: 20, key: 'strengthVeryWeak', bar: 'bg-eleva-danger' },
  { below: 40, key: 'strengthWeak', bar: 'bg-eleva-danger' },
  { below: 60, key: 'strengthMedium', bar: 'bg-eleva-warning' },
  { below: 80, key: 'strengthStrong', bar: 'bg-eleva-success/70' },
  { below: Infinity, key: 'strengthVeryStrong', bar: 'bg-eleva-success' },
] as const;

/** Strength bar and the password rules, shown under a new-password field. */
export function PasswordStrength({ password }: { password: string }) {
  const t = useTranslations('app.account.security.password');
  const score = passwordStrength(password);
  const level = LEVELS.find((entry) => score < entry.below) ?? LEVELS[LEVELS.length - 1];

  return (
    <div className="space-y-2">
      {password ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-eleva-neutral-900">
            {t('strength', { label: t(level.key) })}
          </p>
          <div className="h-1.5 w-full rounded-full bg-eleva-neutral-200">
            <div
              className={cn('h-1.5 rounded-full transition-all duration-300', level.bar)}
              style={{ width: `${score}%` }}
            />
          </div>
        </div>
      ) : null}
      <p className="text-xs text-eleva-neutral-900/60">{t('requirements')}</p>
    </div>
  );
}
