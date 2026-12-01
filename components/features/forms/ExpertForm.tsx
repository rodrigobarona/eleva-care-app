'use client';

import { LANGUAGE_NATIVE_NAMES, translationLocalesFor } from '@/components/features/i18n/languages';
import {
  FloatingSaveButton,
  SettingsSection,
  SettingsStack,
  StatusBadge,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { SOCIAL_MEDIA_LIST } from '@/lib/constants/social-media';
import {
  CONTENT_LOCALES,
  type ContentLocale,
  contentLocaleTag,
  type ContentTranslations,
  DEFAULT_EXPERT_LANGUAGES,
  isContentLocale,
  type ProfileTranslatableField,
} from '@/lib/i18n/content';
import { PROFILE_FIELD_MAX_LENGTHS, profileFormSchema } from '@/schema/profile';
import { useUser } from '@clerk/nextjs';
import { zodResolver } from '@hookform/resolvers/zod';
import { Info, RotateCcw, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import React, { useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';

import { type TranslationField, TranslationTabs } from './TranslationTabs';

/** Same shape as the editor (toolbar + 200px content), so nothing jumps when it loads. */
function RichTextEditorSkeleton() {
  return (
    <div className="overflow-hidden rounded-md border border-eleva-neutral-200" aria-hidden>
      <div className="flex gap-1 border-b border-eleva-neutral-200 p-2">
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="size-7" />
        ))}
      </div>
      <div className="min-h-[200px] space-y-2 px-3 py-3">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}

// Tiptap and its extensions load only on the client, after the page.
const RichTextEditor = dynamic(() => import('@/components/shared/rich-text/RichTextEditor'), {
  ssr: false,
  loading: () => <RichTextEditorSkeleton />,
});

const MAX_PHOTO_BYTES = 4.5 * 1024 * 1024;

const SOCIAL_LABELS: Record<string, string> = {
  instagram: 'Instagram',
  twitter: 'X (Twitter)',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  tiktok: 'TikTok',
};

export type ExpertFormCategory = {
  id: string;
  name: string;
  parentId: string | null;
};

/** The signed-in account, for defaults (name, photo, username). */
export type ExpertFormAccount = {
  id: string;
  firstName: string;
  lastName: string;
  imageUrl: string;
  username: string;
};

/** The saved profile, or null before the first save. */
export type ExpertFormInitialData = {
  firstName: string;
  lastName: string;
  profilePicture: string;
  headline?: string;
  shortBio?: string;
  longBio?: string;
  primaryCategoryId?: string;
  secondaryCategoryId?: string;
  socialLinks: { name: string; url: string }[];
  /** The language headline and bios are written in. */
  contentLocale?: string;
  /** Languages the expert offers. */
  languages?: string[];
  translations?: ContentTranslations<ProfileTranslatableField>;
  isVerified: boolean;
  isTopExpert: boolean;
};

type ExpertFormValues = z.infer<typeof profileFormSchema> & {
  profilePicture: string;
  username?: string;
};

interface ExpertFormProps {
  initialData: ExpertFormInitialData | null;
  categories: ExpertFormCategory[];
  account: ExpertFormAccount;
}

type Translate = ReturnType<typeof useTranslations>;

/**
 * The shared profile schema with translated messages. "None" is the second
 * category's empty choice, and the username is kept (the shared schema would
 * strip it).
 */
function createExpertFormSchema(t: Translate) {
  const categoryId = z.string().uuid(t('validation.invalidCategory'));
  return profileFormSchema.extend({
    firstName: z.string().trim().min(1, t('validation.firstNameRequired')),
    lastName: z.string().trim().min(1, t('validation.lastNameRequired')),
    profilePicture: z
      .string()
      .refine((val) => !val || val.startsWith('http') || val.startsWith('blob:'), {
        message: t('validation.invalidPhoto'),
      })
      .nullable()
      .optional(),
    headline: z.string().min(2, t('validation.headlineTooShort')).optional(),
    shortBio: z
      .string()
      .max(PROFILE_FIELD_MAX_LENGTHS.shortBio, t('validation.shortBioTooLong'))
      .optional(),
    longBio: z
      .string()
      .max(PROFILE_FIELD_MAX_LENGTHS.longBio, t('validation.longBioTooLong'))
      .optional(),
    languages: z.array(z.enum(CONTENT_LOCALES)).min(1, t('validation.languagesRequired')),
    contentLocale: z.enum(CONTENT_LOCALES),
    primaryCategoryId: categoryId.min(1, t('validation.primaryCategoryRequired')),
    secondaryCategoryId: z.union([z.literal('none'), z.literal(''), categoryId]).optional(),
    socialLinks: z.array(
      z.object({
        name: z.enum(['instagram', 'twitter', 'linkedin', 'youtube', 'tiktok']),
        url: z.string().refine((val) => {
          if (!val) return true;
          if (val.startsWith('http')) {
            try {
              new URL(val);
              return true;
            } catch {
              return false;
            }
          }
          return /^[a-zA-Z0-9._-]*$/.test(val.replace(/^@/, '').trim());
        }, t('validation.invalidSocial')),
      }),
    ),
    username: z.string().optional(),
  });
}

const LONG_BIO_FEATURES = {
  images: true,
  tables: true,
  colors: true,
  alignment: true,
  typography: true,
  links: true,
};

function initialLanguages(languages: string[] | undefined): ContentLocale[] {
  const valid = (languages ?? []).filter(isContentLocale);
  return valid.length > 0 ? valid : [...DEFAULT_EXPERT_LANGUAGES];
}

export function ExpertForm({ initialData, categories, account }: ExpertFormProps) {
  const t = useTranslations('app.profile');
  const { user } = useUser();
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const schema = useMemo(() => createExpertFormSchema(t), [t]);

  const form = useForm<ExpertFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      firstName: initialData?.firstName || account.firstName,
      lastName: initialData?.lastName || account.lastName,
      profilePicture: initialData?.profilePicture || account.imageUrl,
      username: account.username,
      headline: initialData?.headline || '',
      shortBio: initialData?.shortBio || '',
      longBio: initialData?.longBio || '',
      languages: initialLanguages(initialData?.languages),
      contentLocale: isContentLocale(initialData?.contentLocale) ? initialData.contentLocale : 'en',
      translations: initialData?.translations ?? {},
      primaryCategoryId: initialData?.primaryCategoryId || '',
      secondaryCategoryId: initialData?.secondaryCategoryId || 'none',
      socialLinks: SOCIAL_MEDIA_LIST.map((platform) => ({
        name: platform.name,
        url:
          initialData?.socialLinks
            ?.find((link) => link.name === platform.name)
            ?.url?.replace(platform.baseUrl, '') || '',
      })),
    },
  });

  const { isDirty, isSubmitting } = form.formState;
  const primaryCategoryId = form.watch('primaryCategoryId');
  const [languages, contentLocale, headline, shortBio] = useWatch({
    control: form.control,
    name: ['languages', 'contentLocale', 'headline', 'shortBio'],
  });
  const translationLocales = translationLocalesFor(languages, contentLocale);
  const translationFields: TranslationField<ProfileTranslatableField>[] = [
    { name: 'headline', label: t('fields.headline'), kind: 'input' },
    {
      name: 'shortBio',
      label: t('fields.shortBio'),
      kind: 'textarea',
      maxLength: PROFILE_FIELD_MAX_LENGTHS.shortBio,
      showCount: true,
    },
    {
      name: 'longBio',
      label: t('fields.longBio'),
      kind: 'richText',
      maxLength: PROFILE_FIELD_MAX_LENGTHS.longBio,
      richText: { variant: 'full', features: LONG_BIO_FEATURES },
    },
  ];
  const mainCategories = categories.filter((category) => !category.parentId);
  const subcategoriesOf = (parentId: string) =>
    categories.filter((category) => category.parentId === parentId);

  // Helper function to safely clean up blob URLs
  const cleanupBlobUrl = React.useCallback((url: string | null | undefined) => {
    try {
      if (url?.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      console.warn('Failed to revoke blob URL:', error);
    }
  }, []);

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Clear the input value so the same file can be selected again
    e.target.value = '';

    if (file.size > MAX_PHOTO_BYTES) {
      toast.error(t('photo.tooLarge'), { description: t('photo.tooLargeHint') });
      return;
    }

    try {
      // Clean up any existing blob URL before creating a new one
      cleanupBlobUrl(form.getValues('profilePicture'));

      setSelectedFile(file);
      form.setValue('profilePicture', URL.createObjectURL(file), { shouldDirty: true });
    } catch (error) {
      console.error('Error processing image:', error);
      toast.error(t('photo.processError'));
    }
  };

  const resetToAccountPhoto = () => {
    cleanupBlobUrl(form.getValues('profilePicture'));
    form.setValue('profilePicture', account.imageUrl, { shouldDirty: true });
    setSelectedFile(null);
  };

  async function onSubmit(data: ExpertFormValues) {
    try {
      // Update username in Clerk if it has changed
      const username = data.username?.trim();
      if (username && username !== (user?.username ?? account.username)) {
        try {
          await user?.update({ username });
        } catch (error) {
          console.error('Failed to update Clerk username:', error);
          toast.error(t('toast.usernameError'), {
            description: error instanceof Error ? error.message : undefined,
          });
          return;
        }
      }

      // Transform usernames to full URLs
      const transformedData = {
        ...data,
        username: undefined,
        // Convert 'none' to null for secondaryCategoryId
        secondaryCategoryId:
          !data.secondaryCategoryId || data.secondaryCategoryId === 'none'
            ? null
            : data.secondaryCategoryId,
        socialLinks: data.socialLinks.map((link) => {
          const platform = SOCIAL_MEDIA_LIST.find((p) => p.name === link.name);
          if (!platform) return link;

          const socialUsername = link.url?.trim();
          if (!socialUsername) return { name: link.name, url: '' };

          return {
            name: link.name,
            url: `${platform.baseUrl}${socialUsername.replace(/^@/, '')}`,
          };
        }),
      };

      let profilePictureUrl = transformedData.profilePicture;
      if (selectedFile) {
        setIsUploading(true);
        try {
          // Create a Safari-friendly filename without special characters
          const sanitizedName = selectedFile.name
            .replace(/[^a-zA-Z0-9.-]/g, '-') // Replace special chars with hyphens
            .replace(/-+/g, '-') // Replace multiple hyphens with single
            .replace(/^-|-$/g, ''); // Remove leading/trailing hyphens

          const filename = `${account.id}-${Date.now()}-${sanitizedName}`;
          const response = await fetch(
            `/api/upload?filename=${encodeURIComponent(filename)}&folder=profiles`,
            { method: 'POST', body: selectedFile },
          );
          const upload = response.ok ? await response.json() : null;
          if (!upload?.success) {
            console.error('Profile photo upload failed:', upload?.error ?? response.status);
            toast.error(t('photo.uploadError'));
            return;
          }

          profilePictureUrl = upload.url;
          // The server deletes the replaced picture once the profile is saved.
        } finally {
          setIsUploading(false);
        }
      }

      // Ensure we never save a temporary blob URL to the database
      if (profilePictureUrl?.startsWith('blob:')) {
        toast.error(t('photo.uploadError'));
        return;
      }

      const response = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...transformedData, profilePicture: profilePictureUrl }),
      });

      if (!response.ok) {
        console.error('Failed to update profile:', await response.text());
        toast.error(t('toast.saveError'));
        return;
      }

      toast.success(t('toast.saved'));

      setSelectedFile(null);
      // The saved values (and picture) are the new baseline.
      form.reset({ ...form.getValues(), profilePicture: profilePictureUrl ?? '' });
      router.refresh();
    } catch (error) {
      console.error('Failed to save profile:', error);
      toast.error(t('toast.saveError'));
    }
  }

  React.useEffect(() => {
    return () => {
      // Cleanup blob URLs when component unmounts
      cleanupBlobUrl(form.getValues('profilePicture'));
    };
  }, [form, cleanupBlobUrl]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingsStack>
          <SettingsSection
            id="photo"
            title={t('sections.photo.title')}
            description={t('sections.photo.description')}
          >
            <div className="space-y-6">
              <FormField
                control={form.control}
                name="profilePicture"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('photo.label')}</FormLabel>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
                      {field.value ? (
                        <div className="relative aspect-[2/3] w-40 overflow-hidden rounded-lg border border-eleva-neutral-200">
                          <Image
                            src={field.value}
                            alt={t('photo.alt')}
                            fill
                            sizes="160px"
                            className="object-cover"
                            priority
                            onError={() => {
                              // A broken preview: fall back to the account photo
                              if (field.value?.startsWith('blob:')) {
                                cleanupBlobUrl(field.value);
                                if (account.imageUrl) {
                                  form.setValue('profilePicture', account.imageUrl);
                                  setSelectedFile(null);
                                }
                              }
                            }}
                          />
                        </div>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <FormControl>
                          <input
                            ref={fileInputRef}
                            id="picture-upload"
                            type="file"
                            accept="image/*"
                            onChange={handleImageChange}
                            className="sr-only"
                            tabIndex={-1}
                            disabled={isUploading || isSubmitting}
                          />
                        </FormControl>
                        <Button
                          type="button"
                          variant="outline"
                          loading={isUploading}
                          disabled={isSubmitting}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {isUploading ? null : <Upload aria-hidden />}
                          {isUploading
                            ? t('photo.uploading')
                            : field.value
                              ? t('photo.change')
                              : t('photo.upload')}
                        </Button>
                        {field.value && account.imageUrl && field.value !== account.imageUrl ? (
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={isUploading || isSubmitting}
                            onClick={resetToAccountPhoto}
                          >
                            <RotateCcw aria-hidden />
                            {t('photo.reset')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <FormDescription>{t('photo.help')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="firstName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('fields.firstName')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('fields.firstNamePlaceholder')}
                          autoComplete="given-name"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="lastName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('fields.lastName')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('fields.lastNamePlaceholder')}
                          autoComplete="family-name"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="username"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.username')}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t('fields.usernamePlaceholder')}
                        autoComplete="username"
                        {...field}
                        value={field.value ?? ''}
                      />
                    </FormControl>
                    <FormDescription>{t('fields.usernameHelp')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex flex-wrap items-center gap-4">
                <BadgeWithInfo
                  label={initialData?.isVerified ? t('badges.verified') : t('badges.notVerified')}
                  tone={initialData?.isVerified ? 'success' : 'neutral'}
                  infoTitle={t('badges.verifiedInfoTitle')}
                  info={t('badges.verifiedInfo')}
                  infoLabel={t('badges.moreInfo')}
                />
                <BadgeWithInfo
                  label={
                    initialData?.isTopExpert ? t('badges.topExpert') : t('badges.communityExpert')
                  }
                  tone={initialData?.isTopExpert ? 'info' : 'neutral'}
                  infoTitle={t('badges.tierInfoTitle')}
                  info={t('badges.tierInfo')}
                  infoLabel={t('badges.moreInfo')}
                />
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            id="languages"
            title={t('sections.languages.title')}
            description={t('sections.languages.description')}
          >
            <div className="space-y-6">
              <FormField
                control={form.control}
                name="languages"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.languages')}</FormLabel>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {CONTENT_LOCALES.map((locale) => {
                        const selected = field.value ?? [];
                        const checked = selected.includes(locale);
                        return (
                          <label
                            key={locale}
                            className="flex cursor-pointer items-center gap-3 rounded-md border border-eleva-neutral-200 px-3 py-2 text-sm text-eleva-neutral-900 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-eleva-primary/40"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(next) =>
                                field.onChange(
                                  next
                                    ? CONTENT_LOCALES.filter(
                                        (code) => code === locale || selected.includes(code),
                                      )
                                    : selected.filter((code) => code !== locale),
                                )
                              }
                            />
                            <span lang={contentLocaleTag(locale)}>
                              {LANGUAGE_NATIVE_NAMES[locale]}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <FormDescription>{t('fields.languagesHelp')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="contentLocale"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.contentLocale')}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="sm:w-72">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {CONTENT_LOCALES.map((locale) => (
                          <SelectItem key={locale} value={locale} lang={contentLocaleTag(locale)}>
                            {LANGUAGE_NATIVE_NAMES[locale]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>{t('fields.contentLocaleHelp')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="about"
            title={t('sections.about.title')}
            description={t('sections.about.description')}
          >
            <div className="space-y-6">
              <FormField
                control={form.control}
                name="headline"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.headline')}</FormLabel>
                    <FormControl>
                      <Input placeholder={t('fields.headlinePlaceholder')} {...field} />
                    </FormControl>
                    <FormDescription>{t('fields.headlineHelp')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="shortBio"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.shortBio')}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder={t('fields.shortBioPlaceholder')}
                        maxLength={PROFILE_FIELD_MAX_LENGTHS.shortBio}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription className="flex justify-between gap-4">
                      <span>{t('fields.shortBioHelp')}</span>
                      <span className="tabular-nums">
                        {field.value?.length || 0}/{PROFILE_FIELD_MAX_LENGTHS.shortBio}
                      </span>
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="longBio"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.longBio')}</FormLabel>
                    <FormControl>
                      <RichTextEditor
                        variant="full"
                        value={field.value || ''}
                        onChange={field.onChange}
                        placeholder={t('fields.longBioPlaceholder')}
                        features={LONG_BIO_FEATURES}
                      />
                    </FormControl>
                    <FormDescription>{t('fields.longBioHelp')}</FormDescription>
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
                      original={{ headline, shortBio }}
                      errors={form.formState.errors.translations}
                      emptyMessage={t('fields.translationsEmpty')}
                      disabled={isSubmitting}
                    />
                  </FormItem>
                )}
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="categories"
            title={t('sections.categories.title')}
            description={t('sections.categories.description')}
          >
            <div className="space-y-6">
              <FormField
                control={form.control}
                name="primaryCategoryId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.primaryCategory')}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t('fields.primaryCategoryPlaceholder')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {mainCategories.map((category) => (
                          <React.Fragment key={category.id}>
                            <SelectItem value={category.id}>{category.name}</SelectItem>
                            {subcategoriesOf(category.id).map((subcategory) => (
                              <SelectItem
                                key={subcategory.id}
                                value={subcategory.id}
                                className="pl-6 text-sm"
                              >
                                {subcategory.name}
                              </SelectItem>
                            ))}
                          </React.Fragment>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>{t('fields.primaryCategoryHelp')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="secondaryCategoryId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('fields.secondaryCategory')}</FormLabel>
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={!primaryCategoryId}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t('fields.secondaryCategoryPlaceholder')} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="none">{t('fields.noCategory')}</SelectItem>
                        {mainCategories.map((category) => (
                          <React.Fragment key={category.id}>
                            {/* The main category is shown, but can't be picked twice */}
                            <SelectItem
                              value={category.id}
                              disabled={category.id === primaryCategoryId}
                            >
                              {category.name}
                              {category.id === primaryCategoryId
                                ? ` ${t('fields.mainCategoryTag')}`
                                : null}
                            </SelectItem>
                            {subcategoriesOf(category.id).map((subcategory) => (
                              <SelectItem
                                key={subcategory.id}
                                value={subcategory.id}
                                className="pl-6 text-sm"
                                disabled={subcategory.id === primaryCategoryId}
                              >
                                {subcategory.name}
                                {subcategory.id === primaryCategoryId
                                  ? ` ${t('fields.mainCategoryTag')}`
                                  : null}
                              </SelectItem>
                            ))}
                          </React.Fragment>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {primaryCategoryId
                        ? t('fields.secondaryCategoryHelp')
                        : t('fields.secondaryCategoryNeedsPrimary')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="social"
            title={t('sections.social.title')}
            description={t('sections.social.description')}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {SOCIAL_MEDIA_LIST.map((platform, index) => (
                <FormField
                  key={platform.name}
                  control={form.control}
                  name={`socialLinks.${index}.url` as const}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{SOCIAL_LABELS[platform.name] ?? platform.name}</FormLabel>
                      <div className="flex w-full items-center overflow-hidden rounded-md border border-input">
                        <span className="flex items-center self-stretch border-r border-input bg-eleva-neutral-900/5 px-3 text-sm text-eleva-neutral-900/60">
                          {platform.baseUrl.replace(/^https?:\/\//, '')}
                        </span>
                        <FormControl>
                          <Input
                            placeholder={t('fields.socialPlaceholder')}
                            {...field}
                            className="flex-1 rounded-none border-0 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                          />
                        </FormControl>
                      </div>
                      <FormDescription>{t('fields.socialHelp')}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
            </div>
          </SettingsSection>
        </SettingsStack>

        <FloatingSaveButton
          visible={isDirty || selectedFile !== null}
          saving={isSubmitting || isUploading}
        />
      </form>
    </Form>
  );
}

function BadgeWithInfo({
  label,
  tone,
  infoTitle,
  info,
  infoLabel,
}: {
  label: string;
  tone: 'success' | 'info' | 'neutral';
  infoTitle: string;
  info: string;
  infoLabel: string;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <StatusBadge tone={tone}>{label}</StatusBadge>
      <Popover>
        <PopoverTrigger
          type="button"
          aria-label={`${infoLabel}: ${label}`}
          className="rounded-full text-eleva-neutral-900/50 transition-colors hover:text-eleva-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eleva-primary/40"
        >
          <Info className="size-4" aria-hidden />
        </PopoverTrigger>
        <PopoverContent className="w-80">
          <p className="text-sm font-medium text-eleva-neutral-900">{infoTitle}</p>
          <p className="mt-1 text-sm text-eleva-neutral-900/70">{info}</p>
        </PopoverContent>
      </Popover>
    </div>
  );
}
