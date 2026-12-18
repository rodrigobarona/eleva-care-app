/**
 * Google Calendar Integration Service
 *
 * This module provides a service for integrating with Google Calendar API.
 * It handles OAuth authentication, event management, and meeting creation.
 * The service is implemented as a singleton to maintain a consistent instance
 * throughout the application.
 *
 * @module GoogleCalendarService
 */
import { emailDateParts } from '@/lib/integrations/email/dates';
import { triggerWorkflow } from '@/lib/integrations/email/trigger';
import { getGoogleAccessToken } from '@/server/utils/tokenUtils';
import { createClerkClient } from '@clerk/nextjs/server';
// Calendar-only client: the full `googleapis` package loads every Google API
// definition at import time, which slowed cold starts of the booking page,
// meetings actions and the Stripe webhook that import this module.
import { calendar, auth as googleAuth } from '@googleapis/calendar';
import { addMinutes } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import 'use-server';

/**
 * Validates if a timezone string is valid by attempting to use it with Intl.DateTimeFormat
 * @param tz Timezone string to validate
 * @returns Boolean indicating if the timezone is valid
 */
function isValidTimezone(tz: string): boolean {
  if (!tz) return false;

  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * GoogleCalendarService - Singleton service for Google Calendar integration
 *
 * This class manages Google Calendar operations including:
 * - OAuth authentication with Clerk
 * - Fetching calendar events
 * - Creating new calendar events with Google Meet
 * - Sending email notifications for appointments
 */
class GoogleCalendarService {
  private static instance: GoogleCalendarService | null = null;

  /**
   * Private constructor for singleton pattern
   */
  private constructor() {}

  /**
   * Get the singleton instance of GoogleCalendarService
   * @returns The GoogleCalendarService instance
   */
  static getInstance(): GoogleCalendarService {
    if (!GoogleCalendarService.instance) {
      GoogleCalendarService.instance = new GoogleCalendarService();
    }
    return GoogleCalendarService.instance;
  }

  /**
   * Gets an authenticated OAuth client for Google API
   *
   * Uses Clerk to obtain a Google OAuth token for the specified user,
   * then configures a Google OAuth client with the token
   *
   * @param clerkUserId Clerk user ID to obtain OAuth token for
   * @returns Configured Google OAuth client
   * @throws Error if no OAuth token found or unable to obtain client
   */
  async getOAuthClient(clerkUserId: string) {
    // Create Clerk client to access OAuth tokens
    const clerk = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });

    try {
      // Get OAuth token from Clerk
      const response = await clerk.users.getUserOauthAccessToken(clerkUserId, 'google');
      const token = response.data[0]?.token;

      if (!token) {
        throw new Error('No OAuth token found');
      }

      // Create and configure Google OAuth client
      const client = new googleAuth.OAuth2(
        process.env.GOOGLE_OAUTH_CLIENT_ID,
        process.env.GOOGLE_OAUTH_CLIENT_SECRET,
        process.env.GOOGLE_OAUTH_REDIRECT_URL,
      );

      client.setCredentials({ access_token: token });
      return client;
    } catch (error) {
      console.error('Error obtaining OAuth client:', error);
      throw new Error('Unable to obtain Google OAuth client');
    }
  }

  /**
   * Queries busy time ranges for a user's primary calendar within a time range
   *
   * Uses the Google Calendar FreeBusy API, which returns only busy/free time
   * ranges without exposing any event content (titles, descriptions, attendees).
   * Google handles filtering of transparent and cancelled events server-side.
   *
   * @param clerkUserId Clerk user ID to query availability for
   * @param options Object containing start and end dates for the time range
   * @returns Array of busy time ranges with start and end times
   */
  async getCalendarEventTimes(clerkUserId: string, { start, end }: { start: Date; end: Date }) {
    const oAuthClient = await this.getOAuthClient(clerkUserId);

    const response = await calendar('v3').freebusy.query({
      auth: oAuthClient,
      requestBody: {
        timeMin: start.toISOString(),
        timeMax: end.toISOString(),
        items: [{ id: 'primary' }],
      },
    });

    const busySlots = response.data.calendars?.['primary']?.busy ?? [];

    console.log('[GoogleCalendar] getCalendarEventTimes: found %d busy slots', busySlots.length);

    return busySlots
      .filter(
        (slot): slot is { start: string; end: string } => slot.start != null && slot.end != null,
      )
      .map((slot) => ({
        start: new Date(slot.start),
        end: new Date(slot.end),
      }));
  }

  /**
   * Creates a new calendar event with Google Meet integration
   *
   * This comprehensive method:
   * 1. Creates a Google Calendar event with Google Meet
   * 2. Shortens the Meet link using Dub.co
   * 3. Updates the event description with the shortened link
   * 4. Sends email notifications to both the expert and client
   *
   * @param params Event creation parameters
   * @param params.clerkUserId Clerk user ID of the calendar owner (expert)
   * @param params.guestName Name of the guest/client
   * @param params.guestEmail Email of the guest/client
   * @param params.startTime Start time of the appointment
   * @param params.guestNotes Optional notes from the guest
   * @param params.durationInMinutes Duration of the appointment in minutes
   * @param params.eventName Name/title of the event for the invite (English: the invite is in English)
   * @param params.clientEventName The event name in the client's language, for their email (defaults to eventName)
   * @param params.timezone Optional timezone for display formatting (falls back to UTC if invalid)
   * @param params.locale The client's language, for their confirmation email (defaults to 'en')
   * @returns Created calendar event data with additional meet link information
   */
  async createCalendarEvent({
    clerkUserId,
    guestName,
    guestEmail,
    guestPhone,
    startTime,
    guestNotes,
    durationInMinutes,
    eventName,
    clientEventName,
    timezone: providedTimezone,
    locale = 'en',
  }: {
    clerkUserId: string;
    guestName: string;
    guestEmail: string;
    guestPhone?: string | null;
    startTime: Date;
    guestNotes?: string | null;
    durationInMinutes: number;
    eventName: string;
    clientEventName?: string;
    timezone?: string;
    locale?: string;
  }) {
    // Get authenticated OAuth client
    const oAuthClient = await this.getOAuthClient(clerkUserId);

    // Get Clerk user information
    const clerk = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });
    const calendarUser = await clerk.users.getUser(clerkUserId);
    if (calendarUser.primaryEmailAddress == null) {
      throw new Error('Clerk user has no email');
    }

    // The invite (seen by both the expert and the client) is in English.
    const eventSummary = `${guestName} + ${calendarUser.fullName}: ${eventName}`;

    // Get timezone information
    let timezone = 'UTC';

    // First try the provided timezone
    if (providedTimezone && isValidTimezone(providedTimezone)) {
      timezone = providedTimezone;
    } else if (providedTimezone) {
      console.warn(`Invalid timezone provided: ${providedTimezone}, falling back to defaults`);
    }

    // If no valid timezone provided, try to get from other sources
    if (timezone === 'UTC') {
      try {
        // Try to get from Intl API first
        const detectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (detectedTimezone && isValidTimezone(detectedTimezone)) {
          timezone = detectedTimezone;
        }

        // Check if user has timezone stored in metadata (would override the default)
        if (
          calendarUser.privateMetadata &&
          typeof calendarUser.privateMetadata === 'object' &&
          calendarUser.privateMetadata.timezone
        ) {
          const metadataTimezone = calendarUser.privateMetadata.timezone as string;
          if (isValidTimezone(metadataTimezone)) {
            timezone = metadataTimezone;
          } else {
            console.warn(`Invalid timezone in user metadata: ${metadataTimezone}`);
          }
        }
      } catch (error) {
        console.warn('Error getting timezone, using UTC:', error);
      }
    }

    console.log('Using validated timezone:', timezone);

    // Format for display with the validated timezone
    // In the client's language and timezone (was always English).
    const startParts = emailDateParts(startTime, timezone, locale);
    const endParts = emailDateParts(addMinutes(startTime, durationInMinutes), timezone, locale);
    const appointmentDate = startParts.date;
    const appointmentTime = `${startParts.time} – ${endParts.time}`;
    const formattedDuration = `${durationInMinutes} min`;

    console.log('Creating calendar event with timezone:', {
      datetime: startTime.toISOString(),
      timezone,
      localizedTime: formatInTimeZone(startTime, timezone, 'PPpp'), // Log the localized time for debugging
      formattedDate: appointmentDate,
      formattedTime: appointmentTime,
    });

    // Create the actual calendar event
    const calendarEvent = await calendar('v3').events.insert({
      calendarId: 'primary',
      auth: oAuthClient,
      sendUpdates: 'all',
      requestBody: {
        // Set up attendees (guest and calendar owner)
        attendees: [
          {
            email: guestEmail,
            displayName: guestName,
            responseStatus: 'accepted',
          },
          {
            email: calendarUser.primaryEmailAddress.emailAddress,
            displayName: calendarUser.fullName,
            responseStatus: 'accepted',
            organizer: true,
            optional: false,
          },
        ],
        description: calendarDescription({ guestPhone, guestNotes }),
        start: {
          dateTime: startTime.toISOString(),
        },
        end: {
          dateTime: addMinutes(startTime, durationInMinutes).toISOString(),
        },
        summary: eventSummary,
        // Set up Google Meet integration
        conferenceData: {
          createRequest: {
            requestId: `${Date.now()}-${Math.random().toString(36).substring(7)}`,
            conferenceSolutionKey: { type: 'hangoutsMeet' },
          },
        },
        // Security and permissions settings
        guestsCanInviteOthers: false,
        guestsCanModify: false,
        guestsCanSeeOtherGuests: true,
        // Reminder settings - these apply to the calendar owner (expert)
        // Guests will receive standard calendar notifications based on their settings
        // Note: Google Calendar API doesn't allow setting reminders for guests directly
        // Guests will get notifications based on their Google Calendar preferences
        reminders: {
          useDefault: false,
          overrides: [
            { method: 'email', minutes: 60 }, // 1 hour before
            { method: 'email', minutes: 15 }, // 15 minutes before
            { method: 'popup', minutes: 5 }, // 5 minutes before
          ],
        },
      },
      conferenceDataVersion: 1,
    });

    // One link everywhere (invite, emails, success page): the Google Meet link
    // itself. No short link on another domain, which looked like a second meeting.
    const meetLink = calendarEvent.data.conferenceData?.conferenceId
      ? calendarEvent.data.hangoutLink || ''
      : '';

    try {
      const calendarEventId = calendarEvent?.data?.id || 'unknown';
      const expertFullName = calendarUser.fullName || 'Expert';

      // Expert notification is handled by createMeeting (appointment-confirmation workflow)
      // to avoid duplicate emails. Only send the patient/guest notification here.

      // Send patient notification via Novu workflow
      console.log('📧 Triggering Novu workflow for patient appointment confirmation:', {
        clientEmail: guestEmail,
        eventId: calendarEventId,
        eventSummary: eventSummary,
        timezone,
        locale,
      });

      const patientResult = await triggerWorkflow({
        workflowId: 'appointment-universal',
        to: {
          subscriberId: guestEmail, // Use email as subscriber ID for guests
          email: guestEmail,
          firstName: guestName.split(' ')[0],
          lastName: guestName.split(' ').slice(1).join(' ') || undefined,
        },
        payload: {
          eventType: 'confirmed',
          expertName: expertFullName,
          customerName: guestName,
          appointmentDate,
          appointmentTime,
          timezone,
          appointmentDuration: formattedDuration,
          serviceName: clientEventName || eventName,
          meetingUrl: meetLink || undefined,
          notes: guestNotes || undefined,
          locale,
          userSegment: 'patient',
          appointmentId: calendarEventId,
        },
        transactionId: `appt-patient-${calendarEventId}`,
      });

      if (patientResult) {
        console.log('✅ Patient appointment notification triggered via Novu:', {
          to: guestEmail,
          calendarEventId,
        });
      } else {
        console.error('❌ Failed to trigger patient appointment notification via Novu');
      }
    } catch (error) {
      console.error('❌ Error triggering appointment notifications via Novu:', {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
      });
      // Don't fail the whole operation if just the notification fails
    }

    return {
      ...calendarEvent.data,
      meetLink,
    };
  }

  /**
   * Deletes an event created by this service (e.g. when the booking that
   * created it could not be saved), notifying attendees of the cancellation.
   */
  async deleteCalendarEvent(clerkUserId: string, calendarEventId: string): Promise<void> {
    const oAuthClient = await this.getOAuthClient(clerkUserId);
    await calendar('v3').events.delete({
      calendarId: 'primary',
      eventId: calendarEventId,
      auth: oAuthClient,
      sendUpdates: 'all',
    });
  }

  /**
   * Removes a booked session's invite from the expert's calendar; Google
   * emails both attendees the cancellation. Meetings booked before the event
   * id was saved are found by their start time and the client's email (and
   * Meet link, when known).
   *
   * - `deleted`: removed now;
   * - `not_found`: no matching event (deleted by hand, or never created).
   *
   * Throws when Google can't be reached or the expert's token is missing.
   */
  async cancelMeetingEvent(meeting: {
    clerkUserId: string;
    googleCalendarEventId: string | null;
    startTime: Date;
    endTime: Date;
    guestEmail: string;
    meetingUrl: string | null;
  }): Promise<'deleted' | 'not_found'> {
    const oAuthClient = await this.getOAuthClient(meeting.clerkUserId);
    const events = calendar('v3').events;

    let eventId = meeting.googleCalendarEventId;
    if (!eventId) {
      const { data } = await events.list({
        calendarId: 'primary',
        auth: oAuthClient,
        timeMin: addMinutes(meeting.startTime, -1).toISOString(),
        timeMax: addMinutes(meeting.endTime, 1).toISOString(),
        singleEvents: true,
      });
      const guest = meeting.guestEmail.trim().toLowerCase();
      const match = (data.items ?? []).find(
        (item) =>
          item.status !== 'cancelled' &&
          item.start?.dateTime &&
          new Date(item.start.dateTime).getTime() === meeting.startTime.getTime() &&
          (item.attendees ?? []).some((a) => a.email?.trim().toLowerCase() === guest) &&
          (!meeting.meetingUrl || !item.hangoutLink || item.hangoutLink === meeting.meetingUrl),
      );
      eventId = match?.id ?? null;
    }
    if (!eventId) return 'not_found';

    try {
      await events.delete({
        calendarId: 'primary',
        eventId,
        auth: oAuthClient,
        sendUpdates: 'all',
      });
      return 'deleted';
    } catch (error) {
      // Already deleted (by hand, or by an earlier attempt).
      const status =
        (error as { code?: number; status?: number }).code ?? (error as { status?: number }).status;
      if (status === 404 || status === 410) return 'not_found';
      throw error;
    }
  }

  /**
   * Checks if a user has valid Google OAuth tokens
   *
   * Verifies that the specified user has connected their Google account
   * and that the OAuth tokens are available via Clerk
   *
   * @param userId Clerk user ID to check for valid tokens
   * @returns True if valid tokens exist, false otherwise
   */
  async hasValidTokens(userId: string): Promise<boolean> {
    try {
      const clerk = createClerkClient({
        secretKey: process.env.CLERK_SECRET_KEY,
      });
      const response = await clerk.users.getUserOauthAccessToken(userId, 'google');
      return !!response.data[0]?.token;
    } catch {
      return false;
    }
  }
}

