'use client';

import { Callout, StatusBadge } from '@/components/shared/page';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Link } from '@/lib/i18n/navigation';
import {
  type ProfilePublicationError,
  toggleProfilePublication,
} from '@/server/actions/expert-profile';
import { checkExpertSetupStatus } from '@/server/actions/expert-setup';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

const STEP_KEYS = [
  'profile',
  'availability',
  'events',
  'google_account',
  'identity',
  'payment',
] as const;

type DialogMode = 'publish' | 'unpublish' | 'incomplete';

interface ProfilePublishToggleProps {
  initialPublishedStatus: boolean;
  /** Called after the publication status was changed successfully. */
  onPublishedChange?: (isPublished: boolean) => void;
}

export function ProfilePublishToggle({
  initialPublishedStatus,
  onPublishedChange,
}: ProfilePublishToggleProps) {
  const t = useTranslations('app.profile.publish');
  const tCommon = useTranslations('app.common');
  const [isPublished, setIsPublished] = useState(initialPublishedStatus);
  const [isChecking, startChecking] = useTransition();
  const [isSaving, startSaving] = useTransition();
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [incompleteSteps, setIncompleteSteps] = useState<string[]>([]);
  const [dialogMode, setDialogMode] = useState<DialogMode>('publish');
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  useEffect(() => {
    // Sync state with props if changed externally
    setIsPublished(initialPublishedStatus);
  }, [initialPublishedStatus]);

  useEffect(() => {
    // Reset agreement checkbox when dialog closes or mode changes
    if (!showConfirmDialog || dialogMode !== 'publish') {
      setAgreedToTerms(false);
    }
  }, [showConfirmDialog, dialogMode]);

  const openDialog = (mode: DialogMode) => {
    setDialogMode(mode);
    setShowConfirmDialog(true);
  };

  const isStepKey = (step: string): step is (typeof STEP_KEYS)[number] =>
    (STEP_KEYS as readonly string[]).includes(step);
  const stepName = (step: string) => (isStepKey(step) ? t(`steps.${step}`) : step);

  const handleToggleRequest = () => {
    if (isPublished) {
      // If currently published, confirm before unpublishing
      openDialog('unpublish');
      return;
    }

    // If not published, check that all steps are complete before allowing publish
    startChecking(async () => {
      try {
        const setupStatus = await checkExpertSetupStatus();
        if (!setupStatus.success) throw new Error(setupStatus.error);

        const incomplete = setupStatus.incompleteSteps ?? [];
        setIncompleteSteps(incomplete);
        openDialog(incomplete.length === 0 ? 'publish' : 'incomplete');
      } catch (error) {
        console.error('Error checking completion status:', error);
        toast.error(t('toast.checkError'));
      }
    });
  };

  const errorMessage = (error: ProfilePublicationError | undefined) =>
    error === 'profile_not_found' ? t('toast.profileMissing') : t('toast.error');

  const handleToggle = () => {
    startSaving(async () => {
      try {
        const result = await toggleProfilePublication();

        if (result.success) {
          setIsPublished(result.isPublished);
          onPublishedChange?.(result.isPublished);
          toast.success(result.isPublished ? t('toast.published') : t('toast.unpublished'));
          setShowConfirmDialog(false);
        } else if (result.incompleteSteps) {
          // The toggle failed because steps are missing: show which
          setIncompleteSteps(result.incompleteSteps);
          openDialog('incomplete');
        } else {
          toast.error(errorMessage(result.error));
          setShowConfirmDialog(false);
        }
      } catch (error) {
        console.error('Error toggling profile publication:', error);
        toast.error(t('toast.error'));
        setShowConfirmDialog(false);
      }
    });
  };

  return (
    <>
      <div className="flex items-center gap-3">
        <Switch
          id="profile-published"
          checked={isPublished}
          disabled={isChecking || isSaving}
          onCheckedChange={handleToggleRequest}
          aria-label={t('label')}
        />
        <Label htmlFor="profile-published" className="flex items-center gap-2 text-sm">
          {isChecking ? (
            <span className="flex items-center gap-1.5 text-eleva-neutral-900/60">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {t('checking')}
            </span>
          ) : isPublished ? (
            <StatusBadge tone="success" dot>
              {t('status.published')}
            </StatusBadge>
          ) : (
            <StatusBadge tone="neutral" dot>
              {t('status.notPublished')}
            </StatusBadge>
          )}
        </Label>
      </div>

      <AlertDialog
        open={showConfirmDialog}
        onOpenChange={(open) => {
          // Stay open while the change is being saved
          if (!isSaving) setShowConfirmDialog(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            {dialogMode === 'incomplete' ? (
              <>
                <AlertDialogTitle>{t('incompleteDialog.title')}</AlertDialogTitle>
                <AlertDialogDescription>{t('incompleteDialog.description')}</AlertDialogDescription>
                <ul className="list-disc space-y-1 pl-5 text-sm text-eleva-neutral-900">
                  {incompleteSteps.map((step) => (
                    <li key={step}>{stepName(step)}</li>
                  ))}
                </ul>
              </>
            ) : dialogMode === 'publish' ? (
              <>
                <AlertDialogTitle>{t('publishDialog.title')}</AlertDialogTitle>
                <AlertDialogDescription>{t('publishDialog.description')}</AlertDialogDescription>

                {/* Legal agreement */}
                <Callout tone="warning" title={t('publishDialog.agreementRequired')}>
                  <div className="mt-2 flex items-start gap-2">
                    <Checkbox
                      id="agree-practitioner-terms"
                      checked={agreedToTerms}
                      onCheckedChange={(checked) => setAgreedToTerms(checked === true)}
                      className="mt-0.5"
                    />
                    <Label
                      htmlFor="agree-practitioner-terms"
                      className="cursor-pointer text-sm font-normal leading-relaxed text-eleva-neutral-900"
                    >
                      {t('publishDialog.agreementText')}{' '}
                      <Link
                        href="/legal/expert-agreement"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-eleva-primary underline underline-offset-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {t('publishDialog.expertAgreement')}
                      </Link>
                      , {t('publishDialog.agreementIncludes')}
                    </Label>
                  </div>
                </Callout>

                <p className="text-xs text-eleva-neutral-900/60">{t('publishDialog.disclaimer')}</p>
              </>
            ) : (
              <>
                <AlertDialogTitle>{t('unpublishDialog.title')}</AlertDialogTitle>
                <AlertDialogDescription>{t('unpublishDialog.description')}</AlertDialogDescription>
              </>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>{tCommon('cancel')}</AlertDialogCancel>
            {dialogMode === 'incomplete' ? null : dialogMode === 'publish' ? (
              <Button onClick={handleToggle} loading={isSaving} disabled={!agreedToTerms}>
                {isSaving ? t('buttons.publishing') : t('buttons.publish')}
              </Button>
            ) : (
              <Button onClick={handleToggle} loading={isSaving}>
                {isSaving ? t('buttons.unpublishing') : t('buttons.unpublish')}
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
