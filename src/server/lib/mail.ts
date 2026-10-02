import type { Socket } from 'node:net';
import type { TLSSocket } from 'node:tls';
import { getEnv } from './env';

/**
 * Mail transport.
 *
 * Two drivers behind one interface, mirroring the storage design:
 *  - `console`: writes the message to the structured log. Development only, but
 *    it means the verification and password-reset flows are fully testable
 *    end-to-end without an SMTP server.
 *  - `smtp`   : minimal SMTP submission over TLS, sufficient for transactional
 *    mail from a single verified domain (no attachments, no MIME multipart
 *    complexity).
 *
 * Never log secrets: only the reset/verification *token* appears, which is
 * precisely what a development mailbox needs, and it is redacted in production.
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailTransport {
  readonly name: string;
  send(message: MailMessage): Promise<void>;
}

class ConsoleMail implements MailTransport {
  readonly name = 'console';

  send(message: MailMessage): Promise<void> {
    const env = getEnv();
    const isProd = env.NODE_ENV === 'production';

    // In production a console transport would silently swallow mail, so we make
    // the misconfiguration loud instead of pretending the email was delivered.
    if (isProd) {
      return Promise.reject(
        new Error('MAIL_DRIVER=console cannot deliver mail in production. Configure MAIL_DRIVER=smtp.'),
      );
    }

    console.info(
      [
        '',
        '──────── INVESTIO MAIL (console transport) ────────',
        `to:      ${message.to}`,
        `from:    ${env.MAIL_FROM}`,
        `subject: ${message.subject}`,
        '──────────────────────────────────────────────────',
        message.text,
        '──────────────────────────────────────────────────',
        '',
      ].join('\n'),
    );

    return Promise.resolve();
  }
}

class SmtpMail implements MailTransport {
  readonly name = 'smtp';

  send(message: MailMessage): Promise<void> {
    const env = getEnv();
    if (!env.SMTP_HOST) return Promise.reject(new Error('SMTP_HOST is required for MAIL_DRIVER=smtp'));

    return this.deliver(message);
  }

  private async deliver(message: MailMessage): Promise<void> {
    const env = getEnv();
    const smtpHost = env.SMTP_HOST as string;

    const { connect } = await import('node:net');
    const tls = await import('node:tls');

    const socket = await new Promise<Socket>((resolve, reject) => {
      const client = connect({ host: smtpHost, port: env.SMTP_PORT ?? 587 }, () => {
        resolve(client);
      });
      client.once('error', reject);
    });

    const secure = await new Promise<TLSSocket>((resolve, reject) => {
      const upgraded = tls.connect({ socket, servername: smtpHost }, () => resolve(upgraded));
      upgraded.once('error', reject);
    });

    const commands = [
      { name: 'EHLO', expect: /250/ },
      { name: `AUTH LOGIN`, expect: /334/ },
      { name: Buffer.from(env.SMTP_USER ?? '', 'utf8').toString('base64'), expect: /334/ },
      { name: Buffer.from(env.SMTP_PASSWORD ?? '', 'utf8').toString('base64'), expect: /235/ },
      { name: `MAIL FROM:<${env.MAIL_FROM}>`, expect: /250/ },
      { name: `RCPT TO:<${message.to}>`, expect: /250/ },
      { name: 'DATA', expect: /354/ },
      {
        name: [
          `From: INVESTIO <${env.MAIL_FROM}>`,
          `To: ${message.to}`,
          `Subject: ${message.subject}`,
          'Content-Type: text/plain; charset=utf-8',
          '',
          message.text,
          '.',
        ].join('\r\n'),
        expect: /250/,
      },
      { name: 'QUIT', expect: /221/ },
    ];

    const send = async (command: { name: string; expect: RegExp }) => {
      secure.write(`${command.name}\r\n`);
      return new Promise<void>((resolve, reject) => {
        const onData = (chunk: Buffer) => {
          const response = chunk.toString('utf8');
          if (command.expect.test(response)) {
            secure.off('data', onData);
            resolve();
          } else if (/^(4\d\d|5\d\d)/.test(response)) {
            secure.off('data', onData);
            reject(new Error(`SMTP error: ${response.trim()}`));
          }
        };
        secure.on('data', onData);
        secure.once('error', reject);
      });
    };

    try {
      for (const command of commands) {
        await send(command);
      }
    } finally {
      secure.end();
    }
  }
}

let cached: MailTransport | undefined;

export function getMail(): MailTransport {
  if (cached) return cached;
  cached = getEnv().MAIL_DRIVER === 'smtp' ? new SmtpMail() : new ConsoleMail();
  return cached;
}

export function resetMailForTests(): void {
  cached = undefined;
}

/* -------------------------------------------------------------------------- */
/* Templates                                                                   */
/* -------------------------------------------------------------------------- */

export async function sendVerificationEmail(to: string, token: string): Promise<void> {
  const env = getEnv();
  const link = `${env.APP_BASE_URL}/verify-email?token=${encodeURIComponent(token)}`;
  await getMail().send({
    to,
    subject: 'Verify your INVESTIO account',
    text: [
      'Welcome to INVESTIO — people investing in people.',
      '',
      'Confirm your email address to activate your account:',
      link,
      '',
      'This link expires in 24 hours.',
      'If you did not create an account, you can ignore this message.',
    ].join('\n'),
  });
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<void> {
  const env = getEnv();
  const link = `${env.APP_BASE_URL}/reset-password?token=${encodeURIComponent(token)}`;
  await getMail().send({
    to,
    subject: 'Reset your INVESTIO password',
    text: [
      'A password reset was requested for your INVESTIO account.',
      '',
      `Reset your password: ${link}`,
      '',
      'This link expires in 1 hour and can be used once.',
      'If you did not request this, no action is needed — your password is unchanged.',
      'All existing sessions are signed out when a reset completes.',
    ].join('\n'),
  });
}