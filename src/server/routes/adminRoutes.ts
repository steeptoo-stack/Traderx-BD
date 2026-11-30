import { Router } from 'express';
import {
  db,
  getAllSettings,
  hashPasswordSync,
  verifyPasswordSync,
} from '../db.ts';
import {
  ADMIN_ACCESS_TTL_MS,
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SEC,
  type AuthedRequest,
  clearSessionCookie,
  createAdminSession,
  generateTotpQrDataUrl,
  generateTotpSecret,
  logAdminAudit,
  parseAccountPermissions,
  parseCookies,
  requireAdmin,
  requireSuperAdmin,
  revokeAdminSessionByToken,
  revokeAllAdminSessions,
  revokeAllUserSessions,
  setSessionCookie,
  signToken,
  timingSafeEqualStrings,
  validateAndRefreshAdminSession,
  verifyCookieMutationOrigin,
  verifySuperAdminPassword,
  verifyTotpCode,
} from '../auth.ts';

export const adminRouter = Router();

const VALID_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

function validateImageDataUrl(val: unknown): string {
  if (typeof val !== 'string' || !VALID_IMAGE_DATA_URL_RE.test(val)) {
    throw new Error('Only PNG, JPEG, or WebP QR images are permitted.');
  }
  if (val.length > 2_800_000) {
    throw new Error('QR image exceeds maximum allowed size (2MB).');
  }
  return val;
}

// ---------------------------------------------------------------------------
// ADMIN AUTHENTICATION, INITIAL SETUP & 2FA
// ---------------------------------------------------------------------------

adminRouter.get('/auth/status', (_req, res) => {
  const count = (db.prepare('SELECT COUNT(*) as c FROM admin_users').get() as { c: number }).c;
  const envConfigured = Boolean(
    process.env.ADMIN_INITIAL_PASSWORD && process.env.ADMIN_INITIAL_PASSWORD.trim().length > 0
  );
  res.json({
    initialized: count > 0,
    envPasswordConfigured: envConfigured,
  });
});

// Generates a TOTP secret + QR preview for first-run admin setup (only when no admin exists yet)
adminRouter.post('/auth/bootstrap-totp-preview', async (req, res) => {
  const count = (db.prepare('SELECT COUNT(*) as c FROM admin_users').get() as { c: number }).c;
  if (count > 0) {
    res.status(403).json({ error: 'Administrator account is already initialized.' });
    return;
  }
  const username =
    typeof req.body?.username === 'string' && req.body.username.trim().length >= 3
      ? req.body.username.trim()
      : 'superadmin';
  const secret = generateTotpSecret();
  const qrDataUrl = await generateTotpQrDataUrl(username, secret);
  res.json({ secret, qrDataUrl });
});

adminRouter.post('/auth/bootstrap', (req, res) => {
  const count = (db.prepare('SELECT COUNT(*) as c FROM admin_users').get() as { c: number }).c;
  if (count > 0) {
    res.status(403).json({ error: 'Initial administrator has already been configured.' });
    return;
  }

  const { username, email, password, totpSecret, totpCode } = req.body ?? {};
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,24}$/.test(username.trim())) {
    res.status(400).json({ error: 'Admin username must be 3–24 alphanumeric/underscore characters.' });
    return;
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Valid administrator email is required.' });
    return;
  }

  const envPw = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  let chosenPassword = password;
  if (envPw && envPw.length > 0) {
    if (typeof password !== 'string' || !timingSafeEqualStrings(password, envPw)) {
      res.status(401).json({
        error: 'Provided password does not match the server ADMIN_INITIAL_PASSWORD secret.',
      });
      return;
    }
    chosenPassword = envPw;
  } else if (typeof chosenPassword !== 'string' || chosenPassword.length < 10) {
    res.status(400).json({ error: 'Administrator password must be at least 10 characters.' });
    return;
  }

  const cleanUsername = username.trim().toLowerCase();
  const cleanEmail = email.trim().toLowerCase();

  let enableTotp = 0;
  let storedSecret: string | null = null;
  if (typeof totpSecret === 'string' && totpSecret.length >= 16) {
    if (typeof totpCode !== 'string' || !verifyTotpCode(totpSecret, totpCode)) {
      res.status(400).json({ error: 'Invalid 6-digit 2FA verification code for the provided secret.' });
      return;
    }
    enableTotp = 1;
    storedSecret = totpSecret;
  }

  const superRole = db
    .prepare("SELECT id, name FROM admin_roles WHERE name = 'SUPER_ADMIN'")
    .get() as { id: number; name: string };

  const pwHash = hashPasswordSync(chosenPassword);

  const insertRes = db
    .prepare(`
      INSERT INTO admin_users (username, email, password_hash, role_id, totp_secret, totp_enabled, last_login_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    `)
    .run(cleanUsername, cleanEmail, pwHash, superRole.id, storedSecret, enableTotp);

  const adminId = Number(insertRes.lastInsertRowid);
  logAdminAudit(
    adminId,
    cleanUsername,
    'ADMIN_INITIALIZED',
    'admin_users',
    adminId,
    { role: 'SUPER_ADMIN', totpEnabled: Boolean(enableTotp) },
    req.ip
  );

  const sessionToken = createAdminSession(adminId, 1, req);
  setSessionCookie(res, req, ADMIN_SESSION_COOKIE, sessionToken, ADMIN_SESSION_TTL_SEC);

  const token = signToken({
    kind: 'admin',
    adminId,
    username: cleanUsername,
    roleName: superRole.name,
    tv: 1,
    exp: Date.now() + ADMIN_ACCESS_TTL_MS,
  });

  res.status(201).json({
    token,
    admin: {
      id: adminId,
      username: cleanUsername,
      email: cleanEmail,
      roleName: superRole.name,
      totpEnabled: Boolean(enableTotp),
    },
  });
});

adminRouter.post('/auth/login', (req, res) => {
  const { identifier, password, totpCode } = req.body ?? {};
  if (typeof identifier !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Username/email and password are required.' });
    return;
  }

  const cleanId = identifier.trim().toLowerCase();
  const envPw = process.env.ADMIN_INITIAL_PASSWORD?.trim();

  // If no admin exists yet and ADMIN_INITIAL_PASSWORD is set on server, allow first-time login directly
  const adminCount = (db.prepare('SELECT COUNT(*) as c FROM admin_users').get() as { c: number }).c;
  if (adminCount === 0 && envPw && envPw.length > 0 && timingSafeEqualStrings(password, envPw)) {
    const cleanUsername = cleanId.includes('@')
      ? cleanId.split('@')[0].replace(/[^a-z0-9_]/g, '') || 'superadmin'
      : cleanId.replace(/[^a-z0-9_]/g, '') || 'superadmin';
    const cleanEmail = cleanId.includes('@') ? cleanId : `${cleanUsername}@traderxbd.admin`;
    const superRole = db
      .prepare("SELECT id, name FROM admin_roles WHERE name = 'SUPER_ADMIN'")
      .get() as { id: number; name: string };
    const pwHash = hashPasswordSync(envPw);
    const ins = db
      .prepare(`
        INSERT INTO admin_users (username, email, password_hash, role_id, totp_enabled, last_login_at)
        VALUES (?, ?, ?, ?, 0, datetime('now'))
      `)
      .run(cleanUsername, cleanEmail, pwHash, superRole.id);
    const adminId = Number(ins.lastInsertRowid);
    logAdminAudit(adminId, cleanUsername, 'ADMIN_INITIALIZED', 'admin_users', adminId, { via: 'env_password_login' }, req.ip);
    logAdminAudit(adminId, cleanUsername, 'ADMIN_LOGIN_SUCCESS', 'auth', adminId, {}, req.ip);

    const sessionToken = createAdminSession(adminId, 1, req);
    setSessionCookie(res, req, ADMIN_SESSION_COOKIE, sessionToken, ADMIN_SESSION_TTL_SEC);

    const token = signToken({
      kind: 'admin',
      adminId,
      username: cleanUsername,
      roleName: superRole.name,
      tv: 1,
      exp: Date.now() + ADMIN_ACCESS_TTL_MS,
    });

    res.json({
      token,
      admin: {
        id: adminId,
        username: cleanUsername,
        email: cleanEmail,
        roleName: superRole.name,
        totpEnabled: false,
      },
    });
    return;
  }

  const admin = db
    .prepare(`
      SELECT a.*, r.name as role_name
      FROM admin_users a
      JOIN admin_roles r ON a.role_id = r.id
      WHERE lower(a.username) = ? OR lower(a.email) = ?
    `)
    .get(cleanId, cleanId) as
    | {
        id: number;
        username: string;
        email: string;
        password_hash: string;
        role_name: string;
        totp_secret: string | null;
        totp_enabled: number;
        is_active: number;
        failed_attempts: number;
        locked_until: string | null;
        token_version: number;
      }
    | undefined;

  if (!admin) {
    logAdminAudit(null, cleanId, 'ADMIN_LOGIN_FAILED', 'auth', cleanId, { reason: 'unknown_user' }, req.ip);
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  if (!admin.is_active) {
    res.status(403).json({ error: 'This administrator account has been disabled.' });
    return;
  }

  if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
    const minsLeft = Math.ceil((new Date(admin.locked_until).getTime() - Date.now()) / 60000);
    res.status(429).json({
      error: `Account temporarily locked due to repeated failed attempts. Try again in ${minsLeft} minute(s).`,
    });
    return;
  }

  const matchesEnvOverride =
    Boolean(envPw && envPw.length > 0 && admin.role_name === 'SUPER_ADMIN' && timingSafeEqualStrings(password, envPw));
  const passwordValid = matchesEnvOverride || verifyPasswordSync(password, admin.password_hash);

  if (!passwordValid) {
    const nextAttempts = admin.failed_attempts + 1;
    const lockUntil =
      nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
    db.prepare('UPDATE admin_users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(
      nextAttempts,
      lockUntil,
      admin.id
    );
    logAdminAudit(
      admin.id,
      admin.username,
      'ADMIN_LOGIN_FAILED',
      'auth',
      admin.id,
      { attempts: nextAttempts, locked: Boolean(lockUntil) },
      req.ip
    );
    res.status(401).json({
      error: lockUntil
        ? 'Too many failed attempts. Account locked for 15 minutes.'
        : `Invalid credentials. ${Math.max(0, 5 - nextAttempts)} attempt(s) remaining before lockout.`,
    });
    return;
  }

  if (admin.totp_enabled === 1 && admin.totp_secret) {
    if (typeof totpCode !== 'string' || !totpCode.trim()) {
      res.status(401).json({ requires2FA: true, error: 'Two-factor authentication code is required.' });
      return;
    }
    if (!verifyTotpCode(admin.totp_secret, totpCode)) {
      const nextAttempts = admin.failed_attempts + 1;
      const lockUntil =
        nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      db.prepare('UPDATE admin_users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(
        nextAttempts,
        lockUntil,
        admin.id
      );
      logAdminAudit(
        admin.id,
        admin.username,
        'ADMIN_2FA_FAILED',
        'auth',
        admin.id,
        { attempts: nextAttempts },
        req.ip
      );
      res.status(401).json({ requires2FA: true, error: 'Invalid 6-digit 2FA verification code.' });
      return;
    }
  }

  db.prepare(
    "UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, last_login_at = datetime('now') WHERE id = ?"
  ).run(admin.id);

  logAdminAudit(admin.id, admin.username, 'ADMIN_LOGIN_SUCCESS', 'auth', admin.id, {}, req.ip);

  const adminTv = admin.token_version || 1;
  const sessionToken = createAdminSession(admin.id, adminTv, req);
  setSessionCookie(res, req, ADMIN_SESSION_COOKIE, sessionToken, ADMIN_SESSION_TTL_SEC);

  const token = signToken({
    kind: 'admin',
    adminId: admin.id,
    username: admin.username,
    roleName: admin.role_name,
    tv: adminTv,
    exp: Date.now() + ADMIN_ACCESS_TTL_MS,
  });

  res.json({
    token,
    admin: {
      id: admin.id,
      username: admin.username,
      email: admin.email,
      roleName: admin.role_name,
      totpEnabled: Boolean(admin.totp_enabled),
    },
  });
});

adminRouter.post('/auth/refresh', (req, res) => {
  if (!verifyCookieMutationOrigin(req)) {
    res.status(403).json({ authenticated: false, error: 'Cross-site request origin not permitted.' });
    return;
  }

  const rawCookie = parseCookies(req)[ADMIN_SESSION_COOKIE];
  if (!rawCookie) {
    res.status(401).json({ authenticated: false, error: 'No active administrator session cookie.' });
    return;
  }

  const result = validateAndRefreshAdminSession(rawCookie);
  if (!result.ok) {
    clearSessionCookie(res, req, ADMIN_SESSION_COOKIE);
    res.status(result.status).json({ authenticated: false, error: result.error });
    return;
  }

  setSessionCookie(res, req, ADMIN_SESSION_COOKIE, rawCookie, ADMIN_SESSION_TTL_SEC);
  res.json({
    authenticated: true,
    token: result.token,
    admin: result.admin,
  });
});

