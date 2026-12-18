import { DAYS_OF_WEEK_IN_ORDER } from '@/app/data/constants';
import { CANCELLATION_REASONS } from '@/lib/constants/cancellations';
import {
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUSES,
} from '@/lib/constants/payment-transfers';
import type { SocialMediaPlatform } from '@/lib/constants/social-media';
import type {
  CategoryTranslatableField,
  ContentTranslations,
  EventTranslatableField,
  PackTranslatableField,
  ProfileTranslatableField,
} from '@/lib/i18n/content';
import {
  BILLING_PROFILE_SOURCES,
  BILLING_PROFILE_STATUSES,
  FEE_INVOICE_STATUSES,
} from '@/lib/invoicing/billing-profile';
import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  json,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Common timestamp fields used across multiple tables
 * - createdAt: Automatically set to current time when record is created
 * - updatedAt: Automatically set to current time when record is created and updated
 */
const createdAt = timestamp('createdAt').notNull().defaultNow();
const updatedAt = timestamp('updatedAt')
  .notNull()
  .defaultNow()
  .$onUpdate(() => new Date());

/**
 * Events table - defines bookable events/services offered by experts
 *
 * Each event represents a type of service that experts can offer and users can book.
 * Contains information about duration, pricing, and Stripe integration.
 */
export const EventTable = pgTable(
  'events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    durationInMinutes: integer('durationInMinutes').notNull(),
    clerkUserId: text('clerkUserId').notNull(),
    isActive: boolean('isActive').notNull().default(true),
    order: integer('order').notNull().default(0),
    price: integer('price').notNull().default(0),
    currency: text('currency').notNull().default('eur'),
    stripeProductId: text('stripeProductId'),
    stripePriceId: text('stripePriceId'),
    /** Name and description in other languages (see lib/i18n/content.ts). */
    translations: jsonb('translations')
      .$type<ContentTranslations<EventTranslatableField>>()
      .notNull()
      .default({}),
    createdAt,
    updatedAt,
  },
  (table) => ({
    clerkUserIdIndex: index('events_clerk_user_id_idx').on(table.clerkUserId),
  }),
);

/**
 * Schedules table - defines the availability timezones for experts
 *
 * Each expert has a single schedule that contains their timezone
 * and is linked to specific day/time availabilities.
 */
export const ScheduleTable = pgTable('schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  timezone: text('timezone').notNull(),
  clerkUserId: text('clerkUserId').notNull().unique(),
  createdAt,
  updatedAt,
});

/**
 * Relationship definition for ScheduleTable
 *
 * Establishes a one-to-many relationship with ScheduleAvailabilityTable.
 * Each schedule can have multiple availability time slots.
 */
export const scheduleRelations = relations(ScheduleTable, ({ many }) => ({
  availabilities: many(ScheduleAvailabilityTable),
}));

/**
 * Enum defining days of the week for availability scheduling
 */
export const scheduleDayOfWeekEnum = pgEnum('day', DAYS_OF_WEEK_IN_ORDER);

/**
 * Schedule Availability table - defines specific time slots when experts are available
 *
 * Each record represents a recurring availability window on a specific day of the week.
 * Combined with the user's schedule, this determines when meetings can be booked.
 */
export const ScheduleAvailabilityTable = pgTable(
  'scheduleAvailabilities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    scheduleId: uuid('scheduleId')
      .notNull()
      .references(() => ScheduleTable.id, { onDelete: 'cascade' }),
    startTime: text('startTime').notNull(),
    endTime: text('endTime').notNull(),
    dayOfWeek: scheduleDayOfWeekEnum('dayOfWeek').notNull(),
  },
  (table) => ({
    scheduleIdIndex: index('scheduleIdIndex').on(table.scheduleId),
  }),
);

/**
 * Relationship definition for ScheduleAvailabilityTable
 *
 * Establishes a many-to-one relationship with ScheduleTable.
 * Each availability slot belongs to a specific schedule.
 */
export const ScheduleAvailabilityRelations = relations(ScheduleAvailabilityTable, ({ one }) => ({
  schedule: one(ScheduleTable, {
    fields: [ScheduleAvailabilityTable.scheduleId],
    references: [ScheduleTable.id],
  }),
}));

/**
 * Meetings table - core entity representing booked appointments between experts and guests
 *
 * Each meeting record contains all details about a scheduled appointment, including:
 * - Expert and guest information
 * - Start and end times
 * - Meeting URL for virtual meetings
 * - Extensive Stripe payment processing fields
 *
 * This table is central to the application's functionality, connecting experts, guests,
 * and handling the financial transactions for paid meetings.
 */
