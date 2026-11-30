import crypto from 'crypto';
import { Router } from 'express';
import {
  db,
  getAllSettings,
  getNumericSetting,
  getSetting,
  hashPasswordSync,
  verifyPasswordSync,
} from '../db.ts';
import {
  type AuthedRequest,
  USER_ACCESS_TTL_MS,
  USER_SESSION_COOKIE,
  USER_SESSION_TTL_SEC,
  checkAuthRateLimit,
  clearSessionCookie,
  createUserSession,
  formatAccountBlockedMessage,
  hashResetToken,
  logAdminAudit,
  parseCookies,
  requireUser,
  revokeAllUserSessions,
  revokeUserSessionByToken,
  setSessionCookie,
  signToken,
  validateAndRefreshUserSession,
  verifyCookieMutationOrigin,
} from '../auth.ts';
import {
  getMissingEmailConfigKeys,
  isEmailServiceConfigured,
  resolveAppBaseUrl,
  sendPasswordResetEmail,
} from '../email.ts';
import { marketEngine } from '../market.ts';
import {
  aggregateCandlesByInterval,
  DEFAULT_CANDLE_TIMEFRAME,
  isValidTimeframe,
  type OHLCVCandle,
  TIMEFRAME_SECONDS_MAP,
} from '../../timeframes.ts';

export const publicAndUserRouter = Router();

const VALID_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

function sanitizeImageDataUrl(val: unknown): string | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val !== 'string') throw new Error('Invalid image format.');
  if (val.length > 2_800_000) throw new Error('Image exceeds maximum allowed size (2MB).');
  if (!VALID_IMAGE_DATA_URL_RE.test(val)) {
    throw new Error('Only PNG, JPEG, or WebP images are permitted.');
  }
  return val;
}

// ---------------------------------------------------------------------------
// PUBLIC CONFIG & MARKET DATA
// ---------------------------------------------------------------------------

publicAndUserRouter.get('/config/public', (_req, res) => {
  const settings = getAllSettings();
  const paymentMethods = db
    .prepare(`
      SELECT pm.id, pm.code, pm.name, pm.account_label, pm.account_value,
             pm.channel_type, pm.verification_status, pm.is_active,
             pm.instructions, pm.min_deposit, pm.max_deposit, pm.display_order,
             (
               SELECT image_data_url FROM payment_qr_codes qr
               WHERE qr.payment_method_id = pm.id AND qr.is_active = 1
               ORDER BY qr.id DESC LIMIT 1
             ) as qr_image_data_url
      FROM payment_methods pm
      ORDER BY pm.display_order ASC, pm.id ASC
    `)
    .all();

  const assets = db
    .prepare('SELECT id, symbol, name, category, payout_rate, base_price FROM assets WHERE is_active = 1 ORDER BY id ASC')
    .all();

  res.json({
    limits: {
      minDeposit: Number(settings.min_deposit || 500),
      maxDeposit: Number(settings.max_deposit || 50000),
      minTrade: Number(settings.min_trade || 30),
      maxTrade: Number(settings.max_trade || 3000),
      demoStartingBalance: Number(settings.demo_starting_balance || 10000),
    },
    compliance: {
      realMoneyEnabled: settings.real_money_enabled === 'true',
      realTradingEnabled: settings.real_trading_enabled === 'true',
      requireDepositScreenshot: settings.require_deposit_screenshot === 'true',
      platformNotice: settings.platform_notice || '',
    },
    paymentMethods,
    assets,
    livePrices: marketEngine.getLivePricesSnapshot(),
  });
});

publicAndUserRouter.get('/market/candles/:symbol', (req, res) => {
  const symbol = decodeURIComponent(req.params.symbol);
  const rawTf = req.query.tf;
  const timeframe = rawTf === undefined ? DEFAULT_CANDLE_TIMEFRAME : rawTf;
  if (!isValidTimeframe(timeframe)) {
    res.status(400).json({ error: 'Invalid candle timeframe.' });
    return;
  }

  const asset = db.prepare('SELECT * FROM assets WHERE symbol = ? AND is_active = 1').get(symbol) as
    | { id: number; symbol: string; name: string; payout_rate: number }
    | undefined;
  if (!asset) {
    res.status(404).json({ error: 'Asset not found.' });
    return;
  }

  const intervalSeconds = TIMEFRAME_SECONDS_MAP[timeframe];
  const rawRows = db
    .prepare(
      'SELECT timestamp, open, high, low, close, volume FROM market_data WHERE asset_id = ? ORDER BY timestamp ASC'
    )
    .all(asset.id) as OHLCVCandle[];

  const candles = aggregateCandlesByInterval(rawRows, intervalSeconds, 200);
  const hasSufficientHistory =
    intervalSeconds <= 300 ? candles.length >= 2 : candles.length >= 2;

  res.json({
    asset,
    currentPrice: marketEngine.getCurrentPrice(asset.id),
    timeframe,
    intervalSeconds,
    serverTime: Math.floor(Date.now() / 1000),
    hasSufficientHistory,
    candles,
  });
});

// ---------------------------------------------------------------------------
// USER AUTHENTICATION
// ---------------------------------------------------------------------------

const BLOCKED_DELETED_EMAIL_MSG =
  'This email address has been permanently blocked due to account deletion. Please use a different email address.';