adminRouter.post('/auth/logout', (req, res) => {
  if (!verifyCookieMutationOrigin(req)) {
    res.status(403).json({ error: 'Cross-site request origin not permitted.' });
    return;
  }
  const rawCookie = parseCookies(req)[ADMIN_SESSION_COOKIE];
  revokeAdminSessionByToken(rawCookie);
  clearSessionCookie(res, req, ADMIN_SESSION_COOKIE);
  res.json({ ok: true });
});

adminRouter.get('/auth/me', requireAdmin(), (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT id, username, email, totp_enabled, last_login_at, created_at FROM admin_users WHERE id = ?')
    .get(req.admin!.id) as Record<string, unknown>;
  res.json({ admin: { ...row, roleName: req.admin!.roleName, permissions: req.admin!.permissions } });
});

// ---------------------------------------------------------------------------
// ADMIN SECURITY, 2FA SETUP & RBAC
// ---------------------------------------------------------------------------

adminRouter.post('/security/totp/setup', requireAdmin(), async (req: AuthedRequest, res) => {
  const secret = generateTotpSecret();
  db.prepare('UPDATE admin_users SET totp_secret = ? WHERE id = ?').run(secret, req.admin!.id);
  const qrDataUrl = await generateTotpQrDataUrl(req.admin!.username, secret);
  res.json({ secret, qrDataUrl });
});

adminRouter.post('/security/totp/verify', requireAdmin(), (req: AuthedRequest, res) => {
  const { code } = req.body ?? {};
  const row = db
    .prepare('SELECT totp_secret FROM admin_users WHERE id = ?')
    .get(req.admin!.id) as { totp_secret: string | null } | undefined;

  if (!row?.totp_secret || typeof code !== 'string' || !verifyTotpCode(row.totp_secret, code)) {
    res.status(400).json({ error: 'Invalid 6-digit verification code.' });
    return;
  }
  db.prepare('UPDATE admin_users SET totp_enabled = 1 WHERE id = ?').run(req.admin!.id);
  logAdminAudit(req.admin!.id, req.admin!.username, 'ENABLE_2FA', 'admin_users', req.admin!.id, {}, req.ip);
  res.json({ ok: true });
});

adminRouter.post('/security/password', requireAdmin(), (req: AuthedRequest, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 10) {
    res.status(400).json({ error: 'New password must be at least 10 characters.' });
    return;
  }
  const row = db.prepare('SELECT password_hash FROM admin_users WHERE id = ?').get(req.admin!.id) as {
    password_hash: string;
  };
  if (!verifyPasswordSync(currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  const newHash = hashPasswordSync(newPassword);
  db.prepare(
    'UPDATE admin_users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?'
  ).run(newHash, req.admin!.id);
  revokeAllAdminSessions(req.admin!.id);
  const updatedRow = db
    .prepare('SELECT token_version FROM admin_users WHERE id = ?')
    .get(req.admin!.id) as { token_version: number };
  const nextTv = updatedRow?.token_version || 1;
  const freshSession = createAdminSession(req.admin!.id, nextTv, req);
  setSessionCookie(res, req, ADMIN_SESSION_COOKIE, freshSession, ADMIN_SESSION_TTL_SEC);
  const freshToken = signToken({
    kind: 'admin',
    adminId: req.admin!.id,
    username: req.admin!.username,
    roleName: req.admin!.roleName,
    tv: nextTv,
    exp: Date.now() + ADMIN_ACCESS_TTL_MS,
  });
  logAdminAudit(req.admin!.id, req.admin!.username, 'CHANGE_PASSWORD', 'admin_users', req.admin!.id, {}, req.ip);
  res.json({ ok: true, token: freshToken });
});

adminRouter.get('/security/admins', requireSuperAdmin(), (_req, res) => {
  const admins = db
    .prepare(`
      SELECT a.id, a.username, a.email, a.totp_enabled, a.is_active, a.failed_attempts, a.last_login_at, a.created_at,
             r.name as role_name, r.description as role_description
      FROM admin_users a
      JOIN admin_roles r ON a.role_id = r.id
      ORDER BY a.id ASC
    `)
    .all();
  const roles = db.prepare('SELECT * FROM admin_roles ORDER BY id ASC').all();
  res.json({ admins, roles });
});

adminRouter.post('/security/admins', requireSuperAdmin(), (req: AuthedRequest, res) => {
  const { username, email, password, roleId } = req.body ?? {};
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,24}$/.test(username.trim())) {
    res.status(400).json({ error: 'Invalid admin username.' });
    return;
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Invalid email address.' });
    return;
  }
  if (typeof password !== 'string' || password.length < 10) {
    res.status(400).json({ error: 'Password must be at least 10 characters.' });
    return;
  }
  const role = db.prepare('SELECT id, name FROM admin_roles WHERE id = ?').get(Number(roleId)) as
    | { id: number; name: string }
    | undefined;
  if (!role) {
    res.status(404).json({ error: 'Selected role not found.' });
    return;
  }

  const pwHash = hashPasswordSync(password);
  try {
    const resInsert = db
      .prepare('INSERT INTO admin_users (username, email, password_hash, role_id) VALUES (?, ?, ?, ?)')
      .run(username.trim().toLowerCase(), email.trim().toLowerCase(), pwHash, role.id);
    logAdminAudit(
      req.admin!.id,
      req.admin!.username,
      'CREATE_ADMIN',
      'admin_users',
      Number(resInsert.lastInsertRowid),
      { username: username.trim().toLowerCase(), role: role.name },
      req.ip
    );
    res.status(201).json({ ok: true });
  } catch {
    res.status(409).json({ error: 'Admin username or email already exists.' });
  }
});

adminRouter.patch('/security/admins/:id/toggle', requireSuperAdmin(), (req: AuthedRequest, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.admin!.id) {
    res.status(400).json({ error: 'You cannot disable your own active session account.' });
    return;
  }
  const target = db.prepare('SELECT id, is_active, username FROM admin_users WHERE id = ?').get(targetId) as
    | { id: number; is_active: number; username: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Admin not found.' });
    return;
  }
  const nextActive = target.is_active ? 0 : 1;
  db.prepare(
    'UPDATE admin_users SET is_active = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?'
  ).run(nextActive, targetId);
  if (!nextActive) {
    revokeAllAdminSessions(targetId);
  }
  logAdminAudit(
    req.admin!.id,
    req.admin!.username,
    nextActive ? 'ENABLE_ADMIN' : 'DISABLE_ADMIN',
    'admin_users',
    targetId,
    { username: target.username },
    req.ip
  );
  res.json({ ok: true, isActive: Boolean(nextActive) });
});

// ---------------------------------------------------------------------------
// 1. DASHBOARD STATISTICS
// ---------------------------------------------------------------------------

adminRouter.get('/dashboard', requireAdmin('dashboard'), (_req, res) => {
  const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  const activeUsers = (
    db
      .prepare("SELECT COUNT(*) as c FROM users WHERE status = 'ACTIVE' AND is_permanently_restricted = 0 AND is_deleted = 0")
      .get() as { c: number }
  ).c;
  const suspendedUsers = (
    db.prepare("SELECT COUNT(*) as c FROM users WHERE status = 'SUSPENDED' AND is_deleted = 0").get() as { c: number }
  ).c;
  const disabledUsers = (
    db
      .prepare("SELECT COUNT(*) as c FROM users WHERE (status = 'DISABLED' OR is_permanently_restricted = 1) AND is_deleted = 0")
      .get() as { c: number }
  ).c;
  const deletedUsers = (
    db.prepare('SELECT COUNT(*) as c FROM users WHERE is_deleted = 1').get() as { c: number }
  ).c;
  const pendingDeposits = (
    db.prepare("SELECT COUNT(*) as c FROM deposit_requests WHERE status IN ('PENDING', 'INFO_REQUESTED')").get() as {
      c: number;
    }
  ).c;
  const approvedDeposits = (
    db.prepare("SELECT COUNT(*) as c FROM deposit_requests WHERE status = 'APPROVED'").get() as { c: number }
  ).c;
  const rejectedDeposits = (
    db.prepare("SELECT COUNT(*) as c FROM deposit_requests WHERE status = 'REJECTED'").get() as { c: number }
  ).c;
  const totalVerifiedDeposits = (
    db.prepare("SELECT COALESCE(SUM(amount), 0) as s FROM deposit_transactions WHERE wallet_type = 'REAL'").get() as {
      s: number;
    }
  ).s;
  const totalDemoDeposits = (
    db.prepare("SELECT COALESCE(SUM(amount), 0) as s FROM deposit_transactions WHERE wallet_type = 'DEMO'").get() as {
      s: number;
    }
  ).s;
  const totalDemoBalances = (
    db.prepare('SELECT COALESCE(SUM(balance), 0) as s FROM demo_accounts').get() as { s: number }
  ).s;
  const totalDemoVolume = (
    db.prepare('SELECT COALESCE(SUM(amount), 0) as s FROM demo_trades').get() as { s: number }
  ).s;

  const recentDeposits = db
    .prepare(`
      SELECT d.id, d.user_id, u.username, d.wallet_type, d.payment_method_name, d.amount, d.transaction_id, d.status, d.created_at
      FROM deposit_requests d
      JOIN users u ON d.user_id = u.id
      ORDER BY d.id DESC LIMIT 8
    `)
    .all();

  const recentAudits = db
    .prepare('SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT 10')
    .all();

  res.json({
    stats: {
      totalUsers,
      activeUsers,
      suspendedUsers,
      disabledUsers,
      deletedUsers,
      pendingDeposits,
      approvedDeposits,
      rejectedDeposits,
      totalVerifiedDeposits,
      totalDemoDeposits,
      totalDemoBalances,
      totalDemoVolume,
    },
    recentDeposits,
    recentAudits,
  });
});

// ---------------------------------------------------------------------------
// 2. USERS, SUPER ADMIN ACCOUNT SECURITY & KYC
// ---------------------------------------------------------------------------

adminRouter.get('/users', requireAdmin('users:read'), (req, res) => {
  const search = typeof req.query.q === 'string' && req.query.q.trim() ? `%${req.query.q.trim()}%` : '%';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'ALL';

  let statusClause = '';
  if (statusFilter === 'ACTIVE') {
    statusClause = "AND u.status = 'ACTIVE' AND u.is_permanently_restricted = 0 AND u.is_deleted = 0";
  } else if (statusFilter === 'SUSPENDED') {
    statusClause = "AND u.status = 'SUSPENDED' AND u.is_deleted = 0";
  } else if (statusFilter === 'DISABLED') {
    statusClause = "AND u.status = 'DISABLED' AND u.is_deleted = 0";
  } else if (statusFilter === 'RESTRICTED') {
    statusClause = 'AND u.is_permanently_restricted = 1 AND u.is_deleted = 0';
  } else if (statusFilter === 'DELETED') {
    statusClause = 'AND u.is_deleted = 1';
  }

  const users = db
    .prepare(`
      SELECT u.id, u.account_uid, u.username, u.email, u.status, u.status_reason, u.status_updated_at,
             u.is_permanently_restricted, u.is_deleted, u.deleted_at, u.account_permissions_json,
             u.kyc_status, u.is_demo_sandbox,
             u.created_at, u.last_login_at, sau.username as status_updated_by_username,
             p.full_name, p.phone, p.country, p.nid_number, p.address, p.avatar_data_url,
             da.balance as demo_balance, da.total_deposited as demo_total_deposited, da.total_pnl as demo_total_pnl,
             w.balance as real_balance, w.locked_balance as real_locked_balance,
             ROUND(MAX(0, COALESCE(w.balance, 0) - COALESCE(w.locked_balance, 0)), 2) as real_available_balance,
             w.is_unlocked as real_unlocked, w.compliance_approved as real_compliance_approved
      FROM users u
      LEFT JOIN admin_users sau ON u.status_updated_by_admin_id = sau.id
      LEFT JOIN user_profiles p ON u.id = p.user_id
      LEFT JOIN demo_accounts da ON u.id = da.user_id
      LEFT JOIN wallets w ON u.id = w.user_id
      WHERE (u.username LIKE ? OR u.email LIKE ? OR COALESCE(u.account_uid, '') LIKE ? OR CAST(u.id AS TEXT) LIKE ?)
      ${statusClause}
      ORDER BY u.id DESC
    `)
    .all(search, search, search, search) as Array<Record<string, unknown>>;

  const enrichedUsers = users.map((u) => ({
    ...u,
    permissions: parseAccountPermissions(u.account_permissions_json),
  }));

  const summary = db
    .prepare(`
      SELECT
        COUNT(*) as totalUsers,
        SUM(CASE WHEN status = 'ACTIVE' AND is_permanently_restricted = 0 AND is_deleted = 0 THEN 1 ELSE 0 END) as activeUsers,
        SUM(CASE WHEN status = 'SUSPENDED' AND is_deleted = 0 THEN 1 ELSE 0 END) as suspendedUsers,
        SUM(CASE WHEN status = 'DISABLED' AND is_deleted = 0 THEN 1 ELSE 0 END) as disabledUsers,
        SUM(CASE WHEN is_permanently_restricted = 1 AND is_deleted = 0 THEN 1 ELSE 0 END) as restrictedUsers,
        SUM(CASE WHEN is_deleted = 1 THEN 1 ELSE 0 END) as deletedUsers,
        SUM(CASE WHEN datetime(created_at) >= datetime('now', '-7 days') THEN 1 ELSE 0 END) as recentlyRegisteredUsers
      FROM users
    `)
    .get() as Record<string, number | null>;

  res.json({
    users: enrichedUsers,
    summary: {
      totalUsers: Number(summary.totalUsers || 0),
      activeUsers: Number(summary.activeUsers || 0),
      suspendedUsers: Number(summary.suspendedUsers || 0),
      disabledUsers: Number(summary.disabledUsers || 0),
      restrictedUsers: Number(summary.restrictedUsers || 0),
      deletedUsers: Number(summary.deletedUsers || 0),
      recentlyRegisteredUsers: Number(summary.recentlyRegisteredUsers || 0),
    },
  });
});

