/**
 * Shared utilities for appointment reminder cron jobs
 *
 * Contains common interfaces, queries, and formatting functions
 * used by both 24-hour and 1-hour reminder routes.
 *
 * @module lib/cron/appointment-utils
 *
 * @example
 * ```typescript
 * import {
 *   getUpcomingAppointments,
 *   formatDateTime,
 *   formatTimeUntilAppointment,
 * } from '@/lib/cron/appointment-utils';
 *
 * // Fetch appointments 24-25 hours from now
 * const appointments = await getUpcomingAppointments(24 * 60, 25 * 60);
 *
 * for (const apt of appointments) {
 *   const { datePart, timePart } = formatDateTime(
 *     apt.startTime,
 *     apt.expertTimezone,
 *     apt.expertLocale,
 *   );
 *   console.log(`Appointment: ${datePart} at ${timePart}`);
 * }
 * ```
 */
import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, ProfileTable, ScheduleTable, UserTable } from '@/drizzle/schema';
import { normalizeLocale } from '@/emails/utils/i18n';
import {
  type ContentLocale,
  contentLocaleTag,
  isContentLocale,
  localizeContent,
} from '@/lib/i18n/content';
import { resolveExpertLocale } from '@/lib/i18n/expert-locale';
import { bookingLocaleOrEnglish } from '@/lib/utils/locale';
import { and, between, eq } from 'drizzle-orm';

/**
 * Appointment data structure used by reminder cron jobs.
 *
 * Represents a fully-hydrated appointment with all necessary
 * information for sending reminders to both experts and patients.
 *
 * @interface Appointment
 *
 * @property {string} id - Unique meeting identifier (UUID)
 * @property {string} guestEmail - Patient/guest email address
 * @property {string} customerClerkId - Always 'guest' (patients don't have Clerk IDs)
 * @property {string} expertClerkId - Expert's Clerk user ID (for Novu notifications)
 * @property {string} customerName - Patient/guest display name
 * @property {string} expertName - Expert's full name
 * @property {string} appointmentType - Event/service name as the expert wrote it
 * @property {string} customerServiceName - Service name in the client's language
 * @property {string} expertServiceName - Service name in the expert's language
 * @property {Date} startTime - Appointment start time (UTC)
 * @property {Date} endTime - Appointment end time (UTC)
 * @property {number} durationMinutes - Duration of the appointment
 * @property {string} meetingUrl - Google Meet or video call URL
 * @property {ContentLocale} customerLocale - The client's language from the booking (en/pt/br/es)
 * @property {ContentLocale} expertLocale - The expert's language (their choice, else their country)
 * @property {string} customerTimezone - IANA timezone for patient (e.g., 'Europe/Lisbon')
 * @property {string} expertTimezone - IANA timezone for expert (from schedule or meeting)
 */
export interface Appointment {
  id: string;
  guestEmail: string;
  customerClerkId: string;
  expertClerkId: string;
  customerName: string;
  expertName: string;
  appointmentType: string;
  customerServiceName: string;
  expertServiceName: string;
  startTime: Date;
  endTime: Date;
  durationMinutes: number;
  meetingUrl: string;
  customerLocale: ContentLocale;
  expertLocale: ContentLocale;
  customerTimezone: string;
  expertTimezone: string;
}

/**
 * Determines locale based on country code.
 *
 * Maps ISO 3166-1 alpha-2 country codes to BCP 47 locale strings.
 * Defaults to 'en-US' for unknown countries.
 *
 * @param {string | null} country - ISO 3166-1 alpha-2 country code (e.g., 'PT', 'BR')
 * @returns {string} BCP 47 locale string (e.g., 'pt-PT', 'en-US')
 *
 * @example
 * ```typescript
 * getLocaleFromCountry('PT'); // 'pt-PT'
 * getLocaleFromCountry('BR'); // 'pt-BR'
 * getLocaleFromCountry('ES'); // 'es-ES'
 * getLocaleFromCountry('US'); // 'en-US'
 * getLocaleFromCountry(null); // 'en-US'
 * ```
 */
export function getLocaleFromCountry(country: string | null): string {
  switch (country?.toUpperCase()) {
    case 'PT':
      return 'pt-PT';
    case 'BR':
      return 'pt-BR';
    case 'ES':
      return 'es-ES';
    default:
      return 'en-US';
  }
}

