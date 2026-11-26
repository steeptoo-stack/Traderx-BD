import { Router } from 'express';
import {
  db,
  getAllSettings,
  getNumericSetting,
  getSetting,
  hashPasswordSync,
  verifyPasswordSync,
} from '../db.ts';
import { type AuthedRequest, requireUser, signToken } from '../auth.ts';
import { marketEngine } from '../market.ts';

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
      platformNotice: settings.platform_notice || '',
    },
    paymentMethods,
    assets,
    livePrices: marketEngine.getLivePricesSnapshot(),
  });
});

publicAndUserRouter.get('/market/candles/:symbol', (req, res) => {
  const symbol = decodeURIComponent(req.params.symbol);
  const asset = db.prepare('SELECT * FROM assets WHERE symbol = ? AND is_active = 1').get(symbol) as
    | { id: number; symbol: string; name: string; payout_rate: number }
    | undefined;
  if (!asset) {
    res.status(404).json({ error: 'Asset not found.' });
    return;
  }
  const candles = db
    .prepare(
      'SELECT timestamp, open, high, low, close, volume FROM market_data WHERE asset_id = ? ORDER BY timestamp DESC LIMIT 140'
    )
    .all(asset.id)
    .reverse();

  res.json({
    asset,
    currentPrice: marketEngine.getCurrentPrice(asset.id),
    candles,
  });
});

