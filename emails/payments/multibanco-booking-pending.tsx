import * as React from 'react';
import { EmailButton, EmailLayout } from '@/components/emails';
import {
  createTableCellStyle,
  ELEVA_CARD_STYLES,
  ELEVA_COLORS,
  ELEVA_TEXT_STYLES,
  ELEVA_TYPOGRAPHY,
} from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale } from '@/emails/utils/i18n';
import { Heading, Hr, Section, Text } from '@react-email/components';

/** Escapes text interpolated into the HTML strings below (dangerouslySetInnerHTML). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface MultibancoBookingPendingProps {
  customerName?: string;
  expertName?: string;
  serviceName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  timezone?: string;
  duration?: number;
  multibancoEntity?: string;
  multibancoReference?: string;
  multibancoAmount?: string;
  voucherExpiresAt?: string;
  hostedVoucherUrl?: string;
  customerNotes?: string;
  locale?: string;
}

/**
 * Email sent to a patient immediately after they choose Multibanco at
 * checkout. Renders the appointment summary plus the entity/reference/amount
 * needed to pay the voucher and a CTA linking to the hosted voucher page.
 *
 * The action button is only rendered when `hostedVoucherUrl` is non-empty so
 * an empty href cannot reload the email view in some clients.
 *
 * Realistic sample values live only in `PreviewProps` so React Email's dev
 * preview is rich while production rendering can never inherit them.
 *
 * @example
 * ```tsx
 * <MultibancoBookingPendingTemplate
 *   customerName="Matilde Henriques"
 *   expertName="Patricia Mota"
 *   serviceName="Physiotherapy session"
 *   appointmentDate="Tuesday, April 22, 2026"
 *   appointmentTime="2:00 PM"
 *   timezone="Europe/Lisbon"
 *   duration={45}
 *   multibancoEntity="11249"
 *   multibancoReference="500300600"
 *   multibancoAmount="70.00"
 *   voucherExpiresAt="Friday, April 25, 2026"
 *   hostedVoucherUrl="https://stripe.com/voucher/real"
 *   locale="en"
 * />
 * ```
 */
