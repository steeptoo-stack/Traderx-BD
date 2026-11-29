import nodemailer from 'nodemailer';
import type { Request } from 'express';

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  rejectUnauthorized: boolean;
}

function readSmtpConfig(): SmtpConfig | null {
  const host = (process.env.SMTP_HOST || '').trim();
  const portRaw = (process.env.SMTP_PORT || '587').trim();
  const port = Number(portRaw);
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const from = (process.env.EMAIL_FROM || user).trim();

  if (!host || !Number.isInteger(port) || port <= 0 || !user || !pass || !from) {
    return null;
  }

  const rejectUnauthorized = process.env.SMTP_ALLOW_SELF_SIGNED !== 'true';
  return { host, port, user, pass, from, rejectUnauthorized };
}

export function isEmailServiceConfigured(): boolean {
  return readSmtpConfig() !== null;
}

export function getMissingEmailConfigKeys(): string[] {
  const missing: string[] = [];
  if (!(process.env.SMTP_HOST || '').trim()) missing.push('SMTP_HOST');
  if (!(process.env.SMTP_PORT || '').trim()) missing.push('SMTP_PORT');
  if (!(process.env.SMTP_USER || '').trim()) missing.push('SMTP_USER');
  if (!process.env.SMTP_PASS) missing.push('SMTP_PASS');
  if (!(process.env.EMAIL_FROM || '').trim()) missing.push('EMAIL_FROM');
  return missing;
}

const TRUSTED_WEB_ORIGINS = new Set<string>([
  'https://traderx-bd.vercel.app',
  'https://traderx-bd-backend.onrender.com',
]);

export function resolveAppBaseUrl(req: Request): string {
  const configured = (process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured && configured !== 'MY_APP_URL') {
    return configured.startsWith('http://') && process.env.NODE_ENV === 'production'
      ? configured.replace(/^http:\/\//, 'https://')
      : configured;
  }

  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl && appUrl !== 'MY_APP_URL') {
    return appUrl.startsWith('http://') && process.env.NODE_ENV === 'production'
      ? appUrl.replace(/^http:\/\//, 'https://')
      : appUrl;
  }

  const origin =
    typeof req.headers.origin === 'string'
      ? req.headers.origin.trim().replace(/\/+$/, '')
      : '';
  if (
    origin &&
    (TRUSTED_WEB_ORIGINS.has(origin) ||
      /^https:\/\/traderx-bd(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin) ||
      (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)))
  ) {
    return origin;
  }

  return 'https://traderx-bd.vercel.app';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendPasswordResetEmail(
  recipientEmail: string,
  resetUrl: string
): Promise<void> {
  const cfg = readSmtpConfig();
  if (!cfg) {
    throw new Error('SMTP email service is not configured.');
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    tls: {
      rejectUnauthorized: cfg.rejectUnauthorized,
    },
  });

  const safeUrl = escapeHtml(resetUrl);

  const textBody = [
    'Hello,',
    '',
    'We received a request to reset your TRADERX BD account password.',
    '',
    'Click the secure link below to create a new password:',
    resetUrl,
    '',
    'This link will expire in 15 minutes and can only be used once.',
    '',
    'If you did not request this password reset, please ignore this email. Your account will remain secure.',
    '',
    'Thank you,',
    'TRADERX BD Security Team',
  ].join('\n');

  const htmlBody = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background-color:#0A0E17;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#E2E8F0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0A0E17;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#111827;border:1px solid #1E293B;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;border-bottom:1px solid #1E293B;background-color:#0D1320;">
                <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#F8FAFC;">TRADERX BD</span>
                <span style="display:inline-block;margin-left:10px;font-size:11px;font-weight:600;color:#60A5FA;text-transform:uppercase;letter-spacing:0.08em;">Security</span>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#E2E8F0;">Hello,</p>
                <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#CBD5E1;">
                  We received a request to reset your TRADERX BD account password.
                </p>
                <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#CBD5E1;">
                  Click the secure button below to create a new password:
                </p>
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
                  <tr>
                    <td align="center" style="border-radius:8px;background-color:#2563EB;">
                      <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-size:13px;font-weight:700;color:#FFFFFF;text-decoration:none;letter-spacing:0.04em;">
                        RESET MY PASSWORD
                      </a>
                    </td>
                  </tr>
                </table>
                <p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#FBBF24;">
                  This link will expire in 15 minutes and can only be used once.
                </p>
                <p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:#94A3B8;">
                  If you did not request this password reset, please ignore this email. Your account will remain secure.
                </p>
                <p style="margin:0;font-size:13px;line-height:1.6;color:#CBD5E1;">
                  Thank you,<br/>
                  <strong style="color:#F8FAFC;">TRADERX BD Security Team</strong>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  await transporter.sendMail({
    from: cfg.from,
    to: recipientEmail,
    subject: 'TRADERX BD - Password Reset Request',
    text: textBody,
    html: htmlBody,
  });
}
