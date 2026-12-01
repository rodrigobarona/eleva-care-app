'use client';

import { DeletePackDialog } from '@/components/features/booking/PacksList';
import {
  FloatingSaveButton,
  Panel,
  SettingsSection,
  SettingsStack,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  useFormField,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  type ContentLocale,
  type ContentTranslations,
  type PackTranslatableField,
} from '@/lib/i18n/content';
import { getIntlLocale } from '@/lib/i18n/utils';
import { formatCurrency } from '@/lib/utils/formatters';
import { isPackValidationKey, PACK_FIELD_MAX_LENGTHS, packFormSchema } from '@/schema/packs';
import { createPack, updatePack } from '@/server/actions/packs';
import { zodResolver } from '@hookform/resolvers/zod';
import { Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { type Ref, useState } from 'react';
import { type ControllerRenderProps, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

import { type TranslationField, TranslationTabs } from './TranslationTabs';

type PackFormValues = z.infer<typeof packFormSchema>;

interface PackFormProps {
  events: Array<{
    id: string;
    name: string;
    price: number;
    durationInMinutes: number;
  }>;
  pack?: {
    id: string;
    eventId: string;
    name: string;
    description?: string;
    sessionsCount: number;
    price: number;
    currency: 'eur';
    isActive: boolean;
    expirationDays: number;
    stripeProductId?: string;
    stripePriceId?: string;
    translations?: ContentTranslations<PackTranslatableField>;
  };
  /** The expert's offered languages other than the one they write in. */
  translationLocales?: ContentLocale[];
}

export function PackForm({ events, pack, translationLocales = [] }: PackFormProps) {
  const t = useTranslations('app.packs');
  const tCommon = useTranslations('app.common');
  const locale = useLocale();
  const router = useRouter();
  // Hides the save button once the pack was saved, while we navigate away.
  const [saved, setSaved] = useState(false);

  const intlLocale = getIntlLocale(locale);
  const money = (cents: number) => formatCurrency(cents, 'EUR', intlLocale);

  const form = useForm<PackFormValues>({
    resolver: zodResolver(packFormSchema),
    defaultValues: pack
      ? { ...pack, translations: pack.translations ?? {} }
      : {
          translations: {},
          eventId: events[0]?.id || '',
          name: '',
          description: '',
          sessionsCount: 5,
          price: 100,
          currency: 'eur',
          isActive: true,
          expirationDays: 180,
        },
  });
  const { isDirty, isSubmitting } = form.formState;

  const [selectedEventId, sessionsCount, packPrice, packName, packDescription] = useWatch({
    control: form.control,
    name: ['eventId', 'sessionsCount', 'price', 'name', 'description'],
  });
  const translationFields: TranslationField<PackTranslatableField>[] = [
    {
      name: 'name',
      label: t('form.name'),
      kind: 'input',
      maxLength: PACK_FIELD_MAX_LENGTHS.name,
    },
    {
      name: 'description',
      label: t('form.descriptionLabel'),
      kind: 'textarea',
      maxLength: PACK_FIELD_MAX_LENGTHS.description,
    },
  ];
  const selectedEvent = events.find((e) => e.id === selectedEventId);
  const individualTotal = selectedEvent ? selectedEvent.price * sessionsCount : 0;
  const savings = individualTotal > 0 && packPrice > 0 ? individualTotal - packPrice : 0;

  async function onSubmit(values: PackFormValues) {
    try {
      const result = pack ? await updatePack(pack.id, values) : await createPack(values);
      if (result?.error) {
        toast.error(result.message || t(pack ? 'errors.updateFailed' : 'errors.createFailed'));
        return;
      }
      toast.success(pack ? t('form.updated') : t('form.created'));
      setSaved(true);
      router.push('/booking/packs');
    } catch {
      toast.error(t('form.unexpectedError'));
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingsStack>
          <SettingsSection
            id="pack-details"
            title={t('form.detailsTitle')}
            description={t('form.detailsDescription')}
          >
            <Panel className="space-y-4">
              <FormField
                control={form.control}
                name="eventId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.event')}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t('form.eventPlaceholder')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {events.map((event) => (
                          <SelectItem key={event.id} value={event.id}>
                            {t('form.eventOption', { name: event.name, price: money(event.price) })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>{t('form.eventHint')}</FormDescription>
                    <PackFormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.name')}</FormLabel>
                    <FormControl>
                      <Input placeholder={t('form.namePlaceholder')} {...field} />
                    </FormControl>
                    <PackFormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.descriptionLabel')}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder={t('form.descriptionPlaceholder')}
                        rows={3}
                        {...field}
                        value={field.value ?? ''}
                      />
                    </FormControl>
                    <PackFormMessage />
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
                      original={{ name: packName, description: packDescription }}
                      errors={form.formState.errors.translations}
                      disabled={isSubmitting}
                    />
                  </FormItem>
                )}
              />
            </Panel>
          </SettingsSection>

          <SettingsSection
            id="pack-pricing"
            title={t('form.pricingTitle')}
            description={t('form.pricingDescription')}
          >
            <Panel className="space-y-4">
              <FormField
                control={form.control}
                name="sessionsCount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.sessionsCount')}</FormLabel>
                    <FormControl>
                      <Input type="number" min={2} max={50} {...field} />
                    </FormControl>
                    <FormDescription>{t('form.sessionsCountHint')}</FormDescription>
                    <PackFormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="price"
                render={({ field: { ref, ...field } }) => (
                  <FormItem>
                    <FormLabel>{t('form.price')}</FormLabel>
                    <PriceInput {...field} ref={ref} />
                    <FormDescription>{t('form.priceHint')}</FormDescription>
                    <PackFormMessage />
                  </FormItem>
                )}
              />

              {individualTotal > 0 && packPrice > 0 ? (
                <dl className="space-y-1 rounded-lg bg-eleva-neutral-100 p-4 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-eleva-neutral-900/60">{t('form.individualTotal')}</dt>
                    <dd className="tabular-nums">{money(individualTotal)}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-eleva-neutral-900/60">{t('form.packPrice')}</dt>
                    <dd className="tabular-nums">{money(packPrice)}</dd>
                  </div>
                  {savings > 0 ? (
                    <div className="mt-2 flex justify-between gap-4 border-t border-eleva-neutral-200 pt-2 font-medium text-eleva-success">
                      <dt>{t('form.savings')}</dt>
                      <dd className="tabular-nums">
                        {t('form.savingsValue', {
                          amount: money(savings),
                          percent: Math.round((savings / individualTotal) * 100),
                        })}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
            </Panel>
          </SettingsSection>

          <SettingsSection
            id="pack-availability"
            title={t('form.availabilityTitle')}
            description={t('form.availabilityDescription')}
          >
            <Panel className="space-y-4">
              <FormField
                control={form.control}
                name="expirationDays"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.expirationDays')}</FormLabel>
                    <FormControl>
                      <Input type="number" min={30} max={365} {...field} />
                    </FormControl>
                    <FormDescription>{t('form.expirationDaysHint')}</FormDescription>
                    <PackFormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="isActive"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 border-t border-eleva-neutral-200 pt-4">
                    <div className="space-y-0.5">
                      <FormLabel>{t('form.active')}</FormLabel>
                      <FormDescription>{t('form.activeHint')}</FormDescription>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </Panel>
          </SettingsSection>

          {pack ? (
            <SettingsSection
              id="delete-pack"
              title={t('form.dangerTitle')}
              description={t('form.dangerDescription')}
            >
              <DeletePackDialog
                packId={pack.id}
                packName={pack.name}
                onDeleted={() => router.push('/booking/packs')}
                trigger={
                  <Button type="button" variant="destructive">
                    <Trash2 aria-hidden />
                    {t('delete.confirm')}
                  </Button>
                }
              />
            </SettingsSection>
          ) : null}
        </SettingsStack>

        <FloatingSaveButton
          visible={isDirty && !saved}
          saving={isSubmitting}
          label={pack ? undefined : t('form.create')}
          savingLabel={pack ? tCommon('saving') : t('form.creating')}
        />
      </form>
    </Form>
  );
}

/** Euro amount input that stores cents in the form (pack prices are in cents). */
function PriceInput({
  value,
  onChange,
  onBlur,
  name,
  disabled,
  ref,
}: Omit<ControllerRenderProps<PackFormValues, 'price'>, 'ref'> & {
  ref?: Ref<HTMLInputElement>;
}) {
  const [display, setDisplay] = useState(value ? (value / 100).toFixed(2) : '');

  return (
    <FormControl>
      <Input
        ref={ref}
        name={name}
        disabled={disabled}
        type="number"
        inputMode="decimal"
        step="0.01"
        min="0.01"
        placeholder="0.00"
        value={display}
        onChange={(event) => {
          setDisplay(event.target.value);
          onChange(eurosToCents(event.target.value));
        }}
        onBlur={() => {
          const cents = eurosToCents(display);
          setDisplay(cents > 0 ? (cents / 100).toFixed(2) : '');
          onBlur();
        }}
      />
    </FormControl>
  );
}

function eurosToCents(value: string): number {
  if (value.trim() === '') return 0;
  const cents = Math.round(parseFloat(value) * 100);
  return Number.isNaN(cents) ? 0 : cents;
}

/** FormMessage that translates the schema's validation keys (app.packs.validation). */
function PackFormMessage() {
  const t = useTranslations('app.packs.validation');
  const { error, formMessageId } = useFormField();
  const message = error?.message;

  if (!message) return null;

  return (
    <p id={formMessageId} className="text-[0.8rem] font-medium text-destructive">
      {isPackValidationKey(message) ? t(message) : message}
    </p>
  );
}
