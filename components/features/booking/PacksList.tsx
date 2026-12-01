'use client';

import { EmptyState, Panel, PanelRow, StatusBadge } from '@/components/shared/page';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/lib/utils/formatters';
import { deletePack, updatePackActiveState } from '@/server/actions/packs';
import { Package, PackagePlus, Pencil, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { type ReactNode, useState, useTransition } from 'react';
import { toast } from 'sonner';

type Pack = {
  id: string;
  name: string;
  description: string | null;
  sessionsCount: number;
  price: number;
  isActive: boolean;
  expirationDays: number | null;
  event: {
    name: string;
    slug: string;
  };
};

interface PacksListProps {
  initialPacks: Pack[];
}

export function PacksList({ initialPacks }: PacksListProps) {
  const t = useTranslations('app.packs');
  const [packs, setPacks] = useState(initialPacks);
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(() => new Set());

  const setActive = (packId: string, isActive: boolean) =>
    setPacks((prev) => prev.map((p) => (p.id === packId ? { ...p, isActive } : p)));

  const setToggling = (packId: string, toggling: boolean) =>
    setTogglingIds((prev) => {
      const next = new Set(prev);
      if (toggling) next.add(packId);
      else next.delete(packId);
      return next;
    });

  const handleToggleActive = async (packId: string, nextActive: boolean) => {
    // Optimistic: flip the switch now, roll back if the server says no.
    setActive(packId, nextActive);
    setToggling(packId, true);
    try {
      const result = await updatePackActiveState(packId, nextActive);
      if (result?.error) {
        setActive(packId, !nextActive);
        toast.error(t('list.updateFailed'));
      } else {
        toast.success(nextActive ? t('list.activated') : t('list.deactivated'));
      }
    } catch {
      setActive(packId, !nextActive);
      toast.error(t('list.updateFailed'));
    } finally {
      setToggling(packId, false);
    }
  };

  if (packs.length === 0) {
    return (
      <EmptyState
        icon={Package}
        title={t('list.emptyTitle')}
        description={t('list.emptyDescription')}
        action={
          <Button asChild>
            <Link href="/booking/packs/new">
              <PackagePlus aria-hidden />
              {t('newPack')}
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <TooltipProvider>
      <Panel variant="list">
        {packs.map((pack) => (
          <PackRow
            key={pack.id}
            pack={pack}
            toggling={togglingIds.has(pack.id)}
            onToggleActive={handleToggleActive}
            onDeleted={(deactivated) =>
              setPacks((prev) =>
                deactivated
                  ? prev.map((p) => (p.id === pack.id ? { ...p, isActive: false } : p))
                  : prev.filter((p) => p.id !== pack.id),
              )
            }
          />
        ))}
      </Panel>
    </TooltipProvider>
  );
}

function PackRow({
  pack,
  toggling,
  onToggleActive,
  onDeleted,
}: {
  pack: Pack;
  toggling: boolean;
  onToggleActive: (packId: string, nextActive: boolean) => Promise<void>;
  onDeleted: (deactivated: boolean) => void;
}) {
  const t = useTranslations('app.packs');
  const locale = useLocale();
  const editHref = `/booking/packs/${pack.id}/edit`;

  const details = [
    t('list.sessions', { count: pack.sessionsCount }),
    formatCurrency(pack.price, 'EUR', getIntlLocale(locale)),
    pack.expirationDays ? t('list.validity', { days: pack.expirationDays }) : null,
  ].filter(Boolean);

  return (
    <PanelRow className="py-4">
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-full',
          pack.isActive
            ? 'bg-eleva-primary/10 text-eleva-primary'
            : 'bg-eleva-neutral-900/5 text-eleva-neutral-900/50',
        )}
      >
        <Package className="size-4" aria-hidden />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={editHref}
            className={cn(
              'truncate text-sm font-medium hover:underline',
              pack.isActive ? 'text-eleva-neutral-900' : 'text-eleva-neutral-900/60',
            )}
          >
            {pack.name}
          </Link>
          {!pack.isActive ? <StatusBadge tone="neutral">{t('list.inactive')}</StatusBadge> : null}
        </div>
        <p className="mt-0.5 truncate text-sm text-eleva-neutral-900/60">{pack.event.name}</p>
        <p className="mt-1 text-xs text-eleva-neutral-900/60">{details.join(' · ')}</p>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <Switch
          checked={pack.isActive}
          disabled={toggling}
          onCheckedChange={(checked) => onToggleActive(pack.id, checked)}
          aria-label={t('list.activeLabel', { name: pack.name })}
        />

        <div className="flex items-center gap-1 border-l border-eleva-neutral-200 pl-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                size="icon"
                variant="ghost"
                aria-label={t('list.editLabel', { name: pack.name })}
              >
                <Link href={editHref}>
                  <Pencil aria-hidden />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('list.editTooltip')}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <DeletePackDialog
              packId={pack.id}
              packName={pack.name}
              onDeleted={onDeleted}
              trigger={
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-eleva-danger hover:bg-eleva-danger/10 hover:text-eleva-danger"
                    aria-label={t('list.deleteLabel', { name: pack.name })}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </TooltipTrigger>
              }
            />
            <TooltipContent>{t('list.deleteTooltip')}</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </PanelRow>
  );
}

/**
 * Confirm-and-delete dialog for a pack, shared by the list and the edit form.
 * Stays open (Cancel disabled) while the server deletes the pack.
 */
export function DeletePackDialog({
  packId,
  packName,
  trigger,
  onDeleted,
}: {
  packId: string;
  packName: string;
  /** The button that opens the dialog. */
  trigger: ReactNode;
  /**
   * Called after the pack was deleted (the dialog has closed). `deactivated`:
   * it had purchases, so it was turned off instead of removed.
   */
  onDeleted?: (deactivated: boolean) => void;
}) {
  const t = useTranslations('app.packs');
  const tCommon = useTranslations('app.common');
  const [open, setOpen] = useState(false);
  const [isDeleting, startDelete] = useTransition();

  const confirmDelete = () => {
    startDelete(async () => {
      try {
        const result = await deletePack(packId);
        if (result?.error) {
          toast.error(result.message || t('delete.failed'));
          return;
        }
        const deactivated = Boolean(result?.deactivated);
        toast.success(deactivated ? t('delete.deactivated') : t('delete.deleted'));
        setOpen(false);
        onDeleted?.(deactivated);
      } catch (error) {
        console.error('Delete pack error:', error);
        toast.error(t('delete.failed'));
      }
    });
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => !isDeleting && setOpen(next)}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('delete.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('delete.description', { name: packName })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>{tCommon('cancel')}</AlertDialogCancel>
          <Button variant="destructive" loading={isDeleting} onClick={confirmDelete}>
            {isDeleting ? tCommon('deleting') : t('delete.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