adminRouter.patch('/users/:id/status', requireSuperAdmin(), (req: AuthedRequest, res) => {
  const userId = Number(req.params.id);
  const { action, status, reason, adminPassword } = req.body ?? {};

  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ error: 'Valid target user ID is required.' });
    return;
  }

  let resolvedAction = typeof action === 'string' ? action.trim().toUpperCase() : '';
  if (!resolvedAction && typeof status === 'string') {
    const upperStatus = status.trim().toUpperCase();
    if (upperStatus === 'SUSPENDED') resolvedAction = 'SUSPEND';
    else if (upperStatus === 'DISABLED') resolvedAction = 'DISABLE';
    else if (upperStatus === 'ACTIVE') resolvedAction = 'REACTIVATE';
  }

  const validActions = new Set(['SUSPEND', 'DISABLE', 'ACTIVATE', 'REACTIVATE', 'RESTRICT']);
  if (!validActions.has(resolvedAction)) {
    res.status(400).json({
      error: 'Action must be SUSPEND, DISABLE, ACTIVATE, REACTIVATE, or RESTRICT.',
    });
    return;
  }

  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 5 || cleanReason.length > 500) {
    res.status(400).json({
      error: 'A clear administrative reason (5–500 characters) is mandatory for every account status change.',
    });
    return;
  }

  if (typeof adminPassword !== 'string' || !verifySuperAdminPassword(req.admin!.id, adminPassword)) {
    logAdminAudit(
      req.admin!.id,
      req.admin!.username,
      'SUPER_ADMIN_REAUTH_FAILED',
      'users',
      userId,
      { attemptedAction: resolvedAction },
      req.ip
    );
    res.status(401).json({
      error: 'Super Admin password verification failed. Account status was not changed.',
    });
    return;
  }

  const nextStatus =
    resolvedAction === 'SUSPEND'
      ? 'SUSPENDED'
      : resolvedAction === 'DISABLE' || resolvedAction === 'RESTRICT'
      ? 'DISABLED'
      : 'ACTIVE';
  const nextRestricted = resolvedAction === 'RESTRICT' ? 1 : 0;

  try {
    let resultPayload: Record<string, unknown> = {};
    const tx = db.transaction(() => {
      const target = db
        .prepare('SELECT id, username, account_uid, status, is_permanently_restricted, is_deleted FROM users WHERE id = ?')
        .get(userId) as
        | {
            id: number;
            username: string;
            account_uid: string;
            status: string;
            is_permanently_restricted: number;
            is_deleted: number;
          }
        | undefined;
      if (!target) {
        throw new Error('USER_NOT_FOUND');
      }
      if (target.is_deleted === 1) {
        throw new Error('USER_PERMANENTLY_DELETED');
      }

      const previousStatusLabel =
        target.is_permanently_restricted === 1 ? 'RESTRICTED' : target.status;
      const newStatusLabel = nextRestricted === 1 ? 'RESTRICTED' : nextStatus;

      const expiresAt = Math.floor(Date.now() / 1000) + 30;
      db.prepare(
        `INSERT INTO super_admin_status_gates (user_id, admin_id, expected_status, expires_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           admin_id = excluded.admin_id,
           expected_status = excluded.expected_status,
           expires_at = excluded.expires_at`
      ).run(userId, req.admin!.id, nextStatus, expiresAt);

      db.prepare(`
        UPDATE users
        SET status = ?,
            status_reason = ?,
            status_updated_at = datetime('now'),
            status_updated_by_admin_id = ?,
            is_permanently_restricted = ?,
            token_version = token_version + 1
        WHERE id = ?
      `).run(nextStatus, cleanReason, req.admin!.id, nextRestricted, userId);

      db.prepare('DELETE FROM super_admin_status_gates WHERE user_id = ?').run(userId);

      if (nextStatus !== 'ACTIVE' || nextRestricted === 1) {
        revokeAllUserSessions(userId);
      }

      db.prepare(`
        INSERT INTO account_status_audit_logs (
          target_user_id, target_username, target_account_uid,
          previous_status, new_status, action_type,
          admin_id, admin_username, reason, ip_address
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        target.username,
        target.account_uid || `TXBD-${100000 + userId}`,
        previousStatusLabel,
        newStatusLabel,
        resolvedAction,
        req.admin!.id,
        req.admin!.username,
        cleanReason,
        req.ip || ''
      );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'SECURITY_ALERT', 'Account Status Updated by Super Admin', ?)
      `).run(
        userId,
        `Your account status was updated to ${newStatusLabel} by Super Admin (${req.admin!.username}). Reason: ${cleanReason}`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        `USER_ACCOUNT_${resolvedAction}`,
        'users',
        userId,
        {
          targetUsername: target.username,
          targetUid: target.account_uid,
          previousStatus: previousStatusLabel,
          newStatus: newStatusLabel,
          reason: cleanReason,
        },
        req.ip
      );

      resultPayload = {
        userId,
        username: target.username,
        previousStatus: previousStatusLabel,
        newStatus: newStatusLabel,
        status: nextStatus,
        isPermanentlyRestricted: nextRestricted === 1,
      };
    });

    tx();
    res.json({ ok: true, result: resultPayload });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'USER_NOT_FOUND') {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (msg === 'USER_PERMANENTLY_DELETED') {
      res.status(409).json({ error: 'Permanently deleted accounts cannot be modified or reactivated.' });
      return;
    }
    res.status(500).json({ error: 'Unable to update user account status.' });
  }
});

adminRouter.patch('/users/:id/permissions', requireSuperAdmin(), (req: AuthedRequest, res) => {
  const userId = Number(req.params.id);
  const { canTrade, canDeposit, canWithdraw, reason, adminPassword } = req.body ?? {};

  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ error: 'Valid target user ID is required.' });
    return;
  }

  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 5 || cleanReason.length > 500) {
    res.status(400).json({ error: 'Reason (5–500 characters) is required to update account permissions.' });
    return;
  }

  if (typeof adminPassword !== 'string' || !verifySuperAdminPassword(req.admin!.id, adminPassword)) {
    res.status(401).json({ error: 'Super Admin password verification failed.' });
    return;
  }

  const nextPerms = {
    canTrade: Boolean(canTrade),
    canDeposit: Boolean(canDeposit),
    canWithdraw: Boolean(canWithdraw),
  };

  try {
    const tx = db.transaction(() => {
      const target = db
        .prepare('SELECT id, username, account_uid, status, is_deleted, account_permissions_json FROM users WHERE id = ?')
        .get(userId) as
        | {
            id: number;
            username: string;
            account_uid: string;
            status: string;
            is_deleted: number;
            account_permissions_json: string;
          }
        | undefined;
      if (!target) throw new Error('USER_NOT_FOUND');
      if (target.is_deleted === 1) throw new Error('USER_PERMANENTLY_DELETED');

      const expiresAt = Math.floor(Date.now() / 1000) + 30;
      db.prepare(
        `INSERT INTO super_admin_status_gates (user_id, admin_id, expected_status, expires_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           admin_id = excluded.admin_id,
           expected_status = excluded.expected_status,
           expires_at = excluded.expires_at`
      ).run(userId, req.admin!.id, target.status, expiresAt);

      db.prepare('UPDATE users SET account_permissions_json = ? WHERE id = ?').run(
        JSON.stringify(nextPerms),
        userId
      );

      db.prepare('DELETE FROM super_admin_status_gates WHERE user_id = ?').run(userId);

      db.prepare(`
        INSERT INTO account_status_audit_logs (
          target_user_id, target_username, target_account_uid,
          previous_status, new_status, action_type,
          admin_id, admin_username, reason, ip_address
        ) VALUES (?, ?, ?, ?, ?, 'UPDATE_PERMISSIONS', ?, ?, ?, ?)
      `).run(
        userId,
        target.username,
        target.account_uid || `TXBD-${100000 + userId}`,
        target.status,
        target.status,
        req.admin!.id,
        req.admin!.username,
        `${cleanReason} [Permissions: Trade=${nextPerms.canTrade}, Deposit=${nextPerms.canDeposit}, Withdraw=${nextPerms.canWithdraw}]`,
        req.ip || ''
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'USER_PERMISSIONS_UPDATED',
        'users',
        userId,
        { permissions: nextPerms, reason: cleanReason },
        req.ip
      );
    });
    tx();
    res.json({ ok: true, permissions: nextPerms });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'USER_NOT_FOUND') {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (code === 'USER_PERMANENTLY_DELETED') {
      res.status(409).json({ error: 'Permanently deleted accounts cannot be modified or reactivated.' });
      return;
    }
    res.status(500).json({ error: 'Failed to update account permissions.' });
  }
});

adminRouter.get('/users/:id/history', requireAdmin('users:read'), (req, res) => {
  const userId = Number(req.params.id);
  const user = db
    .prepare(`
      SELECT u.id, u.account_uid, u.username, u.email, u.status, u.status_reason, u.status_updated_at,
             u.is_permanently_restricted, u.is_deleted, u.deleted_at, u.account_permissions_json,
             u.kyc_status, u.is_demo_sandbox,
             u.created_at, u.last_login_at, sau.username as status_updated_by_username,
             p.full_name, p.phone, p.country, p.nid_number, p.address,
             da.balance as demo_balance, da.total_deposited as demo_total_deposited, da.total_pnl as demo_total_pnl,
             w.balance as real_balance, w.locked_balance as real_locked_balance,
             ROUND(MAX(0, COALESCE(w.balance, 0) - COALESCE(w.locked_balance, 0)), 2) as real_available_balance,
             w.is_unlocked as real_unlocked, w.compliance_approved as real_compliance_approved
      FROM users u
      LEFT JOIN admin_users sau ON u.status_updated_by_admin_id = sau.id
      LEFT JOIN user_profiles p ON u.id = p.user_id
      LEFT JOIN demo_accounts da ON u.id = da.user_id
      LEFT JOIN wallets w ON u.id = w.user_id
      WHERE u.id = ?
    `)
    .get(userId) as Record<string, unknown> | undefined;

  if (!user) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }

  const statusHistory = db
    .prepare('SELECT * FROM account_status_audit_logs WHERE target_user_id = ? ORDER BY id DESC LIMIT 100')
    .all(userId);
  const balanceAdjustments = db
    .prepare(`
      SELECT ba.*, a.username as admin_username
      FROM balance_adjustments ba
      LEFT JOIN admin_users a ON ba.admin_id = a.id
      WHERE ba.user_id = ? ORDER BY ba.id DESC LIMIT 30
    `)
    .all(userId);
  const realWalletLedger = db
    .prepare(`
      SELECT * FROM real_wallet_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 50
    `)
    .all(userId);
  const recentTrades = db
    .prepare(`
      SELECT id, user_id, asset_id, asset_symbol, direction, amount, payout_rate, potential_payout,
             entry_price, exit_price, duration_seconds, status, profit_loss, opened_at, expires_at, settled_at,
             'DEMO' as wallet_type
      FROM demo_trades WHERE user_id = ?
      UNION ALL
      SELECT id, user_id, asset_id, asset_symbol, direction, amount, payout_rate,
             ROUND(amount * (1 + payout_rate), 2) as potential_payout,
             entry_price, exit_price, duration_seconds, status, profit_loss, opened_at, expires_at, settled_at,
             'REAL' as wallet_type
      FROM real_orders WHERE user_id = ?
      ORDER BY opened_at DESC, id DESC LIMIT 30
    `)
    .all(userId, userId);
  const recentDeposits = db
    .prepare('SELECT * FROM deposit_requests WHERE user_id = ? ORDER BY id DESC LIMIT 20')
    .all(userId);
  const recentWithdrawals = db
    .prepare('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY id DESC LIMIT 20')
    .all(userId);

  res.json({
    user: {
      ...user,
      permissions: parseAccountPermissions(user.account_permissions_json),
    },
    statusHistory,
    balanceAdjustments,
    realWalletLedger,
    recentTrades,
    recentDeposits,
    recentWithdrawals,
  });
});

adminRouter.get('/account-status-logs', requireAdmin('audit'), (_req, res) => {
  const logs = db
    .prepare('SELECT * FROM account_status_audit_logs ORDER BY id DESC LIMIT 200')
    .all();
  res.json({ logs });
});