publicAndUserRouter.post('/auth/register', (req, res) => {
  const { username, email, password, fullName, phone } = req.body ?? {};
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,24}$/.test(username.trim())) {
    res.status(400).json({ error: 'Username must be 3–24 alphanumeric or underscore characters.' });
    return;
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }

  const cleanUsername = username.trim().toLowerCase();
  const cleanEmail = email.trim().toLowerCase();

  const blockedEmail = db
    .prepare('SELECT id FROM deleted_email_blocklist WHERE normalized_email = ?')
    .get(cleanEmail) as { id: number } | undefined;
  if (blockedEmail) {
    res.status(403).json({ error: BLOCKED_DELETED_EMAIL_MSG });
    return;
  }

  const existing = db
    .prepare('SELECT id, email, is_deleted FROM users WHERE lower(username) = ? OR lower(email) = ?')
    .get(cleanUsername, cleanEmail) as { id: number; email: string; is_deleted: number } | undefined;
  if (existing) {
    if (existing.is_deleted === 1 && existing.email.trim().toLowerCase() === cleanEmail) {
      res.status(403).json({ error: BLOCKED_DELETED_EMAIL_MSG });
      return;
    }
    res.status(409).json({ error: 'Username or email is already registered.' });
    return;
  }

  const startingBalance = getNumericSetting('demo_starting_balance', 10000);
  const pwHash = hashPasswordSync(password);

  let userId = 0;
  const tx = db.transaction(() => {
    const blockedInsideTx = db
      .prepare('SELECT id FROM deleted_email_blocklist WHERE normalized_email = ?')
      .get(cleanEmail);
    if (blockedInsideTx) {
      throw new Error('EMAIL_PERMANENTLY_BLOCKED');
    }

    const uRes = db
      .prepare('INSERT INTO users (username, email, password_hash, last_login_at) VALUES (?, ?, ?, datetime(\'now\'))')
      .run(cleanUsername, cleanEmail, pwHash);
    userId = Number(uRes.lastInsertRowid);
    db.prepare('UPDATE users SET account_uid = ? WHERE id = ?').run(`TXBD-${100000 + userId}`, userId);

    db.prepare(
      'INSERT INTO user_profiles (user_id, full_name, phone, country) VALUES (?, ?, ?, ?)'
    ).run(userId, typeof fullName === 'string' ? fullName.trim() : '', typeof phone === 'string' ? phone.trim() : '', 'Bangladesh');

    db.prepare(
      'INSERT INTO demo_accounts (user_id, currency, balance, total_deposited, total_pnl) VALUES (?, \'BDT\', ?, ?, 0)'
    ).run(userId, startingBalance, startingBalance);

    db.prepare(
      'INSERT INTO wallets (user_id, currency, balance, locked_balance, is_unlocked, compliance_approved) VALUES (?, \'BDT\', 0, 0, 0, 0)'
    ).run(userId);

    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('USER', ?, 'WELCOME', 'Welcome to TRADERX BD', ?)
    `).run(
      userId,
      `Your Demo Wallet has been credited with virtual ৳${startingBalance.toLocaleString('en-BD')}. Real Wallet remains locked until legal and KYC authorization.`
    );
  });

  try {
    tx();
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : '';
    if (
      errMsg === 'EMAIL_PERMANENTLY_BLOCKED' ||
      errMsg.includes('permanently blocked due to account deletion')
    ) {
      res.status(403).json({ error: BLOCKED_DELETED_EMAIL_MSG });
      return;
    }
    if (errMsg.includes('UNIQUE')) {
      res.status(409).json({ error: 'Username or email is already registered.' });
      return;
    }
    res.status(500).json({ error: 'Unable to create trader account.' });
    return;
  }

  const sessionToken = createUserSession(userId, 1, req);
  setSessionCookie(res, req, USER_SESSION_COOKIE, sessionToken, USER_SESSION_TTL_SEC);

  const token = signToken({
    kind: 'user',
    userId,
    username: cleanUsername,
    tv: 1,
    exp: Date.now() + USER_ACCESS_TTL_MS,
  });

  res.status(201).json({ token, userId, username: cleanUsername });
});

publicAndUserRouter.post('/auth/login', (req, res) => {
  const { identifier, password } = req.body ?? {};
  if (typeof identifier !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Username/email and password are required.' });
    return;
  }
  const cleanId = identifier.trim().toLowerCase();
  const user = db
    .prepare(
      `SELECT id, username, email, password_hash, status, status_reason, is_permanently_restricted,
              is_demo_sandbox, is_deleted, token_version
       FROM users WHERE lower(username) = ? OR lower(email) = ?`
    )
    .get(cleanId, cleanId) as
    | {
        id: number;
        username: string;
        email: string;
        password_hash: string;
        status: string;
        status_reason: string;
        is_permanently_restricted: number;
        is_demo_sandbox: number;
        is_deleted: number;
        token_version: number;
      }
    | undefined;

  if (!user || user.is_demo_sandbox === 1 || !verifyPasswordSync(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  if (user.is_deleted === 1) {
    res.status(403).json({
      error: 'This account has been permanently deleted and can no longer be accessed.',
    });
    return;
  }
  const normalizedStatus = String(user.status || '').trim().toUpperCase();
  if (user.is_permanently_restricted === 1 || normalizedStatus !== 'ACTIVE') {
    res.status(403).json({
      error: formatAccountBlockedMessage({
        status: normalizedStatus || 'UNAVAILABLE',
        status_reason: user.status_reason,
        is_permanently_restricted: user.is_permanently_restricted,
      }),
    });
    return;
  }

  db.prepare('UPDATE users SET last_login_at = datetime(\'now\') WHERE id = ?').run(user.id);

  const sessionToken = createUserSession(user.id, user.token_version, req);
  setSessionCookie(res, req, USER_SESSION_COOKIE, sessionToken, USER_SESSION_TTL_SEC);

  const token = signToken({
    kind: 'user',
    userId: user.id,
    username: user.username,
    tv: user.token_version,
    exp: Date.now() + USER_ACCESS_TTL_MS,
  });

  res.json({ token, userId: user.id, username: user.username });
});

// Dedicated sandbox demo session for immediate evaluation of `trader123`
publicAndUserRouter.post('/auth/demo-session', (req, res) => {
  const demoUser = db
    .prepare(
      'SELECT id, username, status, status_reason, is_permanently_restricted, token_version FROM users WHERE username = ? AND is_demo_sandbox = 1'
    )
    .get('trader123') as
    | {
        id: number;
        username: string;
        status: string;
        status_reason: string;
        is_permanently_restricted: number;
        token_version: number;
      }
    | undefined;

  if (!demoUser) {
    res.status(404).json({ error: 'Demo sandbox account is unavailable.' });
    return;
  }
  const normalizedStatus = String(demoUser.status || '').trim().toUpperCase();
  if (demoUser.is_permanently_restricted === 1 || normalizedStatus !== 'ACTIVE') {
    res.status(403).json({
      error: formatAccountBlockedMessage({
        status: normalizedStatus || 'UNAVAILABLE',
        status_reason: demoUser.status_reason,
        is_permanently_restricted: demoUser.is_permanently_restricted,
      }),
    });
    return;
  }

  db.prepare('UPDATE users SET last_login_at = datetime(\'now\') WHERE id = ?').run(demoUser.id);
  const sessionToken = createUserSession(demoUser.id, demoUser.token_version, req);
  setSessionCookie(res, req, USER_SESSION_COOKIE, sessionToken, USER_SESSION_TTL_SEC);

  const token = signToken({
    kind: 'user',
    userId: demoUser.id,
    username: demoUser.username,
    tv: demoUser.token_version,
    exp: Date.now() + USER_ACCESS_TTL_MS,
  });

  res.json({ token, userId: demoUser.id, username: demoUser.username });
});

publicAndUserRouter.get('/auth/session', (req, res) => {
  const rawCookie = parseCookies(req)[USER_SESSION_COOKIE];
  if (!rawCookie) {
    res.json({ authenticated: false });
    return;
  }
  const result = validateAndRefreshUserSession(rawCookie);
  if (!result.ok) {
    res.json({ authenticated: false });
    return;
  }
  res.json({
    authenticated: true,
    userId: result.userId,
    username: result.username,
    role: result.role,
  });
});

publicAndUserRouter.post('/auth/refresh', (req, res) => {
  if (!verifyCookieMutationOrigin(req)) {
    res.status(403).json({ authenticated: false, error: 'Cross-site request origin not permitted.' });
    return;
  }

  const rawCookie = parseCookies(req)[USER_SESSION_COOKIE];
  if (!rawCookie) {
    res.status(401).json({ authenticated: false, error: 'No active session cookie.' });
    return;
  }

  const result = validateAndRefreshUserSession(rawCookie);
  if (!result.ok) {
    clearSessionCookie(res, req, USER_SESSION_COOKIE);
    res.status(result.status).json({ authenticated: false, error: result.error });
    return;
  }

  setSessionCookie(res, req, USER_SESSION_COOKIE, rawCookie, USER_SESSION_TTL_SEC);
  res.json({
    authenticated: true,
    token: result.token,
    userId: result.userId,
    username: result.username,
    email: result.email,
    accountUid: result.accountUid,
    role: result.role,
    isDemoSandbox: result.isDemoSandbox,
  });
});

publicAndUserRouter.post('/auth/logout', (req, res) => {
  if (!verifyCookieMutationOrigin(req)) {
    res.status(403).json({ error: 'Cross-site request origin not permitted.' });
    return;
  }
  const rawCookie = parseCookies(req)[USER_SESSION_COOKIE];
  revokeUserSessionByToken(rawCookie);
  clearSessionCookie(res, req, USER_SESSION_COOKIE);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// PASSWORD RECOVERY & EMAIL-BASED RESET
// ---------------------------------------------------------------------------

const GENERIC_FORGOT_PASSWORD_MSG =
  'If an account with that email address exists, a password reset link has been sent. Please check your inbox and spam folder.';

const RESET_TOKEN_FORMAT_RE = /^[a-f0-9]{64}$/i;

function validateStrongPassword(pw: string): string | null {
  if (pw.length < 8 || pw.length > 128) {
    return 'Password must be between 8 and 128 characters.';
  }
  if (!/[A-Z]/.test(pw)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/[a-z]/.test(pw)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/[0-9]/.test(pw)) {
    return 'Password must include at least one number.';
  }
  return null;
}

publicAndUserRouter.post('/auth/forgot-password', async (req, res) => {
  const clientIp = (req.ip || 'unknown').slice(0, 64);
  const ipLimit = checkAuthRateLimit(`forgot_ip:${clientIp}`, 10, 15 * 60);
  if (!ipLimit.allowed) {
    res.status(429).json({
      error: `Too many password reset requests. Please try again in ${Math.ceil(ipLimit.retryAfterSec / 60)} minute(s).`,
    });
    return;
  }

  const { email } = req.body ?? {};
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Please enter a valid registered email address.' });
    return;
  }

  if (!isEmailServiceConfigured()) {
    const missing = getMissingEmailConfigKeys();
    res.status(503).json({
      error: `Email delivery service is not configured on the server (${missing.join(', ')}). Please ask the platform administrator to configure SMTP settings.`,
      code: 'EMAIL_NOT_CONFIGURED',
    });
    return;
  }

  const cleanEmail = email.trim().toLowerCase();
  const user = db
    .prepare(
      'SELECT id, email, status, is_demo_sandbox, is_deleted FROM users WHERE lower(email) = ?'
    )
    .get(cleanEmail) as
    | { id: number; email: string; status: string; is_demo_sandbox: number; is_deleted: number }
    | undefined;

  if (!user || user.is_demo_sandbox === 1 || user.is_deleted === 1 || user.status !== 'ACTIVE') {
    res.json({ ok: true, message: GENERIC_FORGOT_PASSWORD_MSG });
    return;
  }

  // Silent per-account cooldown prevents inbox flooding without leaking registration status
  const acctLimit = checkAuthRateLimit(`forgot_acct:${user.id}`, 3, 15 * 60);
  if (!acctLimit.allowed) {
    res.json({ ok: true, message: GENERIC_FORGOT_PASSWORD_MSG });
    return;
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashResetToken(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + 15 * 60;

  let tokenRowId = 0;
  const issueTx = db.transaction(() => {
    db.prepare(
      'UPDATE password_reset_tokens SET invalidated_at = ? WHERE user_id = ? AND used_at IS NULL AND invalidated_at IS NULL'
    ).run(nowSec, user.id);

    const ins = db
      .prepare(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(user.id, tokenHash, expiresAt, clientIp, nowSec);
    tokenRowId = Number(ins.lastInsertRowid);
  });
  issueTx();

  const appBaseUrl = resolveAppBaseUrl(req);
  const resetUrl = `${appBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

  try {
    await sendPasswordResetEmail(user.email, resetUrl);
  } catch {
    db.prepare('UPDATE password_reset_tokens SET invalidated_at = ? WHERE id = ?').run(
      Math.floor(Date.now() / 1000),
      tokenRowId
    );
    res.status(502).json({
      error: 'Unable to send password recovery email at this time. Please check server SMTP configuration or try again later.',
    });
    return;
  }

  res.json({ ok: true, message: GENERIC_FORGOT_PASSWORD_MSG });
});

publicAndUserRouter.post('/auth/validate-reset-token', (req, res) => {
  const clientIp = (req.ip || 'unknown').slice(0, 64);
  const ipLimit = checkAuthRateLimit(`validate_reset_ip:${clientIp}`, 20, 15 * 60);
  if (!ipLimit.allowed) {
    res.status(429).json({
      valid: false,
      error: 'Too many validation attempts. Please try again later.',
    });
    return;
  }

  const { token } = req.body ?? {};
  if (typeof token !== 'string' || !RESET_TOKEN_FORMAT_RE.test(token.trim())) {
    res.status(400).json({
      valid: false,
      error: 'This password reset link is invalid or has expired. Please request a new reset link.',
    });
    return;
  }

  const tokenHash = hashResetToken(token.trim());
  const nowSec = Math.floor(Date.now() / 1000);
  const row = db
    .prepare(
      `SELECT prt.id, prt.expires_at, prt.used_at, prt.invalidated_at, u.status, u.is_demo_sandbox, u.is_deleted
       FROM password_reset_tokens prt
       JOIN users u ON u.id = prt.user_id
       WHERE prt.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        id: number;
        expires_at: number;
        used_at: number | null;
        invalidated_at: number | null;
        status: string;
        is_demo_sandbox: number;
        is_deleted: number;
      }
    | undefined;

  if (
    !row ||
    row.used_at !== null ||
    row.invalidated_at !== null ||
    row.expires_at <= nowSec ||
    row.status !== 'ACTIVE' ||
    row.is_demo_sandbox === 1 ||
    row.is_deleted === 1
  ) {
    res.status(400).json({
      valid: false,
      error: 'This password reset link is invalid or has expired. Please request a new reset link.',
    });
    return;
  }

  res.json({ valid: true, expiresAt: row.expires_at });
});

publicAndUserRouter.post('/auth/reset-password', (req, res) => {
  const clientIp = (req.ip || 'unknown').slice(0, 64);
  const ipLimit = checkAuthRateLimit(`reset_ip:${clientIp}`, 10, 15 * 60);
  if (!ipLimit.allowed) {
    res.status(429).json({
      error: 'Too many password reset attempts. Please try again later.',
    });
    return;
  }

  const { token, newPassword, confirmPassword } = req.body ?? {};
  if (typeof token !== 'string' || !RESET_TOKEN_FORMAT_RE.test(token.trim())) {
    res.status(400).json({
      error: 'This password reset link is invalid or has expired. Please request a new reset link.',
    });
    return;
  }
  if (typeof newPassword !== 'string' || typeof confirmPassword !== 'string') {
    res.status(400).json({ error: 'New password and confirmation are required.' });
    return;
  }
  if (newPassword !== confirmPassword) {
    res.status(400).json({ error: 'Passwords do not match.' });
    return;
  }

  const strengthError = validateStrongPassword(newPassword);
  if (strengthError) {
    res.status(400).json({ error: strengthError });
    return;
  }

  const tokenHash = hashResetToken(token.trim());
  const nowSec = Math.floor(Date.now() / 1000);
  const nextHash = hashPasswordSync(newPassword);

  try {
    const resetTx = db.transaction(() => {
      const row = db
        .prepare(
          `SELECT prt.id, prt.user_id, prt.expires_at, prt.used_at, prt.invalidated_at,
                  u.status, u.is_demo_sandbox, u.is_deleted
           FROM password_reset_tokens prt
           JOIN users u ON u.id = prt.user_id
           WHERE prt.token_hash = ?`
        )
        .get(tokenHash) as
        | {
            id: number;
            user_id: number;
            expires_at: number;
            used_at: number | null;
            invalidated_at: number | null;
            status: string;
            is_demo_sandbox: number;
            is_deleted: number;
          }
        | undefined;

      if (
        !row ||
        row.used_at !== null ||
        row.invalidated_at !== null ||
        row.expires_at <= nowSec ||
        row.status !== 'ACTIVE' ||
        row.is_demo_sandbox === 1 ||
        row.is_deleted === 1
      ) {
        throw new Error('INVALID_OR_EXPIRED_TOKEN');
      }

      const markUsed = db
        .prepare(
          'UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND invalidated_at IS NULL'
        )
        .run(nowSec, row.id);
      if (markUsed.changes !== 1) {
        throw new Error('INVALID_OR_EXPIRED_TOKEN');
      }

      db.prepare(
        'UPDATE password_reset_tokens SET invalidated_at = ? WHERE user_id = ? AND id != ? AND used_at IS NULL AND invalidated_at IS NULL'
      ).run(nowSec, row.user_id, row.id);

      db.prepare(
        'UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?'
      ).run(nextHash, row.user_id);

      revokeAllUserSessions(row.user_id);

      db.prepare(
        `INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
         VALUES ('USER', ?, 'SECURITY_ALERT', 'Password Reset Completed', 'Your TRADERX BD password was reset and all previous active sessions were signed out.')`
      ).run(row.user_id);
    });

    resetTx();
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'INVALID_OR_EXPIRED_TOKEN') {
      res.status(400).json({
        error: 'This password reset link is invalid or has expired. Please request a new reset link.',
      });
      return;
    }
    res.status(500).json({ error: 'Unable to reset password right now.' });
    return;
  }

  res.json({
    ok: true,
    message: 'Your password has been successfully reset. You can now sign in with your new password.',
  });
});

publicAndUserRouter.get('/auth/me', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const profile = db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(userId);
  const demoAccount = db.prepare('SELECT * FROM demo_accounts WHERE user_id = ?').get(userId);
  const rawWallet = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(userId) as
    | {
        id: number;
        user_id: number;
        currency: string;
        balance: number;
        locked_balance: number;
        is_unlocked: number;
        compliance_approved: number;
        updated_at: string;
      }
    | undefined;

  const realWallet = rawWallet
    ? {
        ...rawWallet,
        total_balance: Number(rawWallet.balance.toFixed(2)),
        reserved_balance: Number((rawWallet.locked_balance || 0).toFixed(2)),
        available_balance: Number(
          Math.max(0, rawWallet.balance - (rawWallet.locked_balance || 0)).toFixed(2)
        ),
      }
    : null;

  const balanceAdjustments = db
    .prepare(`
      SELECT ba.id, ba.wallet_type, ba.adjustment_type, ba.previous_balance, ba.new_balance,
             ba.adjustment_amount, ba.reason, ba.created_at
      FROM balance_adjustments ba
      WHERE ba.user_id = ?
      ORDER BY ba.id DESC LIMIT 30
    `)
    .all(userId);

  const realWalletLedger = db
    .prepare(`
      SELECT id, user_id, entry_type, amount, total_before, total_after,
             reserved_before, reserved_after, available_before, available_after,
             reference_type, reference_id, description, admin_username, created_at
      FROM real_wallet_ledger
      WHERE user_id = ?
      ORDER BY id DESC LIMIT 50
    `)
    .all(userId);

  res.json({
    user: req.user,
    profile,
    demoAccount,
    realWallet,
    balanceAdjustments,
    realWalletLedger,
  });
});

publicAndUserRouter.get('/user/wallet-ledger', requireUser, (req: AuthedRequest, res) => {
  const ledger = db
    .prepare(`
      SELECT id, user_id, entry_type, amount, total_before, total_after,
             reserved_before, reserved_after, available_before, available_after,
             reference_type, reference_id, description, admin_username, created_at
      FROM real_wallet_ledger
      WHERE user_id = ?
      ORDER BY id DESC LIMIT 100
    `)
    .all(req.user!.id);
  res.json({ ledger });
});

publicAndUserRouter.put('/user/profile', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { fullName, phone, country, nidNumber, address, avatarDataUrl, submitKyc } = req.body ?? {};

  let sanitizedAvatar: string | null | undefined = undefined;
  if (avatarDataUrl !== undefined) {
    if (avatarDataUrl === '' || avatarDataUrl === null) {
      sanitizedAvatar = '';
    } else {
      try {
        sanitizedAvatar = sanitizeImageDataUrl(avatarDataUrl) || '';
      } catch (err: unknown) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid profile image.' });
        return;
      }
    }
  }

  db.prepare(`
    UPDATE user_profiles
    SET full_name = ?,
        phone = ?,
        country = COALESCE(?, country),
        nid_number = ?,
        address = ?,
        avatar_data_url = COALESCE(?, avatar_data_url),
        updated_at = datetime('now')
    WHERE user_id = ?
  `).run(
    typeof fullName === 'string' ? fullName.trim().slice(0, 120) : '',
    typeof phone === 'string' ? phone.trim().slice(0, 30) : '',
    typeof country === 'string' && country.trim() ? country.trim().slice(0, 80) : null,
    typeof nidNumber === 'string' ? nidNumber.trim().slice(0, 40) : '',
    typeof address === 'string' ? address.trim().slice(0, 240) : '',
    sanitizedAvatar === undefined ? null : sanitizedAvatar,
    userId
  );

  if (submitKyc === true) {
    db.prepare("UPDATE users SET kyc_status = 'PENDING_KYC' WHERE id = ? AND kyc_status != 'VERIFIED'").run(userId);
    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('ADMIN', 0, 'KYC_SUBMITTED', 'KYC Verification Submitted', ?)
    `).run(`User ${req.user!.username} (${req.user!.account_uid}) submitted identity details for KYC review.`);
  }

  res.json({ ok: true });
});

