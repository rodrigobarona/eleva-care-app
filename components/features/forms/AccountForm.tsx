'use client';

import * as z from 'zod';
import {
  FloatingSaveButton,
  Panel,
  SettingsSection,
  SettingsSkeleton,
  SettingsStack,
} from '@/components/shared/page';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useUser } from '@clerk/nextjs';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

const MAX_AVATAR_BYTES = 4.5 * 1024 * 1024;
const FORM_ID = 'account-form';

function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

/** Personal information form (/account): avatar, name, username and email. */
export function AccountForm() {
  const t = useTranslations('app.account.personal');
  const { user, isLoaded } = useUser();
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const profileFormSchema = useMemo(() => {
    const name = z
      .string()
      .min(2, t('validation.min', { min: 2 }))
      .max(30, t('validation.max', { max: 30 }));
    return z.object({
      username: name,
      firstName: name,
      lastName: name,
      email: z.string().email(),
    });
  }, [t]);

  type AccountFormValues = z.infer<typeof profileFormSchema>;

  const form = useForm<AccountFormValues>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      username: '',
      firstName: '',
      lastName: '',
      email: '',
    },
  });

  // Fill the form once per signed-in user. Later changes to the Clerk user
  // object (e.g. a new avatar) must not overwrite fields being edited.
  const loadedUserId = useRef<string | null>(null);
  useEffect(() => {
    if (!isLoaded || !user || loadedUserId.current === user.id) return;
    loadedUserId.current = user.id;
    form.reset({
      username: user.username || '',
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      email: user.primaryEmailAddress?.emailAddress || '',
    });
  }, [isLoaded, user, form]);

  async function onSubmit(values: AccountFormValues) {
    try {
      await user?.update({
        firstName: values.firstName,
        lastName: values.lastName,
        username: values.username,
      });
      toast.success(t('saved'));
      form.reset(values);
    } catch (error: unknown) {
      toast.error(t('saveError'), { description: errorMessage(error) });
    }
  }

  async function handleAvatarChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    event.target.value = '';

    if (file.size > MAX_AVATAR_BYTES) {
      toast.error(t('avatar.tooLarge'));
      return;
    }

    setIsUploadingAvatar(true);
    try {
      await user?.setProfileImage({ file });
      toast.success(t('avatar.updated'));
    } catch (error) {
      toast.error(t('avatar.updateError'), { description: errorMessage(error) });
    } finally {
      setIsUploadingAvatar(false);
    }
  }

  if (!isLoaded || !user) {
    return <SettingsSkeleton sections={3} />;
  }

  return (
    <Form {...form}>
      <form id={FORM_ID} onSubmit={form.handleSubmit(onSubmit)}>
        <SettingsStack>
          <SettingsSection
            id="profile-picture"
            title={t('avatar.title')}
            description={t('avatar.description')}
          >
            <Panel className="bg-eleva-neutral-100/50">
              <div className="flex items-center gap-x-6">
                <Avatar className="size-20">
                  <AvatarImage src={user.imageUrl} alt={user.username || ''} />
                  <AvatarFallback className="bg-eleva-primary/10 text-eleva-primary">
                    {user.firstName?.charAt(0)}
                    {user.lastName?.charAt(0)}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarChange}
                    className="hidden"
                    id="avatar-upload"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    loading={isUploadingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                    className="border-eleva-neutral-200"
                  >
                    {isUploadingAvatar ? t('avatar.uploading') : t('avatar.change')}
                  </Button>
                  <p className="mt-2 text-xs text-eleva-neutral-900/60">{t('avatar.hint')}</p>
                </div>
              </div>
            </Panel>
          </SettingsSection>

          <SettingsSection
            id="personal-details"
            title={t('details.title')}
            description={t('details.description')}
          >
            <div className="space-y-6">
              <FormField
                control={form.control}
                name="username"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-sm font-medium text-eleva-neutral-900">
                      {t('details.username')}
                    </FormLabel>
                    <FormControl>
                      <Input {...field} className="border-eleva-neutral-200" />
                    </FormControl>
                    <p className="text-xs text-eleva-neutral-900/60">{t('details.usernameHint')}</p>
                    <FormMessage className="text-xs text-eleva-danger" />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="firstName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-sm font-medium text-eleva-neutral-900">
                        {t('details.firstName')}
                      </FormLabel>
                      <FormControl>
                        <Input {...field} className="border-eleva-neutral-200" />
                      </FormControl>
                      <FormMessage className="text-xs text-eleva-danger" />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="lastName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-sm font-medium text-eleva-neutral-900">
                        {t('details.lastName')}
                      </FormLabel>
                      <FormControl>
                        <Input {...field} className="border-eleva-neutral-200" />
                      </FormControl>
                      <FormMessage className="text-xs text-eleva-danger" />
                    </FormItem>
                  )}
                />
              </div>
            </div>
          </SettingsSection>

          <SettingsSection id="email" title={t('email.title')} description={t('email.description')}>
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-sm font-medium text-eleva-neutral-900">
                    {t('email.label')}
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      disabled
                      className="border-eleva-neutral-200 bg-eleva-neutral-100/50 font-mono"
                    />
                  </FormControl>
                  <p className="text-xs text-eleva-neutral-900/60">{t('email.hint')}</p>
                  <FormMessage className="text-xs text-eleva-danger" />
                </FormItem>
              )}
            />
          </SettingsSection>
        </SettingsStack>

        <FloatingSaveButton
          form={FORM_ID}
          visible={form.formState.isDirty}
          saving={form.formState.isSubmitting}
        />
      </form>
    </Form>
  );
}
