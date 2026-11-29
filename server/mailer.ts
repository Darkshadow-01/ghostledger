import fs from 'node:fs';
import nodemailer from 'nodemailer';
import type { ServerEnvConfig } from './env.ts';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Injectable so tests and future features (alerts) can swap delivery without
 * touching route code. The token never lives anywhere but the message text.
 */
export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}

export type MailTransportKind = 'smtp' | 'outbox' | 'null';

export interface ConfiguredMailer extends Mailer {
  kind: MailTransportKind;
}

/**
 * Transport precedence: SMTP_URL wins; otherwise an explicit MAIL_OUTBOX_PATH
 * (dev/test only); otherwise a null transport that refuses delivery by throwing,
 * so a missing mail setup surfaces in security_events instead of silently
 * dropping password-reset links.
 */
export function createMailer(env: ServerEnvConfig): ConfiguredMailer {
  if (env.smtpUrl) {
    const transport = nodemailer.createTransport({
      url: env.smtpUrl,
      ...(env.smtpUser
        ? { auth: { user: env.smtpUser, pass: env.smtpPass ?? '' } }
        : {}),
    });
    return {
      kind: 'smtp',
      async send(msg) {
        await transport.sendMail({
          from: env.smtpFrom,
          to: msg.to,
          subject: msg.subject,
          text: msg.text,
        });
      },
    };
  }

  if (env.mailOutboxPath) {
    const outboxPath = env.mailOutboxPath;
    return {
      kind: 'outbox',
      async send(msg) {
        // Append-only, mode 0600: a reset link on disk must never be world-readable.
        fs.appendFileSync(
          outboxPath,
          `${JSON.stringify({ to: msg.to, subject: msg.subject, text: msg.text, sentAt: Date.now() })}\n`,
          { mode: 0o600 }
        );
      },
    };
  }

  return {
    kind: 'null',
    async send() {
      throw new Error('no mail transport configured (set SMTP_URL or MAIL_OUTBOX_PATH)');
    },
  };
}
