/**
 * Envío de correo (códigos de verificación de cuenta).
 *
 * EMAIL_PROVIDER=console -> modo prueba: NO envía nada, solo escribe el código en el log del servidor.
 *                           Bloqueado en producción (NODE_ENV=production): ahí el envío falla con 503
 *                           en vez de dejar códigos en el log.
 * EMAIL_PROVIDER=smtp    -> envío real vía SMTP (requiere SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS,
 *                           y EMAIL_FROM como remitente).
 */
import { HttpError } from './http-error';
import { isProduction, maskEmail } from './mask';

export interface EmailSender {
  send(to: string, subject: string, text: string): Promise<void>;
}

class ConsoleEmail implements EmailSender {
  async send(to: string, subject: string, text: string) {
    // Doble candado: aunque alguien la cree a mano, en producción nunca escribe el código.
    if (isProduction()) throw new HttpError(503, 'El envío de correos no está configurado. Intenta más tarde.');
    console.error(`[EMAIL-PRUEBA] a ${maskEmail(to)} | ${subject}: ${text}`);
  }
}

class SmtpEmail implements EmailSender {
  private transport_: import('nodemailer').Transporter | null = null;
  private readonly from: string;

  constructor() {
    const from = process.env.EMAIL_FROM;
    if (!from) throw new Error('Configura EMAIL_FROM (remitente) para enviar correos.');
    this.from = from;
  }

  private transport(): import('nodemailer').Transporter {
    if (!this.transport_) {
      const host = process.env.SMTP_HOST;
      const port = Number(process.env.SMTP_PORT || 587);
      const user = process.env.SMTP_USER;
      const pass = process.env.SMTP_PASS;
      if (!host || !user || !pass) {
        throw new Error('Configura SMTP_HOST, SMTP_USER y SMTP_PASS para enviar correos.');
      }
      // require() en vez de import(): el bundle es CJS y el import() dinámico se comporta
      // distinto bajo el lanzador de Node de cPanel (lsnode) según el entorno.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const nodemailer = require('nodemailer');
      this.transport_ = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } });
    }
    return this.transport_;
  }

  async send(to: string, subject: string, text: string) {
    const transport = this.transport();
    try {
      await transport.sendMail({ from: this.from, to, subject, text });
    } catch (err) {
      console.error(`[EMAIL-SMTP] No se pudo enviar a ${maskEmail(to)}:`, String((err as Error).message).replace(/[^\s<>"',;]+@[^\s<>"',;]+/g, '[correo]'));
      throw new Error('No se pudo enviar el correo. Intenta de nuevo en un momento.');
    }
  }
}

let sender: EmailSender | null = null;

export const getEmailSender = (): EmailSender => {
  if (sender) return sender;
  const provider = (process.env.EMAIL_PROVIDER || 'console').toLowerCase();
  switch (provider) {
    case 'console':
      // Modo prueba: nunca en producción, porque escribiría los códigos en el log.
      if (isProduction()) throw new HttpError(503, 'El envío de correos no está configurado. Intenta más tarde.');
      sender = new ConsoleEmail();
      break;
    case 'smtp':
      sender = new SmtpEmail();
      break;
    default:
      throw new Error(`Proveedor de correo no soportado: ${provider}`);
  }
  return sender;
};

/** Para pruebas automáticas. */
export const setEmailSender = (s: EmailSender | null) => {
  sender = s;
};