publicAndUserRouter.post('/user/change-password', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { currentPassword, newPassword } = req.body ?? {};

  if (req.user!.is_demo_sandbox === 1) {
    res.status(403).json({ error: 'Password changes are disabled on the shared demo sandbox account. Create your own account to manage passwords.' });
    return;
  }
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8) {
    res.status(400).json({ error: 'Current password and a new password (min 8 characters) are required.' });
    return;
  }

  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
    | { password_hash: string }
    | undefined;

  if (!row || !verifyPasswordSync(currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const nextHash = hashPasswordSync(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userId);

  db.prepare(`
    INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
    VALUES ('USER', ?, 'SECURITY_ALERT', 'Password Updated', 'Your account password was changed successfully.')
  `).run(userId);

  res.json({ ok: true, message: 'Password updated successfully.' });
});

function evaluateDeletionEligibility(userId: number, isDemoSandbox: number) {
  const pendingDeposits = (
    db
      .prepare("SELECT COUNT(*) as c FROM deposit_requests WHERE user_id = ? AND status IN ('PENDING', 'INFO_REQUESTED')")
      .get(userId) as { c: number }
  ).c;

  const pendingWithdrawals = (
    db
      .prepare("SELECT COUNT(*) as c FROM withdrawal_requests WHERE user_id = ? AND status IN ('PENDING', 'APPROVED')")
      .get(userId) as { c: number }
  ).c;

  const openDemoTrades = (
    db
      .prepare("SELECT COUNT(*) as c FROM demo_trades WHERE user_id = ? AND status = 'OPEN'")
      .get(userId) as { c: number }
  ).c;

  const openRealOrders = (
    db
      .prepare("SELECT COUNT(*) as c FROM real_orders WHERE user_id = ? AND status = 'OPEN'")
      .get(userId) as { c: number }
  ).c;

  const wallet = db
    .prepare('SELECT balance, locked_balance FROM wallets WHERE user_id = ?')
    .get(userId) as { balance: number; locked_balance: number } | undefined;

  const demoAccount = db
    .prepare('SELECT balance FROM demo_accounts WHERE user_id = ?')
    .get(userId) as { balance: number } | undefined;

  const realBalance = Number((wallet?.balance || 0).toFixed(2));
  const realReserved = Number((wallet?.locked_balance || 0).toFixed(2));
  const demoBalance = Number((demoAccount?.balance || 0).toFixed(2));
  const openTrades = openDemoTrades + openRealOrders;

  const blockers: string[] = [];
  if (isDemoSandbox === 1) {
    blockers.push('The shared demo sandbox account (trader123) cannot be deleted.');
  }
  if (pendingDeposits > 0) {
    blockers.push(
      `You have ${pendingDeposits} pending deposit request(s). Please wait until all deposit reviews are completed before deleting your account.`
    );
  }
  if (pendingWithdrawals > 0) {
    blockers.push(
      `You have ${pendingWithdrawals} pending/approved withdrawal request(s). Please wait until all withdrawals are settled before deleting your account.`
    );
  }
  if (openTrades > 0) {
    blockers.push(
      `You have ${openTrades} unsettled open trade(s). Please wait for all active trades to settle before deleting your account.`
    );
  }
  if (realBalance > 0 || realReserved > 0) {
    blockers.push(
      `Your Real Wallet still has ৳${realBalance.toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (including ৳${realReserved.toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} reserved). Withdraw or settle your remaining Real Wallet balance before deleting your account.`
    );
  }

  return {
    eligible: blockers.length === 0,
    blockers,
    summary: {
      pendingDeposits,
      pendingWithdrawals,
      openTrades,
      realBalance,
      realReserved,
      demoBalance,
    },
  };
}