export { GoogleCalendarService as default };

/**
 * Creates a new calendar event with Google Meet integration
 *
 * This is a convenience wrapper around the GoogleCalendarService.createCalendarEvent method
 *
 * @param params Event creation parameters
 * @param params.clerkUserId Clerk user ID of the calendar owner (expert)
 * @param params.guestName Name of the guest/client
 * @param params.guestEmail Email of the guest/client
 * @param params.startTime Start time of the appointment
 * @param params.guestNotes Optional notes from the guest
 * @param params.durationInMinutes Duration of the appointment in minutes
 * @param params.eventName Name/title of the event for the invite (English)
 * @param params.clientEventName The event name in the client's language, for their email
 * @param params.timezone Optional timezone for display formatting (falls back to UTC if invalid)
 * @param params.locale The client's language, for their confirmation email (defaults to 'en')
 * @returns Created calendar event data with additional meet link information
 */
export async function createCalendarEvent(params: {
  clerkUserId: string;
  guestName: string;
  guestEmail: string;
  guestPhone?: string | null;
  startTime: Date;
  guestNotes?: string | null;
  durationInMinutes: number;
  eventName: string;
  clientEventName?: string;
  timezone?: string;
  locale?: string;
}) {
  return GoogleCalendarService.getInstance().createCalendarEvent(params);
}