/**
 * Formats a date into separate date and time parts for a given timezone and locale.
 *
 * Uses `Intl.DateTimeFormat` to produce localized, timezone-aware date strings.
 * Returns separate parts for flexible email template rendering.
 *
 * @param {Date} date - The date to format (UTC)
 * @param {string} timezone - IANA timezone identifier (e.g., 'Europe/Lisbon')
 * @param {string} locale - en / pt / br / es, or a BCP 47 tag (e.g., 'pt-PT', 'en-US')
 * @returns {{ datePart: string; timePart: string }} Formatted date and time strings
 *
 * @example
 * ```typescript
 * const apptTime = new Date('2026-01-25T10:30:00Z');
 *
 * // Portuguese format
 * formatDateTime(apptTime, 'Europe/Lisbon', 'pt-PT');
 * // { datePart: 'Saturday, 25 January 2026', timePart: '10:30 AM WET' }
 *
 * // English format
 * formatDateTime(apptTime, 'America/New_York', 'en-US');
 * // { datePart: 'Saturday, January 25, 2026', timePart: '05:30 AM EST' }
 * ```
 */
export function formatDateTime(
  date: Date,
  timezone: string,
  locale: string,
): { datePart: string; timePart: string } {
  // Our codes ('br' would be Breton to Intl; 'pt' means Brazil to Intl).
  const value = locale?.trim().toLowerCase();
  const intlLocale = isContentLocale(value) ? contentLocaleTag(value) : locale;
  const dateFormatter = new Intl.DateTimeFormat(intlLocale, {
    timeZone: timezone,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });

  const timeFormatter = new Intl.DateTimeFormat(intlLocale, {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    // The language's own clock (12h in English, 24h in pt/br/es).
    timeZoneName: 'short',
  });

  return {
    datePart: dateFormatter.format(date),
    timePart: timeFormatter.format(date),
  };
}

/**
 * Formats a human-readable "time until appointment" string.
 *
 * Produces localized strings like "in 1 hour", "in 12 hours", "tomorrow"
 * based on the time remaining until the appointment.
 *
 * @param {Date} appointmentTime - The appointment start time
 * @param {string} locale - BCP 47 locale string for translation
 * @returns {string} Human-readable time remaining (e.g., "in 1 hour", "em 1 hora")
 *
 * @example
 * ```typescript
 * const apptTime = new Date(Date.now() + 60 * 60 * 1000); // 1 hour from now
 *
 * formatTimeUntilAppointment(apptTime, 'en-US'); // 'in less than 1 hour'
 * formatTimeUntilAppointment(apptTime, 'pt-PT'); // 'em menos de 1 hora'
 * ```
 */
export function formatTimeUntilAppointment(appointmentTime: Date, locale: string): string {
  const now = new Date();
  const hoursUntil = Math.round((appointmentTime.getTime() - now.getTime()) / (1000 * 60 * 60));

  // en / pt / br / es ('br' and 'pt-BR' are Portuguese too)
  const lang = normalizeLocale(locale);
  const isPortuguese = lang === 'pt' || lang === 'br';

  // Handle past or immediate appointments (hoursUntil <= 0)
  if (hoursUntil <= 0) {
    if (isPortuguese) return 'agora';
    if (lang === 'es') return 'ahora';
    return 'now';
  }

  if (isPortuguese) {
    if (hoursUntil <= 1) return 'em menos de 1 hora';
    if (hoursUntil < 24) return `em ${hoursUntil} horas`;
    return 'amanhã';
  } else if (lang === 'es') {
    if (hoursUntil <= 1) return 'en menos de 1 hora';
    if (hoursUntil < 24) return `en ${hoursUntil} horas`;
    return 'mañana';
  } else {
    if (hoursUntil <= 1) return 'in less than 1 hour';
    if (hoursUntil < 24) return `in ${hoursUntil} hours`;
    return 'tomorrow';
  }
}

/**
 * "in 45 minutes" / "in 3 hours", in the reader's language (minute precision,
 * for the same-day reminder).
 */
export function formatTimeUntil(start: Date, locale: string, now = new Date()): string {
  const minutes = Math.max(1, Math.round((start.getTime() - now.getTime()) / 60_000));
  const hours = Math.round(minutes / 60);
  const lang = normalizeLocale(locale);
  if (lang === 'pt' || lang === 'br') {
    if (minutes < 60) return `em ${minutes} minutos`;
    return hours === 1 ? 'em 1 hora' : `em ${hours} horas`;
  }
  if (lang === 'es') {
    if (minutes < 60) return `en ${minutes} minutos`;
    return hours === 1 ? 'en 1 hora' : `en ${hours} horas`;
  }
  if (minutes < 60) return `in ${minutes} minutes`;
  return hours === 1 ? 'in 1 hour' : `in ${hours} hours`;
}