export const MeetingTable = pgTable(
  'meetings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: uuid('eventId')
      .notNull()
      .references(() => EventTable.id, { onDelete: 'cascade' }),
    clerkUserId: text('clerkUserId').notNull(),
    guestEmail: text('guestEmail').notNull(),
    guestName: text('guestName').notNull(),
    guestNotes: text('guestNotes'),
    guestPhone: text('guestPhone'),
    /** The client's language when booking (en, pt, br, es), for their emails. */
    locale: text('locale'),
    startTime: timestamp('startTime').notNull(),
    endTime: timestamp('endTime').notNull(),
    timezone: text('timezone').notNull(),
    meetingUrl: text('meetingUrl'),
    // Stripe payment processing fields
    stripePaymentIntentId: text('stripePaymentIntentId').unique(),
    stripeSessionId: text('stripeSessionId').unique(),
    stripePaymentStatus: text('stripePaymentStatus', {
      enum: ['pending', 'processing', 'succeeded', 'failed', 'refunded'],
    }).default('pending'),
    stripeAmount: integer('stripeAmount'),
    /** The session's price before any discount code (cents); null when not known. */
    listAmount: integer('list_amount'),
    /** The promotion code the client used at checkout, as they typed it. */
    discountCode: text('discount_code'),
    stripeApplicationFeeAmount: integer('stripeApplicationFeeAmount'),
    stripeApplicationFeeId: text('stripeApplicationFeeId').unique(),
    stripeRefundId: text('stripeRefundId').unique(),
    stripeMetadata: json('stripeMetadata'),
    // Stripe Connect fields for payouts to experts
    stripeTransferId: text('stripeTransferId').unique(),
    stripeTransferAmount: integer('stripeTransferAmount'),
    stripeTransferStatus: text('stripeTransferStatus', {
      enum: ['pending', 'processing', 'succeeded', 'failed'],
    }).default('pending'),
    stripeTransferScheduledAt: timestamp('stripeTransferScheduledAt'),
    stripePayoutId: text('stripe_payout_id').unique(),
    stripePayoutAmount: integer('stripe_payout_amount'),
    stripePayoutFailureCode: text('stripe_payout_failure_code'),
    stripePayoutFailureMessage: text('stripe_payout_failure_message'),
    stripePayoutPaidAt: timestamp('stripe_payout_paid_at'),
    lastProcessedAt: timestamp('lastProcessedAt'),
    // Idempotency flag to prevent duplicate calendar event creation during concurrent webhook retries
    calendarCreationClaimed: boolean('calendar_creation_claimed').default(false).notNull(),
    /** The Google Calendar event (expert's primary calendar), to remove it on cancellation. */
    googleCalendarEventId: text('google_calendar_event_id'),
    /** The pack whose code paid for this session; null otherwise. */
    packPurchaseId: uuid('pack_purchase_id'),
    /** Set when the expert cancelled the session: it no longer holds its slot. */
    cancelledAt: timestamp('cancelled_at'),
    /** Clerk user id of whoever cancelled it. */
    cancelledBy: text('cancelled_by'),
    cancellationReason: text('cancellation_reason', { enum: CANCELLATION_REASONS }),
    cancellationNote: text('cancellation_note'),
    /** What the client got back for this session (cents), from its own or its pack's payment. */
    refundedAmount: integer('refunded_amount').notNull().default(0),
    createdAt,
    updatedAt,
  },
  (table) => ({
    clerkUserIdIndex: index('meetings_clerkUserId_idx').on(table.clerkUserId),
    packPurchaseIdIndex: index('meetings_pack_purchase_id_idx').on(table.packPurchaseId),
    eventIdIndex: index('meetings_eventId_idx').on(table.eventId),
    paymentIntentIdIndex: index('meetings_paymentIntentId_idx').on(table.stripePaymentIntentId),
    sessionIdIndex: index('meetings_sessionId_idx').on(table.stripeSessionId),
    transferIdIndex: index('meetings_transferId_idx').on(table.stripeTransferId),
    payoutIdIndex: index('meetings_payoutId_idx').on(table.stripePayoutId),
    // Expert meetings by time (appointments list, payment conflict check, reminders)
    clerkUserIdStartTimeIndex: index('meetings_clerkUserId_startTime_idx').on(
      table.clerkUserId,
      table.startTime,
    ),
  }),
);

/**
 * Relationship definition for MeetingTable
 *
 * Establishes a many-to-one relationship with EventTable.
 * Each meeting is based on a specific event type.
 */
export const meetingRelations = relations(MeetingTable, ({ one }) => ({
  event: one(EventTable, {
    fields: [MeetingTable.eventId],
    references: [EventTable.id],
  }),
}));

/**
 * Categories table - defines categories for expert profiles
 *
 * Categories can be assigned as primary or secondary categories for expert profiles.
 * Hierarchical structure with parent-child relationships is supported via parentId.
 */
export const CategoryTable = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  description: text('description'),
  image: text('image'),
  parentId: uuid('parentId'),
  /** Name and description in other languages; originals are English. */
  translations: jsonb('translations')
    .$type<ContentTranslations<CategoryTranslatableField>>()
    .notNull()
    .default({}),
  createdAt,
  updatedAt,
});

/**
 * Profiles table - contains public-facing information about users
 *
 * Stores professional profile information for experts, including:
 * - Personal details (name, bio, headline)
 * - Social media links
 * - Verification status
 *
 * This data is used to build expert profile pages and listings.
 */
