import type { default as appAccount } from './messages/app/account/en.json';
import type { default as appAdmin } from './messages/app/admin/en.json';
import type { default as appBilling } from './messages/app/billing/en.json';
import type { default as appBookings } from './messages/app/bookings/en.json';
import type { default as appClients } from './messages/app/clients/en.json';
import type { default as appCommon } from './messages/app/common/en.json';
import type { default as appDashboard } from './messages/app/dashboard/en.json';
import type { default as appEvents } from './messages/app/events/en.json';
import type { default as appNav } from './messages/app/nav/en.json';
import type { default as appPacks } from './messages/app/packs/en.json';
import type { default as appProfile } from './messages/app/profile/en.json';
import type { default as appSchedule } from './messages/app/schedule/en.json';
import type { default as appSetup } from './messages/app/setup/en.json';
import type { default as appShare } from './messages/app/share/en.json';
import type { default as messagesEn } from './messages/en.json';

declare module 'next-intl' {
  interface AppConfig {
    // English messages define the keys; the private app's areas
    // (messages/app/<area>/en.json, see lib/i18n/app-messages.ts) sit under `app`.
    Messages: typeof messagesEn & {
      app: {
        common: typeof appCommon;
        nav: typeof appNav;
        dashboard: typeof appDashboard;
        bookings: typeof appBookings;
        clients: typeof appClients;
        events: typeof appEvents;
        packs: typeof appPacks;
        schedule: typeof appSchedule;
        profile: typeof appProfile;
        account: typeof appAccount;
        billing: typeof appBilling;
        setup: typeof appSetup;
        admin: typeof appAdmin;
        share: typeof appShare;
      };
    };
  }
}