adminRouter.patch('/users/:id/kyc', requireAdmin('kyc'), (req: AuthedRequest, res) => {
  const userId = Number(req.params.id);
  const { kycStatus, unlockRealWallet } = req.body ?? {};
  if (!['UNVERIFIED', 'PENDING_KYC', 'VERIFIED', 'REJECTED'].includes(kycStatus)) {
    res.status(400).json({ error: 'Invalid KYC status.' });
    return;
  }

  const target = db
    .prepare('SELECT id, is_deleted FROM users WHERE id = ?')
    .get(userId) as { id: number; is_deleted: number } | undefined;
  if (!target) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }
  if (target.is_deleted === 1) {
    res.status(409).json({ error: 'Permanently deleted accounts cannot have KYC status modified.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET kyc_status = ? WHERE id = ?').run(kycStatus, userId);
    if (kycStatus === 'VERIFIED' && unlockRealWallet === true) {
      db.prepare('UPDATE wallets SET compliance_approved = 1, is_unlocked = 1, updated_at = datetime(\'now\') WHERE user_id = ?').run(userId);
    } else if (kycStatus !== 'VERIFIED') {
      db.prepare('UPDATE wallets SET compliance_approved = 0, is_unlocked = 0, updated_at = datetime(\'now\') WHERE user_id = ?').run(userId);
    }
    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('USER', ?, 'SECURITY_ALERT', 'Account Verification Updated', ?)
    `).run(userId, `Your identity verification (KYC) status was updated to ${kycStatus}.`);
  });
  tx();

  logAdminAudit(
    req.admin!.id,
    req.admin!.username,
    'UPDATE_USER_KYC',
    'users',
    userId,
    { kycStatus, unlockRealWallet: Boolean(unlockRealWallet) },
    req.ip
  );
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 3. DEPOSIT REQUESTS & ATOMIC APPROVAL WORKFLOW
// ---------------------------------------------------------------------------

adminRouter.get('/deposits', requireAdmin('deposits'), (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const baseQuery = `
    SELECT d.*, u.username, u.email, u.account_uid, a.username as reviewed_by_username
    FROM deposit_requests d
    JOIN users u ON d.user_id = u.id
    LEFT JOIN admin_users a ON d.reviewed_by_admin_id = a.id
  `;
  const rows =
    status !== 'ALL'
      ? db.prepare(`${baseQuery} WHERE d.status = ? ORDER BY d.id DESC`).all(status)
      : db.prepare(`${baseQuery} ORDER BY d.id DESC`).all();
  res.json({ deposits: rows });
});

adminRouter.post('/deposits/:id/approve', requireAdmin('deposits'), (req: AuthedRequest, res) => {
  const depositId = Number(req.params.id);
  const { adminNotes, verifiedProviderRecord } = req.body ?? {};
  const settings = getAllSettings();

  try {
    const tx = db.transaction(() => {
      const dep = db
        .prepare('SELECT * FROM deposit_requests WHERE id = ?')
        .get(depositId) as
        | {
            id: number;
            user_id: number;
            wallet_type: 'DEMO' | 'REAL';
            payment_method_id: number;
            payment_method_name: string;
            amount: number;
            transaction_id: string;
            status: string;
          }
        | undefined;

      if (!dep) throw new Error('NOT_FOUND');
      if (dep.status !== 'PENDING' && dep.status !== 'INFO_REQUESTED') {
        throw new Error('ALREADY_PROCESSED');
      }

      const existingLedger = db
        .prepare('SELECT id FROM deposit_transactions WHERE deposit_request_id = ? OR lower(transaction_id) = lower(?)')
        .get(dep.id, dep.transaction_id);
      if (existingLedger) {
        throw new Error('DUPLICATE_CREDIT_BLOCKED');
      }

      if (dep.wallet_type === 'REAL') {
        if (settings.real_money_enabled !== 'true') {
          throw new Error('REAL_MONEY_DISABLED');
        }
        if (verifiedProviderRecord !== true) {
          throw new Error('PROVIDER_VERIFICATION_REQUIRED');
        }
        const pm = db
          .prepare('SELECT verification_status, is_active FROM payment_methods WHERE id = ?')
          .get(dep.payment_method_id) as { verification_status: string; is_active: number } | undefined;
        if (!pm || pm.verification_status !== 'VERIFIED' || pm.is_active !== 1) {
          throw new Error('METHOD_NOT_VERIFIED');
        }
      }

      let balanceBefore = 0;
      let balanceAfter = 0;

      if (dep.wallet_type === 'DEMO') {
        const acct = db
          .prepare('SELECT balance FROM demo_accounts WHERE user_id = ?')
          .get(dep.user_id) as { balance: number };
        balanceBefore = acct.balance;
        balanceAfter = Number((acct.balance + dep.amount).toFixed(2));
        db.prepare(`
          UPDATE demo_accounts
          SET balance = ?, total_deposited = ROUND(total_deposited + ?, 2), updated_at = datetime('now')
          WHERE user_id = ?
        `).run(balanceAfter, dep.amount, dep.user_id);
      } else {
        const wallet = db
          .prepare('SELECT balance, locked_balance, is_unlocked FROM wallets WHERE user_id = ?')
          .get(dep.user_id) as { balance: number; locked_balance: number; is_unlocked: number };
        if (!wallet || !wallet.is_unlocked) {
          throw new Error('USER_REAL_WALLET_LOCKED');
        }
        balanceBefore = wallet.balance;
        balanceAfter = Number((wallet.balance + dep.amount).toFixed(2));
        const reserved = Number((wallet.locked_balance || 0).toFixed(2));
        const availBefore = Number(Math.max(0, balanceBefore - reserved).toFixed(2));
        const availAfter = Number(Math.max(0, balanceAfter - reserved).toFixed(2));
        db.prepare(`
          UPDATE wallets
          SET balance = ?, updated_at = datetime('now')
          WHERE user_id = ?
        `).run(balanceAfter, dep.user_id);

        db.prepare(`
          INSERT INTO real_wallet_ledger (
            user_id, entry_type, amount, total_before, total_after,
            reserved_before, reserved_after, available_before, available_after,
            reference_type, reference_id, description, admin_id, admin_username
          ) VALUES (?, 'VERIFIED_DEPOSIT', ?, ?, ?, ?, ?, ?, ?, 'deposit_requests', ?, ?, ?, ?)
        `).run(
          dep.user_id,
          dep.amount,
          balanceBefore,
          balanceAfter,
          reserved,
          reserved,
          availBefore,
          availAfter,
          String(dep.id),
          `Verified Deposit #${dep.id} via ${dep.payment_method_name} (TxID: ${dep.transaction_id})`,
          req.admin!.id,
          req.admin!.username
        );
      }

      db.prepare(`
        UPDATE deposit_requests
        SET status = 'APPROVED',
            admin_notes = ?,
            reviewed_by_admin_id = ?,
            reviewed_at = datetime('now')
        WHERE id = ?
      `).run(typeof adminNotes === 'string' ? adminNotes.trim() : '', req.admin!.id, dep.id);

      db.prepare(`
        INSERT INTO deposit_transactions (
          deposit_request_id, user_id, wallet_type, amount, balance_before, balance_after,
          payment_method_name, transaction_id, approved_by_admin_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        dep.id,
        dep.user_id,
        dep.wallet_type,
        dep.amount,
        balanceBefore,
        balanceAfter,
        dep.payment_method_name,
        dep.transaction_id,
        req.admin!.id
      );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'DEPOSIT_APPROVED', 'Deposit Approved', ?)
      `).run(
        dep.user_id,
        `Your ${dep.wallet_type} deposit of ৳${dep.amount.toLocaleString('en-BD')} via ${dep.payment_method_name} (TxID: ${dep.transaction_id}) was APPROVED. New balance: ৳${balanceAfter.toLocaleString('en-BD')}.`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'APPROVE_DEPOSIT',
        'deposit_requests',
        dep.id,
        {
          userId: dep.user_id,
          walletType: dep.wallet_type,
          amount: dep.amount,
          transactionId: dep.transaction_id,
          balanceBefore,
          balanceAfter,
        },
        req.ip
      );
    });

    tx();
    res.json({ ok: true });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    const map: Record<string, [number, string]> = {
      NOT_FOUND: [404, 'Deposit request not found.'],
      ALREADY_PROCESSED: [409, 'This deposit request has already been finalized.'],
      DUPLICATE_CREDIT_BLOCKED: [409, 'Duplicate transaction ID or credit detected. Operation blocked.'],
      REAL_MONEY_DISABLED: [403, 'Real-money processing is disabled in Platform Settings.'],
      PROVIDER_VERIFICATION_REQUIRED: [
        400,
        'Confirm verification against authorized provider records before approving a real-money deposit.',
      ],
      METHOD_NOT_VERIFIED: [403, 'Payment method must be verified and activated before real-money credit.'],
      USER_REAL_WALLET_LOCKED: [403, 'Target user Real Wallet is locked pending KYC/compliance approval.'],
    };
    const [statusCode, message] = map[code] || [500, 'Failed to approve deposit.'];
    res.status(statusCode).json({ error: message });
  }
});