export const ProfileTable = pgTable(
  'profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clerkUserId: text('clerkUserId').notNull().unique(),
    profilePicture: text('profilePicture'),
    firstName: text('firstName').notNull(),
    lastName: text('lastName').notNull(),
    headline: text('headline'),
    shortBio: text('shortBio'),
    longBio: text('longBio'),
    primaryCategoryId: uuid('primaryCategoryId').references(() => CategoryTable.id),
    secondaryCategoryId: uuid('secondaryCategoryId').references(() => CategoryTable.id),
    socialLinks: json('socialLinks').$type<
      Array<{
        name: SocialMediaPlatform;
        url: string;
      }>
    >(),
    /** The language headline, bios and the expert's services are written in. */
    contentLocale: text('content_locale').notNull().default('en'),
    /** Languages the expert offers (profile shown in, and sessions held in). */
    languages: text('languages').array().notNull().default(['en', 'pt']),
    /** Headline and bios in other languages (see lib/i18n/content.ts). */
    translations: jsonb('translations')
      .$type<ContentTranslations<ProfileTranslatableField>>()
      .notNull()
      .default({}),
    isVerified: boolean('isVerified').notNull().default(false),
    isTopExpert: boolean('isTopExpert').notNull().default(false),
    published: boolean('published').notNull().default(false),
    // Practitioner Agreement tracking fields for legal compliance (GDPR, LGPD, SOC 2)
    practitionerAgreementAcceptedAt: timestamp('practitioner_agreement_accepted_at'),
    practitionerAgreementVersion: text('practitioner_agreement_version'),
    practitionerAgreementIpAddress: text('practitioner_agreement_ip_address'),
    order: integer('order').notNull().default(0),
    createdAt,
    updatedAt,
  },
  (table) => ({
    clerkUserIdIndex: index('profiles_clerkUserId_idx').on(table.clerkUserId),
  }),
);

/**
 * Relationship definition for ProfileTable
 *
 * Establishes relationships with:
 * - MeetingTable: A profile can be associated with multiple meetings
 * - EventTable: A profile can offer multiple event types
 * - UserTable: Each profile belongs to a single user
 */
export const profileRelations = relations(ProfileTable, ({ many, one }) => ({
  meetings: many(MeetingTable),
  events: many(EventTable),
  user: one(UserTable, {
    fields: [ProfileTable.clerkUserId],
    references: [UserTable.clerkUserId],
  }),
  primaryCategory: one(CategoryTable, {
    fields: [ProfileTable.primaryCategoryId],
    references: [CategoryTable.id],
    relationName: 'primaryCategory',
  }),
  secondaryCategory: one(CategoryTable, {
    fields: [ProfileTable.secondaryCategoryId],
    references: [CategoryTable.id],
    relationName: 'secondaryCategory',
  }),
}));

export const categoryRelations = relations(CategoryTable, ({ many, one }) => ({
  primaryProfiles: many(ProfileTable, { relationName: 'primaryCategory' }),
  secondaryProfiles: many(ProfileTable, { relationName: 'secondaryCategory' }),
  // Self-referencing relationships for category hierarchy
  parentCategory: one(CategoryTable, {
    fields: [CategoryTable.parentId],
    references: [CategoryTable.id],
    relationName: 'parentChild',
  }),
  childCategories: many(CategoryTable, { relationName: 'parentChild' }),
}));

/**
 * Enum defining possible subscription statuses for user subscriptions
 */
export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'active',
  'canceled',
  'incomplete',
  'incomplete_expired',
  'past_due',
  'trialing',
  'unpaid',
]);

/**
 * Users table - core entity representing users in the system
 *
 * Stores authentication and account information, including:
 * - Clerk authentication details
 * - Stripe customer information and subscription status
 * - Stripe Connect details for experts who receive payments
 * - User roles and basic profile information
 *
 * This table is the central hub connecting a user to their roles, profile,
 * events, and meetings.
 */
export const UserTable = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clerkUserId: text('clerkUserId').notNull().unique(),
    // Stripe customer fields for subscription management
    stripeCustomerId: text('stripeCustomerId').unique(),
    subscriptionId: text('subscriptionId'),
    subscriptionStatus: subscriptionStatusEnum('subscriptionStatus'),
    subscriptionPriceId: text('subscriptionPriceId'),
    subscriptionCurrentPeriodEnd: timestamp('subscriptionCurrentPeriodEnd'),
    subscriptionCanceledAt: timestamp('subscriptionCanceledAt'),
    hasHadSubscription: boolean('hasHadSubscription').default(false),
    // Basic user information
    email: text('email').notNull(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    imageUrl: text('image_url'),
    // Stripe Connect fields for experts receiving payments
    stripeConnectAccountId: text('stripe_connect_account_id'),
    stripeConnectDetailsSubmitted: boolean('stripe_connect_details_submitted').default(false),
    stripeConnectChargesEnabled: boolean('stripe_connect_charges_enabled').default(false),
    stripeConnectPayoutsEnabled: boolean('stripe_connect_payouts_enabled').default(false),
    stripeConnectOnboardingComplete: boolean('stripe_connect_onboarding_complete').default(false),
    stripeBankAccountLast4: text('stripe_bank_account_last4'),
    stripeBankName: text('stripe_bank_name'),
    // Identity verification fields
    stripeIdentityVerificationId: text('stripe_identity_verification_id'),
    stripeIdentityVerified: boolean('stripe_identity_verified').default(false),
    stripeIdentityVerificationStatus: text('stripe_identity_verification_status'),
    stripeIdentityVerificationLastChecked: timestamp('stripe_identity_verification_last_checked'),
    country: text('country').default('PT'),
    /** The expert area and expert emails language (en, pt, br, es); null = not chosen. */
    locale: text('locale'),
    // Onboarding and notification tracking
    welcomeEmailSentAt: timestamp('welcome_email_sent_at'),
    onboardingCompletedAt: timestamp('onboarding_completed_at'),
    createdAt,
    updatedAt,
  },
  (table) => ({
    clerkUserIdIndex: index('users_clerk_user_id_idx').on(table.clerkUserId),
    stripeCustomerIdIndex: index('users_stripe_customer_id_idx').on(table.stripeCustomerId),
    stripeIdentityVerificationIdIndex: index('users_stripe_identity_verification_id_idx').on(
      table.stripeIdentityVerificationId,
    ),
    // Looked up on every Stripe Connect `account.updated` webhook
    stripeConnectAccountIdIndex: index('users_stripe_connect_account_id_idx').on(
      table.stripeConnectAccountId,
    ),
  }),
);