/**
 * Query database for appointments within a time window.
 *
 * Fetches confirmed (payment succeeded) appointments that start within
 * a specified time window. Joins with Event, User, and Schedule tables
 * to get full appointment context for notifications.
 *
 * @param {number} startOffsetMinutes - Minutes from now for window start
 * @param {number} endOffsetMinutes - Minutes from now for window end
 * @returns {Promise<Appointment[]>} Array of appointments needing reminders
 * @throws {Error} If database query fails
 *
 * @example
 * ```typescript
 * // Get appointments 24-25 hours from now (1-hour window)
 * const appointments = await getUpcomingAppointments(24 * 60, 25 * 60);
 *
 * // Get appointments 1-1.25 hours from now (15-minute window)
 * const urgentAppointments = await getUpcomingAppointments(60, 75);
 *
 * console.log(`Found ${appointments.length} appointments needing reminders`);
 * ```
 *
 * @remarks
 * - Only returns appointments with `stripePaymentStatus === 'succeeded'`
 * - Uses expert's schedule timezone if available, falls back to meeting timezone
 * - Client language: `meetings.locale` (English on rows booked before it was stored)
 * - Expert language: `users.locale`, else from their country (br kept for Brazil)
 * - Service names are localized for each side (originals in the expert's content language)
 */
export async function getUpcomingAppointments(
  startOffsetMinutes: number,
  endOffsetMinutes: number,
): Promise<Appointment[]> {
  try {
    const now = new Date();
    const windowStart = new Date(now.getTime() + startOffsetMinutes * 60 * 1000);
    const windowEnd = new Date(now.getTime() + endOffsetMinutes * 60 * 1000);

    // Query for meetings within the specified time window
    // Join with ScheduleTable to get expert's actual timezone
    const upcomingMeetings = await db
      .select({
        meetingId: MeetingTable.id,
        guestEmail: MeetingTable.guestEmail,
        guestName: MeetingTable.guestName,
        startTime: MeetingTable.startTime,
        endTime: MeetingTable.endTime,
        timezone: MeetingTable.timezone,
        meetingUrl: MeetingTable.meetingUrl,
        locale: MeetingTable.locale,
        eventName: EventTable.name,
        eventTranslations: EventTable.translations,
        eventDuration: EventTable.durationInMinutes,
        expertClerkId: EventTable.clerkUserId,
        // Expert info
        expertFirstName: UserTable.firstName,
        expertLastName: UserTable.lastName,
        expertCountry: UserTable.country,
        expertUserLocale: UserTable.locale,
        // The language the expert writes their services in, and offers
        expertContentLocale: ProfileTable.contentLocale,
        expertLanguages: ProfileTable.languages,
        // Expert's actual timezone from their schedule settings
        expertScheduleTimezone: ScheduleTable.timezone,
      })
      .from(MeetingTable)
      .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
      .innerJoin(UserTable, eq(UserTable.clerkUserId, EventTable.clerkUserId))
      .leftJoin(ProfileTable, eq(ProfileTable.clerkUserId, EventTable.clerkUserId))
      .leftJoin(ScheduleTable, eq(ScheduleTable.clerkUserId, EventTable.clerkUserId))
      .where(
        and(
          between(MeetingTable.startTime, windowStart, windowEnd),
          eq(MeetingTable.stripePaymentStatus, 'succeeded'), // Only confirmed appointments
        ),
      );

    console.log(
      `Found ${upcomingMeetings.length} appointments in window (${startOffsetMinutes}-${endOffsetMinutes} min)`,
    );

    // Transform the data to match the expected interface
    const appointments: Appointment[] = upcomingMeetings.map((meeting) => {
      const expertName =
        [meeting.expertFirstName, meeting.expertLastName].filter(Boolean).join(' ') || 'Expert';

      // Use expert's schedule timezone if available, otherwise fall back to meeting timezone
      const expertTimezone = meeting.expertScheduleTimezone || meeting.timezone;

      const customerLocale = bookingLocaleOrEnglish(meeting.locale);
      const expertLocale = resolveExpertLocale({
        locale: meeting.expertUserLocale,
        country: meeting.expertCountry,
      });
      const contentOptions = {
        sourceLocale: meeting.expertContentLocale ?? 'en',
        offered: meeting.expertLanguages ?? undefined,
      };
      const serviceNameIn = (locale: ContentLocale) =>
        localizeContent(
          { name: meeting.eventName, translations: meeting.eventTranslations },
          ['name'] as const,
          locale,
          contentOptions,
        ).name;

      return {
        id: meeting.meetingId,
        guestEmail: meeting.guestEmail,
        customerClerkId: 'guest', // Guests don't have Clerk IDs
        expertClerkId: meeting.expertClerkId,
        customerName: meeting.guestName,
        expertName,
        appointmentType: meeting.eventName,
        customerServiceName: serviceNameIn(customerLocale),
        expertServiceName: serviceNameIn(expertLocale),
        startTime: meeting.startTime,
        endTime: meeting.endTime,
        durationMinutes: meeting.eventDuration,
        meetingUrl: meeting.meetingUrl || `https://meet.eleva.care/${meeting.meetingId}`,
        customerLocale,
        expertLocale,
        customerTimezone: meeting.timezone, // Patient's timezone from booking
        expertTimezone, // Expert's actual timezone from schedule settings
      };
    });

    return appointments;
  } catch (error) {
    console.error('Error querying upcoming appointments:', error);
    throw error;
  }
}
