'use client';

import { Panel, SettingsSection } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useUser } from '@clerk/nextjs';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

/**
 * Deletes the Clerk sign-in account. Records of past sessions and payments
 * stay in the database; support removes them on request.
 */
export function DeleteAccountSection() {
  const t = useTranslations('app.account.security.delete');
  const tCommon = useTranslations('app.common');
  const router = useRouter();
  const { user } = useUser();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const phrase = t('confirmPhrase');
  const canDelete = confirmation.trim().toLowerCase() === phrase.toLowerCase();

  function handleOpenChange(next: boolean) {
    if (isDeleting) return;
    setOpen(next);
    if (!next) setConfirmation('');
  }

  async function handleDelete() {
    if (!user || !canDelete) return;
    setIsDeleting(true);
    try {
      await user.delete();
      toast.success(t('deleted'));
      setOpen(false);
      router.push('/sign-in');
    } catch (error: unknown) {
      toast.error(t('error'), {
        description: error instanceof Error ? error.message : undefined,
      });
      setIsDeleting(false);
    }
  }

  return (
    <SettingsSection id="delete-account" title={t('title')} description={t('description')}>
      <Panel className="border-eleva-danger/20">
        <p className="mb-4 text-sm text-eleva-neutral-900/70">{t('warning')}</p>
        <Dialog open={open} onOpenChange={handleOpenChange}>
          <DialogTrigger asChild>
            <Button variant="destructive">{t('button')}</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="text-eleva-danger">{t('dialogTitle')}</DialogTitle>
              <DialogDescription>{t('dialogDescription')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 text-sm text-eleva-neutral-900/70">
              <ul className="list-disc space-y-2 pl-4">
                <li>{t('itemSignIn')}</li>
                <li>{t('itemAccess')}</li>
              </ul>
              <p>{t('recordsKept')}</p>
              <div className="space-y-2 pt-2">
                <label
                  htmlFor="delete-confirmation"
                  className="text-sm font-medium text-eleva-neutral-900"
                >
                  {t('confirmLabel', { phrase })}
                </label>
                <Input
                  id="delete-confirmation"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  placeholder={phrase}
                  autoComplete="off"
                  disabled={isDeleting}
                />
              </div>
            </div>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                variant="outline"
                onClick={() => handleOpenChange(false)}
                disabled={isDeleting}
              >
                {tCommon('cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={handleDelete}
                loading={isDeleting}
                disabled={!canDelete}
              >
                {isDeleting ? tCommon('deleting') : t('confirm')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Panel>
    </SettingsSection>
  );
}