/**
 * Relationship definition for UserTable
 *
 * Establishes relationships with:
 * - EventTable: A user can create multiple events
 * - MeetingTable: A user can participate in multiple meetings
 * - ProfileTable: Each user has one profile
 */
export const userRelations = relations(UserTable, ({ many, one }) => ({
  events: many(EventTable),
  meetings: many(MeetingTable),
  profile: one(ProfileTable),
}));

/**
 * Relationship definition for EventTable
 *
 * Establishes a many-to-one relationship with UserTable.
 * Each event is created by a specific user.
 */
export const eventRelations = relations(EventTable, ({ one }) => ({
  user: one(UserTable, {
    fields: [EventTable.clerkUserId],
    references: [UserTable.clerkUserId],
  }),
}));

/**
 * Records table - stores encrypted meeting records and notes
 *
 * Used to securely store sensitive information from meetings, such as:
 * - Encrypted content (meeting notes, diagnoses, recommendations)
 * - Encrypted metadata about the records
 * - Version tracking for change history
 *
 * Each record is associated with a specific meeting and expert.
 */
export const RecordTable = pgTable('records', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => MeetingTable.id, { onDelete: 'cascade' }),
  expertId: text('expert_id')
    .notNull()
    .references(() => UserTable.clerkUserId),
  guestEmail: text('guest_email').notNull(),
  encryptedContent: text('encrypted_content').notNull(),
  encryptedMetadata: text('encrypted_metadata'),
  lastModifiedAt: timestamp('last_modified_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  version: integer('version').default(1).notNull(),
});

/**
 * Relationship definition for RecordTable
 *
 * Establishes relationships with:
 * - MeetingTable: Each record belongs to a specific meeting
 * - UserTable: Each record is created by a specific expert
 */
export const recordsRelations = relations(RecordTable, ({ one }) => ({
  meeting: one(MeetingTable, {
    fields: [RecordTable.meetingId],
    references: [MeetingTable.id],
  }),
  expert: one(UserTable, {
    fields: [RecordTable.expertId],
    references: [UserTable.clerkUserId],
  }),
}));

/**
 * Payment Transfer table - stores information about payouts to experts
 *
 * Each record represents a payment that needs to be transferred to an expert's
 * Stripe Connect account. The transfer can be scheduled automatically (after
 * a delay from the session time) or require manual approval.
 */
// Define the enum for payment transfer status
export const paymentTransferStatusEnum = pgEnum(
  'payment_transfer_status_enum',
  PAYMENT_TRANSFER_STATUSES,
);

export const PaymentTransferTable = pgTable(
  'payment_transfers',
  {
    id: serial('id').primaryKey(),
    paymentIntentId: text('payment_intent_id').notNull(),
    checkoutSessionId: text('checkout_session_id').notNull(),
    eventId: text('event_id').notNull(),
    expertConnectAccountId: text('expert_connect_account_id').notNull(),
    expertClerkUserId: text('expert_clerk_user_id').notNull(),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull().default('eur'),
    platformFee: integer('platform_fee').notNull(),
    sessionStartTime: timestamp('session_start_time').notNull(),
    scheduledTransferTime: timestamp('scheduled_transfer_time').notNull(),
    status: paymentTransferStatusEnum('status').notNull().default(PAYMENT_TRANSFER_STATUS_PENDING),
    transferId: text('transfer_id'),
    payoutId: text('payout_id'),
    stripeErrorCode: text('stripe_error_code'),
    stripeErrorMessage: text('stripe_error_message'),
    retryCount: integer('retry_count').default(0),
    requiresApproval: boolean('requires_approval').default(false),
    adminUserId: text('admin_user_id'),
    adminNotes: text('admin_notes'),
    notifiedAt: timestamp('notified_at'),
    guestName: text('guest_name'),
    guestEmail: text('guest_email'),
    guestPhone: text('guest_phone'),
    serviceName: text('service_name'),
    created: timestamp('created').notNull().defaultNow(),
    updated: timestamp('updated').notNull().defaultNow(),
  },
  (table) => ({
    uniqueCheckoutSession: unique('payment_transfers_checkout_session_unique').on(
      table.checkoutSessionId,
    ),
    uniquePaymentIntent: unique('payment_transfers_payment_intent_unique').on(
      table.paymentIntentId,
    ),
    // Earnings dashboard: transfers per expert within a session date range
    expertSessionStartIndex: index('payment_transfers_expert_session_start_idx').on(
      table.expertClerkUserId,
      table.sessionStartTime,
    ),
    // Transfer/payout crons: transfers by status that are due
    statusScheduledTransferIndex: index('payment_transfers_status_scheduled_idx').on(
      table.status,
      table.scheduledTransferTime,
    ),
  }),
);

