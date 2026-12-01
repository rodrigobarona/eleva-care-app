import * as React from 'react';
import { EmailDetails, EmailLayout, EmailList, EmailMeetingLink } from '@/components/emails';
import { ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import {
  cleanEmailName,
  formatEmailAmount,
  normalizeLocale,
  type SupportedLocale,
} from '@/emails/utils/i18n';
import { Heading, Link, Section, Text } from '@react-email/components';

interface PaymentConfirmationEmailProps {
  customerName?: string;
  expertName?: string;
  serviceName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  amount?: string;
  currency?: string;
  paymentMethod?: string;
  transactionId?: string;
  /** The Google Meet link of the booked session. */
  appointmentUrl?: string;
  receiptUrl?: string;
  /** en | pt | es | br — regional tags like `pt-BR` are normalized. */
  locale?: string;
}

interface SubjectInput {
  amount?: string;
  currency?: string;
  serviceName?: string;
  locale?: string;
}

const COPY = {
  en: {
    heading: 'Payment confirmed',
    expertFallback: 'your expert',
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    intro: (amount: string, expert: string) =>
      amount
        ? `We received your payment of ${amount} for your session with ${expert}. Your booking is confirmed.`
        : `We received your payment for your session with ${expert}. Your booking is confirmed.`,
    panelTitle: 'Payment summary',
    service: 'Service',
    expert: 'Expert',
    date: 'Date',
    time: 'Time',
    amount: 'Amount paid',
    method: 'Payment method',
    reference: 'Payment reference',
    receipt: 'View your receipt',
    joinCall: 'Join the video call',
    copyLink: 'Or copy this link:',
    nextTitle: 'What happens next',
    nextReceipt: 'Stripe, our payment provider, sends a separate receipt to your email.',
    nextConfirmation:
      'Your booking confirmation, with the meeting link and calendar invite, comes in a separate email.',
    nextChange: 'If you need to change or cancel, write to us at support@eleva.care.',
    subject: (amount: string, service: string) =>
      ['Payment confirmed', amount, service].filter(Boolean).join(' · '),
    preview: (amount: string, expert: string) =>
      amount
        ? `We received your payment of ${amount}. Your session with ${expert} is confirmed.`
        : `We received your payment. Your session with ${expert} is confirmed.`,
    methods: { Card: 'Card', 'SEPA Debit': 'SEPA Direct Debit' } as Record<string, string>,
  },
  pt: {
    heading: 'Pagamento confirmado',
    expertFallback: 'o seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (amount: string, expert: string) =>
      amount
        ? `Recebemos o seu pagamento de ${amount} pela sessão com ${expert}. A sua marcação está confirmada.`
        : `Recebemos o seu pagamento pela sessão com ${expert}. A sua marcação está confirmada.`,
    panelTitle: 'Resumo do pagamento',
    service: 'Serviço',
    expert: 'Especialista',
    date: 'Data',
    time: 'Hora',
    amount: 'Valor pago',
    method: 'Método de pagamento',
    reference: 'Referência do pagamento',
    receipt: 'Ver o recibo',
    joinCall: 'Entrar na videochamada',
    copyLink: 'Ou copie este link:',
    nextTitle: 'Próximos passos',
    nextReceipt: 'A Stripe, o nosso fornecedor de pagamentos, envia-lhe um recibo em separado.',
    nextConfirmation:
      'A confirmação da marcação, com o link da sessão e o convite de calendário, chega noutro email.',
    nextChange: 'Se precisar de alterar ou cancelar, escreva-nos para support@eleva.care.',
    subject: (amount: string, service: string) =>
      ['Pagamento confirmado', amount, service].filter(Boolean).join(' · '),
    preview: (amount: string, expert: string) =>
      amount
        ? `Recebemos o seu pagamento de ${amount}. A sua sessão com ${expert} está confirmada.`
        : `Recebemos o seu pagamento. A sua sessão com ${expert} está confirmada.`,
    methods: { Card: 'Cartão', 'SEPA Debit': 'Débito Direto SEPA' } as Record<string, string>,
  },
  br: {
    heading: 'Pagamento confirmado',
    expertFallback: 'seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (amount: string, expert: string) =>
      amount
        ? `Recebemos seu pagamento de ${amount} pela sessão com ${expert}. Seu agendamento está confirmado.`
        : `Recebemos seu pagamento pela sessão com ${expert}. Seu agendamento está confirmado.`,
    panelTitle: 'Resumo do pagamento',
    service: 'Serviço',
    expert: 'Especialista',
    date: 'Data',
    time: 'Horário',
    amount: 'Valor pago',
    method: 'Forma de pagamento',
    reference: 'Referência do pagamento',
    receipt: 'Ver o recibo',
    joinCall: 'Entrar na videochamada',
    copyLink: 'Ou copie este link:',
    nextTitle: 'Próximos passos',
    nextReceipt: 'A Stripe, nossa processadora de pagamentos, envia um recibo separado para você.',
    nextConfirmation:
      'A confirmação do agendamento, com o link da sessão e o convite da agenda, chega em outro e-mail.',
    nextChange: 'Se precisar alterar ou cancelar, fale com a gente em support@eleva.care.',
    subject: (amount: string, service: string) =>
      ['Pagamento confirmado', amount, service].filter(Boolean).join(' · '),
    preview: (amount: string, expert: string) =>
      amount
        ? `Recebemos seu pagamento de ${amount}. Sua sessão com ${expert} está confirmada.`
        : `Recebemos seu pagamento. Sua sessão com ${expert} está confirmada.`,
    methods: { Card: 'Cartão', 'SEPA Debit': 'Débito Direto SEPA' } as Record<string, string>,
  },
  es: {
    heading: 'Pago confirmado',
    expertFallback: 'tu especialista',
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: (amount: string, expert: string) =>
      amount
        ? `Hemos recibido tu pago de ${amount} por la sesión con ${expert}. Tu reserva está confirmada.`
        : `Hemos recibido tu pago por la sesión con ${expert}. Tu reserva está confirmada.`,
    panelTitle: 'Resumen del pago',
    service: 'Servicio',
    expert: 'Especialista',
    date: 'Fecha',
    time: 'Hora',
    amount: 'Importe pagado',
    method: 'Método de pago',
    reference: 'Referencia del pago',
    receipt: 'Ver el recibo',
    joinCall: 'Unirse a la videollamada',
    copyLink: 'O copia este enlace:',
    nextTitle: 'Próximos pasos',
    nextReceipt: 'Stripe, nuestro proveedor de pagos, te envía un recibo aparte.',
    nextConfirmation:
      'La confirmación de la reserva, con el enlace de la sesión y la invitación de calendario, llega en otro correo.',
    nextChange: 'Si necesitas cambiar o cancelar, escríbenos a support@eleva.care.',
    subject: (amount: string, service: string) =>
      ['Pago confirmado', amount, service].filter(Boolean).join(' · '),
    preview: (amount: string, expert: string) =>
      amount
        ? `Hemos recibido tu pago de ${amount}. Tu sesión con ${expert} está confirmada.`
        : `Hemos recibido tu pago. Tu sesión con ${expert} está confirmada.`,
    methods: { Card: 'Tarjeta', 'SEPA Debit': 'Adeudo directo SEPA' } as Record<string, string>,
  },
} satisfies Record<SupportedLocale, unknown>;

/**
 * Subject line for the payment confirmation, in the reader's language
 * (e.g. "Pagamento confirmado · 70,00 € · Fisioterapia pélvica"). Used by
 * the template's <title> and by the `payment-universal` workflow.
 */
export function paymentConfirmationSubject({
  amount,
  currency,
  serviceName,
  locale,
}: SubjectInput): string {
  const lang = normalizeLocale(locale);
  return COPY[lang].subject(formatEmailAmount(amount, currency, lang), (serviceName ?? '').trim());
}

/**
 * Payment confirmation email sent to the customer after a successful charge.
 * One details panel (service, expert, date, time, amount, payment method),
 * the meeting link as a button and as plain text when known, and a short
 * "what happens next" list — in en / pt / es / br.
 *
 * Rows with empty values are hidden. Realistic sample values live only in
 * `PreviewProps`.
 *
 * @example
 * ```tsx
 * <PaymentConfirmationEmail
 *   customerName="Matilde Henriques"
 *   expertName="Patricia Mota"
 *   serviceName="Fisioterapia pélvica"
 *   appointmentDate="terça-feira, 22 de abril de 2026"
 *   appointmentTime="14:00 – 14:45 (Europe/Lisbon)"
 *   amount="70.00"
 *   currency="EUR"
 *   paymentMethod="MB WAY"
 *   appointmentUrl="https://meet.google.com/abc-defg-hij"
 *   locale="pt"
 * />
 * ```
 */
export const PaymentConfirmationEmail = ({
  customerName = '',
  expertName = '',
  serviceName = '',
  appointmentDate = '',
  appointmentTime = '',
  amount = '0.00',
  currency = 'EUR',
  paymentMethod = '',
  transactionId = '',
  appointmentUrl,
  receiptUrl,
  locale = 'en',
}: PaymentConfirmationEmailProps) => {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  const expertDisplay = cleanEmailName(expertName);
  const expert = expertDisplay || t.expertFallback;
  const formattedAmount = formatEmailAmount(amount, currency, lang);
  const method = paymentMethod ? (t.methods[paymentMethod] ?? paymentMethod) : '';

  const subject = paymentConfirmationSubject({ amount, currency, serviceName, locale: lang });
  const previewText = t.preview(formattedAmount, expert);

  return (
    <EmailLayout subject={subject} previewText={previewText} locale={lang}>
      <Section>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading1, margin: '0 0 20px 0' }}>
          {t.heading}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>
          {t.greeting(cleanEmailName(customerName))}
        </Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>
          {t.intro(formattedAmount, expert)}
        </Text>
      </Section>

      <EmailDetails
        title={t.panelTitle}
        items={[
          { label: t.service, value: serviceName },
          { label: t.expert, value: expertDisplay },
          { label: t.date, value: appointmentDate },
          { label: t.time, value: appointmentTime },
          { label: t.amount, value: formattedAmount },
          { label: t.method, value: method },
          { label: t.reference, value: transactionId },
        ]}
      >
        {appointmentUrl && (
          <EmailMeetingLink href={appointmentUrl} buttonLabel={t.joinCall} copyLabel={t.copyLink} />
        )}
        {receiptUrl && (
          <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '16px 0 0 0' }}>
            <Link href={receiptUrl} style={{ color: ELEVA_COLORS.primary }}>
              {t.receipt}
            </Link>
          </Text>
        )}
      </EmailDetails>

      <EmailList
        title={t.nextTitle}
        items={[receiptUrl ? '' : t.nextReceipt, t.nextConfirmation, t.nextChange]}
      />
    </EmailLayout>
  );
};

export default PaymentConfirmationEmail;

// Sample data for React Email preview only — never used in production rendering.
PaymentConfirmationEmail.PreviewProps = {
  customerName: 'Matilde Henriques',
  expertName: 'Patricia Mota',
  serviceName: 'Fisioterapia pélvica',
  appointmentDate: 'terça-feira, 22 de abril de 2026',
  appointmentTime: '14:00 – 14:45 (Europe/Lisbon)',
  amount: '70.00',
  currency: 'EUR',
  paymentMethod: 'MB WAY',
  appointmentUrl: 'https://meet.google.com/abc-defg-hij',
  locale: 'pt',
} as PaymentConfirmationEmailProps;
