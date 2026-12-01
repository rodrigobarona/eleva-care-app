'use client';

/**
 * SchedulingSettingsForm Component
 *
 * The Limits tab: buffer times, minimum notice, time slot interval, booking
 * window, and whether clients may ask for a time (booking requests). The page loads the current settings on the server and passes them in.
 */
import * as z from 'zod';
import { FloatingSaveButton, SettingsSection, SettingsStack } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { BOOKING_REQUEST_MODES } from '@/lib/booking-requests';
import type { DEFAULT_SCHEDULING_SETTINGS } from '@/lib/constants/scheduling';
import { cn } from '@/lib/utils';
import { zodResolver } from '@hookform/resolvers/zod';
import { Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { type Control, useForm } from 'react-hook-form';
import { toast } from 'sonner';

type FormValues = typeof DEFAULT_SCHEDULING_SETTINGS;
/** The numeric fields (selects); `bookingRequests` has its own choice list. */
type FieldName = Exclude<keyof FormValues, 'bookingRequests'>;

type Unit = 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'years';
type Option = { value: number; unit: Unit; count: number } | { value: 0; none: true };

const BUFFER_TIME_OPTIONS: Option[] = [
  { value: 0, none: true },
  { value: 5, unit: 'minutes', count: 5 },
  { value: 10, unit: 'minutes', count: 10 },
  { value: 15, unit: 'minutes', count: 15 },
  { value: 20, unit: 'minutes', count: 20 },
  { value: 30, unit: 'minutes', count: 30 },
  { value: 45, unit: 'minutes', count: 45 },
  { value: 60, unit: 'hours', count: 1 },
  { value: 90, unit: 'hours', count: 1.5 },
  { value: 120, unit: 'hours', count: 2 },
];

const MINIMUM_NOTICE_OPTIONS: Option[] = [
  { value: 60, unit: 'hours', count: 1 },
  { value: 180, unit: 'hours', count: 3 },
  { value: 360, unit: 'hours', count: 6 },
  { value: 720, unit: 'hours', count: 12 },
  { value: 1440, unit: 'hours', count: 24 }, // default
  { value: 2880, unit: 'days', count: 2 },
  { value: 4320, unit: 'days', count: 3 },
  { value: 7200, unit: 'days', count: 5 },
  { value: 10080, unit: 'weeks', count: 1 },
  { value: 20160, unit: 'weeks', count: 2 },
];

const TIME_SLOT_INTERVALS: Option[] = [
  { value: 5, unit: 'minutes', count: 5 },
  { value: 10, unit: 'minutes', count: 10 },
  { value: 15, unit: 'minutes', count: 15 },
  { value: 20, unit: 'minutes', count: 20 },
  { value: 30, unit: 'minutes', count: 30 },
  { value: 60, unit: 'hours', count: 1 },
  { value: 120, unit: 'hours', count: 2 },
];

const BOOKING_WINDOW_OPTIONS: Option[] = [
  { value: 7, unit: 'weeks', count: 1 },
  { value: 14, unit: 'weeks', count: 2 },
  { value: 30, unit: 'months', count: 1 },
  { value: 60, unit: 'months', count: 2 },
  { value: 90, unit: 'months', count: 3 },
  { value: 180, unit: 'months', count: 6 },
  { value: 365, unit: 'years', count: 1 },
];

/** Same rules as before (and as the API route); every field is a select, so one message. */
function createFormSchema(message: string) {
  const buffer = z.coerce.number().min(0, message).max(120, message);
  return z.object({
    beforeEventBuffer: buffer,
    afterEventBuffer: buffer,
    minimumNotice: z.coerce
      .number()
      .refine((val) => MINIMUM_NOTICE_OPTIONS.some((option) => option.value === val), message),
    timeSlotInterval: z.coerce
      .number()
      .refine((val) => val % 5 === 0 && val >= 5 && val <= 120, message),
    bookingWindowDays: z.coerce.number().min(7, message).max(365, message),
    bookingRequests: z.enum(BOOKING_REQUEST_MODES),
  });
}

export function SchedulingSettingsForm({ settings }: { settings: FormValues }) {
  const t = useTranslations('app.schedule.limits');

  const schema = useMemo(() => createFormSchema(t('invalidOption')), [t]);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: settings,
  });

  const optionLabel = (option: Option) =>
    'none' in option ? t('noBuffer') : t(`units.${option.unit}`, { count: option.count });

  const onSubmit = async (values: FormValues) => {
    try {
      const response = await fetch('/api/scheduling-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });

      if (!response.ok) {
        throw new Error(`Failed to update scheduling settings (${response.status})`);
      }

      toast.success(t('saved'));
      // Mark form as pristine with current values
      form.reset(values);
    } catch (error) {
      console.error('Error updating scheduling settings:', error);
      toast.error(t('saveError'));
    }
  };

  const field = (name: FieldName, options: Option[], className?: string) => (
    <SettingField
      control={form.control}
      name={name}
      options={options}
      optionLabel={optionLabel}
      label={t(`fields.${name}.label`)}
      tooltip={t(`fields.${name}.tooltip`)}
      description={t(`fields.${name}.description`)}
      placeholder={t(`fields.${name}.placeholder`)}
      className={className}
    />
  );

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingsStack>
          <SettingsSection
            id="buffer-times"
            title={t('bufferTimes.title')}
            description={t('bufferTimes.description')}
          >
            {field('beforeEventBuffer', BUFFER_TIME_OPTIONS)}
            {field('afterEventBuffer', BUFFER_TIME_OPTIONS, 'pt-6')}
          </SettingsSection>

          <SettingsSection
            id="booking-rules"
            title={t('bookingRules.title')}
            description={t('bookingRules.description')}
          >
            {field('minimumNotice', MINIMUM_NOTICE_OPTIONS)}
            {field('timeSlotInterval', TIME_SLOT_INTERVALS, 'pt-6')}
          </SettingsSection>

          <SettingsSection
            id="booking-window"
            title={t('bookingWindow.title')}
            description={t('bookingWindow.description')}
          >
            {field('bookingWindowDays', BOOKING_WINDOW_OPTIONS)}
          </SettingsSection>

          <SettingsSection
            id="booking-requests"
            title={t('bookingRequests.title')}
            description={t('bookingRequests.description')}
          >
            <FormField
              control={form.control}
              name="bookingRequests"
              render={({ field: modeField }) => (
                <FormItem>
                  <fieldset className="space-y-2">
                    <legend className="sr-only">{t('bookingRequests.title')}</legend>
                    {BOOKING_REQUEST_MODES.map((mode) => (
                      <label
                        key={mode}
                        className={cn(
                          'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                          modeField.value === mode
                            ? 'border-eleva-primary bg-eleva-primary/5'
                            : 'border-eleva-neutral-200 hover:border-eleva-primary/40',
                        )}
                      >
                        <input
                          type="radio"
                          name={modeField.name}
                          value={mode}
                          checked={modeField.value === mode}
                          onChange={() => modeField.onChange(mode)}
                          className="mt-1 accent-eleva-primary"
                        />
                        <span>
                          <span className="block text-sm font-medium text-eleva-neutral-900">
                            {t(`bookingRequests.modes.${mode}.label`)}
                          </span>
                          <span className="block text-xs text-eleva-neutral-900/60">
                            {t(`bookingRequests.modes.${mode}.description`)}
                          </span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                </FormItem>
              )}
            />
          </SettingsSection>
        </SettingsStack>

        <FloatingSaveButton visible={form.formState.isDirty} saving={form.formState.isSubmitting} />
      </form>
    </Form>
  );
}

type SettingFieldProps = {
  control: Control<FormValues>;
  name: FieldName;
  options: Option[];
  optionLabel: (option: Option) => string;
  label: string;
  tooltip: string;
  description: string;
  placeholder: string;
  className?: string;
};

/** One labelled select with an info tooltip (all Limits fields look the same). */
function SettingField({
  control,
  name,
  options,
  optionLabel,
  label,
  tooltip,
  description,
  placeholder,
  className,
}: SettingFieldProps) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={cn('space-y-2', className)}>
          <div className="flex items-center gap-2">
            <div className="text-sm font-medium text-eleva-neutral-900">{label}</div>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={tooltip}
                  >
                    <Info className="text-eleva-neutral-900/60" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="bg-eleva-primary px-3 py-1.5 text-xs text-white">
                  {tooltip}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <FormControl>
            <Select
              onValueChange={(value) => field.onChange(Number.parseInt(value, 10))}
              value={field.value.toString()}
            >
              <SelectTrigger className="w-[240px] border-eleva-neutral-200" aria-label={label}>
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem
                    key={option.value}
                    value={option.value.toString()}
                    className="cursor-pointer"
                  >
                    <span className="font-mono text-sm">{optionLabel(option)}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormControl>
          <FormDescription className="text-xs text-eleva-neutral-900/60">
            {description}
          </FormDescription>
          <FormMessage className="text-xs text-eleva-danger" />
        </FormItem>
      )}
    />
  );
}