// Add the scheduling settings table
export const schedulingSettings = pgTable(
  'scheduling_settings',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(), // Clerk user ID
    beforeEventBuffer: integer('before_event_buffer').notNull().default(0), // in minutes
    afterEventBuffer: integer('after_event_buffer').notNull().default(0), // in minutes
    minimumNotice: integer('minimum_notice').notNull().default(0), // in minutes
    timeSlotInterval: integer('time_slot_interval').notNull().default(15), // in minutes
    bookingWindowDays: integer('booking_window_days').notNull().default(60), // number of days in advance that can be booked
    /**
     * "Ask for a time" on the booking page: 'off' (default), 'when_full'
     * (only when there are no open times), or 'always' (also under the calendar).
     */
    bookingRequests: text('booking_requests', { enum: ['off', 'when_full', 'always'] })
      .notNull()
      .default('off'),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => ({
    // Read on every booking page render and availability validation
    userIdIndex: index('scheduling_settings_user_id_idx').on(table.userId),
  }),
);

// Relations and types
export type SchedulingSettings = typeof schedulingSettings.$inferSelect;
export type NewSchedulingSettings = typeof schedulingSettings.$inferInsert;

// Export the relation
export const schedulingSettingsRelations = relations(schedulingSettings, () => ({
  // Add relations if needed
}));

export const BlockedDatesTable = pgTable(
  'blocked_dates',
  {
    id: serial('id').primaryKey(),
    clerkUserId: text('clerk_user_id').notNull(),
    date: date('date').notNull(),
    timezone: text('timezone').notNull().default('UTC'),
    reason: text('reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    clerkUserIdIndex: index('blocked_dates_clerk_user_id_idx').on(table.clerkUserId),
  }),
);

// Relations
export const blockedDatesRelations = relations(BlockedDatesTable, ({ one }) => ({
  schedule: one(ScheduleTable, {
    fields: [BlockedDatesTable.clerkUserId],
    references: [ScheduleTable.clerkUserId],
  }),
}));

/**
 * Slot Reservations table - temporary holds for appointment slots
 *
 * Each record represents a temporary hold on an appointment slot while a guest
 * completes the booking process. This prevents double-bookings during checkout.
 * Records are automatically cleaned up after expiration.
 */
export const SlotReservationTable = pgTable(
  'slot_reservations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => EventTable.id, { onDelete: 'cascade' }),
    clerkUserId: text('clerk_user_id').notNull(),
    guestEmail: text('guest_email').notNull(),
    /** The client's language when booking, for reminder/expiry emails. */
    locale: text('locale'),
    startTime: timestamp('start_time').notNull(),
    endTime: timestamp('end_time').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    stripePaymentIntentId: text('stripe_payment_intent_id').unique(),
    stripeSessionId: text('stripe_session_id').unique(),
    // Reminder tracking fields to prevent duplicate reminder emails
    gentleReminderSentAt: timestamp('gentle_reminder_sent_at'),
    urgentReminderSentAt: timestamp('urgent_reminder_sent_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    clerkUserIdIndex: index('slot_reservations_clerk_user_id_idx').on(table.clerkUserId),
    eventIdIndex: index('slot_reservations_event_id_idx').on(table.eventId),
    expiresAtIndex: index('slot_reservations_expires_at_idx').on(table.expiresAt),
    paymentIntentIdIndex: index('slot_reservations_payment_intent_id_idx').on(
      table.stripePaymentIntentId,
    ),
    sessionIdIndex: index('slot_reservations_session_id_idx').on(table.stripeSessionId),
    // Slot-level exclusivity: only one reservation per (event, time) at a time.
    // The transaction cleans expired rows before inserting, so this enforces that
    // concurrent guests cannot both hold the same slot.
    activeSlotUnique: unique('slot_reservations_active_slot_unique').on(
      table.eventId,
      table.startTime,
    ),
  }),
);

/**
 * Relationship definition for SlotReservationTable
 *
 * Establishes a many-to-one relationship with EventTable.
 * Each slot reservation is for a specific event type.
 */
export const slotReservationRelations = relations(SlotReservationTable, ({ one }) => ({
  event: one(EventTable, {
    fields: [SlotReservationTable.eventId],
    references: [EventTable.id],
  }),
}));

/**
 * Session Packs table - defines purchasable bundles of sessions for an event
 *
 * Experts can create packs (e.g., "5 sessions of Event X") at a discounted total price.
 * When purchased, a Stripe promotion code is generated for the buyer.
 */