publicAndUserRouter.get('/user/deletion-eligibility', requireUser, (req: AuthedRequest, res) => {
  marketEngine.settleDueTrades(Math.floor(Date.now() / 1000));
  const eligibility = evaluateDeletionEligibility(req.user!.id, req.user!.is_demo_sandbox);
  res.json(eligibility);
});

publicAndUserRouter.post('/user/delete-account', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  if (req.user!.is_demo_sandbox === 1) {
    res.status(403).json({
      error: 'The shared demo sandbox account cannot be deleted.',
    });
    return;
  }

  const { currentPassword, confirmationText, acknowledged } = req.body ?? {};
  if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
    res.status(400).json({ error: 'Your current password is required to delete your account.' });
    return;
  }
  if (acknowledged !== true) {
    res.status(400).json({ error: 'You must confirm the permanent deletion acknowledgment checkbox.' });
    return;
  }
  if (typeof confirmationText !== 'string' || confirmationText.trim() !== 'DELETE') {
    res.status(400).json({ error: 'You must type DELETE in uppercase to confirm permanent account deletion.' });
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  marketEngine.settleDueTrades(nowSec);

  let financialBlockers: string[] = [];
  try {
    const deleteTx = db.transaction(() => {
      const userRow = db
        .prepare(
          `SELECT id, account_uid, username, email, password_hash, status, is_demo_sandbox, is_deleted
           FROM users WHERE id = ?`
        )
        .get(userId) as
        | {
            id: number;
            account_uid: string;
            username: string;
            email: string;
            password_hash: string;
            status: string;
            is_demo_sandbox: number;
            is_deleted: number;
          }
        | undefined;

      if (!userRow || userRow.is_deleted === 1) {
        throw new Error('ALREADY_DELETED');
      }
      if (userRow.is_demo_sandbox === 1) {
        throw new Error('SANDBOX_PROTECTED');
      }
      if (!verifyPasswordSync(currentPassword, userRow.password_hash)) {
        throw new Error('INVALID_PASSWORD');
      }

      const eligibility = evaluateDeletionEligibility(userId, userRow.is_demo_sandbox);
      if (!eligibility.eligible) {
        financialBlockers = eligibility.blockers;
        throw new Error('FINANCIAL_BLOCKERS');
      }

      const normalizedEmail = userRow.email.trim().toLowerCase();
      const accountUid = userRow.account_uid || `TXBD-${100000 + userId}`;

      db.prepare(`
        INSERT OR IGNORE INTO deleted_email_blocklist (
          normalized_email, deleted_user_id, account_uid, reason, deleted_at
        ) VALUES (?, ?, ?, 'USER_SELF_DELETE', datetime('now'))
      `).run(normalizedEmail, userId, accountUid);

      const updateUser = db
        .prepare(`
          UPDATE users
          SET is_deleted = 1,
              deleted_at = datetime('now'),
              token_version = token_version + 1
          WHERE id = ? AND is_deleted = 0
        `)
        .run(userId);

      if (updateUser.changes !== 1) {
        throw new Error('ALREADY_DELETED');
      }

      db.prepare(`
        UPDATE wallets
        SET is_unlocked = 0,
            updated_at = datetime('now')
        WHERE user_id = ?
      `).run(userId);

      db.prepare(
        'UPDATE password_reset_tokens SET invalidated_at = ? WHERE user_id = ? AND used_at IS NULL AND invalidated_at IS NULL'
      ).run(nowSec, userId);

      logAdminAudit(
        null,
        userRow.username,
        'ACCOUNT_DELETED_BY_USER',
        'users',
        userId,
        {
          accountUid,
          normalizedEmail,
          previousStatus: userRow.status,
          demoBalancePreserved: eligibility.summary.demoBalance,
          realBalancePreserved: eligibility.summary.realBalance,
          emailPermanentlyBlocked: true,
        },
        req.ip
      );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('ADMIN', 0, 'SECURITY_ALERT', 'User Account Permanently Deleted', ?)
      `).run(
        `Trader ${userRow.username} (${accountUid}) permanently deleted their account. Email ${normalizedEmail} is permanently blocked from re-registration.`
      );
    });

    deleteTx();
    revokeAllUserSessions(userId);
    clearSessionCookie(res, req, USER_SESSION_COOKIE);
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'INVALID_PASSWORD') {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (code === 'SANDBOX_PROTECTED') {
      res.status(403).json({ error: 'The shared demo sandbox account cannot be deleted.' });
      return;
    }
    if (code === 'ALREADY_DELETED') {
      res.status(403).json({ error: 'This account has already been permanently deleted.' });
      return;
    }
    if (code === 'FINANCIAL_BLOCKERS') {
      res.status(409).json({
        error: financialBlockers[0] || 'Resolve all pending financial operations and trades before deleting your account.',
        blockers: financialBlockers,
      });
      return;
    }
    res.status(500).json({ error: 'Unable to complete account deletion right now.' });
    return;
  }

  res.json({
    ok: true,
    message:
      'Your account has been permanently deleted and your email address has been permanently blocked from future registration.',
  });
});

publicAndUserRouter.get('/user/rewards', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const stats = db
    .prepare(`
      SELECT
        COUNT(*) as totalTrades,
        SUM(CASE WHEN status = 'WON' THEN 1 ELSE 0 END) as wonTrades,
        COALESCE(SUM(amount), 0) as totalVolume
      FROM (
        SELECT status, amount FROM demo_trades WHERE user_id = ?
        UNION ALL
        SELECT status, amount FROM real_orders WHERE user_id = ?
      )
    `)
    .get(userId, userId) as { totalTrades: number; wonTrades: number | null; totalVolume: number };

  const approvedDeposits = (
    db
      .prepare("SELECT COUNT(*) as c FROM deposit_requests WHERE user_id = ? AND status = 'APPROVED'")
      .get(userId) as { c: number }
  ).c;

  res.json({
    accountUid: req.user!.account_uid,
    kycStatus: req.user!.kyc_status,
    totalTrades: stats.totalTrades || 0,
    wonTrades: stats.wonTrades || 0,
    totalVolume: stats.totalVolume || 0,
    approvedDeposits,
  });
});

publicAndUserRouter.get('/user/support', requireUser, (req: AuthedRequest, res) => {
  const tickets = db
    .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY id DESC LIMIT 40')
    .all(req.user!.id);
  res.json({ tickets });
});

publicAndUserRouter.post('/user/support', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { category, subject, message } = req.body ?? {};
  if (typeof subject !== 'string' || subject.trim().length < 3 || subject.trim().length > 120) {
    res.status(400).json({ error: 'Please enter a support subject (3–120 characters).' });
    return;
  }
  if (typeof message !== 'string' || message.trim().length < 8 || message.trim().length > 1500) {
    res.status(400).json({ error: 'Please describe your question or issue (8–1500 characters).' });
    return;
  }

  const cleanCat = typeof category === 'string' && category.trim() ? category.trim().slice(0, 40) : 'GENERAL';
  const ins = db
    .prepare('INSERT INTO support_tickets (user_id, category, subject, message, status) VALUES (?, ?, ?, ?, \'OPEN\')')
    .run(userId, cleanCat, subject.trim(), message.trim());

  db.prepare(`
    INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
    VALUES ('ADMIN', 0, 'SUPPORT_TICKET', ?, ?)
  `).run(
    `Support Ticket #${Number(ins.lastInsertRowid)}`,
    `${req.user!.username} (${req.user!.account_uid}): ${subject.trim()}`
  );

  res.status(201).json({ ok: true, ticketId: Number(ins.lastInsertRowid) });
});

// ---------------------------------------------------------------------------
// USER NOTIFICATIONS
// ---------------------------------------------------------------------------

publicAndUserRouter.get('/user/notifications', requireUser, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT * FROM notifications
      WHERE recipient_type = 'USER' AND recipient_id = ?
      ORDER BY id DESC LIMIT 60
    `)
    .all(req.user!.id);
  res.json({ notifications: rows });
});

publicAndUserRouter.post('/user/notifications/read', requireUser, (req: AuthedRequest, res) => {
  const { id } = req.body ?? {};
  if (typeof id === 'number') {
    db.prepare(
      "UPDATE notifications SET is_read = 1 WHERE id = ? AND recipient_type = 'USER' AND recipient_id = ?"
    ).run(id, req.user!.id);
  } else {
    db.prepare(
      "UPDATE notifications SET is_read = 1 WHERE recipient_type = 'USER' AND recipient_id = ?"
    ).run(req.user!.id);
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// TRADING TERMINAL (SERVER-SIDE VALIDATION)
// ---------------------------------------------------------------------------

publicAndUserRouter.post('/trades/open', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  if (!req.user!.permissions.canTrade) {
    res.status(403).json({ error: 'Trading has been restricted on this account by the Super Admin.' });
    return;
  }
  const { symbol, direction, amount, durationSeconds, walletType, clientOrderId } = req.body ?? {};

  if (walletType !== 'DEMO' && walletType !== 'REAL') {
    res.status(400).json({ error: 'Invalid wallet type.' });
    return;
  }

  if (walletType === 'REAL' && req.user!.is_demo_sandbox === 1) {
    res.status(403).json({
      error: 'Demo sandbox accounts cannot execute Real Wallet trades. Sign in with your verified account.',
    });
    return;
  }

  if (direction !== 'UP' && direction !== 'DOWN') {
    res.status(400).json({ error: 'Direction must be UP or DOWN.' });
    return;
  }

  const parsedAmount = Number(amount);
  const minTrade = getNumericSetting('min_trade', 30);
  const maxTrade = getNumericSetting('max_trade', 3000);

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount < minTrade || parsedAmount > maxTrade) {
    res.status(400).json({
      error: `Trade amount must be between ৳${minTrade.toLocaleString('en-BD')} and ৳${maxTrade.toLocaleString('en-BD')}.`,
    });
    return;
  }
  const cleanAmount = Number(parsedAmount.toFixed(2));

  const parsedDuration = Number(durationSeconds);
  const allowedDurations = [5, 15, 30, 60, 120, 300, 600];
  if (!allowedDurations.includes(parsedDuration)) {
    res.status(400).json({ error: 'Invalid expiration timeframe selected.' });
    return;
  }

  const asset = db
    .prepare('SELECT * FROM assets WHERE symbol = ? AND is_active = 1')
    .get(String(symbol || '')) as
    | { id: number; symbol: string; payout_rate: number }
    | undefined;
  if (!asset) {
    res.status(404).json({ error: 'Selected trading asset is unavailable.' });
    return;
  }

  const entryPrice = marketEngine.getCurrentPrice(asset.id);
  if (entryPrice === null) {
    res.status(503).json({ error: 'Market feed initializing. Please try again in a moment.' });
    return;
  }

  const cleanIdempotencyKey =
    typeof clientOrderId === 'string' && clientOrderId.trim().length >= 8 && clientOrderId.trim().length <= 100
      ? `${userId}:${walletType}:${clientOrderId.trim()}`
      : null;

  const alignToCandle = req.body?.alignToCandle !== false;
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = alignToCandle
    ? (Math.floor(nowSec / parsedDuration) + 1) * parsedDuration
    : nowSec + parsedDuration;
  const potentialPayout = Number((cleanAmount * (1 + asset.payout_rate)).toFixed(2));

  try {
    let createdTrade: Record<string, unknown> = {};
    let newBalance = 0;
    let newAvailableBalance = 0;

    const tx = db.transaction(() => {
      db.prepare('DELETE FROM trade_idempotency WHERE created_at < ?').run(nowSec - 3600);

      if (cleanIdempotencyKey) {
        const existingKey = db
          .prepare('SELECT trade_id FROM trade_idempotency WHERE idempotency_key = ? AND user_id = ?')
          .get(cleanIdempotencyKey, userId) as { trade_id: number } | undefined;
        if (existingKey) {
          throw new Error('DUPLICATE_TRADE');
        }
      } else {
        const recentDuplicate = db
          .prepare(
            walletType === 'REAL'
              ? `SELECT id FROM real_orders
                 WHERE user_id = ? AND asset_id = ? AND direction = ? AND amount = ? AND expires_at = ? AND opened_at >= ?
                 LIMIT 1`
              : `SELECT id FROM demo_trades
                 WHERE user_id = ? AND asset_id = ? AND direction = ? AND amount = ? AND expires_at = ? AND opened_at >= ?
                 LIMIT 1`
          )
          .get(userId, asset.id, direction, cleanAmount, expiresAt, nowSec - 1) as { id: number } | undefined;
        if (recentDuplicate) {
          throw new Error('DUPLICATE_TRADE');
        }
      }

      if (walletType === 'REAL') {
        const wallet = db
          .prepare('SELECT balance, locked_balance, is_unlocked FROM wallets WHERE user_id = ?')
          .get(userId) as { balance: number; locked_balance: number; is_unlocked: number } | undefined;

        if (!wallet || wallet.is_unlocked !== 1) {
          throw new Error('REAL_WALLET_LOCKED');
        }

        const totalBefore = Number((wallet.balance || 0).toFixed(2));
        const reserved = Number((wallet.locked_balance || 0).toFixed(2));
        const availableBefore = Number(Math.max(0, totalBefore - reserved).toFixed(2));

        if (availableBefore < cleanAmount || totalBefore < cleanAmount) {
          throw new Error('INSUFFICIENT_REAL_BALANCE');
        }

        const upd = db
          .prepare(`
            UPDATE wallets
            SET balance = ROUND(balance - ?, 2),
                updated_at = datetime('now')
            WHERE user_id = ?
              AND is_unlocked = 1
              AND ROUND(balance - COALESCE(locked_balance, 0), 2) >= ?
              AND ROUND(balance - ?, 2) >= 0
          `)
          .run(cleanAmount, userId, cleanAmount, cleanAmount);

        if (upd.changes !== 1) {
          throw new Error('INSUFFICIENT_REAL_BALANCE');
        }

        newBalance = Number((totalBefore - cleanAmount).toFixed(2));
        newAvailableBalance = Number(Math.max(0, newBalance - reserved).toFixed(2));

        const insertRes = db
          .prepare(`
            INSERT INTO real_orders (
              user_id, asset_id, asset_symbol, direction, amount, payout_rate,
              entry_price, duration_seconds, status, opened_at, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)
          `)
          .run(
            userId,
            asset.id,
            asset.symbol,
            direction,
            cleanAmount,
            asset.payout_rate,
            entryPrice,
            parsedDuration,
            nowSec,
            expiresAt
          );
        const insertedId = Number(insertRes.lastInsertRowid);

        if (cleanIdempotencyKey) {
          db.prepare(
            'INSERT INTO trade_idempotency (idempotency_key, user_id, wallet_type, trade_id, created_at) VALUES (?, ?, \'REAL\', ?, ?)'
          ).run(cleanIdempotencyKey, userId, insertedId, nowSec);
        }

        const row = db
          .prepare(
            "SELECT *, ROUND(amount * (1 + payout_rate), 2) as potential_payout, 'REAL' as wallet_type FROM real_orders WHERE id = ?"
          )
          .get(insertedId) as Record<string, unknown>;
        createdTrade = row;

        db.prepare(`
          INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
          VALUES ('USER', ?, 'TRADE_OPENED', ?, ?)
        `).run(
          userId,
          `[Real] Trade Opened (${asset.symbol})`,
          `Real Wallet ${direction} position opened for ৳${cleanAmount.toLocaleString('en-BD')} at ${entryPrice} (${parsedDuration}s expiry).`
        );
      } else {
        const demo = db
          .prepare('SELECT balance FROM demo_accounts WHERE user_id = ?')
          .get(userId) as { balance: number } | undefined;

        if (!demo || demo.balance < cleanAmount) {
          throw new Error('INSUFFICIENT_DEMO_BALANCE');
        }

        const upd = db
          .prepare(`
            UPDATE demo_accounts
            SET balance = ROUND(balance - ?, 2), updated_at = datetime('now')
            WHERE user_id = ? AND ROUND(balance - ?, 2) >= 0
          `)
          .run(cleanAmount, userId, cleanAmount);

        if (upd.changes !== 1) {
          throw new Error('INSUFFICIENT_DEMO_BALANCE');
        }

        newBalance = Number((demo.balance - cleanAmount).toFixed(2));
        newAvailableBalance = newBalance;

        const insertRes = db
          .prepare(`
            INSERT INTO demo_trades (
              user_id, asset_id, asset_symbol, direction, amount, payout_rate,
              potential_payout, entry_price, duration_seconds, status, opened_at, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)
          `)
          .run(
            userId,
            asset.id,
            asset.symbol,
            direction,
            cleanAmount,
            asset.payout_rate,
            potentialPayout,
            entryPrice,
            parsedDuration,
            nowSec,
            expiresAt
          );
        const insertedId = Number(insertRes.lastInsertRowid);

        if (cleanIdempotencyKey) {
          db.prepare(
            'INSERT INTO trade_idempotency (idempotency_key, user_id, wallet_type, trade_id, created_at) VALUES (?, ?, \'DEMO\', ?, ?)'
          ).run(cleanIdempotencyKey, userId, insertedId, nowSec);
        }

        createdTrade = db
          .prepare("SELECT *, 'DEMO' as wallet_type FROM demo_trades WHERE id = ?")
          .get(insertedId) as Record<string, unknown>;

        db.prepare(`
          INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
          VALUES ('USER', ?, 'TRADE_OPENED', ?, ?)
        `).run(
          userId,
          `Trade Opened (${asset.symbol})`,
          `${direction} position opened for ৳${cleanAmount.toLocaleString('en-BD')} at ${entryPrice} (${parsedDuration}s expiry).`
        );
      }
    });

    tx();
    res.status(201).json({
      trade: createdTrade,
      balance: newBalance,
      availableBalance: newAvailableBalance,
    });
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.message === 'REAL_WALLET_LOCKED') {
        res.status(403).json({
          error: 'Your Real Wallet is currently locked. Contact the Super Admin to unlock Real Wallet trading.',
        });
        return;
      }
      if (err.message === 'INSUFFICIENT_REAL_BALANCE') {
        res.status(400).json({ error: 'Insufficient available Real Wallet balance for this trade.' });
        return;
      }
      if (err.message === 'INSUFFICIENT_DEMO_BALANCE') {
        res.status(400).json({ error: 'Insufficient Demo Wallet balance for this trade.' });
        return;
      }
      if (err.message === 'DUPLICATE_TRADE') {
        res.status(409).json({ error: 'Duplicate trade submission ignored.' });
        return;
      }
    }
    res.status(500).json({ error: 'Unable to execute trade.' });
  }
});

publicAndUserRouter.get('/trades', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const nowSec = Math.floor(Date.now() / 1000);
  marketEngine.settleDueTrades(nowSec);

  const openPositions = db
    .prepare(`
      SELECT id, user_id, asset_id, asset_symbol, direction, amount, payout_rate, potential_payout,
             entry_price, exit_price, duration_seconds, status, profit_loss, opened_at, expires_at, settled_at,
             'DEMO' as wallet_type
      FROM demo_trades
      WHERE user_id = ? AND status = 'OPEN'
      UNION ALL
      SELECT id, user_id, asset_id, asset_symbol, direction, amount, payout_rate,
             ROUND(amount * (1 + payout_rate), 2) as potential_payout,
             entry_price, exit_price, duration_seconds, status, profit_loss, opened_at, expires_at, settled_at,
             'REAL' as wallet_type
      FROM real_orders
      WHERE user_id = ? AND status = 'OPEN'
      ORDER BY opened_at DESC, id DESC
    `)
    .all(userId, userId);

  const closedPositions = db
    .prepare(`
      SELECT id, user_id, asset_id, asset_symbol, direction, amount, payout_rate, potential_payout,
             entry_price, exit_price, duration_seconds, status, profit_loss, opened_at, expires_at, settled_at,
             'DEMO' as wallet_type
      FROM demo_trades
      WHERE user_id = ? AND status != 'OPEN'
      UNION ALL
      SELECT id, user_id, asset_id, asset_symbol, direction, amount, payout_rate,
             ROUND(amount * (1 + payout_rate), 2) as potential_payout,
             entry_price, exit_price, duration_seconds, status, profit_loss, opened_at, expires_at, settled_at,
             'REAL' as wallet_type
      FROM real_orders
      WHERE user_id = ? AND status != 'OPEN'
      ORDER BY settled_at DESC, id DESC
      LIMIT 50
    `)
    .all(userId, userId);

  const history = db
    .prepare('SELECT * FROM trading_history WHERE user_id = ? ORDER BY id DESC LIMIT 60')
    .all(userId);

  res.json({
    serverTime: Math.floor(Date.now() / 1000),
    openPositions,
    closedPositions,
    history,
  });
});

// ---------------------------------------------------------------------------
// DEPOSITS & WITHDRAWALS
// ---------------------------------------------------------------------------

publicAndUserRouter.post('/deposits', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  if (!req.user!.permissions.canDeposit) {
    res.status(403).json({ error: 'Deposits have been restricted on this account by the Super Admin.' });
    return;
  }
  const { walletType, paymentMethodId, amount, senderAccount, transactionId, screenshotDataUrl } = req.body ?? {};

  // Strictly enforce separation: Demo wallet NEVER receives deposits
  if (walletType && walletType !== 'REAL') {
    res.status(400).json({
      error: 'Deposits are only permitted for the Real Wallet. Demo funds are virtual and kept separate.',
    });
    return;
  }

  const parsedAmount = Number(amount);
  const minDeposit = getNumericSetting('min_deposit', 500);
  const maxDeposit = getNumericSetting('max_deposit', 50000);

  if (!Number.isFinite(parsedAmount) || parsedAmount < minDeposit || parsedAmount > maxDeposit) {
    res.status(400).json({
      error: `Deposit amount must be between ৳${minDeposit.toLocaleString('en-BD')} and ৳${maxDeposit.toLocaleString('en-BD')}.`,
    });
    return;
  }

  if (typeof senderAccount !== 'string' || senderAccount.trim().length < 4 || senderAccount.trim().length > 80) {
    res.status(400).json({ error: 'Please enter the sender account number or wallet ID (4–80 characters).' });
    return;
  }
  const cleanSender = senderAccount.trim();

  if (typeof transactionId !== 'string' || transactionId.trim().length < 4 || transactionId.trim().length > 80) {
    res.status(400).json({ error: 'Please enter a valid Transaction ID (4–80 characters).' });
    return;
  }
  const cleanTxId = transactionId.trim();

  const method = db
    .prepare('SELECT * FROM payment_methods WHERE id = ?')
    .get(Number(paymentMethodId)) as
    | {
        id: number;
        code: string;
        name: string;
        verification_status: string;
        is_active: number;
        min_deposit: number;
        max_deposit: number;
      }
    | undefined;

  if (!method) {
    res.status(404).json({ error: 'Selected payment method does not exist.' });
    return;
  }

  if (method.verification_status !== 'VERIFIED' || method.is_active !== 1) {
    res.status(403).json({
      error: `${method.name} is not verified and activated by an administrator for customer deposits yet.`,
    });
    return;
  }

  let validatedScreenshot: string | null = null;
  try {
    validatedScreenshot = sanitizeImageDataUrl(screenshotDataUrl);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid screenshot.' });
    return;
  }

  const requireScreenshot = getSetting('require_deposit_screenshot', 'false') === 'true';
  if (requireScreenshot && !validatedScreenshot) {
    res.status(400).json({ error: 'A payment proof screenshot is required by platform configuration.' });
    return;
  }

  const duplicateTx = db
    .prepare('SELECT id FROM deposit_requests WHERE lower(transaction_id) = lower(?)')
    .get(cleanTxId);
  if (duplicateTx) {
    res.status(409).json({
      error: 'This Transaction ID has already been submitted. Duplicate transaction IDs are rejected.',
    });
    return;
  }

  let depositId = 0;
  const tx = db.transaction(() => {
    const insertRes = db
      .prepare(`
        INSERT INTO deposit_requests (
          user_id, wallet_type, payment_method_id, payment_method_name,
          amount, sender_account, transaction_id, screenshot_data_url, status
        ) VALUES (?, 'REAL', ?, ?, ?, ?, ?, ?, 'PENDING')
      `)
      .run(userId, method.id, method.name, parsedAmount, cleanSender, cleanTxId, validatedScreenshot);
    depositId = Number(insertRes.lastInsertRowid);

    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('USER', ?, 'DEPOSIT_SUBMITTED', 'Deposit Request Submitted', ?)
    `).run(
      userId,
      `Deposit Request #${depositId} for ৳${parsedAmount.toLocaleString('en-BD')} via ${method.name} (TxID: ${cleanTxId}) is waiting for Admin Verification.`
    );

    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('ADMIN', 0, 'NEW_DEPOSIT_REQUEST', 'New Deposit Request Pending', ?)
    `).run(
      `${req.user!.username} (${req.user!.account_uid}) submitted a ৳${parsedAmount.toLocaleString('en-BD')} deposit via ${method.name} from ${cleanSender} (TxID: ${cleanTxId}).`
    );
  });

  try {
    tx();
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('UNIQUE')) {
      res.status(409).json({ error: 'Duplicate Transaction ID detected.' });
      return;
    }
    throw err;
  }

  res.status(201).json({
    depositId,
    status: 'PENDING',
    deposit: {
      id: depositId,
      amount: parsedAmount,
      paymentMethodName: method.name,
      senderAccount: cleanSender,
      transactionId: cleanTxId,
      status: 'PENDING',
    },
    message: 'Deposit Request Submitted Successfully. Your payment is waiting for Admin Verification.',
  });
});

publicAndUserRouter.get('/deposits', requireUser, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT id, wallet_type, payment_method_id, payment_method_name, amount,
             sender_account, transaction_id, status, admin_notes, rejection_reason,
             info_request_note, created_at, reviewed_at
      FROM deposit_requests
      WHERE user_id = ?
      ORDER BY id DESC LIMIT 50
    `)
    .all(req.user!.id);
  res.json({ deposits: rows });
});

