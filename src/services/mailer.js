// Outgoing e-mail (SMTP) for the Dashboard, e.g. ใบเสร็จ / ใบกำกับภาษี to website customers.
// Settings live in .env only (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, optional SMTP_BCC);
// they never reach the browser. Not configured → configured() is false and send() refuses.
import nodemailer from 'nodemailer';

export function createMailer(env = process.env, transportImpl) {
  const host = String(env.SMTP_HOST || '').trim(), user = String(env.SMTP_USER || '').trim(), pass = String(env.SMTP_PASS || '');
  const port = Number.parseInt(env.SMTP_PORT, 10) || 465;
  const from = String(env.SMTP_FROM || user).trim();
  const bcc = String(env.SMTP_BCC || '').trim() || undefined;
  const configured = () => Boolean(transportImpl || (host && user && pass && from));
  let transport = transportImpl || null;
  return {
    configured,
    from,
    async send(message) {
      if (!configured()) throw Object.assign(new Error('SMTP not configured'), { code: 'MAIL_NOT_CONFIGURED' });
      transport ||= nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000 });
      return transport.sendMail({ from, bcc, ...message });
    },
  };
}