export const SessionPackTable = pgTable(
  'session_packs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => EventTable.id, { onDelete: 'cascade' }),
    clerkUserId: text('clerk_user_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    /** Name and description in other languages (see lib/i18n/content.ts). */
    translations: jsonb('translations')
      .$type<ContentTranslations<PackTranslatableField>>()
      .notNull()
      .default({}),
    sessionsCount: integer('sessions_count').notNull(),
    price: integer('price').notNull(),
    currency: text('currency').notNull().default('eur'),
    stripeProductId: text('stripe_product_id'),
    stripePriceId: text('stripe_price_id'),
    isActive: boolean('is_active').notNull().default(true),
    expirationDays: integer('expiration_days').default(180),
    createdAt,
    updatedAt,
  },
  (table) => ({
    clerkUserIdIndex: index('session_packs_clerk_user_id_idx').on(table.clerkUserId),
    eventIdIndex: index('session_packs_event_id_idx').on(table.eventId),
  }),
);

export const sessionPackRelations = relations(SessionPackTable, ({ one, many }) => ({
  event: one(EventTable, {
    fields: [SessionPackTable.eventId],
    references: [EventTable.id],
  }),
  user: one(UserTable, {
    fields: [SessionPackTable.clerkUserId],
    references: [UserTable.clerkUserId],
  }),
  purchases: many(PackPurchaseTable),
}));

/**
 * Pack Purchases table - tracks individual pack purchases and their promo codes
 *
 * Each record represents a customer's purchase of a session pack.
 * Contains the Stripe promotion code that the customer uses to redeem sessions.
 */
export const packPurchaseStatusEnum = pgEnum('pack_purchase_status', [
  'active',
  'fully_redeemed',
  'expired',
  'cancelled',
]);

export const PackPurchaseTable = pgTable(
  'pack_purchases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    packId: uuid('pack_id')
      .notNull()
      .references(() => SessionPackTable.id),
    expertClerkUserId: text('expert_clerk_user_id'),
    buyerEmail: text('buyer_email').notNull(),
    buyerName: text('buyer_name'),
    buyerPhone: text('buyer_phone'),
    /** The buyer's language at checkout, for their emails. */
    locale: text('locale'),
    packNameSnapshot: text('pack_name_snapshot'),
    eventNameSnapshot: text('event_name_snapshot'),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSessionId: text('stripe_session_id').unique(),
    stripePaymentIntentId: text('stripe_payment_intent_id').unique(),
    stripeCouponId: text('stripe_coupon_id'),
    stripePromotionCodeId: text('stripe_promotion_code_id'),
    currency: text('currency'),
    grossAmount: integer('gross_amount'),
    platformFeeAmount: integer('platform_fee_amount'),
    netAmount: integer('net_amount'),
    promotionCode: text('promotion_code').notNull().unique(),
    maxRedemptions: integer('max_redemptions').notNull(),
    redemptionsUsed: integer('redemptions_used').notNull().default(0),
    expiresAt: timestamp('expires_at'),
    status: packPurchaseStatusEnum('status').notNull().default('active'),
    /**
     * The expert's share stays in their Stripe balance until the day after
     * the pack's first session (or its expiry), so a refund never has to
     * pull back money already sent to their bank. False for packs sold
     * before the hold existed (their money was paid out as usual).
     */
    payoutHeld: boolean('payout_held').notNull().default(false),
    /** What the buyer got back (cents); kept in sync with Stripe by the refund webhooks. */
    refundedAmount: integer('refunded_amount').notNull().default(0),
    stripeRefundId: text('stripe_refund_id'),
    cancelledAt: timestamp('cancelled_at'),
    cancellationReason: text('cancellation_reason', { enum: CANCELLATION_REASONS }),
    cancellationNote: text('cancellation_note'),
    createdAt,
    updatedAt,
  },
  (table) => ({
    packIdIndex: index('pack_purchases_pack_id_idx').on(table.packId),
    expertClerkUserIdIndex: index('pack_purchases_expert_clerk_user_id_idx').on(
      table.expertClerkUserId,
    ),
    buyerEmailIndex: index('pack_purchases_buyer_email_idx').on(table.buyerEmail),
    promotionCodeIndex: index('pack_purchases_promotion_code_idx').on(table.promotionCode),
    stripeSessionIdIndex: index('pack_purchases_stripe_session_id_idx').on(table.stripeSessionId),
  }),
);

export const packPurchaseRelations = relations(PackPurchaseTable, ({ one }) => ({
  pack: one(SessionPackTable, {
    fields: [PackPurchaseTable.packId],
    references: [SessionPackTable.id],
  }),
}));

/**
 * Stripe Processed Events table - prevents duplicate webhook processing.
 *
 * Stripe can deliver the same event multiple times (retries, network issues).
 * Inserting an event.id here before processing, and skipping on conflict,
 * ensures each event's side effects run at most once.
 */
export const StripeProcessedEventTable = pgTable('stripe_processed_events', {
  eventId: text('event_id').primaryKey(),
  eventType: text('event_type').notNull(),
  processedAt: timestamp('processed_at').notNull().defaultNow(),
});