adminRouter.post('/deposits/:id/reject', requireAdmin('deposits'), (req: AuthedRequest, res) => {
  const depositId = Number(req.params.id);
  const { rejectionReason, adminNotes } = req.body ?? {};
  if (typeof rejectionReason !== 'string' || rejectionReason.trim().length < 3) {
    res.status(400).json({ error: 'A clear rejection reason is required.' });
    return;
  }

  const dep = db.prepare('SELECT * FROM deposit_requests WHERE id = ?').get(depositId) as
    | { id: number; user_id: number; status: string; amount: number; payment_method_name: string; transaction_id: string }
    | undefined;

  if (!dep) {
    res.status(404).json({ error: 'Deposit request not found.' });
    return;
  }
  if (dep.status !== 'PENDING' && dep.status !== 'INFO_REQUESTED') {
    res.status(409).json({ error: 'This deposit request is already finalized.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE deposit_requests
      SET status = 'REJECTED',
          rejection_reason = ?,
          admin_notes = ?,
          reviewed_by_admin_id = ?,
          reviewed_at = datetime('now')
      WHERE id = ?
    `).run(
      rejectionReason.trim(),
      typeof adminNotes === 'string' ? adminNotes.trim() : '',
      req.admin!.id,
      depositId
    );

    db.prepare(`
      INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
      VALUES ('USER', ?, 'DEPOSIT_REJECTED', 'Deposit Rejected', ?)
    `).run(
      dep.user_id,
      `Your deposit request of ৳${dep.amount.toLocaleString('en-BD')} via ${dep.payment_method_name} (TxID: ${dep.transaction_id}) was REJECTED. Reason: ${rejectionReason.trim()}`
    );

    logAdminAudit(
      req.admin!.id,
      req.admin!.username,
      'REJECT_DEPOSIT',
      'deposit_requests',
      depositId,
      { reason: rejectionReason.trim(), amount: dep.amount, transactionId: dep.transaction_id },
      req.ip
    );
  });
  tx();

  res.json({ ok: true });
});

adminRouter.post('/deposits/:id/request-info', requireAdmin('deposits'), (req: AuthedRequest, res) => {
  const depositId = Number(req.params.id);
  const { infoRequestNote, adminNotes } = req.body ?? {};
  if (typeof infoRequestNote !== 'string' || infoRequestNote.trim().length < 3) {
    res.status(400).json({ error: 'Enter the additional information required from the user.' });
    return;
  }

  const dep = db.prepare('SELECT * FROM deposit_requests WHERE id = ?').get(depositId) as
    | { id: number; user_id: number; status: string; transaction_id: string }
    | undefined;
  if (!dep) {
    res.status(404).json({ error: 'Deposit request not found.' });
    return;
  }
  if (dep.status === 'APPROVED' || dep.status === 'REJECTED') {
    res.status(409).json({ error: 'Finalized deposits cannot be changed.' });
    return;
  }

  db.prepare(`
    UPDATE deposit_requests
    SET status = 'INFO_REQUESTED',
        info_request_note = ?,
        admin_notes = ?,
        reviewed_by_admin_id = ?,
        reviewed_at = datetime('now')
    WHERE id = ?
  `).run(
    infoRequestNote.trim(),
    typeof adminNotes === 'string' ? adminNotes.trim() : '',
    req.admin!.id,
    depositId
  );

  db.prepare(`
    INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
    VALUES ('USER', ?, 'DEPOSIT_INFO_REQUESTED', 'Additional Deposit Info Needed', ?)
  `).run(
    dep.user_id,
    `Admin requested additional proof for TxID ${dep.transaction_id}: ${infoRequestNote.trim()}`
  );

  logAdminAudit(
    req.admin!.id,
    req.admin!.username,
    'REQUEST_DEPOSIT_INFO',
    'deposit_requests',
    depositId,
    { infoRequestNote: infoRequestNote.trim() },
    req.ip
  );

  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 4 & 5. PAYMENT METHODS & QR CODE MANAGEMENT
// ---------------------------------------------------------------------------

adminRouter.get('/payment-methods', requireAdmin('payments'), (_req, res) => {
  const methods = db
    .prepare(`
      SELECT pm.*, a.username as verified_by_username
      FROM payment_methods pm
      LEFT JOIN admin_users a ON pm.verified_by_admin_id = a.id
      ORDER BY pm.display_order ASC, pm.id ASC
    `)
    .all();
  const qrCodes = db
    .prepare(`
      SELECT qr.*, pm.name as payment_method_name, a.username as uploaded_by_username
      FROM payment_qr_codes qr
      JOIN payment_methods pm ON qr.payment_method_id = pm.id
      LEFT JOIN admin_users a ON qr.uploaded_by_admin_id = a.id
      ORDER BY qr.id DESC
    `)
    .all();

  res.json({ methods, qrCodes });
});

adminRouter.post('/payment-methods', requireAdmin('payments'), (req: AuthedRequest, res) => {
  const { code, name, accountLabel, accountValue, channelType, instructions, minDeposit, maxDeposit } =
    req.body ?? {};
  if (typeof code !== 'string' || typeof name !== 'string' || typeof accountValue !== 'string') {
    res.status(400).json({ error: 'Method code, name, and account/UID are required.' });
    return;
  }

  try {
    const insertRes = db
      .prepare(`
        INSERT INTO payment_methods (
          code, name, account_label, account_value, channel_type, verification_status,
          is_active, instructions, min_deposit, max_deposit, display_order
        ) VALUES (?, ?, ?, ?, ?, 'PENDING_VERIFICATION', 0, ?, ?, ?, 10)
      `)
      .run(
        code.trim().toUpperCase(),
        name.trim(),
        typeof accountLabel === 'string' && accountLabel.trim() ? accountLabel.trim() : 'Account / UID',
        accountValue.trim(),
        typeof channelType === 'string' ? channelType : 'PERSONAL_UNVERIFIED',
        typeof instructions === 'string' ? instructions.trim() : '',
        Number(minDeposit) || 500,
        Number(maxDeposit) || 50000
      );

    logAdminAudit(
      req.admin!.id,
      req.admin!.username,
      'ADD_PAYMENT_METHOD',
      'payment_methods',
      Number(insertRes.lastInsertRowid),
      { code: code.trim().toUpperCase(), accountValue: accountValue.trim() },
      req.ip
    );
    res.status(201).json({ ok: true });
  } catch {
    res.status(409).json({ error: 'Payment method code already exists.' });
  }
});

adminRouter.put('/payment-methods/:id', requireAdmin('payments'), (req: AuthedRequest, res) => {
  const methodId = Number(req.params.id);
  const { name, accountLabel, accountValue, channelType, instructions, isActive, minDeposit, maxDeposit } =
    req.body ?? {};

  const existing = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(methodId) as
    | {
        id: number;
        account_value: string;
        verification_status: string;
        channel_type: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Payment method not found.' });
    return;
  }

  const nextAccountVal =
    typeof accountValue === 'string' && accountValue.trim() ? accountValue.trim() : existing.account_value;
  const accountChanged = nextAccountVal !== existing.account_value;

  // If account number / UID changed, require re-verification before active commercial usage
  const nextVerification = accountChanged ? 'PENDING_VERIFICATION' : existing.verification_status;
  let nextActive = isActive ? 1 : 0;

  if (nextActive === 1 && nextVerification !== 'VERIFIED') {
    res.status(400).json({
      error:
        'You must verify ownership and payment-channel validity before activating this payment method.',
    });
    return;
  }

  if (accountChanged) nextActive = 0;

  db.prepare(`
    UPDATE payment_methods
    SET name = COALESCE(?, name),
        account_label = COALESCE(?, account_label),
        account_value = ?,
        channel_type = COALESCE(?, channel_type),
        instructions = COALESCE(?, instructions),
        verification_status = ?,
        is_active = ?,
        min_deposit = COALESCE(?, min_deposit),
        max_deposit = COALESCE(?, max_deposit),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    typeof name === 'string' ? name.trim() : null,
    typeof accountLabel === 'string' ? accountLabel.trim() : null,
    nextAccountVal,
    typeof channelType === 'string' ? channelType : null,
    typeof instructions === 'string' ? instructions.trim() : null,
    nextVerification,
    nextActive,
    Number.isFinite(Number(minDeposit)) ? Number(minDeposit) : null,
    Number.isFinite(Number(maxDeposit)) ? Number(maxDeposit) : null,
    methodId
  );

  logAdminAudit(
    req.admin!.id,
    req.admin!.username,
    'UPDATE_PAYMENT_METHOD',
    'payment_methods',
    methodId,
    { accountValue: nextAccountVal, isActive: Boolean(nextActive), accountChanged },
    req.ip
  );
  res.json({ ok: true, accountChanged });
});

adminRouter.post('/payment-methods/:id/verify', requireAdmin('payments'), (req: AuthedRequest, res) => {
  const methodId = Number(req.params.id);
  const { channelType, activateImmediately, ownershipConfirmed } = req.body ?? {};
  if (ownershipConfirmed !== true) {
    res.status(400).json({
      error: 'Confirm channel ownership and commercial authorization before verifying this method.',
    });
    return;
  }

  db.prepare(`
    UPDATE payment_methods
    SET verification_status = 'VERIFIED',
        channel_type = ?,
        verified_by_admin_id = ?,
        verified_at = datetime('now'),
        is_active = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    typeof channelType === 'string' ? channelType : 'COMMERCIAL_VERIFIED',
    req.admin!.id,
    activateImmediately ? 1 : 0,
    methodId
  );

  logAdminAudit(
    req.admin!.id,
    req.admin!.username,
    'VERIFY_PAYMENT_METHOD',
    'payment_methods',
    methodId,
    { channelType, activateImmediately: Boolean(activateImmediately) },
    req.ip
  );
  res.json({ ok: true });
});

adminRouter.delete('/payment-methods/:id', requireAdmin('payments'), (req: AuthedRequest, res) => {
  const methodId = Number(req.params.id);
  const usedCount = (
    db.prepare('SELECT COUNT(*) as c FROM deposit_requests WHERE payment_method_id = ?').get(methodId) as {
      c: number;
    }
  ).c;
  if (usedCount > 0) {
    res.status(409).json({
      error: 'Cannot delete a payment method that has historical deposit records. Disable it instead.',
    });
    return;
  }
  db.prepare('DELETE FROM payment_methods WHERE id = ?').run(methodId);
  logAdminAudit(req.admin!.id, req.admin!.username, 'DELETE_PAYMENT_METHOD', 'payment_methods', methodId, {}, req.ip);
  res.json({ ok: true });
});

adminRouter.post('/qr-codes', requireAdmin('payments'), (req: AuthedRequest, res) => {
  const { paymentMethodId, label, imageDataUrl } = req.body ?? {};
  let validUrl = '';
  try {
    validUrl = validateImageDataUrl(imageDataUrl);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid QR image.' });
    return;
  }

  const method = db.prepare('SELECT id, name FROM payment_methods WHERE id = ?').get(Number(paymentMethodId)) as
    | { id: number; name: string }
    | undefined;
  if (!method) {
    res.status(404).json({ error: 'Payment method not found.' });
    return;
  }

  const mimeMatch = validUrl.match(/^data:(image\/[a-z]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';

  const tx = db.transaction(() => {
    // Deactivate previous QR codes for this method so replacement takes effect cleanly
    db.prepare('UPDATE payment_qr_codes SET is_active = 0 WHERE payment_method_id = ?').run(method.id);
    const ins = db
      .prepare(`
        INSERT INTO payment_qr_codes (payment_method_id, label, image_data_url, mime_type, uploaded_by_admin_id, is_active)
        VALUES (?, ?, ?, ?, ?, 1)
      `)
      .run(
        method.id,
        typeof label === 'string' && label.trim() ? label.trim() : `${method.name} QR`,
        validUrl,
        mimeType,
        req.admin!.id
      );

    logAdminAudit(
      req.admin!.id,
      req.admin!.username,
      'UPLOAD_QR_CODE',
      'payment_qr_codes',
      Number(ins.lastInsertRowid),
      { paymentMethodId: method.id, methodName: method.name },
      req.ip
    );
  });
  tx();

  res.status(201).json({ ok: true });
});

adminRouter.delete('/qr-codes/:id', requireAdmin('payments'), (req: AuthedRequest, res) => {
  const qrId = Number(req.params.id);
  db.prepare('DELETE FROM payment_qr_codes WHERE id = ?').run(qrId);
  logAdminAudit(req.admin!.id, req.admin!.username, 'DELETE_QR_CODE', 'payment_qr_codes', qrId, {}, req.ip);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 6. INDEPENDENT WALLET MANAGEMENT, ADMIN CREDITS & IMMUTABLE LEDGER
// ---------------------------------------------------------------------------

adminRouter.patch('/wallets/:userId/controls', requireSuperAdmin(), (req: AuthedRequest, res) => {
  const userId = Number(req.params.userId);
  const { isUnlocked, canWithdraw, canDeposit, reason } = req.body ?? {};

  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ error: 'Valid target user ID is required.' });
    return;
  }
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 3 || cleanReason.length > 500) {
    res.status(400).json({ error: 'A clear reason (3–500 characters) is required for wallet control updates.' });
    return;
  }

  try {
    let payload: Record<string, unknown> = {};
    const tx = db.transaction(() => {
      const target = db
        .prepare('SELECT id, username, account_uid, status, account_permissions_json FROM users WHERE id = ?')
        .get(userId) as
        | {
            id: number;
            username: string;
            account_uid: string;
            status: string;
            account_permissions_json: string;
          }
        | undefined;
      if (!target) throw new Error('USER_NOT_FOUND');

      const wallet = db
        .prepare('SELECT balance, locked_balance, is_unlocked FROM wallets WHERE user_id = ?')
        .get(userId) as { balance: number; locked_balance: number; is_unlocked: number } | undefined;
      if (!wallet) throw new Error('WALLET_NOT_FOUND');

      const nextUnlocked =
        typeof isUnlocked === 'boolean' ? (isUnlocked ? 1 : 0) : wallet.is_unlocked;

      if (typeof isUnlocked === 'boolean') {
        db.prepare(`
          UPDATE wallets
          SET is_unlocked = ?, compliance_approved = ?, updated_at = datetime('now')
          WHERE user_id = ?
        `).run(nextUnlocked, nextUnlocked, userId);
      }

      const prevPerms = parseAccountPermissions(target.account_permissions_json);
      const nextPerms = {
        canTrade: prevPerms.canTrade,
        canDeposit: typeof canDeposit === 'boolean' ? canDeposit : prevPerms.canDeposit,
        canWithdraw: typeof canWithdraw === 'boolean' ? canWithdraw : prevPerms.canWithdraw,
      };

      const permsChanged =
        nextPerms.canDeposit !== prevPerms.canDeposit ||
        nextPerms.canWithdraw !== prevPerms.canWithdraw;

      if (permsChanged) {
        const expiresAt = Math.floor(Date.now() / 1000) + 30;
        db.prepare(
          `INSERT INTO super_admin_status_gates (user_id, admin_id, expected_status, expires_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             admin_id = excluded.admin_id,
             expected_status = excluded.expected_status,
             expires_at = excluded.expires_at`
        ).run(userId, req.admin!.id, target.status, expiresAt);

        db.prepare('UPDATE users SET account_permissions_json = ? WHERE id = ?').run(
          JSON.stringify(nextPerms),
          userId
        );
        db.prepare('DELETE FROM super_admin_status_gates WHERE user_id = ?').run(userId);

        db.prepare(`
          INSERT INTO account_status_audit_logs (
            target_user_id, target_username, target_account_uid,
            previous_status, new_status, action_type,
            admin_id, admin_username, reason, ip_address
          ) VALUES (?, ?, ?, ?, ?, 'WALLET_CONTROLS_UPDATED', ?, ?, ?, ?)
        `).run(
          userId,
          target.username,
          target.account_uid || `TXBD-${100000 + userId}`,
          target.status,
          target.status,
          req.admin!.id,
          req.admin!.username,
          `${cleanReason} [RealWalletUnlocked=${nextUnlocked === 1}, Deposit=${nextPerms.canDeposit}, Withdraw=${nextPerms.canWithdraw}]`,
          req.ip || ''
        );
      }

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'WALLET_CONTROL_UPDATED', 'Real Wallet Status Updated', ?)
      `).run(
        userId,
        `Your Real Wallet is now ${nextUnlocked === 1 ? 'UNLOCKED' : 'LOCKED'} (Withdrawals: ${
          nextPerms.canWithdraw ? 'Enabled' : 'Disabled'
        }, Deposits: ${nextPerms.canDeposit ? 'Enabled' : 'Disabled'}). Note: ${cleanReason}`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'WALLET_CONTROLS_UPDATED',
        'wallets',
        userId,
        {
          username: target.username,
          isUnlocked: nextUnlocked === 1,
          permissions: nextPerms,
          reason: cleanReason,
        },
        req.ip
      );

      payload = {
        userId,
        isUnlocked: nextUnlocked === 1,
        permissions: nextPerms,
      };
    });

    tx();
    res.json({ ok: true, controls: payload });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'USER_NOT_FOUND' || code === 'WALLET_NOT_FOUND') {
      res.status(404).json({ error: 'User wallet record not found.' });
      return;
    }
    res.status(500).json({ error: 'Unable to update Real Wallet controls.' });
  }
});