export default function MultibancoBookingPendingTemplate({
  customerName = '',
  // `expertName` and `serviceName` intentionally have NO default: the
  // detail-table rows below render conditionally on these props being
  // truthy non-empty strings, so a non-empty default would defeat the
  // guard and render rows with placeholder text ("Your Expert" /
  // "Your appointment") even when the adapter omitted the fields.
  expertName,
  serviceName,
  appointmentDate = '',
  appointmentTime = '',
  timezone = '',
  duration = 0,
  multibancoEntity = '',
  multibancoReference = '',
  multibancoAmount = '0.00',
  voucherExpiresAt = '',
  hostedVoucherUrl = '',
  customerNotes,
  locale = 'en',
}: MultibancoBookingPendingProps) {
  // Use derived values for translation interpolation so subject /
  // previewText / mainMessage stay readable when the props are missing,
  // without re-introducing fallbacks into the conditional table rows.
  const lang = normalizeLocale(locale);
  const clientName = cleanEmailName(customerName);
  const FALLBACK_EXPERT = {
    en: 'your expert',
    pt: 'o seu especialista',
    br: 'seu especialista',
    es: 'tu especialista',
  } as const;
  const expertLabel =
    typeof expertName === 'string' && expertName.trim().length > 0
      ? expertName
      : FALLBACK_EXPERT[lang];
  // Internationalization support
  const translations = {
    en: {
      subject: `Appointment with ${expertLabel} - Payment Pending via Multibanco`,
      previewText: `Complete your booking with ${expertLabel} by paying via Multibanco`,
      title: 'Payment Pending - Complete Your Booking',
      greeting: 'Hello',
      mainMessage: `We've reserved your appointment with <strong>${escapeHtml(expertLabel)}</strong> and are waiting for your payment confirmation via Multibanco.`,
      appointmentDetails: 'Appointment Details',
      paymentDetails: 'Multibanco Payment Details',
      service: 'Service',
      expert: 'Expert',
      date: 'Date',
      time: 'Time',
      duration: 'Duration',
      notes: 'Notes',
      entity: 'Entity',
      reference: 'Reference',
      amount: 'Amount',
      expires: 'Expires',
      instructions:
        'To complete your booking, please pay via Multibanco using the details above or visit your payment voucher:',
      viewVoucher: 'View Payment Voucher',
      support: `If you have any questions or need assistance, please don't hesitate to contact our support team.`,
      minutes: 'minutes',
      paymentUrgent: 'Payment required to secure your appointment',
      importantLabel: 'Important:',
      expiryNotice:
        'Payment must be completed before the expiration date to secure your appointment.',
    },
    pt: {
      subject: `Consulta com ${expertLabel} - Pagamento pendente por Multibanco`,
      previewText: `Pague por Multibanco para concluir a sua marcação com ${expertLabel}`,
      title: 'Pagamento pendente - Conclua a sua marcação',
      greeting: 'Olá',
      mainMessage: `Reservámos a sua consulta com <strong>${escapeHtml(expertLabel)}</strong> e aguardamos a confirmação do pagamento por Multibanco.`,
      appointmentDetails: 'Detalhes da consulta',
      paymentDetails: 'Dados para pagamento Multibanco',
      service: 'Serviço',
      expert: 'Especialista',
      date: 'Data',
      time: 'Hora',
      duration: 'Duração',
      notes: 'Notas',
      entity: 'Entidade',
      reference: 'Referência',
      amount: 'Valor',
      expires: 'Data limite',
      instructions:
        'Para concluir a sua marcação, pague por Multibanco com os dados acima ou abra a página da referência de pagamento:',
      viewVoucher: 'Ver referência Multibanco',
      support:
        'Se tiver alguma dúvida ou precisar de ajuda, não hesite em contactar a nossa equipa de apoio.',
      minutes: 'minutos',
      paymentUrgent: 'Pagamento necessário para garantir a sua consulta',
      importantLabel: 'Importante:',
      expiryNotice: 'O pagamento tem de ser feito até à data limite para garantir a sua consulta.',
    },
    br: {
      subject: `Consulta com ${expertLabel} - Pagamento pendente via Multibanco`,
      previewText: `Conclua seu agendamento com ${expertLabel} pagando via Multibanco`,
      title: 'Pagamento pendente - Conclua seu agendamento',
      greeting: 'Olá',
      mainMessage: `Reservamos sua consulta com <strong>${escapeHtml(expertLabel)}</strong> e estamos aguardando a confirmação do pagamento via Multibanco.`,
      appointmentDetails: 'Detalhes da consulta',
      paymentDetails: 'Dados do pagamento Multibanco',
      service: 'Serviço',
      expert: 'Especialista',
      date: 'Data',
      time: 'Horário',
      duration: 'Duração',
      notes: 'Observações',
      entity: 'Entidade',
      reference: 'Referência',
      amount: 'Valor',
      expires: 'Vence em',
      instructions:
        'Para concluir seu agendamento, pague via Multibanco com os dados acima ou abra seu boleto de pagamento:',
      viewVoucher: 'Ver boleto de pagamento',
      support: 'Se tiver alguma dúvida ou precisar de ajuda, fale com a nossa equipe de suporte.',
      minutes: 'minutos',
      paymentUrgent: 'Pagamento necessário para garantir sua consulta',
      importantLabel: 'Importante:',
      expiryNotice:
        'O pagamento precisa ser feito antes da data de vencimento para garantir sua consulta.',
    },
    es: {
      subject: `Cita con ${expertLabel} - Pago pendiente por Multibanco`,
      previewText: `Completa tu reserva con ${expertLabel} pagando por Multibanco`,
      title: 'Pago pendiente - Completa tu reserva',
      greeting: 'Hola',
      mainMessage: `Hemos reservado tu cita con <strong>${escapeHtml(expertLabel)}</strong> y estamos esperando la confirmación de tu pago por Multibanco.`,
      appointmentDetails: 'Detalles de la cita',
      paymentDetails: 'Datos del pago Multibanco',
      service: 'Servicio',
      expert: 'Especialista',
      date: 'Fecha',
      time: 'Hora',
      duration: 'Duración',
      notes: 'Notas',
      entity: 'Entidad',
      reference: 'Referencia',
      amount: 'Importe',
      expires: 'Fecha límite',
      instructions:
        'Para completar tu reserva, paga por Multibanco con los datos de arriba o abre la página con la referencia de pago:',
      viewVoucher: 'Ver referencia Multibanco',
      support:
        'Si tienes alguna pregunta o necesitas ayuda, no dudes en ponerte en contacto con nuestro equipo de atención al cliente.',
      minutes: 'minutos',
      paymentUrgent: 'Se requiere el pago para asegurar tu cita',
      importantLabel: 'Importante:',
      expiryNotice: 'Tienes que pagar antes de la fecha límite para asegurar tu cita.',
    },
  };

  const t = translations[lang];

  const subject = t.subject;
  const previewText = t.previewText;

  return (
    <EmailLayout
      subject={subject}
      previewText={previewText}
      headerVariant="branded"
      footerVariant="default"
      locale={lang}
    >
      {/* Premium Warning Banner - Payment Required */}
      <Section style={ELEVA_CARD_STYLES.warning}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading2,
            margin: '0 0 8px 0',
            textAlign: 'center' as const,
          }}
        >
          {t.title}
        </Heading>
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodyRegular,
            margin: '0',
            textAlign: 'center' as const,
            fontWeight: ELEVA_TYPOGRAPHY.weights.medium,
            color: ELEVA_COLORS.warning,
          }}
        >
          {t.paymentUrgent}
        </Text>
      </Section>

      {/* Premium Personal Greeting */}
      <Section style={{ margin: '32px 0' }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyLarge, margin: '0 0 16px 0' }}>
          {clientName ? `${t.greeting} ${clientName},` : `${t.greeting},`}
        </Text>

        <Text
          style={ELEVA_TEXT_STYLES.bodyRegular}
          dangerouslySetInnerHTML={{ __html: t.mainMessage }}
        />
      </Section>

      {/* Premium Appointment Details - Eleva Branded */}
      <Section style={ELEVA_CARD_STYLES.branded}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading3,
            margin: '0 0 16px 0',
          }}
        >
          {t.appointmentDetails}
        </Heading>

        <table style={{ width: '100%', borderCollapse: 'collapse' as const }}>
          {serviceName && serviceName.trim().length > 0 && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.service}:</td>
              <td style={{ ...createTableCellStyle(false, 'right'), color: ELEVA_COLORS.primary }}>
                {serviceName}
              </td>
            </tr>
          )}
          {appointmentDate && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.date}:</td>
              <td style={createTableCellStyle(false, 'right')}>{appointmentDate}</td>
            </tr>
          )}
          {appointmentTime && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.time}:</td>
              <td style={createTableCellStyle(false, 'right')}>
                {appointmentTime}
                {timezone && ` (${timezone})`}
              </td>
            </tr>
          )}
          {duration > 0 && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.duration}:</td>
              <td style={createTableCellStyle(false, 'right')}>
                {duration} {t.minutes}
              </td>
            </tr>
          )}
          {expertName && expertName.trim().length > 0 && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.expert}:</td>
              <td style={{ ...createTableCellStyle(false, 'right'), color: ELEVA_COLORS.primary }}>
                {expertName}
              </td>
            </tr>
          )}
          {customerNotes && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.notes}:</td>
              <td style={createTableCellStyle(false, 'right')}>{customerNotes}</td>
            </tr>
          )}
        </table>
      </Section>

      {/* Premium Multibanco Payment Details */}
      <Section style={ELEVA_CARD_STYLES.warning}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading3,
            margin: '0 0 16px 0',
          }}
        >
          {t.paymentDetails}
        </Heading>

        <table style={{ width: '100%', borderCollapse: 'collapse' as const }}>
          {multibancoEntity && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.entity}:</td>
              <td
                style={{
                  ...createTableCellStyle(false, 'right'),
                  fontFamily: 'Menlo, Consolas, monospace',
                  fontSize: '16px',
                  fontWeight: ELEVA_TYPOGRAPHY.weights.semibold,
                }}
              >
                {multibancoEntity}
              </td>
            </tr>
          )}
          {multibancoReference && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.reference}:</td>
              <td
                style={{
                  ...createTableCellStyle(false, 'right'),
                  fontFamily: 'Menlo, Consolas, monospace',
                  fontSize: '16px',
                  fontWeight: ELEVA_TYPOGRAPHY.weights.semibold,
                }}
              >
                {multibancoReference}
              </td>
            </tr>
          )}
          {multibancoAmount && multibancoAmount !== '0.00' && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.amount}:</td>
              <td
                style={{
                  ...createTableCellStyle(false, 'right'),
                  fontSize: '16px',
                  fontWeight: ELEVA_TYPOGRAPHY.weights.semibold,
                }}
              >
                €{multibancoAmount}
              </td>
            </tr>
          )}
          {voucherExpiresAt && (
            <tr>
              <td style={createTableCellStyle(true)}>{t.expires}:</td>
              <td
                style={{
                  ...createTableCellStyle(false, 'right'),
                  fontWeight: ELEVA_TYPOGRAPHY.weights.semibold,
                  color: ELEVA_COLORS.warning,
                }}
              >
                {voucherExpiresAt}
              </td>
            </tr>
          )}
        </table>

        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodySmall,
            color: ELEVA_COLORS.warning,
            fontWeight: ELEVA_TYPOGRAPHY.weights.medium,
            margin: '20px 0 0 0',
            padding: '12px',
            backgroundColor: ELEVA_COLORS.warningLight,
            borderRadius: '6px',
          }}
        >
          <strong>{t.importantLabel}</strong> {t.expiryNotice}
        </Text>
      </Section>

      {/* Premium Instructions */}
      <Section style={{ margin: '32px 0' }}>
        <Text style={ELEVA_TEXT_STYLES.bodyRegular}>{t.instructions}</Text>
      </Section>

      {/* Premium Action Button — only render when we have a real voucher URL. */}
      {hostedVoucherUrl && (
        <Section style={{ textAlign: 'center' as const, margin: '32px 0' }}>
          <EmailButton href={hostedVoucherUrl}>{t.viewVoucher}</EmailButton>
        </Section>
      )}

      <Hr style={ELEVA_TEXT_STYLES.divider} />

      {/* Premium Support Information */}
      <Section
        style={{
          ...ELEVA_CARD_STYLES.default,
          textAlign: 'center' as const,
        }}
      >
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodySmall,
            margin: '0',
          }}
        >
          {t.support}
        </Text>
      </Section>
    </EmailLayout>
  );
}

// Sample data for React Email preview only — never used in production rendering.
MultibancoBookingPendingTemplate.PreviewProps = {
  customerName: 'João Silva',
  expertName: 'Dr. Maria Santos',
  serviceName: 'Consulta de Cardiologia',
  appointmentDate: '2024-02-15',
  appointmentTime: '10:00',
  timezone: 'Europe/Lisbon',
  duration: 60,
  multibancoEntity: '12345',
  multibancoReference: '987654321',
  multibancoAmount: '75.00',
  voucherExpiresAt: '2024-02-12',
  hostedVoucherUrl: 'https://eleva.care/payment/voucher/123',
  customerNotes: 'First consultation - health check',
  locale: 'en',
} as MultibancoBookingPendingProps;
