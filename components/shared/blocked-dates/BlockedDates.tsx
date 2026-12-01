'use client';

import { EmptyState, Panel } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';
import { type Locale as DateFnsLocale, enUS, es, pt, ptBR } from 'date-fns/locale';
import { CalendarIcon, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

// Month and weekday names in the date picker.
const CALENDAR_LOCALES: Record<string, DateFnsLocale> = { en: enUS, es, pt, 'pt-BR': ptBR };

interface BlockedDate {
  id: number;
  date: Date;
  reason?: string;
  timezone: string;
}

interface BlockedDatesProps {
  blockedDates: BlockedDate[];
  onAddBlockedDates: (dates: { date: Date; reason?: string }[]) => Promise<void>;
  onRemoveBlockedDate: (id: number) => Promise<void>;
  onEditBlockedDate?: (id: number, updates: { date: Date; reason?: string }) => Promise<void>;
}

export function BlockedDates({
  blockedDates,
  onAddBlockedDates,
  onRemoveBlockedDate,
  onEditBlockedDate,
}: BlockedDatesProps) {
  const t = useTranslations('app.schedule.blockedDates');
  const tCommon = useTranslations('app.common');
  const locale = useLocale();
  const intlLocale = getIntlLocale(locale);

  const [isOpen, setIsOpen] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date>();
  const [note, setNote] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [deletingIds, setDeletingIds] = useState<number[]>([]);
  const [editingDate, setEditingDate] = useState<BlockedDate | null>(null);

  const sortedBlockedDates = useMemo(
    () => blockedDates.toSorted((a, b) => a.date.getTime() - b.date.getTime()),
    [blockedDates],
  );

  // Each blocked date is midnight in its own timezone, so format it there.
  const formatBlockedDate = (blocked: BlockedDate) =>
    new Intl.DateTimeFormat(intlLocale, {
      dateStyle: 'medium',
      timeZone: blocked.timezone,
    }).format(blocked.date);

  const handleDateSelect = (date: Date | undefined) => {
    setSelectedDate(date);
    setIsCalendarOpen(false);
  };

  const handleSave = async () => {
    if (!selectedDate) return;

    try {
      setIsAdding(true);
      if (editingDate && onEditBlockedDate) {
        await onEditBlockedDate(editingDate.id, {
          date: selectedDate,
          reason: note,
        });
      } else {
        await onAddBlockedDates([{ date: selectedDate, reason: note }]);
      }
      handleCloseDialog();
    } finally {
      setIsAdding(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      setDeletingIds((prev) => [...prev, id]);
      await onRemoveBlockedDate(id);
    } finally {
      setDeletingIds((prev) => prev.filter((deleteId) => deleteId !== id));
    }
  };

  const handleAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setEditingDate(null);
    setSelectedDate(undefined);
    setNote('');
    setIsOpen(true);
  };

  const handleEdit = (blocked: BlockedDate, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setEditingDate(blocked);
    setSelectedDate(blocked.date);
    setNote(blocked.reason || '');
    setIsOpen(true);
  };

  const handleCloseDialog = () => {
    setIsOpen(false);
    setEditingDate(null);
    setSelectedDate(undefined);
    setNote('');
  };

  const handleDialogChange = (open: boolean) => {
    if (!open) {
      handleCloseDialog();
    } else {
      setIsOpen(true);
    }
  };

  const saveLabel = editingDate
    ? isAdding
      ? t('dialog.updating')
      : t('dialog.update')
    : isAdding
      ? t('dialog.adding')
      : t('dialog.add');

  return (
    <div className="flex flex-col gap-4">
      <Panel variant="list">
        {sortedBlockedDates.length > 0 ? (
          sortedBlockedDates.map((blocked) => {
            const isDeleting = deletingIds.includes(blocked.id);
            return (
              <div
                key={blocked.id}
                className="group flex items-center justify-between px-4 py-3 hover:bg-eleva-neutral-50"
              >
                <div className="flex items-center gap-4">
                  <span className="font-mono text-sm font-medium text-eleva-neutral-900">
                    {formatBlockedDate(blocked)}
                  </span>
                  {blocked.reason && (
                    <span className="text-sm text-eleva-neutral-900/70">{blocked.reason}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t('edit')}
                          onClick={(e) => handleEdit(blocked, e)}
                          className="rounded-full text-eleva-neutral-900/60 opacity-0 transition-opacity hover:bg-eleva-primary/10 hover:text-eleva-primary focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <Pencil />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>{t('edit')}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t('delete')}
                          onClick={() => handleDelete(blocked.id)}
                          loading={isDeleting}
                          className={cn(
                            'rounded-full opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100',
                            'text-eleva-neutral-900/60 hover:bg-eleva-danger/10 hover:text-eleva-danger',
                          )}
                        >
                          {isDeleting ? null : <Trash2 />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>{t('delete')}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
              </div>
            );
          })
        ) : (
          <EmptyState variant="inline" title={t('empty')} />
        )}
      </Panel>

      <Dialog open={isOpen} onOpenChange={handleDialogChange}>
        <Button
          type="button"
          variant="outline"
          onClick={(e) => handleAdd(e)}
          className="w-fit rounded-md border-eleva-primary-light text-eleva-primary transition-colors hover:bg-eleva-primary-light hover:text-white"
        >
          <Plus />
          {t('add')}
        </Button>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{editingDate ? t('dialog.editTitle') : t('dialog.addTitle')}</DialogTitle>
            <DialogDescription>
              {editingDate ? t('dialog.editDescription') : t('dialog.addDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label
                htmlFor="blocked-date-picker"
                className="text-sm font-medium text-eleva-neutral-900"
              >
                {t('dialog.date')}
              </Label>
              <Popover open={isCalendarOpen} onOpenChange={setIsCalendarOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="blocked-date-picker"
                    type="button"
                    variant="outline"
                    className={cn(
                      'h-10 w-full justify-start rounded border-eleva-neutral-200 text-left font-normal',
                      !selectedDate && 'text-muted-foreground',
                    )}
                  >
                    <CalendarIcon />
                    {selectedDate ? (
                      <span className="font-mono text-sm">
                        {new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium' }).format(
                          selectedDate,
                        )}
                      </span>
                    ) : (
                      <span>{t('dialog.pickDate')}</span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={selectedDate}
                    onSelect={handleDateSelect}
                    locale={CALENDAR_LOCALES[locale] ?? enUS}
                    classNames={{
                      months: 'sm:space-x-0',
                      month_caption: 'flex justify-between items-center pt-1 pb-2 relative',
                      caption_label: 'text-sm font-medium pl-2',
                      nav: 'space-x-1 flex items-center absolute right-4 z-10',
                      button_previous:
                        'h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100 rounded border border-eleva-neutral-200',
                      button_next:
                        'h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100 rounded border border-eleva-neutral-200',
                    }}
                    disabled={(date) =>
                      blockedDates.some((blocked) => {
                        if (editingDate && editingDate.id === blocked.id) return false;
                        const calendarDateInTz = toZonedTime(date, blocked.timezone);
                        const blockedDateInTz = toZonedTime(blocked.date, blocked.timezone);

                        return (
                          formatInTimeZone(calendarDateInTz, blocked.timezone, 'yyyy-MM-dd') ===
                          formatInTimeZone(blockedDateInTz, blocked.timezone, 'yyyy-MM-dd')
                        );
                      })
                    }
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div className="grid gap-2">
              <Label
                htmlFor="blocked-date-note"
                className="text-sm font-medium text-eleva-neutral-900"
              >
                {t('dialog.note')}
              </Label>
              <Input
                id="blocked-date-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('dialog.notePlaceholder')}
                className="h-10 rounded border-eleva-neutral-200 focus:border-eleva-primary focus:ring-eleva-primary/20"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={handleCloseDialog}
              disabled={isAdding}
              className="rounded border-eleva-neutral-200 text-eleva-neutral-900 transition-colors hover:bg-eleva-neutral-100"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={!selectedDate}
              loading={isAdding}
              className={cn(
                'min-w-[100px] rounded-lg font-medium transition-all',
                'bg-eleva-primary text-white hover:bg-eleva-primary/90',
                'focus:ring-2 focus:ring-eleva-primary/50 focus:ring-offset-2',
                'disabled:cursor-not-allowed disabled:opacity-50',
              )}
            >
              {saveLabel}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