// ---------------------------------------------------------------------------
// USER AUTHENTICATION
// ---------------------------------------------------------------------------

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
  const existing = db
    .prepare('SELECT id FROM users WHERE lower(username) = ? OR lower(email) = ?')
    .get(cleanUsername, cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'Username or email is already registered.' });
    return;
  }

  const startingBalance = getNumericSetting('demo_starting_balance', 10000);
  const pwHash = hashPasswordSync(password);

  let userId = 0;
  const tx = db.transaction(() => {
    const uRes = db
      .prepare('INSERT INTO users (username, email, password_hash, last_login_at) VALUES (?, ?, ?, datetime(\'now\'))')
      .run(cleanUsername, cleanEmail, pwHash);
    userId = Number(uRes.lastInsertRowid);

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
  tx();

  const token = signToken({
    kind: 'user',
    userId,
    username: cleanUsername,
    exp: Date.now() + 24 * 60 * 60 * 1000,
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
      'SELECT id, username, email, password_hash, status, is_demo_sandbox FROM users WHERE lower(username) = ? OR lower(email) = ?'
    )
    .get(cleanId, cleanId) as
    | {
        id: number;
        username: string;
        email: string;
        password_hash: string;
        status: string;
        is_demo_sandbox: number;
      }
    | undefined;

  if (!user || user.is_demo_sandbox === 1 || !verifyPasswordSync(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  if (user.status !== 'ACTIVE') {
    res.status(403).json({ error: 'Account is suspended. Contact support.' });
    return;
  }

  db.prepare('UPDATE users SET last_login_at = datetime(\'now\') WHERE id = ?').run(user.id);

  const token = signToken({
    kind: 'user',
    userId: user.id,
    username: user.username,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  });

  res.json({ token, userId: user.id, username: user.username });
});

// Dedicated sandbox demo session for immediate evaluation of `trader123`
publicAndUserRouter.post('/auth/demo-session', (_req, res) => {
  const demoUser = db
    .prepare('SELECT id, username, status FROM users WHERE username = ? AND is_demo_sandbox = 1')
    .get('trader123') as { id: number; username: string; status: string } | undefined;

  if (!demoUser || demoUser.status !== 'ACTIVE') {
    res.status(404).json({ error: 'Demo sandbox account is unavailable.' });
    return;
  }

  db.prepare('UPDATE users SET last_login_at = datetime(\'now\') WHERE id = ?').run(demoUser.id);
  const token = signToken({
    kind: 'user',
    userId: demoUser.id,
    username: demoUser.username,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  });

  res.json({ token, userId: demoUser.id, username: demoUser.username });
});

publicAndUserRouter.get('/auth/me', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const profile = db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(userId);
  const demoAccount = db.prepare('SELECT * FROM demo_accounts WHERE user_id = ?').get(userId);
  const realWallet = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(userId);
  const balanceAdjustments = db
    .prepare(`
      SELECT ba.id, ba.wallet_type, ba.previous_balance, ba.new_balance, ba.adjustment_amount, ba.reason, ba.created_at
      FROM balance_adjustments ba
      WHERE ba.user_id = ?
      ORDER BY ba.id DESC LIMIT 25
    `)
    .all(userId);

  res.json({
    user: req.user,
    profile,
    demoAccount,
    realWallet,
    balanceAdjustments,
  });
});

publicAndUserRouter.put('/user/profile', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { fullName, phone, nidNumber, address, submitKyc } = req.body ?? {};
  db.prepare(`
    UPDATE user_profiles
    SET full_name = ?, phone = ?, nid_number = ?, address = ?, updated_at = datetime('now')
    WHERE user_id = ?
  `).run(
    typeof fullName === 'string' ? fullName.trim().slice(0, 120) : '',
    typeof phone === 'string' ? phone.trim().slice(0, 30) : '',
    typeof nidNumber === 'string' ? nidNumber.trim().slice(0, 40) : '',
    typeof address === 'string' ? address.trim().slice(0, 240) : '',
    userId
  );

  if (submitKyc === true) {
    db.prepare("UPDATE users SET kyc_status = 'PENDING_KYC' WHERE id = ? AND kyc_status != 'VERIFIED'").run(userId);
    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('ADMIN', 0, 'KYC_SUBMITTED', 'KYC Verification Submitted', ?)
    `).run(`User ${req.user!.username} (#${userId}) submitted identity details for KYC review.`);
  }

  res.json({ ok: true });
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
  const { symbol, direction, amount, durationSeconds, walletType } = req.body ?? {};

  if (walletType !== 'DEMO' && walletType !== 'REAL') {
    res.status(400).json({ error: 'Invalid wallet type.' });
    return;
  }

  if (walletType === 'REAL') {
    const realTradingEnabled = getSetting('real_trading_enabled', 'false') === 'true';
    const realMoneyEnabled = getSetting('real_money_enabled', 'false') === 'true';
    if (!realTradingEnabled || !realMoneyEnabled) {
      res.status(403).json({
        error:
          'Real-money trading is disabled until all legal, regulatory, KYC/AML, and verified payment requirements are fulfilled.',
      });
      return;
    }
    res.status(403).json({
      error: 'Real-money order execution requires active regulatory clearance.',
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

  if (!Number.isFinite(parsedAmount) || parsedAmount < minTrade || parsedAmount > maxTrade) {
    res.status(400).json({
      error: `Trade amount must be between ৳${minTrade.toLocaleString('en-BD')} and ৳${maxTrade.toLocaleString('en-BD')}.`,
    });
    return;
  }

  const parsedDuration = Number(durationSeconds);
  const allowedDurations = [15, 30, 60, 120, 300];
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

  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + parsedDuration;
  const potentialPayout = Number((parsedAmount * (1 + asset.payout_rate)).toFixed(2));

  try {
    let createdTrade: Record<string, unknown> = {};
    let newBalance = 0;

    const tx = db.transaction(() => {
      const demo = db
        .prepare('SELECT balance FROM demo_accounts WHERE user_id = ?')
        .get(userId) as { balance: number } | undefined;

      if (!demo || demo.balance < parsedAmount) {
        throw new Error('INSUFFICIENT_DEMO_BALANCE');
      }

      db.prepare(`
        UPDATE demo_accounts
        SET balance = ROUND(balance - ?, 2), updated_at = datetime('now')
        WHERE user_id = ?
      `).run(parsedAmount, userId);

      newBalance = Number((demo.balance - parsedAmount).toFixed(2));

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
          parsedAmount,
          asset.payout_rate,
          potentialPayout,
          entryPrice,
          parsedDuration,
          nowSec,
          expiresAt
        );

      createdTrade = db
        .prepare('SELECT * FROM demo_trades WHERE id = ?')
        .get(Number(insertRes.lastInsertRowid)) as Record<string, unknown>;

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'TRADE_OPENED', ?, ?)
      `).run(
        userId,
        `Trade Opened (${asset.symbol})`,
        `${direction} position opened for ৳${parsedAmount.toLocaleString('en-BD')} at ${entryPrice} (${parsedDuration}s expiry).`
      );
    });

    tx();
    res.status(201).json({ trade: createdTrade, balance: newBalance });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'INSUFFICIENT_DEMO_BALANCE') {
      res.status(400).json({ error: 'Insufficient Demo Wallet balance for this trade.' });
      return;
    }
    res.status(500).json({ error: 'Unable to execute trade.' });
  }
});

publicAndUserRouter.get('/trades', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const openPositions = db
    .prepare("SELECT * FROM demo_trades WHERE user_id = ? AND status = 'OPEN' ORDER BY id DESC")
    .all(userId);
  const closedPositions = db
    .prepare("SELECT * FROM demo_trades WHERE user_id = ? AND status != 'OPEN' ORDER BY id DESC LIMIT 50")
    .all(userId);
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
  const { walletType, paymentMethodId, amount, transactionId, screenshotDataUrl } = req.body ?? {};

  const targetWallet: 'DEMO' | 'REAL' = walletType === 'REAL' ? 'REAL' : 'DEMO';
  const parsedAmount = Number(amount);
  const minDeposit = getNumericSetting('min_deposit', 500);
  const maxDeposit = getNumericSetting('max_deposit', 50000);

  if (!Number.isFinite(parsedAmount) || parsedAmount < minDeposit || parsedAmount > maxDeposit) {
    res.status(400).json({
      error: `Deposit amount must be between ৳${minDeposit.toLocaleString('en-BD')} and ৳${maxDeposit.toLocaleString('en-BD')}.`,
    });
    return;
  }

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

  // Enforce Real-Money compliance & channel verification checks
  if (targetWallet === 'REAL') {
    const realMoneyEnabled = getSetting('real_money_enabled', 'false') === 'true';
    if (!realMoneyEnabled) {
      res.status(403).json({
        error:
          'Real-money deposits remain disabled until legal approvals, verified business accounts, and KYC/AML compliance are active.',
      });
      return;
    }
    if (method.verification_status !== 'VERIFIED' || method.is_active !== 1) {
      res.status(403).json({
        error: `${method.name} has not been verified and activated by an administrator for commercial customer deposits.`,
      });
      return;
    }
  }

  let validatedScreenshot: string | null = null;
  try {
    validatedScreenshot = sanitizeImageDataUrl(screenshotDataUrl);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid screenshot.' });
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
          amount, transaction_id, screenshot_data_url, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')
      `)
      .run(userId, targetWallet, method.id, method.name, parsedAmount, cleanTxId, validatedScreenshot);
    depositId = Number(insertRes.lastInsertRowid);

    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('USER', ?, 'DEPOSIT_SUBMITTED', 'Deposit Request Submitted', ?)
    `).run(
      userId,
      `Your ${targetWallet} deposit request of ৳${parsedAmount.toLocaleString('en-BD')} via ${method.name} (TxID: ${cleanTxId}) is PENDING review.`
    );

    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('ADMIN', 0, 'NEW_DEPOSIT_REQUEST', 'New Deposit Request Pending', ?)
    `).run(
      `${req.user!.username} (#${userId}) submitted a ${targetWallet} deposit of ৳${parsedAmount.toLocaleString('en-BD')} via ${method.name} (TxID: ${cleanTxId}).`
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
    message:
      'Your deposit request has been submitted successfully. Our admin team will review your payment. Target review time: within 1 hour.',
  });
});

publicAndUserRouter.get('/deposits', requireUser, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT id, wallet_type, payment_method_id, payment_method_name, amount,
             transaction_id, status, rejection_reason, info_request_note,
             created_at, reviewed_at
      FROM deposit_requests
      WHERE user_id = ?
      ORDER BY id DESC LIMIT 50
    `)
    .all(req.user!.id);
  res.json({ deposits: rows });
});

publicAndUserRouter.post('/withdrawals', requireUser, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { walletType, paymentMethodId, destinationAccount, amount } = req.body ?? {};
  const targetWallet: 'DEMO' | 'REAL' = walletType === 'REAL' ? 'REAL' : 'DEMO';

  if (targetWallet === 'REAL') {
    const realMoneyEnabled = getSetting('real_money_enabled', 'false') === 'true';
    const realWallet = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(userId) as
      | { balance: number; is_unlocked: number; compliance_approved: number }
      | undefined;

    if (!realMoneyEnabled || !realWallet || !realWallet.is_unlocked || !realWallet.compliance_approved) {
      res.status(403).json({
        error:
          'Real-money withdrawals remain locked until regulatory authorization, KYC/AML compliance, and verified real-wallet activation.',
      });
      return;
    }
  }

  const parsedAmount = Number(amount);
  const minDeposit = getNumericSetting('min_deposit', 500);
  if (!Number.isFinite(parsedAmount) || parsedAmount < minDeposit) {
    res.status(400).json({
      error: `Minimum withdrawal request is ৳${minDeposit.toLocaleString('en-BD')}.`,
    });
    return;
  }

  if (typeof destinationAccount !== 'string' || destinationAccount.trim().length < 5) {
    res.status(400).json({ error: 'Valid destination account / UID is required.' });
    return;
  }

  const method = db
    .prepare('SELECT id, name FROM payment_methods WHERE id = ?')
    .get(Number(paymentMethodId)) as { id: number; name: string } | undefined;
  if (!method) {
    res.status(404).json({ error: 'Payment method not found.' });
    return;
  }

  const demo = db.prepare('SELECT balance FROM demo_accounts WHERE user_id = ?').get(userId) as
    | { balance: number }
    | undefined;
  const real = db.prepare('SELECT balance FROM wallets WHERE user_id = ?').get(userId) as
    | { balance: number }
    | undefined;

  const avail = targetWallet === 'DEMO' ? demo?.balance ?? 0 : real?.balance ?? 0;
  if (avail < parsedAmount) {
    res.status(400).json({ error: 'Insufficient wallet balance for withdrawal request.' });
    return;
  }

  db.prepare(`
    INSERT INTO withdrawal_requests (
      user_id, wallet_type, payment_method_id, payment_method_name, destination_account, amount, status
    ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING')
  `).run(userId, targetWallet, method.id, method.name, destinationAccount.trim(), parsedAmount);

  db.prepare(`
    INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
    VALUES ('ADMIN', 0, 'NEW_WITHDRAWAL', 'New Withdrawal Request', ?)
  `).run(`${req.user!.username} requested a ${targetWallet} withdrawal of ৳${parsedAmount.toLocaleString('en-BD')} via ${method.name}.`);

  res.status(201).json({
    ok: true,
    message: 'Withdrawal request submitted and queued for compliance verification.',
  });
});

publicAndUserRouter.get('/withdrawals', requireUser, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY id DESC LIMIT 30')
    .all(req.user!.id);
  res.json({ withdrawals: rows });
});