adminRouter.post('/wallets/credit', requireSuperAdmin(), (req: AuthedRequest, res) => {
  const { userId, amount, creditType, reason } = req.body ?? {};
  const parsedUserId = Number(userId);
  const parsedAmount = Number(amount);

  if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
    res.status(400).json({ error: 'Valid target user ID is required.' });
    return;
  }
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 100_000_000) {
    res.status(400).json({ error: 'Credit amount must be greater than ৳0.' });
    return;
  }
  const cleanAmount = Number(parsedAmount.toFixed(2));
  const resolvedType = typeof creditType === 'string' && creditType.trim() ? creditType.trim().toUpperCase() : 'ADMIN_CREDIT';
  if (resolvedType !== 'ADMIN_CREDIT') {
    res.status(400).json({ error: 'Manual Real Wallet credits must be labeled ADMIN_CREDIT.' });
    return;
  }
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 3 || cleanReason.length > 400) {
    res.status(400).json({ error: 'Description / Reason (3–400 characters) is required for Admin Credit.' });
    return;
  }

  try {
    let responsePayload: Record<string, unknown> = {};
    const tx = db.transaction(() => {
      const user = db.prepare('SELECT id, username, account_uid FROM users WHERE id = ?').get(parsedUserId) as
        | { id: number; username: string; account_uid: string }
        | undefined;
      if (!user) throw new Error('USER_NOT_FOUND');

      const wallet = db
        .prepare('SELECT balance, locked_balance, is_unlocked FROM wallets WHERE user_id = ?')
        .get(parsedUserId) as { balance: number; locked_balance: number; is_unlocked: number } | undefined;
      if (!wallet) throw new Error('WALLET_NOT_FOUND');

      const totalBefore = Number(wallet.balance.toFixed(2));
      const reservedBefore = Number((wallet.locked_balance || 0).toFixed(2));
      const availableBefore = Number(Math.max(0, totalBefore - reservedBefore).toFixed(2));

      const totalAfter = Number((totalBefore + cleanAmount).toFixed(2));
      const reservedAfter = reservedBefore;
      const availableAfter = Number(Math.max(0, totalAfter - reservedAfter).toFixed(2));

      db.prepare(`
        UPDATE wallets
        SET balance = ?, updated_at = datetime('now')
        WHERE user_id = ?
      `).run(totalAfter, parsedUserId);

      const adjRes = db
        .prepare(`
          INSERT INTO balance_adjustments (
            user_id, wallet_type, adjustment_type, previous_balance, new_balance, adjustment_amount, reason, admin_id
          ) VALUES (?, 'REAL', 'ADMIN_CREDIT', ?, ?, ?, ?, ?)
        `)
        .run(parsedUserId, totalBefore, totalAfter, cleanAmount, cleanReason, req.admin!.id);
      const adjustmentId = Number(adjRes.lastInsertRowid);

      const ledgerRes = db
        .prepare(`
          INSERT INTO real_wallet_ledger (
            user_id, entry_type, amount, total_before, total_after,
            reserved_before, reserved_after, available_before, available_after,
            reference_type, reference_id, description, admin_id, admin_username
          ) VALUES (?, 'ADMIN_CREDIT', ?, ?, ?, ?, ?, ?, ?, 'balance_adjustments', ?, ?, ?, ?)
        `)
        .run(
          parsedUserId,
          cleanAmount,
          totalBefore,
          totalAfter,
          reservedBefore,
          reservedAfter,
          availableBefore,
          availableAfter,
          String(adjustmentId),
          `Admin Credit: ${cleanReason}`,
          req.admin!.id,
          req.admin!.username
        );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'ADMIN_CREDIT', 'Real Wallet Credited (Admin Credit)', ?)
      `).run(
        parsedUserId,
        `Your Real Wallet received an Admin Credit of +৳${cleanAmount.toLocaleString(
          'en-BD'
        )}. Available Withdrawal Balance: ৳${availableAfter.toLocaleString('en-BD')}. Reason: ${cleanReason}`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'ADMIN_REAL_CREDIT',
        'wallets',
        parsedUserId,
        {
          username: user.username,
          accountUid: user.account_uid,
          creditType: 'ADMIN_CREDIT',
          amount: cleanAmount,
          totalBefore,
          totalAfter,
          availableAfter,
          reason: cleanReason,
          ledgerId: Number(ledgerRes.lastInsertRowid),
        },
        req.ip
      );

      responsePayload = {
        adjustmentId,
        ledgerId: Number(ledgerRes.lastInsertRowid),
        userId: parsedUserId,
        username: user.username,
        creditType: 'ADMIN_CREDIT',
        amount: cleanAmount,
        totalBalance: totalAfter,
        reservedBalance: reservedAfter,
        availableBalance: availableAfter,
        isUnlocked: wallet.is_unlocked === 1,
      };
    });

    tx();
    res.status(201).json({ ok: true, credit: responsePayload });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'USER_NOT_FOUND' || code === 'WALLET_NOT_FOUND') {
      res.status(404).json({ error: 'Target user wallet not found.' });
      return;
    }
    res.status(500).json({ error: 'Unable to process Admin Credit.' });
  }
});

adminRouter.post('/wallets/debit', requireSuperAdmin(), (req: AuthedRequest, res) => {
  const { userId, amount, reason } = req.body ?? {};
  const parsedUserId = Number(userId);
  const parsedAmount = Number(amount);

  if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
    res.status(400).json({ error: 'Valid target user ID is required.' });
    return;
  }
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    res.status(400).json({ error: 'Debit amount must be greater than ৳0.' });
    return;
  }
  const cleanAmount = Number(parsedAmount.toFixed(2));
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 3 || cleanReason.length > 400) {
    res.status(400).json({ error: 'Description / Reason (3–400 characters) is required for Admin Debit.' });
    return;
  }

  try {
    let responsePayload: Record<string, unknown> = {};
    const tx = db.transaction(() => {
      const user = db.prepare('SELECT id, username, account_uid FROM users WHERE id = ?').get(parsedUserId) as
        | { id: number; username: string; account_uid: string }
        | undefined;
      if (!user) throw new Error('USER_NOT_FOUND');

      const wallet = db
        .prepare('SELECT balance, locked_balance, is_unlocked FROM wallets WHERE user_id = ?')
        .get(parsedUserId) as { balance: number; locked_balance: number; is_unlocked: number } | undefined;
      if (!wallet) throw new Error('WALLET_NOT_FOUND');

      const totalBefore = Number(wallet.balance.toFixed(2));
      const reservedBefore = Number((wallet.locked_balance || 0).toFixed(2));
      const availableBefore = Number(Math.max(0, totalBefore - reservedBefore).toFixed(2));

      if (availableBefore < cleanAmount) {
        throw new Error('INSUFFICIENT_AVAILABLE_BALANCE');
      }

      const debitRes = db
        .prepare(`
          UPDATE wallets
          SET balance = ROUND(balance - ?, 2), updated_at = datetime('now')
          WHERE user_id = ? AND ROUND(balance - locked_balance, 2) >= ?
        `)
        .run(cleanAmount, parsedUserId, cleanAmount);

      if (debitRes.changes !== 1) {
        throw new Error('INSUFFICIENT_AVAILABLE_BALANCE');
      }

      const totalAfter = Number((totalBefore - cleanAmount).toFixed(2));
      const reservedAfter = reservedBefore;
      const availableAfter = Number(Math.max(0, totalAfter - reservedAfter).toFixed(2));

      const adjRes = db
        .prepare(`
          INSERT INTO balance_adjustments (
            user_id, wallet_type, adjustment_type, previous_balance, new_balance, adjustment_amount, reason, admin_id
          ) VALUES (?, 'REAL', 'ADMIN_DEBIT', ?, ?, ?, ?, ?)
        `)
        .run(parsedUserId, totalBefore, totalAfter, -cleanAmount, cleanReason, req.admin!.id);
      const adjustmentId = Number(adjRes.lastInsertRowid);

      const ledgerRes = db
        .prepare(`
          INSERT INTO real_wallet_ledger (
            user_id, entry_type, amount, total_before, total_after,
            reserved_before, reserved_after, available_before, available_after,
            reference_type, reference_id, description, admin_id, admin_username
          ) VALUES (?, 'ADMIN_DEBIT', ?, ?, ?, ?, ?, ?, ?, 'balance_adjustments', ?, ?, ?, ?)
        `)
        .run(
          parsedUserId,
          cleanAmount,
          totalBefore,
          totalAfter,
          reservedBefore,
          reservedAfter,
          availableBefore,
          availableAfter,
          String(adjustmentId),
          `Admin Debit: ${cleanReason}`,
          req.admin!.id,
          req.admin!.username
        );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'ADMIN_DEBIT', 'Real Wallet Debited', ?)
      `).run(
        parsedUserId,
        `Your Real Wallet was debited -৳${cleanAmount.toLocaleString(
          'en-BD'
        )} by Admin. Available Balance: ৳${availableAfter.toLocaleString('en-BD')}. Reason: ${cleanReason}`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'ADMIN_REAL_DEBIT',
        'wallets',
        parsedUserId,
        {
          username: user.username,
          amount: cleanAmount,
          totalBefore,
          totalAfter,
          availableAfter,
          reason: cleanReason,
          ledgerId: Number(ledgerRes.lastInsertRowid),
        },
        req.ip
      );

      responsePayload = {
        adjustmentId,
        ledgerId: Number(ledgerRes.lastInsertRowid),
        userId: parsedUserId,
        username: user.username,
        amount: cleanAmount,
        totalBalance: totalAfter,
        reservedBalance: reservedAfter,
        availableBalance: availableAfter,
      };
    });

    tx();
    res.json({ ok: true, debit: responsePayload });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'USER_NOT_FOUND' || code === 'WALLET_NOT_FOUND') {
      res.status(404).json({ error: 'Target user wallet not found.' });
      return;
    }
    if (code === 'INSUFFICIENT_AVAILABLE_BALANCE') {
      res.status(400).json({
        error: 'Debit exceeds available Real Wallet balance (reserved withdrawal funds cannot be debited).',
      });
      return;
    }
    res.status(500).json({ error: 'Unable to debit Real Wallet.' });
  }
});

adminRouter.get('/wallets/ledger', requireAdmin('balances'), (req, res) => {
  const targetUserId = req.query.userId ? Number(req.query.userId) : null;
  const rows = targetUserId
    ? db
        .prepare(`
          SELECT l.*, u.username, u.account_uid
          FROM real_wallet_ledger l
          JOIN users u ON l.user_id = u.id
          WHERE l.user_id = ?
          ORDER BY l.id DESC LIMIT 150
        `)
        .all(targetUserId)
    : db
        .prepare(`
          SELECT l.*, u.username, u.account_uid
          FROM real_wallet_ledger l
          JOIN users u ON l.user_id = u.id
          ORDER BY l.id DESC LIMIT 150
        `)
        .all();
  res.json({ ledger: rows });
});

adminRouter.post('/balances/adjust', requireAdmin('balances'), (req: AuthedRequest, res) => {
  const { userId, walletType, newBalance, reason } = req.body ?? {};
  const parsedUserId = Number(userId);
  const parsedNewBalance = Number(newBalance);

  if (walletType !== 'DEMO' && walletType !== 'REAL') {
    res.status(400).json({ error: 'Wallet type must be DEMO or REAL.' });
    return;
  }
  if (walletType === 'REAL' && req.admin!.roleName !== 'SUPER_ADMIN') {
    res.status(403).json({
      error: 'Only the verified Super Admin may modify Real Wallet balances.',
    });
    return;
  }
  if (!Number.isFinite(parsedNewBalance) || parsedNewBalance < 0) {
    res.status(400).json({ error: 'New balance must be a valid non-negative number.' });
    return;
  }
  if (typeof reason !== 'string' || reason.trim().length < 3) {
    res.status(400).json({ error: 'An adjustment reason is mandatory for audit compliance.' });
    return;
  }

  try {
    let resultData: Record<string, unknown> = {};
    const cleanNewBalance = Number(parsedNewBalance.toFixed(2));

    const tx = db.transaction(() => {
      const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(parsedUserId) as
        | { id: number; username: string }
        | undefined;
      if (!user) throw new Error('USER_NOT_FOUND');

      let prevBalance = 0;
      let reservedBalance = 0;
      if (walletType === 'DEMO') {
        const acct = db
          .prepare('SELECT balance FROM demo_accounts WHERE user_id = ?')
          .get(parsedUserId) as { balance: number } | undefined;
        if (!acct) throw new Error('ACCOUNT_NOT_FOUND');
        prevBalance = acct.balance;
        db.prepare("UPDATE demo_accounts SET balance = ?, updated_at = datetime('now') WHERE user_id = ?").run(
          cleanNewBalance,
          parsedUserId
        );
      } else {
        const wallet = db
          .prepare('SELECT balance, locked_balance FROM wallets WHERE user_id = ?')
          .get(parsedUserId) as { balance: number; locked_balance: number } | undefined;
        if (!wallet) throw new Error('ACCOUNT_NOT_FOUND');
        prevBalance = Number(wallet.balance.toFixed(2));
        reservedBalance = Number((wallet.locked_balance || 0).toFixed(2));
        if (cleanNewBalance < reservedBalance) {
          throw new Error('BELOW_RESERVED_BALANCE');
        }
        db.prepare("UPDATE wallets SET balance = ?, updated_at = datetime('now') WHERE user_id = ?").run(
          cleanNewBalance,
          parsedUserId
        );
      }

      const adjustmentAmount = Number((cleanNewBalance - prevBalance).toFixed(2));
      const adjustmentType =
        walletType === 'REAL'
          ? adjustmentAmount >= 0
            ? 'ADMIN_CREDIT'
            : 'ADMIN_DEBIT'
          : 'DEMO_ADJUSTMENT';

      const adjRes = db
        .prepare(`
          INSERT INTO balance_adjustments (
            user_id, wallet_type, adjustment_type, previous_balance, new_balance, adjustment_amount, reason, admin_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          parsedUserId,
          walletType,
          adjustmentType,
          prevBalance,
          cleanNewBalance,
          adjustmentAmount,
          reason.trim(),
          req.admin!.id
        );

      if (walletType === 'REAL' && adjustmentAmount !== 0) {
        const availBefore = Number(Math.max(0, prevBalance - reservedBalance).toFixed(2));
        const availAfter = Number(Math.max(0, cleanNewBalance - reservedBalance).toFixed(2));
        db.prepare(`
          INSERT INTO real_wallet_ledger (
            user_id, entry_type, amount, total_before, total_after,
            reserved_before, reserved_after, available_before, available_after,
            reference_type, reference_id, description, admin_id, admin_username
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'balance_adjustments', ?, ?, ?, ?)
        `).run(
          parsedUserId,
          adjustmentAmount >= 0 ? 'ADMIN_CREDIT' : 'ADMIN_DEBIT',
          Math.abs(adjustmentAmount),
          prevBalance,
          cleanNewBalance,
          reservedBalance,
          reservedBalance,
          availBefore,
          availAfter,
          String(Number(adjRes.lastInsertRowid)),
          `${adjustmentAmount >= 0 ? 'Admin Credit' : 'Admin Debit'}: ${reason.trim()}`,
          req.admin!.id,
          req.admin!.username
        );
      }

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'BALANCE_UPDATED', 'Wallet Balance Updated', ?)
      `).run(
        parsedUserId,
        `Your ${walletType} wallet balance was updated from ৳${prevBalance.toLocaleString('en-BD')} to ৳${cleanNewBalance.toLocaleString('en-BD')}. Reason: ${reason.trim()}`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'MANUAL_BALANCE_ADJUSTMENT',
        walletType === 'DEMO' ? 'demo_accounts' : 'wallets',
        parsedUserId,
        {
          username: user.username,
          walletType,
          adjustmentType,
          previousBalance: prevBalance,
          newBalance: cleanNewBalance,
          adjustmentAmount,
          reason: reason.trim(),
        },
        req.ip
      );

      resultData = {
        userId: parsedUserId,
        username: user.username,
        walletType,
        adjustmentType,
        previousBalance: prevBalance,
        newBalance: cleanNewBalance,
        adjustmentAmount,
      };
    });

    tx();
    res.json({ ok: true, adjustment: resultData });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'USER_NOT_FOUND' || code === 'ACCOUNT_NOT_FOUND') {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (code === 'BELOW_RESERVED_BALANCE') {
      res.status(400).json({
        error: 'Total Real Balance cannot be reduced below Reserved Withdrawal Balance.',
      });
      return;
    }
    res.status(500).json({ error: 'Failed to update balance.' });
  }
});