publicAndUserRouter.post('/withdrawals', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { walletType, paymentMethodId, paymentMethod, destinationAccount, amount, note } = req.body ?? {};

  // Strictly block Demo Wallet withdrawals and cross-wallet transfers
  if (walletType && walletType !== 'REAL') {
    res.status(400).json({
      error: 'Demo Wallet funds are virtual for practice trading only and cannot be withdrawn or transferred to Real Wallet.',
    });
    return;
  }

  if (!req.user!.permissions.canWithdraw) {
    res.status(403).json({ error: 'Withdrawals are disabled on this account by the administrator.' });
    return;
  }

  const realWallet = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(userId) as
    | { id: number; balance: number; locked_balance: number; is_unlocked: number }
    | undefined;

  if (!realWallet || realWallet.is_unlocked !== 1) {
    res.status(403).json({
      error: 'Your Real Wallet is currently locked. Contact the administrator to unlock Real Wallet withdrawals.',
    });
    return;
  }

  const parsedAmount = Number(amount);
  const minWithdrawal = getNumericSetting('min_deposit', 500);
  if (!Number.isFinite(parsedAmount) || parsedAmount < minWithdrawal) {
    res.status(400).json({
      error: `Minimum withdrawal request is ৳${minWithdrawal.toLocaleString('en-BD')}.`,
    });
    return;
  }
  const cleanAmount = Number(parsedAmount.toFixed(2));

  if (
    typeof destinationAccount !== 'string' ||
    destinationAccount.trim().length < 5 ||
    destinationAccount.trim().length > 160
  ) {
    res.status(400).json({ error: 'Valid recipient account details are required (5–160 characters).' });
    return;
  }
  const cleanDestination = destinationAccount.trim();
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 240) : '';

  let method: { id: number; name: string } | undefined;
  if (paymentMethodId !== undefined && paymentMethodId !== null && Number(paymentMethodId) > 0) {
    method = db
      .prepare('SELECT id, name FROM payment_methods WHERE id = ?')
      .get(Number(paymentMethodId)) as { id: number; name: string } | undefined;
  } else if (typeof paymentMethod === 'string' && paymentMethod.trim()) {
    const cleanMethod = paymentMethod.trim();
    method = db
      .prepare(
        'SELECT id, name FROM payment_methods WHERE lower(code) = lower(?) OR lower(name) = lower(?) OR lower(name) LIKE lower(?) LIMIT 1'
      )
      .get(cleanMethod, cleanMethod, `%${cleanMethod}%`) as { id: number; name: string } | undefined;
  }

  if (!method) {
    res.status(404).json({ error: 'Selected withdrawal payment method is not supported.' });
    return;
  }

  try {
    let withdrawalId = 0;
    let totalAfter = 0;
    let reservedAfter = 0;
    let availableAfter = 0;

    const tx = db.transaction(() => {
      const current = db
        .prepare('SELECT balance, locked_balance, is_unlocked FROM wallets WHERE user_id = ?')
        .get(userId) as { balance: number; locked_balance: number; is_unlocked: number } | undefined;

      if (!current || current.is_unlocked !== 1) {
        throw new Error('WALLET_LOCKED');
      }

      const totalBefore = Number(current.balance.toFixed(2));
      const reservedBefore = Number((current.locked_balance || 0).toFixed(2));
      const availableBefore = Number(Math.max(0, totalBefore - reservedBefore).toFixed(2));

      if (availableBefore < cleanAmount) {
        throw new Error('INSUFFICIENT_BALANCE');
      }

      // Reserve requested withdrawal amount from Available Balance while keeping Total Real Balance intact until paid
      const reserve = db
        .prepare(`
          UPDATE wallets
          SET locked_balance = ROUND(locked_balance + ?, 2),
              updated_at = datetime('now')
          WHERE user_id = ? AND is_unlocked = 1 AND ROUND(balance - locked_balance, 2) >= ?
        `)
        .run(cleanAmount, userId, cleanAmount);

      if (reserve.changes !== 1) {
        throw new Error('INSUFFICIENT_BALANCE');
      }

      totalAfter = totalBefore;
      reservedAfter = Number((reservedBefore + cleanAmount).toFixed(2));
      availableAfter = Number(Math.max(0, totalAfter - reservedAfter).toFixed(2));

      const ins = db
        .prepare(`
          INSERT INTO withdrawal_requests (
            user_id, wallet_type, payment_method_id, payment_method_name,
            destination_account, amount, is_reserved, user_note, status
          ) VALUES (?, 'REAL', ?, ?, ?, ?, 1, ?, 'PENDING')
        `)
        .run(userId, method.id, method.name, cleanDestination, cleanAmount, cleanNote);
      withdrawalId = Number(ins.lastInsertRowid);

      db.prepare(`
        INSERT INTO real_wallet_ledger (
          user_id, entry_type, amount, total_before, total_after,
          reserved_before, reserved_after, available_before, available_after,
          reference_type, reference_id, description
        ) VALUES (?, 'WITHDRAWAL_RESERVE', ?, ?, ?, ?, ?, ?, ?, 'withdrawal_requests', ?, ?)
      `).run(
        userId,
        cleanAmount,
        totalBefore,
        totalAfter,
        reservedBefore,
        reservedAfter,
        availableBefore,
        availableAfter,
        String(withdrawalId),
        `Withdrawal #${withdrawalId} requested via ${method.name} (${cleanDestination}) — funds reserved pending Admin review`
      );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'WITHDRAWAL_SUBMITTED', 'Withdrawal Request Submitted', ?)
      `).run(
        userId,
        `Withdrawal #${withdrawalId} for ৳${cleanAmount.toLocaleString('en-BD')} to ${method.name} (${cleanDestination}) is PENDING. Reserved Balance: ৳${reservedAfter.toLocaleString('en-BD')}.`
      );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('ADMIN', 0, 'NEW_WITHDRAWAL', 'New Withdrawal Request', ?)
      `).run(
        `${req.user!.username} (${req.user!.account_uid}) requested a REAL withdrawal #${withdrawalId} of ৳${cleanAmount.toLocaleString('en-BD')} via ${method.name} (${cleanDestination}).`
      );
    });
    tx();

    res.status(201).json({
      ok: true,
      withdrawalId,
      walletSummary: {
        totalBalance: totalAfter,
        reservedBalance: reservedAfter,
        availableBalance: availableAfter,
      },
      message: 'Withdrawal request submitted. Amount reserved pending manual Admin review and payout.',
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'WALLET_LOCKED') {
      res.status(403).json({ error: 'Real Wallet is locked.' });
      return;
    }
    if (err instanceof Error && err.message === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'Insufficient available Real Wallet balance for this withdrawal.' });
      return;
    }
    throw err;
  }
});

publicAndUserRouter.get('/withdrawals', requireUser, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY id DESC LIMIT 40')
    .all(req.user!.id);
  res.json({ withdrawals: rows });
});
