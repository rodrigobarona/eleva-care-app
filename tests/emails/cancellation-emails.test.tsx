import {
  AppointmentCancelledEmail,
  type AppointmentCancelledEmailProps,
  appointmentCancelledSubject,
} from '@/emails/appointments/appointment-cancelled';
import {
  PackCancelledEmail,
  type PackCancelledEmailProps,
  packCancelledSubject,
} from '@/emails/packs/pack-cancelled';
import type { SupportedLocale } from '@/emails/utils/i18n';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const LOCALES: SupportedLocale[] = ['en', 'pt', 'br', 'es'];

/** Visible text of the rendered email, with React's entity escaping undone. */
function visibleText(html: string): string {
  return html
    .replace(/<head[\s\S]*?<\/head>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;|\u00a0/g, ' ')
    // Last, so an escaped "&amp;quot;" stays "&quot;".
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderEmail(element: React.ReactElement) {
  const html = renderToStaticMarkup(element);
  return { html, text: visibleText(html) };
}

const AMOUNTS: Record<SupportedLocale, { paid: string; refund: string; keep: string }> = {
  en: { paid: '€70.00', refund: '€35.00', keep: '€29.75' },
  pt: { paid: '70,00 €', refund: '35,00 €', keep: '29,75 €' },
  br: { paid: '€ 70,00', refund: '€ 35,00', keep: '€ 29,75' },
  es: { paid: '70,00 €', refund: '35,00 €', keep: '29,75 €' },
};

/** Copy that must appear for each locale (and never leak into the others). */
const APPOINTMENT_COPY: Record<
  SupportedLocale,
  {
    subjectClient: string;
    subjectExpert: string;
    headingClient: string;
    headingExpert: string;
    refundLine: (refund: string, paid: string) => string;
    cardTiming: string;
    multibancoTiming: string;
    packTiming: string;
    noRefund: string;
    packSessionUsed: string;
    rebook: string;
    calendarClient: string;
    clientGetsBack: string;
    youKeep: string;
    feeNote: string;
    warningTitle: string;
    calendarExpert: string;
    noteTitle: string;
  }
> = {
  en: {
    subjectClient: 'Your session was cancelled · Pelvic physiotherapy',
    subjectExpert: 'Session cancelled · Matilde Henriques · Pelvic physiotherapy',
    headingClient: 'Your session was cancelled',
    headingExpert: 'Session cancelled',
    refundLine: (refund, paid) => `Refund: ${refund} (50% of ${paid})`,
    cardTiming: '5–10 business days',
    multibancoTiming: 'bank account (IBAN)',
    packTiming: 'It goes back to the payment you made for your session pack.',
    noRefund: 'No refund was issued for this session.',
    packSessionUsed: 'This session counted as one of your pack sessions.',
    rebook: 'Book another time',
    calendarClient: 'The calendar invite for this session has been removed.',
    clientGetsBack: 'Client gets back',
    youKeep: 'You keep',
    feeNote: "Eleva gives back its fee on the refunded part and covers Stripe's processing fee.",
    warningTitle: 'Already paid out to you',
    calendarExpert: 'We removed the invite from your Google Calendar.',
    noteTitle: 'A message from Patricia Mota',
  },
  pt: {
    subjectClient: 'A sua sessão foi cancelada · Pelvic physiotherapy',
    subjectExpert: 'Sessão cancelada · Matilde Henriques · Pelvic physiotherapy',
    headingClient: 'A sua sessão foi cancelada',
    headingExpert: 'Sessão cancelada',
    refundLine: (refund, paid) => `Reembolso: ${refund} (50% de ${paid})`,
    cardTiming: '5 a 10 dias úteis',
    multibancoTiming: 'conta bancária (IBAN)',
    packTiming: 'É devolvido ao pagamento que fez pelo seu pack de sessões.',
    noRefund: 'Não foi feito reembolso desta sessão.',
    packSessionUsed: 'Esta sessão contou como uma das sessões do seu pack.',
    rebook: 'Marcar outro horário',
    calendarClient: 'O convite de calendário desta sessão foi removido.',
    clientGetsBack: 'O cliente recebe de volta',
    youKeep: 'Fica com',
    feeNote: 'A Eleva devolve a comissão da parte reembolsada',
    warningTitle: 'Este valor já lhe tinha sido pago',
    calendarExpert: 'Removemos o convite do seu Google Calendar.',
    noteTitle: 'Mensagem de Patricia Mota',
  },
  br: {
    subjectClient: 'Sua sessão foi cancelada · Pelvic physiotherapy',
    subjectExpert: 'Sessão cancelada · Matilde Henriques · Pelvic physiotherapy',
    headingClient: 'Sua sessão foi cancelada',
    headingExpert: 'Sessão cancelada',
    refundLine: (refund, paid) => `Reembolso: ${refund} (50% de ${paid})`,
    cardTiming: '5 a 10 dias úteis',
    multibancoTiming: 'conta bancária (IBAN)',
    packTiming: 'O valor volta para o pagamento que você fez pelo seu pacote de sessões.',
    noRefund: 'Não houve reembolso desta sessão.',
    packSessionUsed: 'Esta sessão contou como uma das sessões do seu pacote.',
    rebook: 'Agendar outro horário',
    calendarClient: 'O convite da agenda desta sessão foi removido.',
    clientGetsBack: 'O cliente recebe de volta',
    youKeep: 'Você fica com',
    feeNote: 'A Eleva devolve a comissão da parte reembolsada',
    warningTitle: 'Esse valor já tinha sido pago a você',
    calendarExpert: 'Removemos o convite do seu Google Agenda.',
    noteTitle: 'Mensagem de Patricia Mota',
  },
  es: {
    subjectClient: 'Se ha cancelado tu sesión · Pelvic physiotherapy',
    subjectExpert: 'Sesión cancelada · Matilde Henriques · Pelvic physiotherapy',
    headingClient: 'Se ha cancelado tu sesión',
    headingExpert: 'Sesión cancelada',
    refundLine: (refund, paid) => `Reembolso: ${refund} (50% de ${paid})`,
    cardTiming: '5 a 10 días laborables',
    multibancoTiming: 'cuenta bancaria (IBAN)',
    packTiming: 'Se devuelve al pago que hiciste por tu pack de sesiones.',
    noRefund: 'No se ha hecho ningún reembolso por esta sesión.',
    packSessionUsed: 'Esta sesión ha contado como una de las sesiones de tu pack.',
    rebook: 'Reservar otra hora',
    calendarClient: 'Hemos eliminado la invitación de calendario de esta sesión.',
    clientGetsBack: 'Se le devuelve al cliente',
    youKeep: 'Te quedas con',
    feeNote: 'Eleva devuelve su comisión de la parte reembolsada',
    warningTitle: 'Este dinero ya se te había pagado',
    calendarExpert: 'Hemos eliminado la invitación de tu Google Calendar.',
    noteTitle: 'Mensaje de Patricia Mota',
  },
};

/** English phrases that must never appear in a non-English email. */
const ENGLISH_LEAKS = [
  'Refund:',
  'Your session',
  'Session cancelled',
  'Client gets back',
  'You keep',
  'Book another time',
  'business days',
  'What we did',
  'Sessions used',
  'Pack cancelled',
  'cancelled',
];

function appointmentProps(
  locale: SupportedLocale,
  overrides: Partial<AppointmentCancelledEmailProps> = {},
): AppointmentCancelledEmailProps {
  const amounts = AMOUNTS[locale];
  return {
    recipient: 'client',
    recipientName: 'Matilde Henriques',
    expertName: 'Patricia Mota',
    clientName: 'Matilde Henriques',
    serviceName: 'Pelvic physiotherapy',
    appointmentDate: '22/12/2026',
    appointmentTime: '16:00 – 16:45',
    timezone: 'Europe/Lisbon',
    reason: 'client_requested',
    note: 'See you soon.',
    paidAmount: amounts.paid,
    refundAmount: amounts.refund,
    refundPercentage: 50,
    refundMethod: 'card',
    rebookUrl: 'https://eleva.care/patimota',
    locale,
    ...overrides,
  };
}

function expertAppointmentProps(
  locale: SupportedLocale,
  overrides: Partial<AppointmentCancelledEmailProps> = {},
): AppointmentCancelledEmailProps {
  const amounts = AMOUNTS[locale];
  return appointmentProps(locale, {
    recipient: 'expert',
    recipientName: 'Patricia Mota',
    rebookUrl: undefined,
    expertGivesBack: amounts.refund,
    expertKeeps: amounts.keep,
    fromFutureEarnings: false,
    ...overrides,
  });
}

describe('AppointmentCancelledEmail', () => {
  describe.each(LOCALES)('locale %s', (locale) => {
    const copy = APPOINTMENT_COPY[locale];
    const amounts = AMOUNTS[locale];

    it('renders the client version with refund, note, timing and rebook button', () => {
      const { html, text } = renderEmail(
        <AppointmentCancelledEmail {...appointmentProps(locale)} />,
      );

      expect(text).toContain(copy.headingClient);
      expect(text).toContain(copy.refundLine(amounts.refund, amounts.paid));
      expect(text).toContain(copy.cardTiming);
      expect(text).toContain(copy.noteTitle);
      expect(text).toContain('See you soon.');
      expect(text).toContain('Patricia Mota');
      expect(text).toContain('16:00 – 16:45 (Europe/Lisbon)');
      expect(text).toContain(copy.calendarClient);
      expect(text).toContain(copy.rebook);
      expect(html).toContain('href="https://eleva.care/patimota"');
      expect(html).toContain(`<title>${copy.subjectClient}</title>`);
      expect(text).not.toContain(copy.warningTitle);
      expect(text).not.toContain(copy.clientGetsBack);
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });

    it('renders the expert version with money rows and no warning by default', () => {
      const { html, text } = renderEmail(
        <AppointmentCancelledEmail {...expertAppointmentProps(locale)} />,
      );

      expect(text).toContain(copy.headingExpert);
      expect(text).toContain('Matilde Henriques');
      expect(text).toContain(copy.clientGetsBack);
      expect(text).toContain(`${amounts.refund} (50%)`);
      expect(text).toContain(copy.youKeep);
      expect(text).toContain(amounts.keep);
      expect(text).toContain(amounts.paid);
      expect(text).toContain(copy.feeNote);
      expect(text).toContain(copy.calendarExpert);
      expect(text).not.toContain(copy.warningTitle);
      expect(text).not.toContain(copy.rebook);
      expect(html).toContain(`<title>${copy.subjectExpert}</title>`);
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });

    it('shows the warning box only to the expert when fromFutureEarnings', () => {
      const expert = renderEmail(
        <AppointmentCancelledEmail
          {...expertAppointmentProps(locale, { fromFutureEarnings: true })}
        />,
      );
      expect(expert.text).toContain(copy.warningTitle);

      const client = renderEmail(
        <AppointmentCancelledEmail {...appointmentProps(locale, { fromFutureEarnings: true })} />,
      );
      expect(client.text).not.toContain(copy.warningTitle);
    });

    it('hides refund rows when there is no refund', () => {
      const client = renderEmail(
        <AppointmentCancelledEmail
          {...appointmentProps(locale, {
            refundAmount: undefined,
            refundPercentage: undefined,
            refundMethod: 'none',
          })}
        />,
      );
      expect(client.text).toContain(copy.noRefund);
      expect(client.text).not.toContain(copy.refundLine(amounts.refund, amounts.paid));
      expect(client.text).not.toContain(amounts.refund);

      const expert = renderEmail(
        <AppointmentCancelledEmail
          {...expertAppointmentProps(locale, {
            refundAmount: undefined,
            refundPercentage: undefined,
            refundMethod: 'none',
            expertGivesBack: undefined,
            expertKeeps: amounts.paid,
          })}
        />,
      );
      expect(expert.text).not.toContain(copy.clientGetsBack);
      expect(expert.text).not.toContain(copy.feeNote);
      expect(expert.text).toContain(copy.youKeep);
    });

    it('explains Multibanco and pack refunds, and pack sessions without refund', () => {
      const multibanco = renderEmail(
        <AppointmentCancelledEmail {...appointmentProps(locale, { refundMethod: 'multibanco' })} />,
      );
      expect(multibanco.text).toContain(copy.multibancoTiming);

      const packRefund = renderEmail(
        <AppointmentCancelledEmail {...appointmentProps(locale, { refundMethod: 'pack' })} />,
      );
      expect(packRefund.text).toContain(copy.packTiming);

      const packNoRefund = renderEmail(
        <AppointmentCancelledEmail
          {...appointmentProps(locale, {
            refundMethod: 'pack',
            refundAmount: undefined,
            refundPercentage: undefined,
          })}
        />,
      );
      expect(packNoRefund.text).toContain(copy.packSessionUsed);
      expect(packNoRefund.text).not.toContain(copy.noRefund);
    });

    it('has no money section for a free session', () => {
      const { text } = renderEmail(
        <AppointmentCancelledEmail
          {...appointmentProps(locale, {
            paidAmount: undefined,
            refundAmount: undefined,
            refundPercentage: undefined,
            refundMethod: 'none',
            note: undefined,
            rebookUrl: undefined,
          })}
        />,
      );
      expect(text).not.toContain(copy.noRefund);
      expect(text).not.toContain(copy.rebook);
      expect(text).not.toContain(copy.noteTitle);
    });

    it('builds the subject for each recipient', () => {
      expect(
        appointmentCancelledSubject({
          recipient: 'client',
          serviceName: 'Pelvic physiotherapy',
          clientName: 'Matilde Henriques',
          locale,
        }),
      ).toBe(copy.subjectClient);
      expect(
        appointmentCancelledSubject({
          recipient: 'expert',
          serviceName: 'Pelvic physiotherapy',
          clientName: 'Matilde Henriques',
          locale,
        }),
      ).toBe(copy.subjectExpert);
    });

    if (locale !== 'en') {
      it('has no English copy', () => {
        const client = renderEmail(<AppointmentCancelledEmail {...appointmentProps(locale)} />);
        const expert = renderEmail(
          <AppointmentCancelledEmail
            {...expertAppointmentProps(locale, { fromFutureEarnings: true })}
          />,
        );
        for (const phrase of ENGLISH_LEAKS) {
          expect(client.text).not.toContain(phrase);
          expect(expert.text).not.toContain(phrase);
        }
      });
    }
  });

  it('uses the right reason sentence for the client', () => {
    const render = (reason: AppointmentCancelledEmailProps['reason']) =>
      renderEmail(<AppointmentCancelledEmail {...appointmentProps('en', { reason })} />).text;

    expect(render('expert_unavailable')).toContain(
      'Your session with Patricia Mota was cancelled because they can no longer hold it.',
    );
    expect(render('client_requested')).toContain(
      'Your session with Patricia Mota was cancelled, as you asked.',
    );
    expect(render('late_cancellation')).toContain('after the cancellation window had closed');
    expect(render('other')).toContain('Your session with Patricia Mota was cancelled.');
  });

  it('drops an empty service from the subject', () => {
    expect(
      appointmentCancelledSubject({ recipient: 'client', serviceName: '', locale: 'pt' }),
    ).toBe('A sua sessão foi cancelada');
    expect(
      appointmentCancelledSubject({ recipient: 'expert', clientName: 'Ana', locale: 'en-GB' }),
    ).toBe('Session cancelled · Ana');
  });

  it('escapes the note', () => {
    const { html } = renderEmail(
      <AppointmentCancelledEmail {...appointmentProps('en', { note: '<script>x</script>' })} />,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

const PACK_COPY: Record<
  SupportedLocale,
  {
    subjectClient: string;
    subjectExpert: string;
    headingClient: string;
    headingExpert: string;
    codeGone: string;
    usedOf: string;
    refundLine: (refund: string, paid: string) => string;
    noRefund: string;
    cancelledTitle: string;
    keptTitle: string;
    clientGetsBack: string;
    warningTitle: string;
    multibancoTiming: string;
  }
> = {
  en: {
    subjectClient: 'Your session pack was cancelled · 5-session pack',
    subjectExpert: 'Pack cancelled · Matilde Henriques · 5-session pack',
    headingClient: 'Your session pack was cancelled',
    headingExpert: 'Pack cancelled',
    codeGone: 'its pack code no longer works',
    usedOf: '2 of 5',
    refundLine: (refund, paid) => `Refund: ${refund} (50% of ${paid})`,
    noRefund: 'No refund was issued for this pack.',
    cancelledTitle: 'These booked sessions were cancelled too',
    keptTitle: 'These booked sessions still go ahead',
    clientGetsBack: 'Client gets back',
    warningTitle: 'Already paid out to you',
    multibancoTiming: 'bank account (IBAN)',
  },
  pt: {
    subjectClient: 'O seu pack de sessões foi cancelado · 5-session pack',
    subjectExpert: 'Pack cancelado · Matilde Henriques · 5-session pack',
    headingClient: 'O seu pack de sessões foi cancelado',
    headingExpert: 'Pack cancelado',
    codeGone: 'o código do pack deixou de funcionar',
    usedOf: '2 de 5',
    refundLine: (refund, paid) => `Reembolso: ${refund} (50% de ${paid})`,
    noRefund: 'Não foi feito reembolso deste pack.',
    cancelledTitle: 'Estas sessões marcadas também foram canceladas',
    keptTitle: 'Estas sessões marcadas mantêm-se',
    clientGetsBack: 'O cliente recebe de volta',
    warningTitle: 'Este valor já lhe tinha sido pago',
    multibancoTiming: 'conta bancária (IBAN)',
  },
  br: {
    subjectClient: 'Seu pacote de sessões foi cancelado · 5-session pack',
    subjectExpert: 'Pacote cancelado · Matilde Henriques · 5-session pack',
    headingClient: 'Seu pacote de sessões foi cancelado',
    headingExpert: 'Pacote cancelado',
    codeGone: 'o código do pacote não funciona mais',
    usedOf: '2 de 5',
    refundLine: (refund, paid) => `Reembolso: ${refund} (50% de ${paid})`,
    noRefund: 'Não houve reembolso deste pacote.',
    cancelledTitle: 'Estas sessões agendadas também foram canceladas',
    keptTitle: 'Estas sessões agendadas continuam de pé',
    clientGetsBack: 'O cliente recebe de volta',
    warningTitle: 'Esse valor já tinha sido pago a você',
    multibancoTiming: 'conta bancária (IBAN)',
  },
  es: {
    subjectClient: 'Se ha cancelado tu pack de sesiones · 5-session pack',
    subjectExpert: 'Pack cancelado · Matilde Henriques · 5-session pack',
    headingClient: 'Se ha cancelado tu pack de sesiones',
    headingExpert: 'Pack cancelado',
    codeGone: 'el código del pack ya no funciona',
    usedOf: '2 de 5',
    refundLine: (refund, paid) => `Reembolso: ${refund} (50% de ${paid})`,
    noRefund: 'No se ha hecho ningún reembolso por este pack.',
    cancelledTitle: 'Estas sesiones reservadas también se han cancelado',
    keptTitle: 'Estas sesiones reservadas se mantienen',
    clientGetsBack: 'Se le devuelve al cliente',
    warningTitle: 'Este dinero ya se te había pagado',
    multibancoTiming: 'cuenta bancaria (IBAN)',
  },
};

function packProps(
  locale: SupportedLocale,
  overrides: Partial<PackCancelledEmailProps> = {},
): PackCancelledEmailProps {
  const amounts = AMOUNTS[locale];
  return {
    recipient: 'client',
    recipientName: 'Matilde Henriques',
    expertName: 'Patricia Mota',
    clientName: 'Matilde Henriques',
    packName: '5-session pack',
    sessionsTotal: 5,
    sessionsUsed: 2,
    reason: 'expert_unavailable',
    note: 'Sorry for this.',
    paidAmount: amounts.paid,
    refundAmount: amounts.refund,
    refundPercentage: 50,
    refundMethod: 'card',
    cancelledSessions: [{ date: '05/01/2027', time: '16:00 – 16:45' }],
    keptSessions: [{ date: '23/12/2026', time: '10:00 – 10:45' }],
    locale,
    ...overrides,
  };
}

function expertPackProps(
  locale: SupportedLocale,
  overrides: Partial<PackCancelledEmailProps> = {},
): PackCancelledEmailProps {
  const amounts = AMOUNTS[locale];
  return packProps(locale, {
    recipient: 'expert',
    recipientName: 'Patricia Mota',
    expertGivesBack: amounts.refund,
    expertKeeps: amounts.keep,
    ...overrides,
  });
}

describe('PackCancelledEmail', () => {
  describe.each(LOCALES)('locale %s', (locale) => {
    const copy = PACK_COPY[locale];
    const amounts = AMOUNTS[locale];

    it('renders the client version with refund and session lists', () => {
      const { html, text } = renderEmail(<PackCancelledEmail {...packProps(locale)} />);

      expect(text).toContain(copy.headingClient);
      expect(text).toContain('5-session pack');
      expect(text).toContain(copy.codeGone);
      expect(text).toContain(copy.usedOf);
      expect(text).toContain(copy.refundLine(amounts.refund, amounts.paid));
      expect(text).toContain(copy.cancelledTitle);
      expect(text).toContain('05/01/2027, 16:00 – 16:45');
      expect(text).toContain(copy.keptTitle);
      expect(text).toContain('23/12/2026, 10:00 – 10:45');
      expect(text).toContain('Sorry for this.');
      expect(text).not.toContain(copy.warningTitle);
      expect(text).not.toContain(copy.clientGetsBack);
      expect(html).toContain(`<title>${copy.subjectClient}</title>`);
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });

    it('renders the expert version with money rows', () => {
      const { html, text } = renderEmail(<PackCancelledEmail {...expertPackProps(locale)} />);

      expect(text).toContain(copy.headingExpert);
      expect(text).toContain('Matilde Henriques');
      expect(text).toContain(copy.clientGetsBack);
      expect(text).toContain(`${amounts.refund} (50%)`);
      expect(text).toContain(amounts.keep);
      expect(text).toContain(copy.usedOf);
      expect(text).not.toContain(copy.warningTitle);
      expect(html).toContain(`<title>${copy.subjectExpert}</title>`);
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('null');
    });

    it('shows the warning box only to the expert when fromFutureEarnings', () => {
      expect(
        renderEmail(
          <PackCancelledEmail {...expertPackProps(locale, { fromFutureEarnings: true })} />,
        ).text,
      ).toContain(copy.warningTitle);
      expect(
        renderEmail(<PackCancelledEmail {...packProps(locale, { fromFutureEarnings: true })} />)
          .text,
      ).not.toContain(copy.warningTitle);
    });

    it('hides refund rows and empty session lists when there is no refund', () => {
      const client = renderEmail(
        <PackCancelledEmail
          {...packProps(locale, {
            refundAmount: undefined,
            refundPercentage: undefined,
            refundMethod: 'none',
            cancelledSessions: [],
            keptSessions: [],
          })}
        />,
      );
      expect(client.text).toContain(copy.noRefund);
      expect(client.text).not.toContain(amounts.refund);
      expect(client.text).not.toContain(copy.cancelledTitle);
      expect(client.text).not.toContain(copy.keptTitle);

      const expert = renderEmail(
        <PackCancelledEmail
          {...expertPackProps(locale, {
            refundAmount: undefined,
            refundPercentage: undefined,
            refundMethod: 'none',
            expertGivesBack: undefined,
          })}
        />,
      );
      expect(expert.text).not.toContain(copy.clientGetsBack);
    });

    it('explains a Multibanco refund', () => {
      expect(
        renderEmail(<PackCancelledEmail {...packProps(locale, { refundMethod: 'multibanco' })} />)
          .text,
      ).toContain(copy.multibancoTiming);
    });

    it('builds the subject for each recipient', () => {
      const input = { packName: '5-session pack', clientName: 'Matilde Henriques', locale };
      expect(packCancelledSubject({ recipient: 'client', ...input })).toBe(copy.subjectClient);
      expect(packCancelledSubject({ recipient: 'expert', ...input })).toBe(copy.subjectExpert);
    });

    if (locale !== 'en') {
      it('has no English copy', () => {
        const client = renderEmail(<PackCancelledEmail {...packProps(locale)} />);
        const expert = renderEmail(
          <PackCancelledEmail {...expertPackProps(locale, { fromFutureEarnings: true })} />,
        );
        // The pack name is the caller's text; check only our copy.
        for (const phrase of ENGLISH_LEAKS) {
          expect(client.text.replace(/5-session pack/g, '')).not.toContain(phrase);
          expect(expert.text.replace(/5-session pack/g, '')).not.toContain(phrase);
        }
      });
    }
  });
});
