'use client';

import { SettingsSkeleton, SettingsStack } from '@/components/shared/page';
import { useUser } from '@clerk/nextjs';
import { useState } from 'react';

import { ConnectedAccountsSection } from './ConnectedAccountsSection';
import { DeleteAccountSection } from './DeleteAccountSection';
import { DevicesSection } from './DevicesSection';
import { PasswordSection } from './PasswordSection';
import { UserIdSection } from './UserIdSection';

/**
 * The sections of /account/security. They read the Clerk user on the client,
 * so nothing renders until Clerk has loaded (before that `passwordEnabled` is
 * false and the "set a password" state would flash).
 */
export function SecuritySettings() {
  const { isLoaded, user } = useUser();
  // Bumped after a password change (it signs out other sessions).
  const [devicesKey, setDevicesKey] = useState(0);

  if (!isLoaded || !user) {
    return <SettingsSkeleton sections={5} />;
  }

  return (
    <SettingsStack>
      <PasswordSection onPasswordChanged={() => setDevicesKey((key) => key + 1)} />
      <DevicesSection refreshKey={devicesKey} />
      <ConnectedAccountsSection />
      <UserIdSection />
      <DeleteAccountSection />
    </SettingsStack>
  );
}