adminRouter.get('/balances/history', requireAdmin('balances'), (_req, res) => {
  const rows = db
    .prepare(`
      SELECT ba.*, u.username, u.account_uid, a.username as admin_username
      FROM balance_adjustments ba
      JOIN users u ON ba.user_id = u.id
      JOIN admin_users a ON ba.admin_id = a.id
      ORDER BY ba.id DESC LIMIT 100
    `)
    .all();
  res.json({ adjustments: rows });
});

// ---------------------------------------------------------------------------
// 7. MANUAL WITHDRAWAL REQUESTS (REVIEW -> APPROVE -> MARK PAID / REJECT)
// ---------------------------------------------------------------------------

adminRouter.get('/withdrawals', requireAdmin('withdrawals'), (_req, res) => {
  const rows = db
    .prepare(`
      SELECT w.*, u.username, u.email, u.account_uid,
             a.username as reviewed_by_username,
             pa.username as paid_by_username
      FROM withdrawal_requests w
      JOIN users u ON w.user_id = u.id
      LEFT JOIN admin_users a ON w.reviewed_by_admin_id = a.id
      LEFT JOIN admin_users pa ON w.paid_by_admin_id = pa.id
      ORDER BY w.id DESC
    `)
    .all();
  res.json({ withdrawals: rows });
});

adminRouter.post('/withdrawals/:id/approve', requireAdmin('withdrawals'), (req: AuthedRequest, res) => {
  const wId = Number(req.params.id);
  const { adminNotes } = req.body ?? {};

  try {
    const tx = db.transaction(() => {
      const wr = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(wId) as
        | {
            id: number;
            user_id: number;
            wallet_type: 'DEMO' | 'REAL';
            amount: number;
            status: string;
            payment_method_name: string;
          }
        | undefined;
      if (!wr) throw new Error('NOT_FOUND');
      if (wr.status !== 'PENDING') throw new Error('ALREADY_PROCESSED');
      if (wr.wallet_type !== 'REAL') throw new Error('DEMO_WITHDRAWAL_BLOCKED');

      const upd = db
        .prepare(`
          UPDATE withdrawal_requests
          SET status = 'APPROVED', admin_notes = ?, reviewed_by_admin_id = ?, reviewed_at = datetime('now')
          WHERE id = ? AND status = 'PENDING'
        `)
        .run(typeof adminNotes === 'string' ? adminNotes.trim() : '', req.admin!.id, wId);

      if (upd.changes !== 1) throw new Error('ALREADY_PROCESSED');

      // Funds remain safely reserved in wallets.locked_balance until Admin confirms payout via Mark as Paid
      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'WITHDRAWAL_APPROVED', 'Withdrawal Approved (Preparing Payout)', ?)
      `).run(
        wr.user_id,
        `Your withdrawal #${wId} of ৳${wr.amount.toLocaleString('en-BD')} via ${wr.payment_method_name} was APPROVED and is queued for manual payout.`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'APPROVE_WITHDRAWAL',
        'withdrawal_requests',
        wId,
        { amount: wr.amount, statusTransition: 'PENDING->APPROVED', fundsRemainReserved: true },
        req.ip
      );
    });
    tx();
    res.json({ ok: true });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'NOT_FOUND') {
      res.status(404).json({ error: 'Withdrawal request not found.' });
      return;
    }
    if (code === 'ALREADY_PROCESSED') {
      res.status(409).json({ error: 'Only PENDING withdrawal requests can be approved.' });
      return;
    }
    res.status(400).json({ error: 'Unable to approve withdrawal request.' });
  }
});

adminRouter.post('/withdrawals/:id/mark-paid', requireAdmin('withdrawals'), (req: AuthedRequest, res) => {
  const wId = Number(req.params.id);
  const { paymentSentConfirmed, paymentReference, paymentProofUrl, adminNotes } = req.body ?? {};

  if (paymentSentConfirmed !== true) {
    res.status(400).json({
      error: 'Confirm that payment has been physically sent before marking this withdrawal as Paid.',
    });
    return;
  }
  const cleanRef = typeof paymentReference === 'string' ? paymentReference.trim() : '';
  if (cleanRef.length < 3 || cleanRef.length > 120) {
    res.status(400).json({ error: 'Payment Transaction Reference (3–120 characters) is required.' });
    return;
  }

  let cleanProof: string | null = null;
  if (typeof paymentProofUrl === 'string' && paymentProofUrl.trim()) {
    const rawProof = paymentProofUrl.trim();
    if (rawProof.startsWith('data:')) {
      try {
        cleanProof = validateImageDataUrl(rawProof);
      } catch (err: unknown) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid payment proof image.' });
        return;
      }
    } else if (rawProof.length <= 500) {
      cleanProof = rawProof;
    } else {
      res.status(400).json({ error: 'Payment proof reference must be under 500 characters.' });
      return;
    }
  }

  try {
    let payoutSummary: Record<string, unknown> = {};
    const tx = db.transaction(() => {
      const wr = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(wId) as
        | {
            id: number;
            user_id: number;
            wallet_type: 'DEMO' | 'REAL';
            amount: number;
            is_reserved: number;
            status: string;
            payment_method_name: string;
            destination_account: string;
          }
        | undefined;

      if (!wr) throw new Error('NOT_FOUND');
      if (wr.wallet_type !== 'REAL') throw new Error('DEMO_WITHDRAWAL_BLOCKED');
      if (wr.status === 'PAID') throw new Error('DUPLICATE_PAYOUT');
      if (wr.status !== 'PENDING' && wr.status !== 'APPROVED') throw new Error('ALREADY_FINALIZED');

      // Guarded atomic transition prevents duplicate payout under concurrent clicks/requests
      const markRes = db
        .prepare(`
          UPDATE withdrawal_requests
          SET status = 'PAID',
              payment_reference = ?,
              payment_proof_url = ?,
              admin_notes = CASE WHEN ? != '' THEN ? ELSE admin_notes END,
              paid_by_admin_id = ?,
              paid_at = datetime('now'),
              reviewed_by_admin_id = COALESCE(reviewed_by_admin_id, ?),
              reviewed_at = COALESCE(reviewed_at, datetime('now'))
          WHERE id = ? AND status IN ('PENDING', 'APPROVED')
        `)
        .run(
          cleanRef,
          cleanProof,
          typeof adminNotes === 'string' ? adminNotes.trim() : '',
          typeof adminNotes === 'string' ? adminNotes.trim() : '',
          req.admin!.id,
          req.admin!.id,
          wId
        );

      if (markRes.changes !== 1) throw new Error('DUPLICATE_PAYOUT');

      const wallet = db
        .prepare('SELECT balance, locked_balance FROM wallets WHERE user_id = ?')
        .get(wr.user_id) as { balance: number; locked_balance: number } | undefined;
      if (!wallet) throw new Error('WALLET_NOT_FOUND');

      const totalBefore = Number(wallet.balance.toFixed(2));
      const reservedBefore = Number((wallet.locked_balance || 0).toFixed(2));
      const availableBefore = Number(Math.max(0, totalBefore - reservedBefore).toFixed(2));

      if (totalBefore < wr.amount || (wr.is_reserved === 1 && reservedBefore < wr.amount)) {
        throw new Error('INSUFFICIENT_BALANCE');
      }

      const deductRes = db
        .prepare(`
          UPDATE wallets
          SET balance = ROUND(balance - ?, 2),
              locked_balance = ROUND(MAX(0, locked_balance - ?), 2),
              updated_at = datetime('now')
          WHERE user_id = ? AND balance >= ? AND (? = 0 OR locked_balance >= ?)
        `)
        .run(
          wr.amount,
          wr.is_reserved === 1 ? wr.amount : 0,
          wr.user_id,
          wr.amount,
          wr.is_reserved === 1 ? 1 : 0,
          wr.amount
        );

      if (deductRes.changes !== 1) {
        throw new Error('INSUFFICIENT_BALANCE');
      }

      const totalAfter = Number((totalBefore - wr.amount).toFixed(2));
      const reservedAfter =
        wr.is_reserved === 1
          ? Number(Math.max(0, reservedBefore - wr.amount).toFixed(2))
          : reservedBefore;
      const availableAfter = Number(Math.max(0, totalAfter - reservedAfter).toFixed(2));

      db.prepare(`
        INSERT INTO real_wallet_ledger (
          user_id, entry_type, amount, total_before, total_after,
          reserved_before, reserved_after, available_before, available_after,
          reference_type, reference_id, description, admin_id, admin_username
        ) VALUES (?, 'WITHDRAWAL_PAID', ?, ?, ?, ?, ?, ?, ?, 'withdrawal_requests', ?, ?, ?, ?)
      `).run(
        wr.user_id,
        wr.amount,
        totalBefore,
        totalAfter,
        reservedBefore,
        reservedAfter,
        availableBefore,
        availableAfter,
        String(wId),
        `Withdrawal #${wId} Paid via ${wr.payment_method_name} (${wr.destination_account}) · Ref: ${cleanRef}`,
        req.admin!.id,
        req.admin!.username
      );

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'WITHDRAWAL_PAID', 'Withdrawal Marked as Paid', ?)
      `).run(
        wr.user_id,
        `Your withdrawal #${wId} of ৳${wr.amount.toLocaleString('en-BD')} to ${wr.payment_method_name} (${wr.destination_account}) has been PAID. Ref: ${cleanRef}.`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'MARK_WITHDRAWAL_PAID',
        'withdrawal_requests',
        wId,
        {
          userId: wr.user_id,
          amount: wr.amount,
          paymentReference: cleanRef,
          hasProof: Boolean(cleanProof),
          totalBefore,
          totalAfter,
          reservedBefore,
          reservedAfter,
        },
        req.ip
      );

      payoutSummary = {
        withdrawalId: wId,
        status: 'PAID',
        paymentReference: cleanRef,
        totalBalance: totalAfter,
        reservedBalance: reservedAfter,
        availableBalance: availableAfter,
      };
    });

    tx();
    res.json({ ok: true, payout: payoutSummary });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'NOT_FOUND' || code === 'WALLET_NOT_FOUND') {
      res.status(404).json({ error: 'Withdrawal request or user wallet not found.' });
      return;
    }
    if (code === 'DUPLICATE_PAYOUT') {
      res.status(409).json({
        error: 'Duplicate payout blocked: this withdrawal request has already been marked as PAID.',
      });
      return;
    }
    if (code === 'ALREADY_FINALIZED') {
      res.status(409).json({ error: 'Rejected or finalized withdrawals cannot be marked as Paid.' });
      return;
    }
    if (code === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'User Real Wallet balance is insufficient to finalize payout.' });
      return;
    }
    res.status(500).json({ error: 'Unable to mark withdrawal as Paid.' });
  }
});

