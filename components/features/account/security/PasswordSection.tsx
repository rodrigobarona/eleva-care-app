'use client';

import { Panel, SettingsSection, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useUser } from '@clerk/nextjs';
import { CheckCircle2, Info, Lock, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';

import { PasswordInput, PasswordStrength } from './PasswordInput';

const DAY_MS = 1000 * 60 * 60 * 24;

function daysSince(isoDate: string): number {
  return Math.floor(Math.abs(Date.now() - new Date(isoDate).getTime()) / DAY_MS);
}

function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

type PasswordSectionProps = {
  /** Called after a password change, which signs out other sessions. */
  onPasswordChanged?: () => void;
};

/** Set a password (Google-only accounts) or change the current one. */
export function PasswordSection({ onPasswordChanged }: PasswordSectionProps) {
  const t = useTranslations('app.account.security.password');
  const tCommon = useTranslations('app.common');
  const { user } = useUser();
  const [formOpen, setFormOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  if (!user) return null;

  const hasPassword = user.passwordEnabled;
  const lastUpdated = user.unsafeMetadata?.passwordLastUpdated;

  function closeForm() {
    setFormOpen(false);
    setCurrentPassword('');
    setNewPassword('');
  }

  async function recordPasswordUpdate() {
    await user?.update({
      unsafeMetadata: {
        ...user.unsafeMetadata,
        passwordLastUpdated: new Date().toISOString(),
      },
    });
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!user) return;

    if (hasPassword ? !currentPassword || !newPassword : !newPassword) {
      toast.error(hasPassword ? t('enterBoth') : t('enterNew'));
      return;
    }

    setIsSaving(true);
    try {
      if (hasPassword) {
        await user.updatePassword({
          currentPassword,
          newPassword,
          signOutOfOtherSessions: true,
        });
      } else {
        await user.updatePassword({ newPassword });
      }
      await recordPasswordUpdate();
      toast.success(hasPassword ? t('updated') : t('setDone'));
      closeForm();
      if (hasPassword) onPasswordChanged?.();
    } catch (error: unknown) {
      console.error('Error saving password:', error);
      toast.error(hasPassword ? t('updateError') : t('setError'), {
        description: errorMessage(error),
      });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <SettingsSection id="password" title={t('title')} description={t('description')}>
      {formOpen ? (
        <form onSubmit={handleSubmit} className="space-y-4">
          {hasPassword ? (
            <PasswordInput
              id="current-password"
              label={t('current')}
              value={currentPassword}
              onChange={setCurrentPassword}
              placeholder={t('currentPlaceholder')}
              autoComplete="current-password"
            />
          ) : null}
          <div className="space-y-2">
            <PasswordInput
              id="new-password"
              label={t('new')}
              value={newPassword}
              onChange={setNewPassword}
              placeholder={t('newPlaceholder')}
              autoComplete="new-password"
            />
            <PasswordStrength password={newPassword} />
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" loading={isSaving}>
              {isSaving
                ? hasPassword
                  ? t('updating')
                  : t('setting')
                : hasPassword
                  ? t('update')
                  : t('set')}
            </Button>
            <Button type="button" variant="outline" onClick={closeForm} disabled={isSaving}>
              {tCommon('cancel')}
            </Button>
          </div>
        </form>
      ) : hasPassword ? (
        <Panel>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4">
              <span className="rounded-full bg-eleva-success/10 p-2 text-eleva-success">
                <CheckCircle2 className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-eleva-neutral-900">{t('active')}</p>
                <div className="mt-1 flex items-center gap-2">
                  <p className="text-sm text-eleva-neutral-900/70">
                    {t('activeDescription')}
                    {typeof lastUpdated === 'string' ? (
                      <> {t('lastUpdated', { days: daysSince(lastUpdated) })}</>
                    ) : null}
                  </p>
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger
                        type="button"
                        aria-label={t('tipLabel')}
                        className="shrink-0 text-eleva-neutral-900/50 hover:text-eleva-primary"
                      >
                        <Info className="size-4" aria-hidden />
                      </TooltipTrigger>
                      <TooltipContent side="bottom" sideOffset={5} className="max-w-xs">
                        <p className="text-xs">{t('tip')}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <StatusBadge tone="info">
                    <Lock className="size-3" aria-hidden />
                    {t('badgeEncrypted')}
                  </StatusBadge>
                  <StatusBadge tone="success">
                    <ShieldCheck className="size-3" aria-hidden />
                    {t('badgeSecure')}
                  </StatusBadge>
                  <StatusBadge tone="neutral">
                    <CheckCircle2 className="size-3" aria-hidden />
                    {t('badgeRequirements')}
                  </StatusBadge>
                </div>
              </div>
            </div>
            <Button variant="outline" className="shrink-0" onClick={() => setFormOpen(true)}>
              {t('change')}
            </Button>
          </div>
        </Panel>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-eleva-neutral-900/70">{t('noPassword')}</p>
          <Button onClick={() => setFormOpen(true)}>{t('set')}</Button>
        </div>
      )}
    </SettingsSection>
  );
}
