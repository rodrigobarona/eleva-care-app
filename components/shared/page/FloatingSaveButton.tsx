'use client';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

type FloatingSaveButtonProps = {
  /** Show the button: the form has unsaved changes (or is saving them). */
  visible: boolean;
  saving: boolean;
  label?: string;
  savingLabel?: string;
  /** Submit a form by id when the button is rendered outside it. */
  form?: string;
  /** Use instead of submitting a form. */
  onClick?: () => void;
  /** Ask before closing the tab while there are unsaved changes. Default true. */
  warnOnLeave?: boolean;
};

/**
 * The expert app's one save pattern (Schedule page): a round button pinned to
 * the bottom right that appears only while there are unsaved changes.
 */
export function FloatingSaveButton({
  visible,
  saving,
  label,
  savingLabel,
  form,
  onClick,
  warnOnLeave = true,
}: FloatingSaveButtonProps) {
  const t = useTranslations('app.common');
  const shown = visible || saving;

  useEffect(() => {
    if (!warnOnLeave || !visible || saving) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [warnOnLeave, visible, saving]);

  if (!shown) return null;

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 fixed bottom-6 right-6 z-20 duration-200">
      <Button
        type={onClick ? 'button' : 'submit'}
        form={form}
        onClick={onClick}
        loading={saving}
        className={cn(
          'h-10 rounded-full bg-eleva-primary px-6 font-medium text-white shadow-lg',
          'hover:bg-eleva-primary/90 focus-visible:ring-2 focus-visible:ring-eleva-primary/50 focus-visible:ring-offset-2',
        )}
      >
        {saving ? (savingLabel ?? t('saving')) : (label ?? t('saveChanges'))}
      </Button>
    </div>
  );
}
