'use client';

import {
  Callout,
  FloatingSaveButton,
  Panel,
  SettingsSection,
  SettingsStack,
} from '@/components/shared/page';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  type ContentLocale,
  type ContentTranslations,
  type EventTranslatableField,
} from '@/lib/i18n/content';
import { getIntlLocale } from '@/lib/i18n/utils';
import { slugify } from '@/lib/validations/slug';
import { eventFormSchema } from '@/schema/events';
import { createEvent, deleteEvent, updateEvent } from '@/server/actions/events';
import { useUser } from '@clerk/nextjs';
import { zodResolver } from '@hookform/resolvers/zod';
import { useLocale, useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import React, { useTransition } from 'react';
import { type FieldErrors, type Resolver, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

import { type TranslationField, TranslationTabs } from './TranslationTabs';

// Dynamic import of RichTextEditor with SSR disabled
const RichTextEditor = dynamic(() => import('@/components/shared/rich-text/RichTextEditor'), {
  ssr: false,
  loading: () => <Skeleton className="h-36 w-full" aria-hidden />,
});

type EventFormValues = z.infer<typeof eventFormSchema>;

const DURATION_OPTIONS = [10, 30, 45, 60];

const DESCRIPTION_FEATURES = {
  images: false,
  tables: false,
  colors: false,
  alignment: true,
  typography: true,
  links: true,
};

type Translate = ReturnType<typeof useTranslations<'app.events'>>;

/**
 * The shared schema keeps its English messages (it also runs on the server);
 * the form shows translated ones per field instead.
 */
function validationMessage(t: Translate, field: string, type: string | undefined): string {
  switch (field) {
    case 'name':
      return t('form.validation.nameRequired');
    case 'slug':
      return type === 'too_small'
        ? t('form.validation.slugRequired')
        : t('form.validation.slugInvalid');
    case 'durationInMinutes':
      return t('form.validation.durationInvalid');
    case 'price':
      return t('form.validation.priceInvalid');
    default:
      return t('form.validation.invalid');
  }
}

export function EventForm({
  event,
  meetingsCount = 0,
  translationLocales = [],
}: {
  event?: {
    id: string;
    name: string;
    slug: string;
    description?: string;
    durationInMinutes: number;
    isActive: boolean;
    price: number;
    stripeProductId?: string;
    stripePriceId?: string;
    translations?: ContentTranslations<EventTranslatableField> | null;
  };
  /** The expert's offered languages other than the one they write in. */
  translationLocales?: ContentLocale[];
  /** Bookings of this event: with any, "Delete" turns the event off instead. */
  meetingsCount?: number;
}) {
  const t = useTranslations('app.events');
  const tCommon = useTranslations('app.common');
  const locale = useLocale();
  const { user } = useUser();
  const router = useRouter();
  const [isDeletePending, startDeleteTransition] = useTransition();

  const resolver = React.useMemo<Resolver<EventFormValues>>(() => {
    const base: Resolver<EventFormValues> = zodResolver(eventFormSchema);
    return async (values, context, options) => {
      const result = await base(values, context, options);
      const errors = result.errors as FieldErrors<EventFormValues>;
      for (const key of Object.keys(errors) as (keyof EventFormValues)[]) {
        // TranslationTabs shows its own messages for these.
        if (key === 'translations') continue;
        const error = errors[key];
        if (error) errors[key] = { ...error, message: validationMessage(t, key, error.type) };
      }
      return result;
    };
  }, [t]);

  const form = useForm<EventFormValues>({
    resolver,
    defaultValues: event
      ? { ...event, translations: event.translations ?? {} }
      : {
          translations: {},
          isActive: true,
          durationInMinutes: 30,
          price: 0,
          currency: 'eur',
          name: '',
          slug: '',
        },
  });

  const [description, setDescription] = React.useState(event?.description || '');
  const { isDirty, isSubmitting } = form.formState;
  const [price, name] = useWatch({ control: form.control, name: ['price', 'name'] });
  const translationFields: TranslationField<EventTranslatableField>[] = [
    { name: 'name', label: t('form.name.label'), kind: 'input' },
    {
      name: 'description',
      label: t('form.descriptionField.label'),
      kind: 'richText',
      richText: { variant: 'simple', features: DESCRIPTION_FEATURES },
    },
  ];
  const syncingStripe = isSubmitting && price > 0;
  const hasBookings = meetingsCount > 0;

  const minutesFormat = React.useMemo(
    () =>
      new Intl.NumberFormat(getIntlLocale(locale), {
        style: 'unit',
        unit: 'minute',
        unitDisplay: 'long',
      }),
    [locale],
  );

  React.useEffect(() => {
    const subscription = form.watch((value, { name }) => {
      if (name === 'name') {
        form.setValue('slug', slugify(value.name as string), {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
    });
    return () => subscription.unsubscribe();
  }, [form]);

  const onSlugChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const currentValue = e.target.value
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+/, '')
      .replace(/-+$/, '');

    form.setValue('slug', currentValue, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const onSlugKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === ' ') {
      e.preventDefault();
      const input = e.target as HTMLInputElement;
      const newValue = `${input.value}-`;
      form.setValue('slug', newValue, {
        shouldValidate: true,
        shouldDirty: true,
      });
      setTimeout(() => {
        input.selectionStart = input.selectionEnd = newValue.length;
      }, 0);
    }
  };

  // One server action per save: it syncs the Stripe product and price and
  // saves the event, undoing the Stripe part if the event can't be saved.
  const handleSubmit = async (values: EventFormValues) => {
    try {
      const result =
        event == null ? await createEvent(values) : await updateEvent(event.id, values);

      if (result.error) {
        const message = t(`form.errors.${result.code}`);
        form.setError('root', { message });
        toast.error(message);
        return;
      }

      form.reset(values);
      toast.success(event == null ? t('form.created') : t('form.saved'));
      router.push('/booking/events');
    } catch (error) {
      console.error('Form submission error:', error);
      const message = t('form.errors.unexpected');
      form.setError('root', { message });
      toast.error(message);
    }
  };

  const handleDelete = () => {
    if (!event) return;
    startDeleteTransition(async () => {
      try {
        const data = await deleteEvent(event.id);
        if (!data || data.error) {
          toast.error(t('delete.failed'));
          return;
        }
        toast.success(data.deactivated ? t('delete.turnedOff') : t('delete.deleted'));
        router.push('/booking/events');
      } catch (error) {
        console.error('Delete event error:', error);
        toast.error(t('delete.failed'));
      }
    });
  };

  const durationOptions = Array.from(
    new Set([...DURATION_OPTIONS, form.getValues('durationInMinutes')]),
  ).sort((a, b) => a - b);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-8">
        {form.formState.errors.root?.message ? (
          <Callout tone="danger">{form.formState.errors.root.message}</Callout>
        ) : null}

        <SettingsStack>
          <SettingsSection
            id="details"
            title={t('form.details.title')}
            description={t('form.details.description')}
          >
            <Panel className="space-y-6">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.name.label')}</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormDescription>{t('form.name.description')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.descriptionField.label')}</FormLabel>
                    <FormControl>
                      <RichTextEditor
                        variant="simple"
                        value={description}
                        onChange={(value) => {
                          setDescription(value);
                          field.onChange(value);
                        }}
                        placeholder={t('form.descriptionField.placeholder')}
                        features={DESCRIPTION_FEATURES}
                      />
                    </FormControl>
                    <FormDescription>{t('form.descriptionField.description')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="translations"
                render={({ field }) => (
                  <FormItem>
                    <TranslationTabs
                      locales={translationLocales}
                      fields={translationFields}
                      value={field.value}
                      onChange={field.onChange}
                      original={{ name }}
                      errors={form.formState.errors.translations}
                      disabled={isSubmitting}
                    />
                  </FormItem>
                )}
              />
            </Panel>
          </SettingsSection>

          <SettingsSection
            id="booking-page"
            title={t('form.booking.title')}
            description={t('form.booking.description')}
          >
            <Panel className="space-y-6">
              <FormField
                control={form.control}
                name="slug"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.slug.label')}</FormLabel>
                    <div className="flex w-full items-center overflow-hidden rounded-md border border-eleva-neutral-200">
                      <div className="flex h-full max-w-[60%] items-center truncate bg-eleva-neutral-900/5 px-3 py-2 text-sm text-eleva-neutral-900/60">
                        eleva.care/{user?.username || 'username'}/
                      </div>
                      <div className="w-px self-stretch bg-eleva-neutral-200" />
                      <FormControl>
                        <Input
                          {...field}
                          onChange={onSlugChange}
                          onKeyDown={onSlugKeyDown}
                          className="min-w-0 flex-1 border-0 bg-background shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                          placeholder={t('form.slug.placeholder')}
                        />
                      </FormControl>
                    </div>
                    <FormDescription>{t('form.slug.description')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="isActive"
                render={({ field }) => (
                  <FormItem className="flex items-start justify-between gap-4 space-y-0">
                    <div className="space-y-1">
                      <FormLabel>{t('form.active.label')}</FormLabel>
                      <FormDescription>{t('form.active.description')}</FormDescription>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </Panel>
          </SettingsSection>

          <SettingsSection
            id="duration-price"
            title={t('form.durationPrice.title')}
            description={t('form.durationPrice.description')}
          >
            <Panel className="space-y-6">
              <FormField
                control={form.control}
                name="durationInMinutes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.duration.label')}</FormLabel>
                    <Select
                      onValueChange={(value) => field.onChange(Number(value))}
                      value={field.value?.toString()}
                    >
                      <FormControl>
                        <SelectTrigger className="sm:w-64">
                          <SelectValue placeholder={t('form.duration.placeholder')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {durationOptions.map((minutes) => (
                          <SelectItem key={minutes} value={minutes.toString()}>
                            {minutesFormat.format(minutes)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>{t('form.duration.description')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="price"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.price.label')}</FormLabel>
                    <div className="flex items-center gap-2">
                      <FormControl>
                        <Input
                          type="number"
                          min="0"
                          step="0.50"
                          {...field}
                          disabled={isSubmitting}
                          onChange={(e) => {
                            const value = Number.parseFloat(e.target.value || '0');
                            // Round to nearest 0.50
                            const roundedValue = Math.round(value * 2) / 2;
                            field.onChange(Math.round(roundedValue * 100));
                          }}
                          value={field.value ? field.value / 100 : 0}
                          className="w-32"
                        />
                      </FormControl>
                      <span className="text-sm text-eleva-neutral-900/60">EUR</span>
                      {syncingStripe ? (
                        <span className="text-sm text-eleva-neutral-900/60" aria-live="polite">
                          {t('form.syncingStripe')}
                        </span>
                      ) : null}
                    </div>
                    <FormDescription>
                      {event?.stripeProductId
                        ? t('form.price.stripeProduct', { id: event.stripeProductId.slice(0, 8) })
                        : t('form.price.description')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </Panel>
          </SettingsSection>

          {event ? (
            <SettingsSection
              id="delete-event"
              title={t('delete.title')}
              description={t('delete.description')}
            >
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="destructive"
                    loading={isDeletePending}
                    disabled={isSubmitting}
                  >
                    {isDeletePending
                      ? hasBookings
                        ? t('delete.turningOff')
                        : tCommon('deleting')
                      : hasBookings
                        ? t('delete.turnOffButton')
                        : t('delete.button')}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {hasBookings
                        ? t('delete.confirmTurnOffTitle')
                        : t('delete.confirmDeleteTitle')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      {hasBookings
                        ? t('delete.confirmTurnOffDescription', { count: meetingsCount })
                        : t('delete.confirmDeleteDescription')}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={handleDelete}>
                      {hasBookings ? t('delete.confirmTurnOff') : t('delete.confirmDelete')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </SettingsSection>
          ) : null}
        </SettingsStack>

        <FloatingSaveButton
          visible={isDirty && !isDeletePending}
          saving={isSubmitting}
          label={event == null ? t('form.create') : undefined}
          savingLabel={
            syncingStripe
              ? t('form.syncingStripe')
              : event == null
                ? tCommon('creating')
                : undefined
          }
        />
      </form>
    </Form>
  );
}
