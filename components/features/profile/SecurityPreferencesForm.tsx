'use client';

import { Panel, PanelRow, SettingsSection, SettingsStack } from '@/components/shared/page';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { UserSecurityPreferences } from '@/lib/integrations/clerk/security-utils';
import { Bell, Check, Clock, Loader2, Mail, MapPin, Shield, Smartphone } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

const ENDPOINT = '/api/user/security-preferences';
/** Wait this long after the last toggle before saving, so quick toggles go in one request. */
const SAVE_DELAY_MS = 1000;
/** How long "Saved" stays on screen. */
const SAVED_VISIBLE_MS = 2500;

type PreferenceKey = keyof UserSecurityPreferences;
type SaveStatus = 'idle' | 'saving' | 'saved';

interface SecurityPreferencesFormProps {
  /** Loaded on the server; the form keeps its own state after that. */
  initialPreferences: UserSecurityPreferences;
  className?: string;
}

function putPreferences(preferences: UserSecurityPreferences, keepalive = false) {
  return fetch(ENDPOINT, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferences }),
    keepalive,
  });
}

/**
 * Security alert toggles with autosave. A pending save is flushed when the
 * page is left (route change or tab close) so a toggle is never lost.
 */
export function SecurityPreferencesForm({
  initialPreferences,
  className,
}: SecurityPreferencesFormProps) {
  const t = useTranslations('app.account.notifications');
  const [preferences, setPreferences] = useState<UserSecurityPreferences>(initialPreferences);
  const [status, setStatus] = useState<SaveStatus>('idle');

  // Refs so the timers and the unmount flush always see the latest values.
  const latestRef = useRef(initialPreferences);
  const savedRef = useRef(JSON.stringify(initialPreferences));
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const saveErrorMessage = t('saveError');

  const isDirty = useCallback(() => JSON.stringify(latestRef.current) !== savedRef.current, []);

  const save = useCallback(async () => {
    saveTimerRef.current = null;
    // A save is already running; it re-checks for newer changes when it ends.
    if (inFlightRef.current || !isDirty()) return;

    const snapshot = latestRef.current;
    inFlightRef.current = true;
    setStatus('saving');
    let failed = false;

    try {
      const response = await putPreferences(snapshot);
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || `HTTP ${response.status}`);
      }
      savedRef.current = JSON.stringify(snapshot);
    } catch (error) {
      failed = true;
      console.error('Error saving security preferences:', error);
      toast.error(saveErrorMessage);
      // Show what is actually stored rather than a toggle that didn't save.
      const stored = JSON.parse(savedRef.current) as UserSecurityPreferences;
      latestRef.current = stored;
      setPreferences(stored);
    } finally {
      inFlightRef.current = false;
    }

    if (!failed && isDirty()) {
      void save();
      return;
    }
    setStatus(failed ? 'idle' : 'saved');
    if (!failed) {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setStatus('idle'), SAVED_VISIBLE_MS);
    }
  }, [isDirty, saveErrorMessage]);

  const updatePreference = (key: PreferenceKey, value: boolean) => {
    const next = { ...latestRef.current, [key]: value };
    latestRef.current = next;
    setPreferences(next);
    setStatus('saving');
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => void save(), SAVE_DELAY_MS);
  };

  // Leaving the page (client navigation unmounts the form; closing the tab
  // fires pagehide): send whatever hasn't been saved yet.
  useEffect(() => {
    const flush = () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (!isDirty()) return;
      const snapshot = latestRef.current;
      savedRef.current = JSON.stringify(snapshot);
      void putPreferences(snapshot, true).catch((error) => {
        console.error('Error saving security preferences on leave:', error);
      });
    };

    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      flush();
    };
  }, [isDirty]);

  const alertsOff = !preferences.securityAlerts;

  return (
    <div className={className}>
      <SettingsStack>
        <SettingsSection
          id="security-alerts"
          title={t('general.title')}
          description={t('general.description')}
        >
          <Panel variant="list">
            <PreferenceRow
              id="securityAlerts"
              icon={Shield}
              label={t('general.label')}
              hint={t('general.hint')}
              checked={preferences.securityAlerts ?? true}
              onChange={(checked) => updatePreference('securityAlerts', checked)}
            />
          </Panel>
        </SettingsSection>

        <SettingsSection
          id="alert-types"
          title={t('types.title')}
          description={t('types.description')}
        >
          <Panel variant="list">
            <PreferenceRow
              id="newDeviceAlerts"
              icon={Smartphone}
              label={t('types.newDevice')}
              hint={t('types.newDeviceHint')}
              checked={preferences.newDeviceAlerts ?? true}
              disabled={alertsOff}
              onChange={(checked) => updatePreference('newDeviceAlerts', checked)}
            />
            <PreferenceRow
              id="locationChangeAlerts"
              icon={MapPin}
              label={t('types.location')}
              hint={t('types.locationHint')}
              checked={preferences.locationChangeAlerts ?? true}
              disabled={alertsOff}
              onChange={(checked) => updatePreference('locationChangeAlerts', checked)}
            />
            <PreferenceRow
              id="unusualTimingAlerts"
              icon={Clock}
              label={t('types.timing')}
              hint={t('types.timingHint')}
              checked={preferences.unusualTimingAlerts ?? true}
              disabled={alertsOff}
              onChange={(checked) => updatePreference('unusualTimingAlerts', checked)}
            />
          </Panel>
        </SettingsSection>

        <SettingsSection
          id="notification-methods"
          title={t('methods.title')}
          description={t('methods.description')}
        >
          <Panel variant="list">
            <PreferenceRow
              id="emailNotifications"
              icon={Mail}
              label={t('methods.email')}
              hint={t('methods.emailHint')}
              checked={preferences.emailNotifications ?? true}
              disabled={alertsOff}
              onChange={(checked) => updatePreference('emailNotifications', checked)}
            />
            <PreferenceRow
              id="inAppNotifications"
              icon={Bell}
              label={t('methods.inApp')}
              hint={t('methods.inAppHint')}
              checked={preferences.inAppNotifications ?? true}
              disabled={alertsOff}
              onChange={(checked) => updatePreference('inAppNotifications', checked)}
            />
          </Panel>
        </SettingsSection>
      </SettingsStack>

      <AutosaveStatus status={status} />
    </div>
  );
}

