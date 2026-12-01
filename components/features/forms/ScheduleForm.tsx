'use client';

import { DAYS_OF_WEEK_IN_ORDER } from '@/app/data/constants';
import { BlockedDates } from '@/components/shared/blocked-dates/BlockedDates';
import {
  FloatingSaveButton,
  Panel,
  SettingsSection,
  SettingsStack,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { TimezoneSelect } from '@/components/ui/timezone-select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { getIntlLocale } from '@/lib/i18n/utils';
import { timeToInt } from '@/lib/utils';
import { scheduleFormSchema } from '@/schema/schedule';
import {
  addBlockedDates,
  removeBlockedDate,
  updateBlockedDate,
} from '@/server/actions/blocked-dates';
import { saveSchedule } from '@/server/actions/schedule';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

type DayOfWeek = (typeof DAYS_OF_WEEK_IN_ORDER)[number];

// Stored values in 15-minute steps ("09:00"); labels are formatted per locale.
const TIME_VALUES = Array.from({ length: 24 * 4 }, (_, index) => {
  const hour = Math.floor(index / 4);
  const minute = (index % 4) * 15;
  return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
});

// 2024-01-01 was a Monday, matching DAYS_OF_WEEK_IN_ORDER.
const WEEK_START_UTC = Date.UTC(2024, 0, 1);

// schema/schedule.ts has English messages; show them in the app's language.
const SCHEDULE_ERROR_KEYS: Record<
  string,
  'overlap' | 'endBeforeStart' | 'timeFormat' | 'required'
> = {
  'Availability overlaps with another': 'overlap',
  'End time must be after start time': 'endBeforeStart',
  'Time must be in the format HH:MM': 'timeFormat',
  Required: 'required',
};

type Availability = {
  startTime: string;
  endTime: string;
  dayOfWeek: DayOfWeek;
};

interface BlockedDate {
  id: number;
  date: Date;
  reason?: string;
  timezone: string;
}

const NEW_SLOT = { startTime: '09:00', endTime: '17:00' } as const;

export function ScheduleForm({
  schedule,
  blockedDates: initialBlockedDates = [],
}: {
  schedule?: {
    timezone: string;
    availabilities: Availability[];
  };
  blockedDates?: BlockedDate[];
}) {
  const t = useTranslations('app.schedule');
  const locale = useLocale();
  const [blockedDates, setBlockedDates] = useState<BlockedDate[]>(initialBlockedDates);

  const form = useForm<z.infer<typeof scheduleFormSchema>>({
    resolver: zodResolver(scheduleFormSchema),
    defaultValues: {
      timezone: schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      availabilities: schedule?.availabilities.toSorted((a, b) => {
        return timeToInt(a.startTime) - timeToInt(b.startTime);
      }),
    },
  });

  const {
    append: addAvailability,
    remove: removeAvailability,
    fields: availabilityFields,
  } = useFieldArray({ name: 'availabilities', control: form.control });

  const groupedAvailabilityFields = Object.groupBy(
    availabilityFields.map((field, index) => ({ ...field, index })),
    (availability) => availability.dayOfWeek,
  );

  const { dayLabels, timeOptions } = useMemo(() => {
    const intlLocale = getIntlLocale(locale);
    const weekday = new Intl.DateTimeFormat(intlLocale, { weekday: 'long', timeZone: 'UTC' });
    const time = new Intl.DateTimeFormat(intlLocale, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    });
    const DAY_MS = 24 * 60 * 60 * 1000;

    return {
      dayLabels: Object.fromEntries(
        DAYS_OF_WEEK_IN_ORDER.map((day, index) => [
          day,
          weekday.format(WEEK_START_UTC + index * DAY_MS),
        ]),
      ) as Record<DayOfWeek, string>,
      timeOptions: TIME_VALUES.map((value) => {
        const [hour, minute] = value.split(':').map(Number);
        return { value, label: time.format(Date.UTC(1970, 0, 1, hour, minute)) };
      }),
    };
  }, [locale]);

  const translateError = (message?: string) => {
    if (!message) return null;
    const key = SCHEDULE_ERROR_KEYS[message];
    return key ? t(`availability.errors.${key}`) : message;
  };

  const handleAddBlockedDates = useCallback(
    async (dates: { date: Date; reason?: string }[]) => {
      try {
        const timezone = form.getValues('timezone');
        const added = await addBlockedDates(
          dates.map((date) => ({
            date: date.date,
            reason: date.reason,
            timezone,
          })),
        );
        setBlockedDates((prev) => [...prev, ...added]);
        toast.success(t('blockedDates.toast.added'));
      } catch (error) {
        console.error('Error adding blocked dates:', error);
        toast.error(t('blockedDates.toast.addError'));
      }
    },
    [form, t],
  );

  const handleRemoveBlockedDate = useCallback(
    async (id: number) => {
      try {
        await removeBlockedDate(id);
        setBlockedDates((prev) => prev.filter((blocked) => blocked.id !== id));
        toast.success(t('blockedDates.toast.removed'));
      } catch (error) {
        console.error('Error removing blocked date:', error);
        toast.error(t('blockedDates.toast.removeError'));
      }
    },
    [t],
  );

  const handleEditBlockedDate = useCallback(
    async (id: number, updates: { date: Date; reason?: string }) => {
      const timezone = form.getValues('timezone');
      const originalDate = blockedDates.find((d) => d.id === id);
      if (!originalDate) return;

      // Optimistic update, rolled back if the server rejects it.
      setBlockedDates((prev) =>
        prev.map((d) => (d.id === id ? { ...d, ...updates, timezone } : d)),
      );

      try {
        const updatedDate = await updateBlockedDate(id, { ...updates, timezone });
        setBlockedDates((prev) => prev.map((d) => (d.id === id ? updatedDate : d)));
        toast.success(t('blockedDates.toast.updated'));
      } catch (error) {
        console.error('Error updating blocked date:', error);
        setBlockedDates((prev) => prev.map((d) => (d.id === id ? originalDate : d)));
        toast.error(t('blockedDates.toast.updateError'));
      }
    },
    [form, blockedDates, t],
  );

  async function onSubmit(values: z.infer<typeof scheduleFormSchema>) {
    try {
      const data = await saveSchedule(values);
      if (data?.error) {
        toast.error(t('availability.saveError'));
        return;
      }
      toast.success(t('availability.saved'));
      // Mark form as pristine with current values
      form.reset(values);
    } catch (error) {
      console.error('Error saving schedule:', error);
      toast.error(t('availability.saveError'));
    }
  }

  const renderTimeSelect = (
    name: `availabilities.${number}.startTime` | `availabilities.${number}.endTime`,
    placeholder: string,
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormControl>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger
                aria-label={placeholder}
                className="w-32 rounded border-eleva-neutral-200 font-mono text-sm"
              >
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
              <SelectContent>
                {timeOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="font-mono text-sm">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormControl>
          <FormMessage className="text-xs text-eleva-danger" />
        </FormItem>
      )}
    />
  );

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingsStack>
          <SettingsSection
            id="weekly-hours"
            title={t('availability.weeklyHours.title')}
            description={t('availability.weeklyHours.description')}
          >
            <Panel variant="list">
              {DAYS_OF_WEEK_IN_ORDER.map((dayOfWeek) => {
                const dayFields = groupedAvailabilityFields[dayOfWeek] ?? [];
                const hasAvailability = dayFields.length > 0;
                const dayLabel = dayLabels[dayOfWeek];
                return (
                  <div key={dayOfWeek} className="flex items-start gap-4 px-4 py-4">
                    <div className="w-40">
                      <div className="flex items-center gap-3">
                        <Switch
                          aria-label={dayLabel}
                          checked={hasAvailability}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              addAvailability({ dayOfWeek, ...NEW_SLOT });
                            } else {
                              removeAvailability(dayFields.map((field) => field.index));
                            }
                          }}
                        />
                        <span className="text-sm font-medium capitalize text-eleva-neutral-900">
                          {dayLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex-1">
                      {hasAvailability ? (
                        <div className="space-y-3">
                          {dayFields.map((field, labelIndex) => {
                            const rowError = translateError(
                              form.formState.errors.availabilities?.[field.index]?.message,
                            );
                            return (
                              <div key={field.id} className="space-y-1">
                                <div className="group flex items-center gap-3">
                                  {renderTimeSelect(
                                    `availabilities.${field.index}.startTime`,
                                    t('availability.startTime'),
                                  )}
                                  <span className="text-xs text-eleva-neutral-900/60">
                                    {t('availability.to')}
                                  </span>
                                  {renderTimeSelect(
                                    `availabilities.${field.index}.endTime`,
                                    t('availability.endTime'),
                                  )}
                                  <div className="flex items-center gap-2">
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label={t('availability.removeSlot')}
                                            className="rounded-full text-eleva-neutral-900/60 opacity-0 transition-opacity hover:bg-eleva-danger/10 hover:text-eleva-danger focus-visible:opacity-100 group-hover:opacity-100"
                                            onClick={() => removeAvailability(field.index)}
                                          >
                                            <Trash2 />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                          <p>{t('availability.removeSlot')}</p>
                                        </TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                    {labelIndex === dayFields.length - 1 && (
                                      <TooltipProvider>
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              size="icon"
                                              aria-label={t('availability.addSlot')}
                                              className="rounded-full text-eleva-neutral-900/60 opacity-0 transition-opacity hover:bg-eleva-primary/10 hover:text-eleva-primary focus-visible:opacity-100 group-hover:opacity-100"
                                              onClick={() =>
                                                addAvailability({ dayOfWeek, ...NEW_SLOT })
                                              }
                                            >
                                              <Plus />
                                            </Button>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            <p>{t('availability.addSlot')}</p>
                                          </TooltipContent>
                                        </Tooltip>
                                      </TooltipProvider>
                                    )}
                                  </div>
                                </div>
                                {rowError ? (
                                  <p role="alert" className="text-xs font-medium text-eleva-danger">
                                    {rowError}
                                  </p>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-sm text-eleva-neutral-900/60">
                          {t('availability.unavailable')}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </Panel>
          </SettingsSection>

          <SettingsSection
            id="timezone"
            title={t('availability.timezone.title')}
            description={t('availability.timezone.description')}
          >
            <TimezoneSelect control={form.control} name="timezone" />
          </SettingsSection>

          <SettingsSection
            id="blocked-dates"
            title={t('availability.blockedDates.title')}
            description={t('availability.blockedDates.description')}
          >
            <BlockedDates
              blockedDates={blockedDates}
              onAddBlockedDates={handleAddBlockedDates}
              onRemoveBlockedDate={handleRemoveBlockedDate}
              onEditBlockedDate={handleEditBlockedDate}
            />
          </SettingsSection>
        </SettingsStack>

        <FloatingSaveButton visible={form.formState.isDirty} saving={form.formState.isSubmitting} />
      </form>
    </Form>
  );
}