/**
 * Short links (eleva.care/i/<code>) for long URLs, e.g. private booking links
 * whose signed token makes them hard to share. Redirects to `targetUrl`
 * until `expiresAt`.
 */
export const ShortLinkTable = pgTable(
  'short_links',
  {
    code: text('code').primaryKey(),
    targetUrl: text('target_url').notNull(),
    /** Clerk id of the expert who created it. */
    createdBy: text('created_by'),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => ({
    createdByIndex: index('short_links_created_by_idx').on(table.createdBy),
  }),
);

export const BOOKING_REQUEST_STATUSES = ['new', 'sent', 'declined'] as const;
export type BookingRequestStatus = (typeof BOOKING_REQUEST_STATUSES)[number];

/**
 * A client asking an expert for a time when none of the open times suit them
 * (or there are none). The expert answers with a private booking link for a
 * time that suits both, or declines.
 */
export const BookingRequestTable = pgTable(
  'booking_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expertClerkUserId: text('expert_clerk_user_id').notNull(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => EventTable.id, { onDelete: 'cascade' }),
    guestName: text('guest_name').notNull(),
    guestEmail: text('guest_email').notNull(),
    guestPhone: text('guest_phone'),
    /** 'mon'..'sun' */
    preferredDays: text('preferred_days').array().notNull().default([]),
    /** 'morning' | 'afternoon' | 'evening' */
    preferredTimes: text('preferred_times').array().notNull().default([]),
    notes: text('notes'),
    /** The client's timezone (IANA) and language, for the reply. */
    timezone: text('timezone'),
    locale: text('locale'),
    status: text('status', { enum: BOOKING_REQUEST_STATUSES }).notNull().default('new'),
    /** The time and link the expert offered. */
    offeredStartTime: timestamp('offered_start_time'),
    offeredLink: text('offered_link'),
    respondedAt: timestamp('responded_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => ({
    expertStatusIndex: index('booking_requests_expert_status_idx').on(
      table.expertClerkUserId,
      table.status,
    ),
    guestEmailIndex: index('booking_requests_guest_email_idx').on(table.guestEmail),
    /** One open request per client and service. */
    openRequestUnique: uniqueIndex('booking_requests_open_unique')
      .on(table.eventId, table.guestEmail)
      .where(sql`status = 'new'`),
  }),
);

export const bookingRequestRelations = relations(BookingRequestTable, ({ one }) => ({
  event: one(EventTable, {
    fields: [BookingRequestTable.eventId],
    references: [EventTable.id],
  }),
}));

export const CAMPAIGN_NOTE_STATUSES = ['draft', 'approved', 'declined'] as const;
export type CampaignNoteStatus = (typeof CAMPAIGN_NOTE_STATUSES)[number];

/**
 * An expert's personal note in a one-off email campaign to their past
 * clients (e.g. `christmas-2026`), in pt and en. Clients are only emailed
 * once the note is approved, by the expert or by an admin on their behalf.
 */
export const CampaignExpertNoteTable = pgTable(
  'campaign_expert_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaign: text('campaign').notNull(),
    expertClerkUserId: text('expert_clerk_user_id').notNull(),
    notePt: text('note_pt').notNull().default(''),
    noteEn: text('note_en').notNull().default(''),
    status: text('status', { enum: CAMPAIGN_NOTE_STATUSES }).notNull().default('draft'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** Clerk id of whoever approved: the expert, or an admin on their behalf. */
    approvedBy: text('approved_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    campaignExpertUnique: unique('campaign_expert_notes_campaign_expert_key').on(
      table.campaign,
      table.expertClerkUserId,
    ),
  }),
);

export const CAMPAIGN_SEND_STATUSES = ['sending', 'sent', 'failed'] as const;
export type CampaignSendStatus = (typeof CAMPAIGN_SEND_STATUSES)[number];

/**
 * One client of a campaign. Rows are created lazily: when an admin overrides
 * the language or excludes the client, and when the email is sent (the row
 * is claimed with `sending` first, so a second run never sends twice).
 */
export const CampaignRecipientTable = pgTable(
  'campaign_recipients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaign: text('campaign').notNull(),
    /** Lowercased. */
    email: text('email').notNull(),
    localeOverride: text('locale_override', { enum: ['pt', 'en'] }),
    excluded: boolean('excluded').notNull().default(false),
    sendStatus: text('send_status', { enum: CAMPAIGN_SEND_STATUSES }),
    resendId: text('resend_id'),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    campaignEmailUnique: unique('campaign_recipients_campaign_email_key').on(
      table.campaign,
      table.email,
    ),
  }),
);