type PreferenceRowProps = {
  id: PreferenceKey;
  icon: LucideIcon;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
};

function PreferenceRow({
  id,
  icon: Icon,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: PreferenceRowProps) {
  return (
    <PanelRow className="py-4">
      <Icon className="size-4 shrink-0 text-eleva-neutral-900/50" aria-hidden />
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className="text-sm font-medium text-eleva-neutral-900">
          {label}
        </Label>
        <p className="text-xs text-eleva-neutral-900/60">{hint}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </PanelRow>
  );
}

/**
 * "Saving…" / "Saved" pill in the floating save button's spot (bottom
 * right), so autosaving pages show their state where manual-save pages show
 * their button.
 */
function AutosaveStatus({ status }: { status: SaveStatus }) {
  const t = useTranslations('app.common');

  return (
    <div role="status" aria-live="polite" className="fixed bottom-6 right-6 z-20">
      {status === 'idle' ? null : (
        <span className="animate-in fade-in slide-in-from-bottom-4 inline-flex h-10 items-center gap-2 rounded-full border border-eleva-neutral-200 bg-white px-5 text-sm font-medium text-eleva-neutral-900 shadow-lg duration-200">
          {status === 'saving' ? (
            <Loader2 className="size-4 animate-spin text-eleva-primary" aria-hidden />
          ) : (
            <Check className="size-4 text-eleva-success" aria-hidden />
          )}
          {status === 'saving' ? t('saving') : t('saved')}
        </span>
      )}
    </div>
  );
}