adminRouter.post('/withdrawals/:id/reject', requireAdmin('withdrawals'), (req: AuthedRequest, res) => {
  const wId = Number(req.params.id);
  const { rejectionReason } = req.body ?? {};
  if (typeof rejectionReason !== 'string' || rejectionReason.trim().length < 3) {
    res.status(400).json({ error: 'Rejection reason is required.' });
    return;
  }

  try {
    const tx = db.transaction(() => {
      const wr = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(wId) as
        | {
            id: number;
            user_id: number;
            wallet_type: string;
            is_reserved: number;
            status: string;
            amount: number;
            payment_method_name: string;
          }
        | undefined;
      if (!wr) throw new Error('NOT_FOUND');
      if (wr.status !== 'PENDING' && wr.status !== 'APPROVED') {
        throw new Error('ALREADY_FINALIZED');
      }

      const upd = db
        .prepare(`
          UPDATE withdrawal_requests
          SET status = 'REJECTED', rejection_reason = ?, reviewed_by_admin_id = ?, reviewed_at = datetime('now')
          WHERE id = ? AND status IN ('PENDING', 'APPROVED')
        `)
        .run(rejectionReason.trim(), req.admin!.id, wId);
      if (upd.changes !== 1) throw new Error('ALREADY_FINALIZED');

      if (wr.wallet_type === 'REAL' && wr.is_reserved === 1) {
        const wallet = db
          .prepare('SELECT balance, locked_balance FROM wallets WHERE user_id = ?')
          .get(wr.user_id) as { balance: number; locked_balance: number } | undefined;

        const totalBefore = Number((wallet?.balance || 0).toFixed(2));
        const reservedBefore = Number((wallet?.locked_balance || 0).toFixed(2));
        const availableBefore = Number(Math.max(0, totalBefore - reservedBefore).toFixed(2));

        db.prepare(`
          UPDATE wallets
          SET locked_balance = ROUND(MAX(0, locked_balance - ?), 2),
              updated_at = datetime('now')
          WHERE user_id = ?
        `).run(wr.amount, wr.user_id);

        const reservedAfter = Number(Math.max(0, reservedBefore - wr.amount).toFixed(2));
        const availableAfter = Number(Math.max(0, totalBefore - reservedAfter).toFixed(2));

        db.prepare(`
          INSERT INTO real_wallet_ledger (
            user_id, entry_type, amount, total_before, total_after,
            reserved_before, reserved_after, available_before, available_after,
            reference_type, reference_id, description, admin_id, admin_username
          ) VALUES (?, 'WITHDRAWAL_REJECT_RELEASE', ?, ?, ?, ?, ?, ?, ?, 'withdrawal_requests', ?, ?, ?, ?)
        `).run(
          wr.user_id,
          wr.amount,
          totalBefore,
          totalBefore,
          reservedBefore,
          reservedAfter,
          availableBefore,
          availableAfter,
          String(wId),
          `Withdrawal #${wId} rejected (${rejectionReason.trim()}) — reserved funds released to Available Balance`,
          req.admin!.id,
          req.admin!.username
        );
      }

      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'WITHDRAWAL_REJECTED', 'Withdrawal Rejected', ?)
      `).run(
        wr.user_id,
        `Your withdrawal #${wId} of ৳${wr.amount.toLocaleString('en-BD')} was rejected${
          wr.is_reserved === 1 ? ' and the reserved balance has been restored to your Available Withdrawal Balance' : ''
        }. Reason: ${rejectionReason.trim()}`
      );

      logAdminAudit(
        req.admin!.id,
        req.admin!.username,
        'REJECT_WITHDRAWAL',
        'withdrawal_requests',
        wId,
        { reason: rejectionReason.trim(), releasedReserved: wr.is_reserved === 1 },
        req.ip
      );
    });
    tx();

    res.json({ ok: true });
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'NOT_FOUND') {
      res.status(404).json({ error: 'Withdrawal request not found.' });
      return;
    }
    if (code === 'ALREADY_FINALIZED') {
      res.status(409).json({ error: 'Only PENDING or APPROVED withdrawal requests can be rejected.' });
      return;
    }
    res.status(500).json({ error: 'Unable to reject withdrawal request.' });
  }
});

// ---------------------------------------------------------------------------
// 8. TRADING HISTORY, NOTIFICATIONS & AUDIT LOGS
// ---------------------------------------------------------------------------

adminRouter.get('/trades', requireAdmin('trades:read'), (_req, res) => {
  const trades = db
    .prepare(`
      SELECT * FROM (
        SELECT t.id, t.user_id, t.asset_id, t.asset_symbol, t.direction, t.amount, t.payout_rate,
               t.potential_payout, t.entry_price, t.exit_price, t.duration_seconds, t.status,
               t.profit_loss, t.opened_at, t.expires_at, t.settled_at, u.username, 'DEMO' as wallet_type
        FROM demo_trades t
        JOIN users u ON t.user_id = u.id
        UNION ALL
        SELECT r.id, r.user_id, r.asset_id, r.asset_symbol, r.direction, r.amount, r.payout_rate,
               ROUND(r.amount * (1 + r.payout_rate), 2) as potential_payout,
               r.entry_price, r.exit_price, r.duration_seconds, r.status,
               r.profit_loss, r.opened_at, r.expires_at, r.settled_at, u.username, 'REAL' as wallet_type
        FROM real_orders r
        JOIN users u ON r.user_id = u.id
      )
      ORDER BY opened_at DESC, id DESC LIMIT 150
    `)
    .all();
  res.json({ trades });
});

adminRouter.get('/notifications', requireAdmin('notifications'), (_req, res) => {
  const notifications = db
    .prepare(`
      SELECT * FROM notifications
      WHERE recipient_type = 'ADMIN'
      ORDER BY id DESC LIMIT 100
    `)
    .all();
  res.json({ notifications });
});

adminRouter.post('/notifications/read', requireAdmin('notifications'), (_req, res) => {
  db.prepare("UPDATE notifications SET is_read = 1 WHERE recipient_type = 'ADMIN'").run();
  res.json({ ok: true });
});

adminRouter.post('/notifications/broadcast', requireAdmin('notifications'), (req: AuthedRequest, res) => {
  const { title, message, targetUserId } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim() || typeof message !== 'string' || !message.trim()) {
    res.status(400).json({ error: 'Title and message are required.' });
    return;
  }

  const tx = db.transaction(() => {
    if (targetUserId) {
      db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'SYSTEM_BROADCAST', ?, ?)
      `).run(Number(targetUserId), title.trim(), message.trim());
    } else {
      const users = db.prepare('SELECT id FROM users').all() as Array<{ id: number }>;
      const ins = db.prepare(`
        INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
        VALUES ('USER', ?, 'SYSTEM_BROADCAST', ?, ?)
      `);
      for (const u of users) {
        ins.run(u.id, title.trim(), message.trim());
      }
    }
    logAdminAudit(
      req.admin!.id,
      req.admin!.username,
      'SEND_NOTIFICATION',
      'notifications',
      targetUserId || 'ALL_USERS',
      { title: title.trim() },
      req.ip
    );
  });
  tx();
  res.json({ ok: true });
});

adminRouter.get('/audit-logs', requireAdmin('audit'), (_req, res) => {
  const logs = db.prepare('SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT 200').all();
  res.json({ logs });
});

adminRouter.get('/support', requireAdmin('notifications'), (_req, res) => {
  const tickets = db
    .prepare(`
      SELECT t.*, u.username, u.email, u.account_uid
      FROM support_tickets t
      JOIN users u ON t.user_id = u.id
      ORDER BY t.id DESC LIMIT 100
    `)
    .all();
  res.json({ tickets });
});

adminRouter.post('/support/:id/reply', requireAdmin('notifications'), (req: AuthedRequest, res) => {
  const ticketId = Number(req.params.id);
  const { reply, status } = req.body ?? {};
  if (typeof reply !== 'string' || reply.trim().length < 2) {
    res.status(400).json({ error: 'Reply text is required.' });
    return;
  }
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId) as
    | { id: number; user_id: number; subject: string }
    | undefined;
  if (!ticket) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }
  const nextStatus = status === 'CLOSED' ? 'CLOSED' : 'REPLIED';
  db.prepare(`
    UPDATE support_tickets
    SET admin_reply = ?, status = ?, replied_by_admin_id = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(reply.trim(), nextStatus, req.admin!.id, ticketId);

  db.prepare(`
    INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
    VALUES ('USER', ?, 'SUPPORT_REPLY', ?, ?)
  `).run(ticket.user_id, `Support Reply (#${ticketId})`, `${ticket.subject}: ${reply.trim()}`);

  logAdminAudit(
    req.admin!.id,
    req.admin!.username,
    'REPLY_SUPPORT_TICKET',
    'support_tickets',
    ticketId,
    { status: nextStatus },
    req.ip
  );
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 9. SETTINGS, LIMITS & ASSETS CONFIGURATION
// ---------------------------------------------------------------------------

adminRouter.get('/settings', requireAdmin('*'), (_req, res) => {
  const settings = getAllSettings();
  const assets = db.prepare('SELECT * FROM assets ORDER BY id ASC').all();
  res.json({ settings, assets });
});

adminRouter.put('/settings', requireAdmin('*'), (req: AuthedRequest, res) => {
  const updates = req.body?.settings as Record<string, string> | undefined;
  if (!updates || typeof updates !== 'object') {
    res.status(400).json({ error: 'Settings payload is required.' });
    return;
  }

  // Validate deposit & trade limits strictly
  const merged = { ...getAllSettings(), ...updates };
  const minDeposit = Number(merged.min_deposit);
  const maxDeposit = Number(merged.max_deposit);
  const minTrade = Number(merged.min_trade);
  const maxTrade = Number(merged.max_trade);
  const demoStart = Number(merged.demo_starting_balance);

  if (!Number.isFinite(minDeposit) || !Number.isFinite(maxDeposit) || minDeposit < 10 || minDeposit >= maxDeposit) {
    res.status(400).json({ error: 'Minimum deposit must be >= ৳10 and strictly less than Maximum deposit.' });
    return;
  }
  if (!Number.isFinite(minTrade) || !Number.isFinite(maxTrade) || minTrade < 1 || minTrade >= maxTrade) {
    res.status(400).json({ error: 'Minimum trade must be >= ৳1 and strictly less than Maximum trade.' });
    return;
  }
  if (!Number.isFinite(demoStart) || demoStart < 0) {
    res.status(400).json({ error: 'Demo starting balance must be a valid non-negative number.' });
    return;
  }

  // Real-money safety gate: only allow enabling real_money_enabled / real_trading_enabled
  // when all 6 compliance checklist flags are true
  if (updates.real_money_enabled === 'true' || updates.real_trading_enabled === 'true') {
    const requiredGates = [
      'legal_approval_verified',
      'business_accounts_verified',
      'gateway_integrated',
      'kyc_aml_enforced',
      'ledger_audited',
      'security_tested',
    ];
    for (const gate of requiredGates) {
      if (merged[gate] !== 'true') {
        res.status(403).json({
          error:
            'Real-money functions cannot be activated until all 6 legal, verified commercial payment, gateway, KYC/AML, ledger, and security gates are confirmed.',
        });
        return;
      }
    }
  }

  const allowedKeys = new Set([
    'min_deposit',
    'max_deposit',
    'min_trade',
    'max_trade',
    'demo_starting_balance',
    'real_money_enabled',
    'real_trading_enabled',
    'legal_approval_verified',
    'business_accounts_verified',
    'gateway_integrated',
    'kyc_aml_enforced',
    'ledger_audited',
    'security_tested',
    'require_deposit_screenshot',
    'platform_notice',
  ]);

  const tx = db.transaction(() => {
    const stmt = db.prepare(`
      INSERT INTO system_settings (key, value, updated_by_admin_id, updated_at)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_by_admin_id = excluded.updated_by_admin_id,
        updated_at = datetime('now')
    `);
    for (const [k, v] of Object.entries(updates)) {
      if (allowedKeys.has(k)) {
        stmt.run(k, String(v), req.admin!.id);
      }
    }
    logAdminAudit(req.admin!.id, req.admin!.username, 'UPDATE_SETTINGS', 'system_settings', 'global', updates, req.ip);
  });
  tx();

  res.json({ ok: true, settings: getAllSettings() });
});

adminRouter.put('/assets/:id', requireAdmin('*'), (req: AuthedRequest, res) => {
  const assetId = Number(req.params.id);
  const { payoutRate, isActive } = req.body ?? {};
  const parsedPayout = Number(payoutRate);
  if (!Number.isFinite(parsedPayout) || parsedPayout < 0.5 || parsedPayout > 0.98) {
    res.status(400).json({ error: 'Payout rate must be between 0.50 (50%) and 0.98 (98%).' });
    return;
  }
  db.prepare('UPDATE assets SET payout_rate = ?, is_active = ? WHERE id = ?').run(
    parsedPayout,
    isActive ? 1 : 0,
    assetId
  );
  logAdminAudit(
    req.admin!.id,
    req.admin!.username,
    'UPDATE_ASSET',
    'assets',
    assetId,
    { payoutRate: parsedPayout, isActive: Boolean(isActive) },
    req.ip
  );
  res.json({ ok: true });
});