/** Addresses that asked not to get marketing emails (campaigns). Lowercased. */
export const EmailUnsubscribeTable = pgTable('email_unsubscribes', {
  email: text('email').primaryKey(),
  /** What they unsubscribed from, e.g. `christmas-2026`. */
  source: text('source'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Who Eleva invoices for an expert's service fee: the person or company, tax
 * number, address and the mailbox that receives invoices. Written by the
 * expert (Account → Billing) or copied from Eleva's TOConline account, and
 * confirmed once by an admin before the first invoice. A later edit sets it
 * back to `pending`.
 */
export const ExpertBillingProfileTable = pgTable('expert_billing_profiles', {
  clerkUserId: text('clerk_user_id').primaryKey(),
  legalName: text('legal_name').notNull().default(''),
  /** No spaces or punctuation, upper case (a Portuguese NIF is 9 digits). */
  taxId: text('tax_id').notNull().default(''),
  addressLine: text('address_line').notNull().default(''),
  postcode: text('postcode').notNull().default(''),
  city: text('city').notNull().default(''),
  /** ISO 3166-1 alpha-2. */
  country: text('country').notNull().default('PT'),
  /** Lowercased. */
  invoiceEmail: text('invoice_email').notNull().default(''),
  /** The matching "cliente" in Eleva's TOConline account, once known. */
  toconlineCustomerId: text('toconline_customer_id'),
  status: text('status', { enum: BILLING_PROFILE_STATUSES }).notNull().default('pending'),
  source: text('source', { enum: BILLING_PROFILE_SOURCES }).notNull().default('expert'),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  /** Clerk id of the admin who confirmed the details. */
  confirmedBy: text('confirmed_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const FEE_INVOICE_ORIGINS = ['import', 'app'] as const;

/**
 * Eleva's invoice to an expert for the service fee of one paid session or
 * one pack sale (TOConline series ELEVA). One row per TOConline invoice.
 * Amounts are what TOConline holds, in cents. A row with neither a transfer
 * nor a pack is an invoice that could not be matched to a payment.
 */
export const PlatformFeeInvoiceTable = pgTable(
  'platform_fee_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expertClerkUserId: text('expert_clerk_user_id').notNull(),
    paymentTransferId: integer('payment_transfer_id').references(() => PaymentTransferTable.id),
    packPurchaseId: uuid('pack_purchase_id').references(() => PackPurchaseTable.id),
    /** The charge the fee was taken from; TOConline's `external_reference`. */
    stripeChargeId: text('stripe_charge_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    currency: text('currency').notNull().default('eur'),
    /** The fee, VAT included. */
    grossAmount: integer('gross_amount').notNull(),
    netAmount: integer('net_amount').notNull(),
    vatAmount: integer('vat_amount').notNull(),
    /** The date printed on the invoice (YYYY-MM-DD). */
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    status: text('status', { enum: FEE_INVOICE_STATUSES }).notNull().default('issued'),
    /** `import`: issued outside the app and read from TOConline. */
    origin: text('origin', { enum: FEE_INVOICE_ORIGINS }).notNull().default('app'),
    toconlineDocumentId: text('toconline_document_id').notNull(),
    /** e.g. "FT ELEVA/90". */
    toconlineDocumentNo: text('toconline_document_no').notNull(),
    toconlineCustomerId: text('toconline_customer_id'),
    toconlineReceiptId: text('toconline_receipt_id'),
    /** e.g. "RC ELEVA/90". */
    toconlineReceiptNo: text('toconline_receipt_no'),
    /** TOConline's `communication_status`: `success` once the tax authority has it. */
    atStatus: text('at_status'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => ({
    documentUnique: unique('platform_fee_invoices_toconline_document_key').on(
      table.toconlineDocumentId,
    ),
    transferUnique: unique('platform_fee_invoices_payment_transfer_key').on(
      table.paymentTransferId,
    ),
    packUnique: unique('platform_fee_invoices_pack_purchase_key').on(table.packPurchaseId),
    chargeUnique: unique('platform_fee_invoices_stripe_charge_key').on(table.stripeChargeId),
    expertDateIndex: index('platform_fee_invoices_expert_date_idx').on(
      table.expertClerkUserId,
      table.invoiceDate,
    ),
    paymentIntentIndex: index('platform_fee_invoices_payment_intent_idx').on(
      table.stripePaymentIntentId,
    ),
  }),
);

/**
 * What a client gave at checkout for their invoice: tax number, the name on
 * the payment and the billing address, with what they paid. One row per
 * paid Checkout (a session or a pack sale), copied from Stripe so the expert
 * can see it next to the payment. Only that payment's expert is shown it.
 */
export const ClientBillingDetailsTable = pgTable('client_billing_details', {
  /** Sessions and pack sales both keep their Checkout Session id. */
  stripeCheckoutSessionId: text('stripe_checkout_session_id').primaryKey(),
  stripePaymentIntentId: text('stripe_payment_intent_id'),
  /** What the client paid at this checkout, in cents. */
  amountTotal: integer('amount_total').notNull(),
  /** Refunded since, in cents (kept up to date by the refund webhook). */
  amountRefunded: integer('amount_refunded').notNull().default(0),
  currency: text('currency').notNull().default('eur'),
  /** No spaces or punctuation, upper case; empty when the client left none. */
  taxId: text('tax_id').notNull().default(''),
  billingName: text('billing_name').notNull().default(''),
  addressLine1: text('address_line1').notNull().default(''),
  addressLine2: text('address_line2').notNull().default(''),
  postcode: text('postcode').notNull().default(''),
  city: text('city').notNull().default(''),
  region: text('region').notNull().default(''),
  /** ISO 3166-1 alpha-2, or empty. */
  country: text('country').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