/**
 * Gets a Google Calendar client for a specific user
 *
 * Obtains an OAuth token via Clerk and creates a configured Google Calendar client
 *
 * @param userId Clerk user ID to create the client for
 * @returns Configured Google Calendar client
 * @throws Error if no access token found or client creation fails
 */
export async function getGoogleCalendarClient(userId: string) {
  try {
    const accessToken = await getGoogleAccessToken(userId);
    if (!accessToken) {
      throw new Error('No Google access token found');
    }

    const oauth2Client = new googleAuth.OAuth2();
    oauth2Client.setCredentials({ access_token: accessToken });

    return calendar({
      version: 'v3',
      auth: oauth2Client,
    });
  } catch (error) {
    console.error('[getGoogleCalendarClient] Error:', error);
    throw error;
  }
}

const CALENDAR_LABELS = {
  bookedVia: 'Booked on Eleva Care',
  phone: 'Phone',
  notes: 'Notes from the client',
} as const;

/**
 * The invite description both the expert and the client see. In English
 * (product decision): one invite is shared by people who may not share a
 * language; each gets their own email in their language.
 */
function calendarDescription({
  guestPhone,
  guestNotes,
}: {
  guestPhone?: string | null;
  guestNotes?: string | null;
}): string {
  const labels = CALENDAR_LABELS;
  return [
    labels.bookedVia,
    guestPhone ? `${labels.phone}: ${guestPhone}` : '',
    guestNotes ? `${labels.notes}:\n${guestNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
