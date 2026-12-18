import {
  AppointmentCancelledEmail,
  appointmentCancelledSubject,
} from '@/emails/appointments/appointment-cancelled';
import { appointmentConfirmationSubject } from '@/emails/appointments/appointment-confirmation';
import { appointmentReminderSubject } from '@/emails/appointments/appointment-reminder';
import { bookingRequestDeclinedSubject } from '@/emails/booking-requests/booking-request-declined';
import { bookingRequestReceivedSubject } from '@/emails/booking-requests/booking-request-received';
import { bookingRequestReplySubject } from '@/emails/booking-requests/booking-request-reply';
import { bookingRequestSentSubject } from '@/emails/booking-requests/booking-request-sent';
import { expertNewAppointmentSubject } from '@/emails/experts/expert-new-appointment';
import { marketplaceEventSubject } from '@/emails/experts/marketplace-event';
import { myPacksLinkSubject } from '@/emails/packs/my-packs-link';
import { PackCancelledEmail, packCancelledSubject } from '@/emails/packs/pack-cancelled';
import { packPurchaseConfirmationSubject } from '@/emails/packs/pack-purchase-confirmation';
import { packSessionUsedSubject } from '@/emails/packs/pack-session-used';
import { ExpertPayoutNotificationTemplate } from '@/emails/payments';
import { expertPayoutNotificationSubject } from '@/emails/payments/expert-payout-notification';
import { multibancoPaymentReminderSubject } from '@/emails/payments/multibanco-payment-reminder';
import { paymentConfirmationSubject } from '@/emails/payments/payment-confirmation';
import { refundNotificationSubject } from '@/emails/payments/refund-notification';
import { reservationExpiredSubject } from '@/emails/payments/reservation-expired';
import { normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { CANCELLATION_REASONS } from '@/lib/constants/cancellations';
import { elevaEmailService } from '@/lib/integrations/email/email-service';
import { workflow } from '@/lib/integrations/email/workflow';
import { render } from '@react-email/render';
import React from 'react';
import { z } from 'zod';

import {
  getAppointmentLinks,
  getPaymentLinks,
  getSecurityLinks,
  getUserLifecycleLinks,
} from './notification-links';

// EMAIL WORKFLOWS
// Each workflow validates its payload and builds one email. They run in our
// own code (lib/integrations/email) and are sent with Resend; in-app steps
// are kept from the Novu days but do nothing.

// Copy for the payment-universal emails that have no template of their own
// (en / pt / br / es; `normalizeLocale` keeps Brazilian Portuguese as 'br').
const PAYMENT_FAILED_COPY: Record<
  SupportedLocale,
  { subject: (amount: string) => string; message: string }
> = {
  en: {
    subject: (amount) => `❌ Payment Failed - ${amount}`,
    message:
      'Your payment could not be processed. Please try again or use a different payment method.',
  },
  pt: {
    subject: (amount) => `❌ Falha no pagamento - ${amount}`,
    message:
      'Não foi possível processar o seu pagamento. Tente novamente ou use outro método de pagamento.',
  },
  br: {
    subject: (amount) => `❌ Pagamento não aprovado - ${amount}`,
    message:
      'Não foi possível processar seu pagamento. Tente novamente ou use outra forma de pagamento.',
  },
  es: {
    subject: (amount) => `❌ No se ha podido realizar el pago - ${amount}`,
    message: 'No se ha podido procesar tu pago. Inténtalo de nuevo o usa otro método de pago.',
  },
};

const PAYMENT_PENDING_COPY: Record<
  SupportedLocale,
  { subject: string; hello: (name: string) => string; body: string }
> = {
  en: {
    subject: '⏳ Processing your Multibanco payment',
    hello: (name) => (name ? `Hello ${name},` : 'Hello,'),
    body: "We've received your Multibanco payment confirmation. We're now waiting for the funds to clear from your bank — this is a normal step and your booking remains reserved. We'll send the final confirmation as soon as the funds arrive (usually within 4 business days).",
  },
  pt: {
    subject: '⏳ A processar o seu pagamento Multibanco',
    hello: (name) => (name ? `Olá ${name},` : 'Olá,'),
    body: 'Recebemos a confirmação do seu pagamento Multibanco. Estamos a aguardar que o seu banco transfira o valor — é um passo normal e a sua marcação continua reservada. Enviaremos a confirmação final assim que o valor for recebido (normalmente no prazo de 4 dias úteis).',
  },
  br: {
    subject: '⏳ Processando seu pagamento Multibanco',
    hello: (name) => (name ? `Olá ${name},` : 'Olá,'),
    body: 'Recebemos a confirmação do seu pagamento via Multibanco. Agora estamos aguardando a compensação do valor pelo seu banco — isso é normal e seu agendamento continua reservado. Enviaremos a confirmação final assim que o valor for compensado (normalmente em até 4 dias úteis).',
  },
  es: {
    subject: '⏳ Estamos procesando tu pago Multibanco',
    hello: (name) => (name ? `Hola, ${name}:` : 'Hola:'),
    body: 'Hemos recibido la confirmación de tu pago Multibanco. Ahora estamos esperando a que tu banco transfiera el importe — es un paso normal y tu reserva sigue activa. Te enviaremos la confirmación final en cuanto lo recibamos (normalmente en un plazo de 4 días laborables).',
  },
};

const PAYMENT_GENERIC_SUBJECT: Record<SupportedLocale, (amount: string) => string> = {
  en: (amount) => `Payment update - ${amount}`,
  pt: (amount) => `Atualização do pagamento - ${amount}`,
  br: (amount) => `Atualização do pagamento - ${amount}`,
  es: (amount) => `Actualización del pago - ${amount}`,
};

const APPOINTMENT_UPDATE_SUBJECT: Record<SupportedLocale, (service: string) => string> = {
  en: (service) => `Appointment update - ${service}`,
  pt: (service) => `Atualização da consulta - ${service}`,
  br: (service) => `Atualização da consulta - ${service}`,
  es: (service) => `Actualización de la cita - ${service}`,
};

const APPOINTMENT_FALLBACK_SERVICE: Record<SupportedLocale, string> = {
  en: 'Your appointment',
  pt: 'A sua consulta',
  br: 'Sua consulta',
  es: 'Tu cita',
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

// 1. User Lifecycle Workflow
export const userLifecycleWorkflow = workflow(
  'user-lifecycle',
  async ({ payload, step }) => {
    await step.inApp('welcome-notification', async () => {
      const links = getUserLifecycleLinks(payload.userSegment);
      const displayName = payload.firstName || payload.userName || 'there';

      return {
        subject: `Welcome to Eleva Care! 🎉`,
        body: `Welcome ${displayName}! We're excited to have you join our healthcare community.`,
        ...links,
        data: {
          userName: payload.userName,
          firstName: payload.firstName,
          email: payload.email,
        },
      };
    });

    await step.email('welcome-email', async () => {
      // Defensive guard: only the actual onboarding events should render
      // the welcome email body. Any other `eventType` reaching this
      // workflow is a routing bug — a real "account-updated" or payment
      // event must go through `expert-management` (or another dedicated
      // workflow), never here. We deliberately render an empty body and
      // log instead of shipping a misleading "Welcome to Eleva Care!"
      // for arbitrary triggers (the original bug this guard prevents).
      const eventType = payload.eventType ?? 'welcome';
      if (eventType !== 'welcome' && eventType !== 'user-created') {
        // Throwing stops the send and reports it (see lib/integrations/email/send.ts).
        throw new Error(
          `[user-lifecycle] No welcome email for eventType "${eventType}": route it through a dedicated workflow (e.g. expert-management).`,
        );
      }

      const emailBody = await elevaEmailService.renderWelcomeEmail({
        userName: payload.userName || payload.firstName || 'User',
        firstName: payload.firstName || payload.userName || 'User',
        dashboardUrl: '/dashboard',
        locale: payload.locale || 'en',
        userSegment: payload.userSegment || 'patient',
        templateVariant: payload.templateVariant || 'default',
      });

      return {
        subject: `Welcome to Eleva Care - Your Healthcare Journey Starts Here! 🎉`,
        body: emailBody,
      };
    });
  },
  {
    name: 'Account & User Updates',
    description: 'Welcome messages and account-related notifications',
    payloadSchema: z.object({
      eventType: z.enum(['welcome', 'user-created']).optional(),
      userName: z.string(),
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      email: z.string().email().optional(),
      locale: z.string().optional().default('en'),
      userSegment: z.enum(['patient', 'expert', 'admin']).optional().default('patient'),
      templateVariant: z
        .enum(['default', 'urgent', 'reminder', 'minimal', 'branded'])
        .optional()
        .default('default'),
    }),
    tags: ['user-lifecycle'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// 2. Security & Authentication Workflow
export const securityAuthWorkflow = workflow(
  'security-auth',
  async ({ payload, step }) => {
    await step.inApp('security-alert', async () => {
      const links = getSecurityLinks(payload.alertType || payload.eventType);

      return {
        subject: `🔒 Security Alert`,
        body: `Security alert for your account: ${payload.message || 'Unusual activity detected'}`,
        ...links,
        data: {
          alertType: payload.alertType || 'security-event',
          deviceInfo: payload.deviceInfo || 'Unknown device',
          userId: payload.userId || 'Unknown user',
          eventType: payload.eventType || 'security-alert',
          timestamp: new Date().toISOString(),
        },
      };
    });

    await step.email('security-email', async () => {
      // Import the security alert email template
      const { render } = await import('@react-email/render');
      const { SecurityAlertEmailTemplate } = await import('@/emails');

      // Render the email template with the payload data
      const emailHtml = await render(
        SecurityAlertEmailTemplate({
          userName: payload.userName,
          alertType: payload.alertType || 'Security Alert',
          message: payload.message || 'We detected unusual activity on your account.',
          deviceInfo: payload.deviceInfo || 'Unknown device',
          location: payload.location,
          timestamp: payload.timestamp || new Date().toLocaleString(),
          actionUrl: payload.actionUrl || 'https://eleva.care/account/security',
          locale: payload.locale || 'en',
        }),
      );

      return {
        subject: `🔒 Security Alert - ${payload.alertType || 'Eleva Care'}`,
        body: emailHtml,
      };
    });
  },
  {
    name: 'Security & Authentication',
    description: 'Security-related alerts and notifications',
    payloadSchema: z.object({
      eventType: z
        .enum([
          'security-alert',
          'account-verification',
          'recent-login',
          'session.created',
          'session.ended',
          'session.removed',
        ])
        .optional(),
      userId: z.string().optional(),
      userName: z.string().optional(),
      alertType: z.string().optional(),
      verificationUrl: z.string().optional(),
      deviceInfo: z.string().optional(),
      location: z.string().optional(),
      timestamp: z.string().optional(),
      actionUrl: z.string().optional(),
      message: z.string().optional(),
      locale: z.string().optional().default('en'),
      userSegment: z.enum(['patient', 'expert', 'admin']).optional().default('patient'),
      country: z.string().optional(),
    }),
    tags: ['security'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// 3. Payment Universal Workflow
export const paymentWorkflow = workflow(
  'payment-universal',
  async ({ payload, step }) => {
    await step.inApp('payment-notification', async () => {
      const links = getPaymentLinks(payload.eventType || 'pending', payload.transactionId);

      return {
        subject: `💳 Payment ${payload.eventType}: ${payload.amount} ${payload.currency || 'EUR'}`,
        body: `${payload.message || `Payment ${payload.eventType} for ${payload.amount}`}`,
        ...links,
        data: {
          eventType: payload.eventType,
          amount: payload.amount,
          currency: payload.currency,
          transactionId: payload.transactionId,
          customerName: payload.customerName,
        },
      };
    });

    await step.email('payment-email', async () => {
      let emailBody: string;
      let subject: string;

      if (payload.eventType === 'success' || payload.eventType === 'confirmed') {
        // Use payment confirmation template. We forward paymentMethod and
        // appointmentUrl so the email shows the actual payment method
        // (e.g. "MB WAY") and a "Join Appointment" CTA. We deliberately do
        // NOT forward `transactionId` (an opaque `pi_...` id is noise to
        // the customer) or `receiptUrl` (Stripe already auto-emails its
        // own receipt; a second CTA would be redundant). The fields are
        // still on the workflow payload for in-app notifications and
        // idempotency — they're just not rendered in the email body.
        emailBody = await elevaEmailService.renderPaymentConfirmation({
          customerName: payload.customerName,
          amount: payload.amount,
          currency: payload.currency || 'EUR',
          paymentMethod: payload.paymentMethod,
          appointmentUrl: payload.appointmentUrl,
          appointmentDetails: payload.appointmentDetails
            ? {
                service: payload.appointmentDetails.service,
                expert: payload.appointmentDetails.expert,
                date: payload.appointmentDetails.date,
                time: payload.appointmentDetails.time,
                duration: payload.appointmentDetails.duration || '60 minutes',
              }
            : undefined,
          locale: payload.locale || 'en',
          userSegment: payload.userSegment || 'patient',
          templateVariant: payload.templateVariant || 'default',
        });
        // Same subject builder as the template's <title>: en / pt / es / br.
        subject = paymentConfirmationSubject({
          amount: payload.amount,
          currency: payload.currency || 'EUR',
          serviceName: payload.appointmentDetails?.service,
          locale: payload.locale,
        });
      } else if (payload.eventType === 'multibanco-reminder') {
        // Use Multibanco payment reminder template. Forward the
        // hostedVoucherUrl + timezone + customerNotes + daysRemaining now
        // that the helper signature accepts them — without these the "Pay
        // now" CTA was hidden by the template's conditional render.
        emailBody = await elevaEmailService.renderMultibancoPaymentReminder({
          customerName: payload.customerName,
          entity: payload.multibancoEntity || '',
          reference: payload.multibancoReference || '',
          amount: payload.amount,
          expiresAt: payload.expiresAt || '',
          hostedVoucherUrl: payload.hostedVoucherUrl,
          timezone: payload.timezone,
          customerNotes: payload.customerNotes,
          appointmentDetails: payload.appointmentDetails
            ? {
                service: payload.appointmentDetails.service,
                expert: payload.appointmentDetails.expert,
                date: payload.appointmentDetails.date,
                time: payload.appointmentDetails.time,
                duration: payload.appointmentDetails.duration || '60 minutes',
              }
            : undefined,
          reminderType: payload.reminderType || 'gentle',
          daysRemaining: payload.daysRemaining,
          locale: payload.locale || 'en',
          userSegment: payload.userSegment || 'patient',
          templateVariant: payload.templateVariant || 'reminder',
        });
        subject = multibancoPaymentReminderSubject({
          serviceName: payload.appointmentDetails?.service,
          reminderType: payload.reminderType || 'gentle',
          daysRemaining: payload.daysRemaining,
          locale: payload.locale,
        });
      } else if (payload.eventType === 'refunded') {
        // Use refund notification template
        emailBody = await elevaEmailService.renderRefundNotification({
          customerName: payload.customerName,
          expertName: payload.refundDetails?.expertName || payload.appointmentDetails?.expert || '',
          serviceName: payload.refundDetails?.serviceName || payload.appointmentDetails?.service,
          appointmentDate:
            payload.refundDetails?.appointmentDate || payload.appointmentDetails?.date || '',
          appointmentTime:
            payload.refundDetails?.appointmentTime || payload.appointmentDetails?.time || '',
          originalAmount: payload.refundDetails?.originalAmount || payload.amount,
          refundAmount: payload.amount,
          currency: payload.currency || 'EUR',
          refundReason: payload.refundDetails?.refundReason || 'Appointment conflict',
          transactionId: payload.transactionId,
          locale: payload.locale || 'en',
        });
        subject = refundNotificationSubject({ locale: payload.locale });
      } else if (payload.eventType === 'failed') {
        const failedLocale = normalizeLocale(payload.locale);
        const failedCopy = PAYMENT_FAILED_COPY[failedLocale];
        // A short message in the client's language (the generic renderer
        // falls back to a raw key/value dump while template selection is off).
        emailBody = `<div style="font-family: system-ui, sans-serif; line-height: 1.6; color: #1F2937;">
  <p>${escapeHtml(PAYMENT_PENDING_COPY[failedLocale].hello((payload.customerName || '').trim()))}</p>
  <p>${escapeHtml(payload.message || failedCopy.message)}</p>
  <p style="color: #6B7280; font-size: 14px;">— Eleva Care</p>
</div>`;
        subject = failedCopy.subject(`${payload.currency || 'EUR'} ${payload.amount}`);
      } else if (payload.eventType === 'pending') {
        // `pending` fires when a Multibanco voucher's 7-day payment window
        // closed and Stripe is now confirming the funds in its 4-day
        // settlement buffer (see `handlePaymentIntentProcessing` in
        // `app/api/webhooks/stripe/handlers/payment.ts`). The patient has
        // already paid — they just need to know we're processing. The
        // in-app notification (above) already conveys this; the email is
        // a minimal "we're confirming your payment" message rather than
        // the generic HTML fallback that would otherwise render here.
        const pendingCopy = PAYMENT_PENDING_COPY[normalizeLocale(payload.locale)];
        emailBody = `<div style="font-family: system-ui, sans-serif; line-height: 1.6; color: #1F2937;">
  <p>${escapeHtml(pendingCopy.hello((payload.customerName || '').trim()))}</p>
  <p>${pendingCopy.body}</p>
  <p style="color: #6B7280; font-size: 14px;">— Eleva Care</p>
</div>`;
        subject = pendingCopy.subject;
      } else {
        // Use generic email renderer for other payment events
        emailBody = await elevaEmailService.renderGenericEmail({
          templateName: 'payment-notification',
          subject: `Payment ${payload.eventType}`,
          templateData: {
            eventType: payload.eventType,
            amount: payload.amount,
            currency: payload.currency,
            customerName: payload.customerName,
            message: payload.message,
          },
          locale: payload.locale || 'en',
          userSegment: payload.userSegment || 'patient',
          templateVariant: payload.templateVariant || 'default',
        });
        subject = PAYMENT_GENERIC_SUBJECT[normalizeLocale(payload.locale)](
          `${payload.currency || 'EUR'} ${payload.amount}`,
        );
      }

      return {
        subject,
        body: emailBody,
      };
    });
  },
  {
    name: 'Payment Processing',
    description: 'Payment confirmations, failures, and reminders',
    payloadSchema: z.object({
      eventType: z
        .enum([
          'success',
          'failed',
          'pending',
          'confirmed',
          'refunded',
          'cancelled',
          'disputed',
          'multibanco-reminder',
        ])
        .optional(),
      amount: z.string(),
      currency: z.string().optional().default('EUR'),
      transactionId: z.string().optional(),
      customerName: z.string(),
      message: z.string().optional(),
      // Payment-confirmation extras
      paymentMethod: z.string().optional(),
      appointmentUrl: z.string().optional(),
      receiptUrl: z.string().optional(),
      // Multibanco specific fields
      multibancoEntity: z.string().optional(),
      multibancoReference: z.string().optional(),
      expiresAt: z.string().optional(),
      hostedVoucherUrl: z.string().optional(),
      timezone: z.string().optional(),
      customerNotes: z.string().optional(),
      reminderType: z.enum(['gentle', 'urgent']).optional(),
      daysRemaining: z.number().optional(),
      // Appointment details
      appointmentDetails: z
        .object({
          service: z.string(),
          expert: z.string(),
          date: z.string(),
          time: z.string(),
          duration: z.string().optional(),
        })
        .optional(),
      // Refund specific details
      refundDetails: z
        .object({
          expertName: z.string().optional(),
          serviceName: z.string().optional(),
          appointmentDate: z.string().optional(),
          appointmentTime: z.string().optional(),
          originalAmount: z.string().optional(),
          refundReason: z.string().optional(),
        })
        .optional(),
      locale: z.string().optional().default('en'),
      userSegment: z.enum(['patient', 'expert', 'admin']).optional().default('patient'),
      templateVariant: z
        .enum(['default', 'urgent', 'reminder', 'minimal', 'branded'])
        .optional()
        .default('default'),
    }),
    tags: ['payments'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// 4. Expert Management Workflow
export const expertManagementWorkflow = workflow(
  'expert-management',
  async ({ payload, step }) => {
    await step.inApp('expert-notification', async () => ({
      subject: `👩‍⚕️ ${payload.notificationType}: ${payload.expertName}`,
      body: `${payload.message || `Expert notification for ${payload.expertName}`}`,
      data: {
        notificationType: payload.notificationType,
        expertName: payload.expertName,
        amount: payload.amount,
        payoutDate: payload.payoutDate,
      },
    }));

    await step.email('expert-email', async () => {
      let emailBody: string;

      if (
        payload.notificationType === 'payout-processed' ||
        payload.notificationType === 'payout-notification'
      ) {
        // Use expert payout notification template
        emailBody = await elevaEmailService.renderExpertPayoutNotification({
          expertName: payload.expertName,
          amount: payload.amount || '0',
          currency: payload.currency || 'EUR',
          payoutDate: payload.payoutDate || new Date().toISOString(),
          payoutMethod: payload.payoutMethod || 'Bank Transfer',
          transactionId: payload.transactionId,
          locale: payload.locale || 'en',
          userSegment: 'expert',
          templateVariant: payload.templateVariant || 'default',
        });
      } else {
        // Use general expert notification template
        emailBody = await elevaEmailService.renderExpertNotification({
          expertName: payload.expertName,
          notificationType: payload.notificationType,
          message: payload.message || `Expert notification: ${payload.notificationType}`,
          actionUrl: payload.actionUrl,
          actionText: payload.actionText,
          locale: payload.locale || 'en',
          userSegment: 'expert',
          templateVariant: payload.templateVariant || 'default',
        });
      }

      return {
        subject: `Expert ${payload.notificationType} - ${payload.expertName}`,
        body: emailBody,
      };
    });
  },
  {
    name: 'Expert Management',
    description: 'Expert-related notifications including payouts and account updates',
    payloadSchema: z.object({
      notificationType: z.enum([
        'payout-processed',
        'payout-notification',
        'account-update',
        'verification-required',
      ]),
      expertName: z.string(),
      message: z.string().optional(),
      amount: z.string().optional(),
      currency: z.string().optional().default('EUR'),
      payoutDate: z.string().optional(),
      payoutMethod: z.string().optional(),
      transactionId: z.string().optional(),
      actionUrl: z.string().optional(),
      actionText: z.string().optional(),
      locale: z.string().optional().default('en'),
      templateVariant: z
        .enum(['default', 'urgent', 'reminder', 'minimal', 'branded'])
        .optional()
        .default('default'),
    }),
    tags: ['expert-management'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// 5. Appointment Universal Workflow
export const appointmentWorkflow = workflow(
  'appointment-universal',
  async ({ payload, step }) => {
    await step.inApp('appointment-notification', async () => {
      const links = getAppointmentLinks(
        payload.eventType || 'update',
        payload.meetingUrl,
        payload.appointmentId,
      );

      return {
        subject: `📅 Appointment ${payload.eventType}: ${payload.serviceName || 'Your Appointment'}`,
        body: `${payload.message || `Appointment update with ${payload.expertName}`}`,
        ...links,
        data: {
          eventType: payload.eventType,
          expertName: payload.expertName,
          customerName: payload.customerName,
          appointmentDate: payload.appointmentDate,
          appointmentTime: payload.appointmentTime,
          serviceName: payload.serviceName,
          appointmentId: payload.appointmentId,
        },
      };
    });

    await step.email('appointment-email', async () => {
      let emailBody: string;
      let subject: string;
      const isExpert = payload.userSegment === 'expert';

      if (payload.eventType === 'reminder') {
        // Use appointment reminder template
        emailBody = await elevaEmailService.renderAppointmentReminder({
          userName: isExpert ? payload.expertName : payload.customerName,
          expertName: payload.expertName,
          clientName: payload.customerName,
          appointmentType: payload.serviceName || '',
          appointmentDate: payload.appointmentDate,
          appointmentTime: payload.appointmentTime,
          meetingUrl: payload.meetingUrl,
          timeUntilAppointment: payload.timeUntilAppointment,
          locale: payload.locale || 'en',
          userSegment: payload.userSegment || 'patient',
          templateVariant: payload.templateVariant || 'reminder',
        });
        subject = appointmentReminderSubject({
          recipient: isExpert ? 'expert' : 'patient',
          expertName: payload.expertName,
          clientName: payload.customerName,
          locale: payload.locale,
        });
      } else if (payload.eventType === 'confirmed') {
        if (isExpert) {
          // en / pt / es / br — `normalizeLocale` maps 'pt-BR' to 'br'.
          const normalizedLocale = normalizeLocale(payload.locale);

          // Use expert-specific appointment confirmation template
          emailBody = await elevaEmailService.renderExpertNewAppointment({
            expertName: payload.expertName,
            clientName: payload.customerName,
            clientEmail: payload.customerEmail,
            clientPhone: payload.clientPhone,
            appointmentDate: payload.appointmentDate,
            appointmentTime: payload.appointmentTime,
            timezone: payload.timezone || 'UTC',
            appointmentDuration: payload.appointmentDuration || '60 minutes',
            eventTitle: payload.serviceName || '',
            meetLink: payload.meetingUrl,
            notes: payload.notes,
            locale: normalizedLocale,
          });
          subject = expertNewAppointmentSubject({
            clientName: payload.customerName,
            eventTitle: payload.serviceName,
            locale: normalizedLocale,
          });
        } else {
          // Use patient appointment confirmation template
          emailBody = await elevaEmailService.renderAppointmentConfirmation({
            expertName: payload.expertName,
            clientName: payload.customerName,
            appointmentDate: payload.appointmentDate,
            appointmentTime: payload.appointmentTime,
            timezone: payload.timezone || 'UTC',
            appointmentDuration: payload.appointmentDuration || '60 minutes',
            eventTitle: payload.serviceName || '',
            meetLink: payload.meetingUrl,
            notes: payload.notes,
            locale: payload.locale || 'en',
            userSegment: payload.userSegment || 'patient',
            templateVariant: payload.templateVariant || 'default',
          });
          subject = appointmentConfirmationSubject({
            expertName: payload.expertName,
            eventTitle: payload.serviceName,
            locale: payload.locale,
          });
        }
      } else {
        // Use generic email renderer for other appointment events
        emailBody = await elevaEmailService.renderGenericEmail({
          templateName: 'appointment-notification',
          subject: `Appointment ${payload.eventType}`,
          templateData: {
            eventType: payload.eventType,
            expertName: payload.expertName,
            customerName: payload.customerName,
            serviceName: payload.serviceName,
            appointmentDate: payload.appointmentDate,
            appointmentTime: payload.appointmentTime,
            message: payload.message,
          },
          locale: payload.locale || 'en',
          userSegment: payload.userSegment || 'patient',
          templateVariant: payload.templateVariant || 'default',
        });
        const updateLocale = normalizeLocale(payload.locale);
        subject = APPOINTMENT_UPDATE_SUBJECT[updateLocale](
          payload.serviceName || APPOINTMENT_FALLBACK_SERVICE[updateLocale],
        );
      }

      return {
        subject,
        body: emailBody,
      };
    });
  },
  {
    name: 'Appointment Updates',
    description: 'Appointment confirmations, reminders, and updates',
    payloadSchema: z.object({
      eventType: z.enum(['confirmed', 'reminder', 'cancelled', 'rescheduled', 'updated']),
      customerName: z.string(),
      // Contact rows for the expert-side "new booking" email (optional).
      customerEmail: z.string().optional(),
      clientPhone: z.string().optional(),
      expertName: z.string(),
      serviceName: z.string().optional(),
      appointmentDate: z.string(),
      appointmentTime: z.string(),
      timezone: z.string().optional().default('UTC'),
      appointmentDuration: z.string().optional().default('60 minutes'),
      meetingUrl: z.string().optional(),
      timeUntilAppointment: z.string().optional(),
      notes: z.string().optional(),
      message: z.string().optional(),
      appointmentId: z.string().optional(),
      locale: z.string().optional().default('en'),
      userSegment: z.enum(['patient', 'expert', 'admin']).optional().default('patient'),
      templateVariant: z
        .enum(['default', 'urgent', 'reminder', 'minimal', 'branded'])
        .optional()
        .default('default'),
    }),
    tags: ['appointments'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// 6. Marketplace Universal Workflow
export const marketplaceWorkflow = workflow(
  'marketplace-universal',
  async ({ payload, step }) => {
    await step.inApp('marketplace-notification', async () => ({
      subject: `💰 Marketplace Update`,
      body: `${payload.message || 'Marketplace update for your account'}`,
      data: {
        eventType: payload.eventType,
        amount: payload.amount,
        expertName: payload.expertName,
        accountStatus: payload.accountStatus,
      },
    }));

    await step.email('marketplace-email', async () => {
      // Branded React Email template (replaces the prior inline HTML body
      // that shipped unbranded). Subject reflects the event type so the
      // expert's inbox shows e.g. "💰 Payment received - Eleva Care"
      // instead of a generic "Marketplace Update".
      const emailBody = await elevaEmailService.renderMarketplaceEvent({
        expertName: payload.expertName,
        message: payload.message,
        amount: payload.amount,
        accountStatus: payload.accountStatus,
        eventType: payload.eventType,
        locale: payload.locale,
      });

      // Subject heading + emoji are picked per-event (in the expert's
      // language) so the inbox preview is informative without opening it.
      return {
        subject: marketplaceEventSubject({ eventType: payload.eventType, locale: payload.locale }),
        body: emailBody,
      };
    });
  },
  {
    name: 'Marketplace Updates',
    description: 'Notifications for marketplace account and payment status changes',
    payloadSchema: z.object({
      // `refund-processed` is fired by `notifyAppointmentConflict` in
      // `app/api/webhooks/stripe/handlers/payment.ts` after a double-booking
      // refund completes. Keep this enum in sync with `MarketplaceEventType`
      // in `emails/experts/marketplace-event.tsx`.
      eventType: z.enum([
        'payment-received',
        'payout-processed',
        'payout-failed',
        'connect-account-status',
        'refund-processed',
      ]),
      amount: z.string().optional(),
      expertName: z.string().optional(),
      accountStatus: z.string().optional(),
      message: z.string().optional(),
      locale: z.string().optional(),
      country: z.string().optional(),
    }),
    tags: ['marketplace'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// 7. System Health Workflow
export const systemHealthWorkflow = workflow(
  'system-health',
  async ({ payload, step }) => {
    await step.inApp('health-alert', async () => ({
      subject: `⚠️ System Alert - ${payload.environment}`,
      body: `System status: ${payload.status}. ${payload.error || 'Please investigate.'}`,
      data: {
        status: payload.status,
        environment: payload.environment,
        error: payload.error,
        timestamp: payload.timestamp,
      },
    }));

    await step.email('health-email', async () => {
      // Branded React Email template (replaces the prior inline HTML body).
      const emailBody = await elevaEmailService.renderSystemHealthAlert({
        status: payload.status,
        environment: payload.environment,
        error: payload.error,
        timestamp: payload.timestamp,
        memory: payload.memory,
        locale: payload.locale,
      });

      return {
        subject: `${payload.status === 'unhealthy' ? '⚠️' : '✅'} System Health: ${payload.status} (${payload.environment})`,
        body: emailBody,
      };
    });
  },
  {
    name: 'System Health',
    description: 'Notifications for system health status and alerts',
    payloadSchema: z.object({
      eventType: z.enum(['health-check-failure']).optional(),
      status: z.enum(['healthy', 'unhealthy']),
      error: z.string().optional(),
      timestamp: z.string(),
      environment: z.string(),
      memory: z.object({
        used: z.number(),
        total: z.number(),
        percentage: z.number(),
      }),
      locale: z.string().optional(),
      country: z.string().optional(),
    }),
    tags: ['system'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// `appointment-confirmation` is intentionally kept as a separate workflow
// from `appointment-universal.confirmed` even though both render the same
// `ExpertNewAppointmentTemplate`. The two paths exist because:
//
//   1. `appointment-universal.confirmed` is the generic Stripe-driven path
//      (called from `triggerNovuNotificationFromStripeEvent` after a
//      checkout.session.completed event for the patient side).
//   2. `appointment-confirmation` is the meeting-actions path called from
//      `server/actions/meetings.ts` (`triggerExpertAppointmentConfirmation`)
//      for cases where the booking didn't originate from a Stripe Checkout
//      Session — e.g. pack-redemption bookings, admin-created meetings,
//      or any future flow that creates a meeting without a payment intent.
//      That path needs a workflow it can trigger directly with a flat
//      payload, without having to fake a Stripe event.
//
// Consolidating them would force every non-Stripe meeting creation to also
// trigger a fake `appointment-universal.confirmed` payload — more friction
// for marginal cleanliness gains. Keep both, but keep their adapter rows
// in sync (see lib/integrations/novu/email-service.ts).
export const appointmentConfirmationWorkflow = workflow(
  'appointment-confirmation',
  async ({ payload, step }) => {
    await step.inApp('appointment-confirmed', async () => {
      const links = getAppointmentLinks('confirmed', payload.meetLink, payload.appointmentId);

      return {
        subject: `✅ Appointment confirmed with ${payload.clientName}`,
        body: `Your appointment for ${payload.eventTitle} is confirmed for ${payload.appointmentDate} at ${payload.appointmentTime}.`,
        ...links,
        data: {
          expertName: payload.expertName,
          appointmentDate: payload.appointmentDate,
          appointmentTime: payload.appointmentTime,
          meetLink: payload.meetLink,
          timezone: payload.timezone,
          guestTimezone: payload.guestTimezone,
          appointmentId: payload.appointmentId,
        },
      };
    });

    await step.email('appointment-confirmation-email', async () => {
      // CRITICAL: This email is sent to the EXPERT
      // Use the ExpertNewAppointment template which says "Hello [expertName]"
      // and shows them the patient details (not vice versa)
      const emailBody = await elevaEmailService.renderExpertNewAppointment({
        expertName: payload.expertName,
        clientName: payload.clientName,
        clientEmail: payload.clientEmail,
        clientPhone: payload.clientPhone,
        appointmentDate: payload.appointmentDate,
        appointmentTime: payload.appointmentTime,
        timezone: payload.timezone,
        appointmentDuration: payload.appointmentDuration,
        eventTitle: payload.eventTitle,
        meetLink: payload.meetLink,
        notes: payload.notes,
        locale: payload.locale || 'en',
      });

      return {
        subject: expertNewAppointmentSubject({
          clientName: payload.clientName,
          eventTitle: payload.eventTitle,
          locale: payload.locale,
        }),
        body: emailBody,
      };
    });
  },
  {
    name: 'Appointment Confirmations',
    description: 'Notifications for confirmed appointments (sent to expert with expert timezone)',
    payloadSchema: z.object({
      expertName: z.string(),
      clientName: z.string(),
      clientEmail: z.string().optional(),
      clientPhone: z.string().optional(),
      appointmentDate: z.string(),
      appointmentTime: z.string(),
      timezone: z.string(),
      guestTimezone: z.string().optional(),
      appointmentDuration: z.string(),
      eventTitle: z.string(),
      meetLink: z.string().optional(),
      notes: z.string().optional(),
      locale: z.string().optional(),
      country: z.string().optional(),
      appointmentId: z.string().optional(),
    }),
    tags: ['appointments', 'email'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

export const multibancoBookingPendingWorkflow = workflow(
  'multibanco-booking-pending',
  async ({ payload, step }) => {
    await step.inApp('booking-payment-pending', async () => ({
      subject: `💳 Payment required for your booking with ${payload.expertName}`,
      body: `Complete your payment using Multibanco to confirm your appointment. Reference: ${payload.multibancoReference}`,
      data: {
        expertName: payload.expertName,
        multibancoReference: payload.multibancoReference,
        multibancoAmount: payload.multibancoAmount,
        voucherExpiresAt: payload.voucherExpiresAt,
        hostedVoucherUrl: payload.hostedVoucherUrl,
      },
    }));

    await step.email('multibanco-booking-email', async () => {
      const emailBody = await elevaEmailService.renderMultibancoBookingPending({
        customerName: payload.customerName,
        expertName: payload.expertName,
        serviceName: payload.serviceName,
        appointmentDate: payload.appointmentDate,
        appointmentTime: payload.appointmentTime,
        timezone: payload.timezone,
        duration: payload.duration,
        multibancoEntity: payload.multibancoEntity,
        multibancoReference: payload.multibancoReference,
        multibancoAmount: payload.multibancoAmount,
        voucherExpiresAt: payload.voucherExpiresAt,
        hostedVoucherUrl: payload.hostedVoucherUrl,
        customerNotes: payload.customerNotes,
        locale: payload.locale || 'en',
      });

      const subjectPrefix = {
        en: 'Complete your Multibanco payment',
        pt: 'Conclua o pagamento Multibanco',
        br: 'Conclua o pagamento Multibanco',
        es: 'Completa tu pago Multibanco',
      }[normalizeLocale(payload.locale)];

      return {
        subject: payload.serviceName ? `${subjectPrefix} · ${payload.serviceName}` : subjectPrefix,
        body: emailBody,
      };
    });
  },
  {
    name: 'Multibanco Booking Pending',
    description: 'Notifications for pending Multibanco payments for bookings',
    payloadSchema: z.object({
      customerName: z.string(),
      expertName: z.string(),
      serviceName: z.string(),
      appointmentDate: z.string(),
      appointmentTime: z.string(),
      timezone: z.string(),
      duration: z.number(),
      multibancoEntity: z.string(),
      multibancoReference: z.string(),
      multibancoAmount: z.string(),
      voucherExpiresAt: z.string(),
      hostedVoucherUrl: z.string(),
      customerNotes: z.string().optional(),
      locale: z.string().optional(),
      country: z.string().optional(),
    }),
    tags: ['payments', 'email'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

export const multibancoPaymentReminderWorkflow = workflow(
  'multibanco-payment-reminder',
  async ({ payload, step }) => {
    const isUrgent = payload.reminderType === 'urgent';

    await step.inApp('payment-reminder', async () => ({
      subject: isUrgent
        ? `⚠️ URGENT: Payment expires in ${payload.daysRemaining} days`
        : `💡 Payment reminder for your booking`,
      body: isUrgent
        ? `Your Multibanco payment will expire soon! Complete payment to secure your appointment with ${payload.expertName}.`
        : `Don't forget to complete your payment for the appointment with ${payload.expertName}.`,
      data: {
        reminderType: payload.reminderType,
        daysRemaining: payload.daysRemaining,
        expertName: payload.expertName,
        multibancoAmount: payload.multibancoAmount,
        multibancoReference: payload.multibancoReference,
        hostedVoucherUrl: payload.hostedVoucherUrl,
      },
    }));

    await step.email('multibanco-reminder-email', async () => {
      // Forward hostedVoucherUrl + timezone + customerNotes + daysRemaining
      // to the helper. Without these the reminder email's primary "Pay now"
      // CTA was hidden by the template's conditional render — leaving the
      // recipient with no clear way to complete the payment.
      const emailBody = await elevaEmailService.renderMultibancoPaymentReminder({
        customerName: payload.customerName,
        entity: payload.multibancoEntity || '',
        reference: payload.multibancoReference || '',
        amount: payload.multibancoAmount || '',
        expiresAt: payload.voucherExpiresAt || '',
        hostedVoucherUrl: payload.hostedVoucherUrl,
        timezone: payload.timezone,
        customerNotes: payload.customerNotes,
        appointmentDetails: payload.appointmentTime
          ? {
              service: payload.serviceName || '',
              expert: payload.expertName || '',
              date: payload.appointmentDate || '',
              time: payload.appointmentTime || '',
              duration: payload.duration ? `${payload.duration}` : '',
            }
          : undefined,
        reminderType: payload.reminderType || 'gentle',
        daysRemaining: payload.daysRemaining,
        locale: payload.locale || 'en',
        userSegment: 'patient',
        templateVariant: 'reminder',
      });

      return {
        subject: multibancoPaymentReminderSubject({
          serviceName: payload.serviceName,
          reminderType: payload.reminderType,
          daysRemaining: payload.daysRemaining,
          locale: payload.locale,
        }),
        body: emailBody,
      };
    });
  },
  {
    name: 'Multibanco Payment Reminders',
    description: 'Notifications for upcoming Multibanco payment reminders',
    payloadSchema: z.object({
      customerName: z.string(),
      expertName: z.string(),
      serviceName: z.string(),
      appointmentDate: z.string(),
      appointmentTime: z.string(),
      timezone: z.string(),
      duration: z.number(),
      multibancoEntity: z.string(),
      multibancoReference: z.string(),
      multibancoAmount: z.string(),
      voucherExpiresAt: z.string(),
      hostedVoucherUrl: z.string(),
      customerNotes: z.string().optional(),
      reminderType: z.enum(['gentle', 'urgent']),
      daysRemaining: z.number(),
      locale: z.string().optional(),
      country: z.string().optional(),
    }),
    tags: ['payments', 'email'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// Expert Payout Notification Workflow
export const expertPayoutNotificationWorkflow = workflow(
  'expert-payout-notification',
  async ({ payload, step }) => {
    await step.inApp('payout-sent', async () => ({
      subject: `💰 Payout Sent: ${payload.currency} ${payload.payoutAmount}`,
      body: `Your earnings of ${payload.currency} ${payload.payoutAmount} from your appointment with ${payload.clientName || 'a client'} have been sent to your bank account.`,
      data: {
        payoutId: payload.payoutId,
        payoutAmount: payload.payoutAmount,
        currency: payload.currency,
        expertName: payload.expertName,
        clientName: payload.clientName,
        appointmentDate: payload.appointmentDate,
        appointmentTime: payload.appointmentTime,
        serviceName: payload.serviceName,
        bankLastFour: payload.bankLastFour,
      },
    }));

    await step.email('payout-email', async () => {
      // Missing values stay empty: the template hides those rows and words
      // its copy in the expert's language (no English placeholders).
      const templateData = {
        expertName: payload.expertName || '',
        payoutAmount: payload.payoutAmount || '0.00',
        currency: payload.currency || 'EUR',
        appointmentDate: payload.appointmentDate || '',
        appointmentTime: payload.appointmentTime || '',
        clientName: payload.clientName || '',
        serviceName: payload.serviceName || '',
        payoutId: payload.payoutId || '',
        expectedArrivalDate: payload.expectedArrivalDate || '',
        bankLastFour: payload.bankLastFour || '',
        dashboardUrl: payload.dashboardUrl || undefined,
        supportUrl: payload.supportUrl || undefined,
        locale: payload.locale || 'en',
      };

      const html = await render(
        React.createElement(ExpertPayoutNotificationTemplate, templateData),
      );

      return {
        subject: `💰 ${expertPayoutNotificationSubject({
          payoutAmount: payload.payoutAmount,
          currency: payload.currency,
          clientName: payload.clientName,
          locale: payload.locale,
        })}`,
        body: html,
      };
    });
  },
  {
    name: 'Expert Payout Notifications',
    description: "Notifications for when an expert's payout has been sent",
    payloadSchema: z.object({
      expertName: z.string().optional(),
      payoutAmount: z.string(),
      currency: z.string(),
      appointmentDate: z.string().optional(),
      appointmentTime: z.string().optional(),
      clientName: z.string().optional(),
      serviceName: z.string().optional(),
      payoutId: z.string().optional(),
      expectedArrivalDate: z.string().optional(),
      bankLastFour: z.string().optional(),
      dashboardUrl: z.string().optional(),
      supportUrl: z.string().optional(),
      locale: z.string().optional(),
    }),
    tags: ['experts', 'payments', 'notifications'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// Reservation Expired Workflow - Notifies the patient when a Multibanco payment expires.
//
// IMPORTANT: This workflow is intentionally PATIENT-ONLY. Experts are never told
// about a booking until payment has actually succeeded (see the
// `triggerExpertAppointmentConfirmation` JSDoc), so emailing them about an
// unpaid voucher that expired would be noise about something they have no
// context for. Calls with `recipientType: 'expert'` are dropped with a warning.
export const reservationExpiredWorkflow = workflow(
  'reservation-expired',
  async ({ payload, step }) => {
    const isPatient = payload.recipientType === 'patient';

    if (!isPatient) {
      console.warn(
        '[reservation-expired] Dropping non-patient notification — experts are not ' +
          'notified about expired Multibanco vouchers (they were never told about the unpaid booking).',
        {
          recipientType: payload.recipientType,
          serviceName: payload.serviceName,
        },
      );
      return;
    }

    const recipientName = payload.clientName;

    // In-app notification
    await step.inApp('reservation-expired-inapp', async () => {
      const body = `Your booking for ${payload.serviceName} with ${payload.expertName} has been cancelled because the payment was not completed within 7 days.`;

      return {
        subject: `⏰ Booking cancelled - ${payload.serviceName}`,
        body,
        data: {
          expertName: payload.expertName,
          clientName: payload.clientName,
          serviceName: payload.serviceName,
          appointmentDate: payload.appointmentDate,
          appointmentTime: payload.appointmentTime,
          timezone: payload.timezone,
          recipientType: payload.recipientType,
        },
      };
    });

    // Email notification using the branded ReservationExpiredEmail template
    await step.email('reservation-expired-email', async () => {
      const emailBody = await elevaEmailService.renderReservationExpired({
        recipientName,
        recipientType: 'patient',
        expertName: payload.expertName,
        serviceName: payload.serviceName,
        appointmentDate: payload.appointmentDate,
        appointmentTime: payload.appointmentTime,
        timezone: payload.timezone || 'UTC',
        locale: payload.locale || 'en',
      });

      const subject = `⏰ ${reservationExpiredSubject({
        serviceName: payload.serviceName,
        locale: payload.locale,
      })}`;

      return {
        subject,
        body: emailBody,
      };
    });
  },
  {
    name: 'Reservation Expired Notifications',
    description:
      'Notifies the patient when their Multibanco payment expires and the booking is cancelled. Experts are intentionally not notified — they were never told about the unpaid booking.',
    payloadSchema: z.object({
      expertName: z.string(),
      clientName: z.string(),
      serviceName: z.string(),
      appointmentDate: z.string(),
      appointmentTime: z.string(),
      timezone: z.string().optional(),
      locale: z.string().optional(),
      // Kept in the schema for backward compat with old call sites, but only
      // 'patient' is honored — see the early-return at the top of the workflow.
      recipientType: z.enum(['expert', 'patient']).optional().default('patient'),
    }),
    tags: ['payments', 'reservations', 'expiration'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// Pack Purchase Confirmation Workflow — sent to the buyer after a session
// pack is purchased through Stripe Checkout. Carries the redemption promo
// code that unlocks `sessionsCount` future bookings with the expert. Was
// previously sent via Resend `sendEmail` directly from the webhook handler,
// bypassing Novu (no in-app notification, no idempotency, no template
// selection). Now goes through this workflow like every other email.
export const packPurchaseConfirmationWorkflow = workflow(
  'pack-purchase-confirmation',
  async ({ payload, step }) => {
    await step.inApp('pack-purchase-inapp', async () => ({
      subject: `🎉 Your ${payload.sessionsCount}-session pack with ${payload.expertName} is ready`,
      body: `Your booking code is ${payload.promotionCode}. Redeem it at the expert's booking page when you're ready to book each session.`,
      data: {
        packName: payload.packName,
        eventName: payload.eventName,
        expertName: payload.expertName,
        sessionsCount: payload.sessionsCount,
        promotionCode: payload.promotionCode,
        bookingUrl: payload.bookingUrl,
        expiresAt: payload.expiresAt,
      },
    }));

    await step.email('pack-purchase-email', async () => {
      const emailBody = await elevaEmailService.renderPackPurchase({
        buyerName: payload.buyerName,
        packName: payload.packName,
        eventName: payload.eventName,
        expertName: payload.expertName,
        sessionsCount: payload.sessionsCount,
        promotionCode: payload.promotionCode,
        expiresAt: payload.expiresAt,
        bookingUrl: payload.bookingUrl,
        myPacksUrl: payload.myPacksUrl,
        locale: payload.locale || 'en',
      });

      const subject = packPurchaseConfirmationSubject({
        sessionsCount: payload.sessionsCount,
        locale: payload.locale,
      });

      return { subject, body: emailBody };
    });
  },
  {
    name: 'Pack Purchase Confirmation',
    description:
      'Notifies the buyer that their session pack is ready and delivers the redemption promo code.',
    payloadSchema: z.object({
      buyerName: z.string(),
      packName: z.string(),
      eventName: z.string(),
      expertName: z.string(),
      sessionsCount: z.number().int().positive(),
      promotionCode: z.string(),
      expiresAt: z.string(),
      bookingUrl: z.string(),
      myPacksUrl: z.string(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['payments', 'packs', 'confirmation'],
    preferences: {
      all: { enabled: true },
      channels: {
        email: { enabled: true },
        inApp: { enabled: true },
      },
    },
  },
);

// Pack Session Used — sent to the client when a booking redeems a session
// from their pack: how many sessions are left, with a link to the pack.
export const packSessionUsedWorkflow = workflow(
  'pack-session-used',
  async ({ payload, step }) => {
    await step.email('pack-session-used-email', async () => ({
      subject: packSessionUsedSubject({
        sessionsRemaining: payload.sessionsRemaining,
        locale: payload.locale,
      }),
      body: await elevaEmailService.renderPackSessionUsed(payload),
    }));
  },
  {
    name: 'Pack Session Used',
    description: 'Tells a client a session from their pack was booked and how many are left.',
    payloadSchema: z.object({
      buyerName: z.string().optional(),
      packName: z.string().optional(),
      eventName: z.string().optional(),
      expertName: z.string().optional(),
      sessionsRemaining: z.number().int().min(0),
      sessionsTotal: z.number().int().positive().optional(),
      myPacksUrl: z.string(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['payments', 'packs'],
    preferences: {
      all: { enabled: true },
      channels: { email: { enabled: true }, inApp: { enabled: false } },
    },
  },
);

// My Packs Link — sent when someone asks on the My packs page for the link
// to their packs (clients have no account; the signed link is how they get in).
export const myPacksLinkWorkflow = workflow(
  'my-packs-link',
  async ({ payload, step }) => {
    await step.email('my-packs-link-email', async () => ({
      subject: myPacksLinkSubject({ locale: payload.locale }),
      body: await elevaEmailService.renderMyPacksLink(payload),
    }));
  },
  {
    name: 'My Packs Link',
    description: 'Sends a client the signed link that opens their session packs.',
    payloadSchema: z.object({
      myPacksUrl: z.string(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['packs'],
    preferences: {
      all: { enabled: true },
      channels: { email: { enabled: true }, inApp: { enabled: false } },
    },
  },
);

// BOOKING REQUESTS
// A client asks an expert for a time (the expert had no open times, or none
// that suited). The expert gets `booking-request-received`; the client gets
// `booking-request-sent`, then either `booking-request-reply` (a private
// booking link for one time) or `booking-request-declined`.

const bookingRequestDayKey = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
const bookingRequestTimeKey = z.enum(['morning', 'afternoon', 'evening']);
const isoDateString = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Invalid ISO date' });

const emailPreferences = {
  all: { enabled: true },
  channels: { email: { enabled: true }, inApp: { enabled: false } },
};

// To the EXPERT: a client asked for a time.
export const bookingRequestReceivedWorkflow = workflow(
  'booking-request-received',
  async ({ payload, step }) => {
    await step.email('booking-request-received-email', async () => ({
      subject: bookingRequestReceivedSubject({
        clientName: payload.clientName,
        locale: payload.locale,
      }),
      body: await elevaEmailService.renderBookingRequestReceived(payload),
    }));
  },
  {
    name: 'Booking Request Received',
    description: 'Tells an expert that a client asked for a time, with their preferences.',
    payloadSchema: z.object({
      expertName: z.string(),
      clientName: z.string(),
      clientEmail: z.string(),
      clientPhone: z.string().optional(),
      serviceName: z.string(),
      preferredDays: z.array(bookingRequestDayKey),
      preferredTimes: z.array(bookingRequestTimeKey),
      notes: z.string().optional(),
      clientTimezone: z.string().optional(),
      reviewUrl: z.string(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['appointments', 'booking-requests'],
    preferences: emailPreferences,
  },
);

// To the CLIENT: their request reached the expert.
export const bookingRequestSentWorkflow = workflow(
  'booking-request-sent',
  async ({ payload, step }) => {
    await step.email('booking-request-sent-email', async () => ({
      subject: bookingRequestSentSubject({
        expertName: payload.expertName,
        locale: payload.locale,
      }),
      body: await elevaEmailService.renderBookingRequestSent(payload),
    }));
  },
  {
    name: 'Booking Request Sent',
    description: 'Confirms to a client that their request for a time was sent to the expert.',
    payloadSchema: z.object({
      clientName: z.string(),
      expertName: z.string(),
      serviceName: z.string(),
      preferredDays: z.array(bookingRequestDayKey),
      preferredTimes: z.array(bookingRequestTimeKey),
      locale: z.string().optional().default('en'),
    }),
    tags: ['appointments', 'booking-requests'],
    preferences: emailPreferences,
  },
);

// To the CLIENT: the expert offers a time, with a private booking link.
export const bookingRequestReplyWorkflow = workflow(
  'booking-request-reply',
  async ({ payload, step }) => {
    await step.email('booking-request-reply-email', async () => ({
      subject: bookingRequestReplySubject({
        expertName: payload.expertName,
        locale: payload.locale,
      }),
      body: await elevaEmailService.renderBookingRequestReply(payload),
    }));
  },
  {
    name: 'Booking Request Reply',
    description: 'Sends a client the time an expert offers and a private link to book it.',
    payloadSchema: z.object({
      clientName: z.string(),
      expertName: z.string(),
      serviceName: z.string(),
      bookingUrl: z.string(),
      startTime: isoDateString,
      timezone: z.string(),
      durationMinutes: z.number().int().positive().optional(),
      message: z.string().optional(),
      expiresAt: isoDateString.optional(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['appointments', 'booking-requests'],
    preferences: emailPreferences,
  },
);

// To the CLIENT: the expert can't offer a time for now.
export const bookingRequestDeclinedWorkflow = workflow(
  'booking-request-declined',
  async ({ payload, step }) => {
    await step.email('booking-request-declined-email', async () => ({
      subject: bookingRequestDeclinedSubject({
        expertName: payload.expertName,
        locale: payload.locale,
      }),
      body: await elevaEmailService.renderBookingRequestDeclined(payload),
    }));
  },
  {
    name: 'Booking Request Declined',
    description: "Tells a client the expert can't offer a time, with a link to their profile.",
    payloadSchema: z.object({
      clientName: z.string(),
      expertName: z.string(),
      serviceName: z.string(),
      message: z.string().optional(),
      profileUrl: z.string(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['appointments', 'booking-requests'],
    preferences: emailPreferences,
  },
);

// EXPERT CANCELLATIONS
// An expert cancels a booked session or a session pack. Each workflow is sent
// twice, once with `recipient: 'client'` and once with `recipient: 'expert'`.
// Amounts arrive already formatted with their currency (e.g. '70,00 €').

const cancelledSession = z.object({ date: z.string(), time: z.string() });

export const appointmentCancelledWorkflow = workflow(
  'appointment-cancelled',
  async ({ payload, step }) => {
    await step.email('appointment-cancelled-email', async () => ({
      subject: appointmentCancelledSubject({
        recipient: payload.recipient,
        serviceName: payload.serviceName,
        clientName: payload.clientName,
        locale: payload.locale,
      }),
      body: await render(React.createElement(AppointmentCancelledEmail, payload)),
    }));
  },
  {
    name: 'Appointment Cancelled',
    description:
      'Tells a client (or the expert) that the expert cancelled a session, with the refund.',
    payloadSchema: z.object({
      recipient: z.enum(['client', 'expert']),
      recipientName: z.string(),
      expertName: z.string(),
      clientName: z.string(),
      serviceName: z.string(),
      appointmentDate: z.string(),
      appointmentTime: z.string(),
      timezone: z.string(),
      reason: z.enum(CANCELLATION_REASONS),
      note: z.string().optional(),
      paidAmount: z.string().optional(),
      refundAmount: z.string().optional(),
      refundPercentage: z.number().int().min(0).max(100).optional(),
      refundMethod: z.enum(['card', 'multibanco', 'pack', 'none']),
      expertGivesBack: z.string().optional(),
      expertKeeps: z.string().optional(),
      fromFutureEarnings: z.boolean().optional(),
      rebookUrl: z.string().optional(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['appointments', 'payments'],
    preferences: emailPreferences,
  },
);

export const packCancelledWorkflow = workflow(
  'pack-cancelled',
  async ({ payload, step }) => {
    await step.email('pack-cancelled-email', async () => ({
      subject: packCancelledSubject({
        recipient: payload.recipient,
        packName: payload.packName,
        clientName: payload.clientName,
        locale: payload.locale,
      }),
      body: await render(React.createElement(PackCancelledEmail, payload)),
    }));
  },
  {
    name: 'Pack Cancelled',
    description:
      'Tells a client (or the expert) that the expert cancelled a session pack, with the refund.',
    payloadSchema: z.object({
      recipient: z.enum(['client', 'expert']),
      recipientName: z.string(),
      expertName: z.string(),
      clientName: z.string(),
      packName: z.string(),
      sessionsTotal: z.number().int().positive(),
      sessionsUsed: z.number().int().min(0),
      reason: z.enum(CANCELLATION_REASONS),
      note: z.string().optional(),
      paidAmount: z.string(),
      refundAmount: z.string().optional(),
      refundPercentage: z.number().int().min(0).max(100).optional(),
      refundMethod: z.enum(['card', 'multibanco', 'none']),
      cancelledSessions: z.array(cancelledSession).default([]),
      keptSessions: z.array(cancelledSession).default([]),
      expertGivesBack: z.string().optional(),
      expertKeeps: z.string().optional(),
      fromFutureEarnings: z.boolean().optional(),
      locale: z.string().optional().default('en'),
    }),
    tags: ['packs', 'payments'],
    preferences: emailPreferences,
  },
);

// All email workflows, by id (see lib/integrations/email/send.ts)
export const workflows = [
  userLifecycleWorkflow,
  securityAuthWorkflow,
  paymentWorkflow,
  expertManagementWorkflow,
  appointmentWorkflow,
  marketplaceWorkflow,
  systemHealthWorkflow,
  appointmentConfirmationWorkflow,
  multibancoBookingPendingWorkflow,
  multibancoPaymentReminderWorkflow,
  expertPayoutNotificationWorkflow,
  reservationExpiredWorkflow,
  packPurchaseConfirmationWorkflow,
  packSessionUsedWorkflow,
  myPacksLinkWorkflow,
  bookingRequestReceivedWorkflow,
  bookingRequestSentWorkflow,
  bookingRequestReplyWorkflow,
  bookingRequestDeclinedWorkflow,
  appointmentCancelledWorkflow,
  packCancelledWorkflow,
];
