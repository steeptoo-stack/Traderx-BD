import crypto from 'crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import QRCode from 'qrcode';
import { type DbExecutor, db, sqlUnixNow, verifyPasswordSync } from './db.ts';

// Ephemeral fallback only when SESSION_SECRET env var is unset
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : EPHEMERAL_SECRET;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
  };
}

export interface UserTokenPayload {
  kind: 'user';
  userId: number;
  username: string;
  tv?: number;
  exp: number;
}

export interface AdminTokenPayload {
  kind: 'admin';
  adminId: number;
  username: string;
  roleName: string;
  tv?: number;
  exp: number;
}

export const USER_SESSION_COOKIE = 'traderx_user_sid';
export const ADMIN_SESSION_COOKIE = 'traderx_admin_sid';
export const USER_ACCESS_TTL_MS = 60 * 60 * 1000;
export const ADMIN_ACCESS_TTL_MS = 30 * 60 * 1000;
export const USER_SESSION_TTL_SEC = 30 * 24 * 60 * 60;
export const ADMIN_SESSION_TTL_SEC = 7 * 24 * 60 * 60;

export function signToken(payload: UserTokenPayload | AdminTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): UserTokenPayload | AdminTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// RFC 6238 Base32 & TOTP Implementation
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(bytes = 20): string {
  const buf = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secret: string, timeStepOffset = 0): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(normalized), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

export async function generateTotpQrDataUrl(username: string, secret: string): Promise<string> {
  const issuer = encodeURIComponent('TRADERX BD Admin');
  const account = encodeURIComponent(username);
  const uri = `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
  return QRCode.toDataURL(uri, { width: 220, margin: 1 });
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header || typeof header !== 'string') return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (xfProto === 'https') return true;
  const origin = String(req.headers.origin || '').trim().toLowerCase();
  if (origin.startsWith('https://')) return true;
  return false;
}

function buildCookieString(
  req: Request,
  name: string,
  value: string,
  maxAgeSec: number
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${maxAgeSec}`, 'HttpOnly'];
  const customDomain = (process.env.COOKIE_DOMAIN || '').trim();
  if (customDomain) {
    parts.push(`Domain=${customDomain}`);
  }
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function setSessionCookie(
  res: Response,
  req: Request,
  name: string,
  rawToken: string,
  maxAgeSec: number
) {
  res.append('Set-Cookie', buildCookieString(req, name, rawToken, maxAgeSec));
}

export function clearSessionCookie(res: Response, req: Request, name: string) {
  res.append('Set-Cookie', buildCookieString(req, name, '', 0));
}

const CSRF_VERCEL_ORIGIN_RE = /^https:\/\/traderx-bd(?:-[a-z0-9-]+)?\.vercel\.app$/i;

export function verifyCookieMutationOrigin(req: Request): boolean {
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.trim().length > 0) {
    return true;
  }
  const rawOrigin =
    typeof req.headers.origin === 'string' && req.headers.origin.trim()
      ? req.headers.origin.trim().replace(/\/+$/, '')
      : typeof req.headers.referer === 'string' && req.headers.referer.trim()
      ? (() => {
          try {
            return new URL(req.headers.referer).origin;
          } catch {
            return '';
          }
        })()
      : '';
  if (!rawOrigin) return false;
  if (
    rawOrigin === 'https://traderx-bd.vercel.app' ||
    CSRF_VERCEL_ORIGIN_RE.test(rawOrigin)
  ) {
    return true;
  }
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || String(req.headers.host || '').trim();
  if (host) {
    if (rawOrigin === `https://${host}` || rawOrigin === `http://${host}`) {
      return true;
    }
  }
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (configured.includes(rawOrigin)) return true;
  if (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawOrigin)) {
    return true;
  }
  return false;
}

export async function createUserSession(
  userId: number,
  tokenVersion: number,
  req: Request,
  executor: DbExecutor = db
): Promise<string> {
  const rawToken = crypto.randomBytes(48).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + USER_SESSION_TTL_SEC;
  const ua = String(req.headers['user-agent'] || '').slice(0, 250);
  const ip = String(req.ip || '').slice(0, 64);

  await executor.run(
    `INSERT INTO user_sessions (user_id, token_hash, token_version, expires_at, user_agent, ip_address, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    userId,
    tokenHash,
    tokenVersion,
    expiresAt,
    ua,
    ip,
    nowSec,
    nowSec
  );

  return rawToken;
}

export async function revokeUserSessionByToken(rawToken: string | undefined, executor: DbExecutor = db) {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await executor.run(
    `UPDATE user_sessions SET revoked_at = ${sqlUnixNow()} WHERE token_hash = ? AND revoked_at IS NULL`,
    tokenHash
  );
}

export async function revokeAllUserSessions(userId: number, executor: DbExecutor = db) {
  await executor.run(
    `UPDATE user_sessions SET revoked_at = ${sqlUnixNow()} WHERE user_id = ? AND revoked_at IS NULL`,
    userId
  );
}

export async function validateAndRefreshUserSession(rawToken: string): Promise<
  | {
      ok: true;
      token: string;
      userId: number;
      username: string;
      email: string;
      accountUid: string;
      role: 'USER';
      isDemoSandbox: number;
    }
  | { ok: false; status: number; error: string }
> {
  const tokenHash = hashSessionToken(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db.get<{
    session_id: number;
    session_tv: number;
    expires_at: number;
    revoked_at: number | null;
    id: number;
    account_uid: string;
    username: string;
    email: string;
    status: string;
    status_reason: string;
    is_permanently_restricted: number;
    is_deleted: number;
    is_demo_sandbox: number;
    token_version: number;
  }>(
    `SELECT s.id as session_id, s.token_version as session_tv, s.expires_at, s.revoked_at,
            u.id, u.account_uid, u.username, u.email, u.status, u.status_reason,
            u.is_permanently_restricted, u.is_deleted, u.is_demo_sandbox, u.token_version
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    tokenHash
  );

  if (!row || row.revoked_at !== null || Number(row.expires_at) <= nowSec) {
    return { ok: false, status: 401, error: 'Session expired or signed out. Please sign in again.' };
  }
  if (row.is_deleted === 1) {
    return {
      ok: false,
      status: 403,
      error: 'This account has been permanently deleted and can no longer be accessed.',
    };
  }
  const normalizedStatus = String(row.status || '').trim().toUpperCase();
  if (row.is_permanently_restricted === 1 || normalizedStatus !== 'ACTIVE') {
    return {
      ok: false,
      status: 403,
      error: formatAccountBlockedMessage({
        status: normalizedStatus || 'UNAVAILABLE',
        status_reason: row.status_reason,
        is_permanently_restricted: row.is_permanently_restricted,
      }),
    };
  }
  if (row.session_tv !== row.token_version) {
    return { ok: false, status: 401, error: 'Session has been revoked. Please sign in again.' };
  }

  const nextExpires = nowSec + USER_SESSION_TTL_SEC;
  await db.run(
    'UPDATE user_sessions SET last_used_at = ?, expires_at = ? WHERE id = ?',
    nowSec,
    nextExpires,
    row.session_id
  );

  const token = signToken({
    kind: 'user',
    userId: row.id,
    username: row.username,
    tv: row.token_version,
    exp: Date.now() + USER_ACCESS_TTL_MS,
  });

  return {
    ok: true,
    token,
    userId: row.id,
    username: row.username,
    email: row.email,
    accountUid: row.account_uid || `TXBD-${100000 + row.id}`,
    role: 'USER',
    isDemoSandbox: row.is_demo_sandbox,
  };
}

export async function createAdminSession(
  adminId: number,
  tokenVersion: number,
  req: Request,
  executor: DbExecutor = db
): Promise<string> {
  const rawToken = crypto.randomBytes(48).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + ADMIN_SESSION_TTL_SEC;
  const ua = String(req.headers['user-agent'] || '').slice(0, 250);
  const ip = String(req.ip || '').slice(0, 64);

  await executor.run(
    `INSERT INTO admin_sessions (admin_id, token_hash, token_version, expires_at, user_agent, ip_address, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    adminId,
    tokenHash,
    tokenVersion,
    expiresAt,
    ua,
    ip,
    nowSec,
    nowSec
  );

  return rawToken;
}

export async function revokeAdminSessionByToken(rawToken: string | undefined, executor: DbExecutor = db) {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await executor.run(
    `UPDATE admin_sessions SET revoked_at = ${sqlUnixNow()} WHERE token_hash = ? AND revoked_at IS NULL`,
    tokenHash
  );
}

export async function revokeAllAdminSessions(adminId: number, executor: DbExecutor = db) {
  await executor.run(
    `UPDATE admin_sessions SET revoked_at = ${sqlUnixNow()} WHERE admin_id = ? AND revoked_at IS NULL`,
    adminId
  );
}

export async function validateAndRefreshAdminSession(rawToken: string): Promise<
  | {
      ok: true;
      token: string;
      admin: {
        id: number;
        username: string;
        email: string;
        roleName: string;
        totpEnabled: boolean;
        permissions: string[];
      };
    }
  | { ok: false; status: number; error: string }
> {
  const tokenHash = hashSessionToken(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db.get<{
    session_id: number;
    session_tv: number;
    expires_at: number;
    revoked_at: number | null;
    id: number;
    username: string;
    email: string;
    is_active: number;
    totp_enabled: number;
    token_version: number;
    role_name: string;
    permissions_json: string;
  }>(
    `SELECT s.id as session_id, s.token_version as session_tv, s.expires_at, s.revoked_at,
            a.id, a.username, a.email, a.is_active, a.totp_enabled, a.token_version,
            r.name as role_name, r.permissions_json
     FROM admin_sessions s
     JOIN admin_users a ON a.id = s.admin_id
     JOIN admin_roles r ON a.role_id = r.id
     WHERE s.token_hash = ?`,
    tokenHash
  );

  if (!row || row.revoked_at !== null || Number(row.expires_at) <= nowSec) {
    return { ok: false, status: 401, error: 'Administrator session expired or signed out.' };
  }
  if (!row.is_active) {
    return { ok: false, status: 403, error: 'Administrator account is disabled.' };
  }
  if (row.session_tv !== row.token_version) {
    return { ok: false, status: 401, error: 'Administrator session has been revoked.' };
  }

  let permissions: string[] = [];
  try {
    permissions = JSON.parse(row.permissions_json);
  } catch {
    permissions = [];
  }

  const nextExpires = nowSec + ADMIN_SESSION_TTL_SEC;
  await db.run(
    'UPDATE admin_sessions SET last_used_at = ?, expires_at = ? WHERE id = ?',
    nowSec,
    nextExpires,
    row.session_id
  );

  const token = signToken({
    kind: 'admin',
    adminId: row.id,
    username: row.username,
    roleName: row.role_name,
    tv: row.token_version,
    exp: Date.now() + ADMIN_ACCESS_TTL_MS,
  });

  return {
    ok: true,
    token,
    admin: {
      id: row.id,
      username: row.username,
      email: row.email,
      roleName: row.role_name,
      totpEnabled: Boolean(row.totp_enabled),
      permissions,
    },
  };
}

export async function checkAuthRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const existing = await db.get<{ count: number; window_start: number }>(
    'SELECT count, window_start FROM auth_rate_limits WHERE key = ?',
    key
  );

  if (!existing || nowSec - Number(existing.window_start) >= windowSeconds) {
    await db.run(
      `INSERT INTO auth_rate_limits (key, count, window_start)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start`,
      key,
      nowSec
    );
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSec = Math.max(1, windowSeconds - (nowSec - Number(existing.window_start)));
    return { allowed: false, retryAfterSec };
  }

  await db.run('UPDATE auth_rate_limits SET count = count + 1 WHERE key = ?', key);
  return { allowed: true, retryAfterSec: 0 };
}

export interface AccountPermissions {
  canTrade: boolean;
  canDeposit: boolean;
  canWithdraw: boolean;
}

export function parseAccountPermissions(raw: unknown): AccountPermissions {
  const defaults: AccountPermissions = { canTrade: true, canDeposit: true, canWithdraw: true };
  if (typeof raw !== 'string' || !raw.trim()) return defaults;
  try {
    const parsed = JSON.parse(raw) as Partial<AccountPermissions>;
    return {
      canTrade: parsed.canTrade !== false,
      canDeposit: parsed.canDeposit !== false,
      canWithdraw: parsed.canWithdraw !== false,
    };
  } catch {
    return defaults;
  }
}

export interface AuthedRequest extends Request {
  user?: {
    id: number;
    account_uid: string;
    username: string;
    email: string;
    status: string;
    status_reason: string;
    is_permanently_restricted: number;
    account_permissions_json: string;
    permissions: AccountPermissions;
    kyc_status: string;
    is_demo_sandbox: number;
    is_deleted: number;
    deleted_at: string | null;
    token_version: number;
    created_at: string;
  };
  admin?: {
    id: number;
    username: string;
    email: string;
    roleName: string;
    permissions: string[];
  };
}

export function formatAccountBlockedMessage(user: {
  status: string;
  status_reason?: string | null;
  is_permanently_restricted?: number | null;
}): string {
  const reason = (user.status_reason || '').trim();
  const suffix = reason ? ` Reason: ${reason}` : '';
  if (user.is_permanently_restricted === 1) {
    return `This account has been permanently restricted by the Super Admin.${suffix}`;
  }
  if (user.status === 'SUSPENDED') {
    return `This account has been suspended by the Super Admin.${suffix}`;
  }
  if (user.status === 'DISABLED') {
    return `This account has been disabled by the Super Admin.${suffix}`;
  }
  return `This account is currently unavailable (${user.status}).${suffix}`;
}

export function requireUser(req: AuthedRequest, res: Response, next: NextFunction) {
  (async () => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifyToken(token);
    if (!payload || payload.kind !== 'user') {
      res.status(401).json({ error: 'Invalid or expired user session.' });
      return;
    }
    const user = await db.get<{
      id: number;
      account_uid: string;
      username: string;
      email: string;
      status: string;
      status_reason: string;
      is_permanently_restricted: number;
      account_permissions_json: string;
      kyc_status: string;
      is_demo_sandbox: number;
      is_deleted: number;
      deleted_at: string | null;
      token_version: number;
      created_at: string;
    }>(
      `SELECT id, account_uid, username, email, status, status_reason, is_permanently_restricted,
              account_permissions_json, kyc_status, is_demo_sandbox, is_deleted, deleted_at,
              token_version, created_at
       FROM users WHERE id = ?`,
      payload.userId
    );

    if (!user) {
      res.status(401).json({ error: 'Session is no longer valid. Please sign in again.' });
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

    const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 1;
    if (tokenVersion !== user.token_version) {
      res.status(401).json({ error: 'Session has been revoked. Please sign in again.' });
      return;
    }
    req.user = {
      ...user,
      status: normalizedStatus,
      permissions: parseAccountPermissions(user.account_permissions_json),
    };
    next();
  })().catch(next);
}

async function loadAndVerifyAdmin(req: AuthedRequest, res: Response): Promise<boolean> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return false;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload || payload.kind !== 'admin') {
    res.status(401).json({ error: 'Invalid or expired administrator session.' });
    return false;
  }
  const row = await db.get<{
    id: number;
    username: string;
    email: string;
    is_active: number;
    token_version: number;
    role_name: string;
    permissions_json: string;
  }>(
    `SELECT a.id, a.username, a.email, a.is_active, a.token_version, r.name as role_name, r.permissions_json
     FROM admin_users a
     JOIN admin_roles r ON a.role_id = r.id
     WHERE a.id = ?`,
    payload.adminId
  );

  if (!row || !row.is_active) {
    res.status(403).json({ error: 'Administrator account is disabled or missing.' });
    return false;
  }

  const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 1;
  if (tokenVersion !== (row.token_version || 1)) {
    res.status(401).json({ error: 'Administrator session has been revoked. Please sign in again.' });
    return false;
  }

  let permissions: string[] = [];
  try {
    permissions = JSON.parse(row.permissions_json);
  } catch {
    permissions = [];
  }

  req.admin = {
    id: row.id,
    username: row.username,
    email: row.email,
    roleName: row.role_name,
    permissions,
  };
  return true;
}

export function requireAdmin(requiredPermission?: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    (async () => {
      if (!(await loadAndVerifyAdmin(req, res))) return;
      const { permissions, roleName } = req.admin!;
      if (
        requiredPermission &&
        !permissions.includes('*') &&
        !permissions.includes(requiredPermission)
      ) {
        res.status(403).json({
          error: `Insufficient role permissions (${roleName}). Required: ${requiredPermission}.`,
        });
        return;
      }
      next();
    })().catch(next);
  };
}

export function requireSuperAdmin() {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    (async () => {
      if (!(await loadAndVerifyAdmin(req, res))) return;
      const { roleName, permissions } = req.admin!;
      if (roleName !== 'SUPER_ADMIN' || !permissions.includes('*')) {
        res.status(403).json({
          error:
            'Super Admin authority required. Only the verified platform Owner / Super Admin may modify account statuses, restrictions, or permissions.',
        });
        return;
      }
      next();
    })().catch(next);
  };
}

export async function verifySuperAdminPassword(adminId: number, candidatePassword: string): Promise<boolean> {
  if (typeof candidatePassword !== 'string' || !candidatePassword) return false;
  const row = await db.get<{ password_hash: string; is_active: number; role_name: string }>(
    `SELECT a.password_hash, a.is_active, r.name as role_name
     FROM admin_users a
     JOIN admin_roles r ON a.role_id = r.id
     WHERE a.id = ?`,
    adminId
  );
  if (!row || !row.is_active || row.role_name !== 'SUPER_ADMIN') return false;

  const envPw = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  if (envPw && envPw.length > 0 && timingSafeEqualStrings(candidatePassword, envPw)) {
    return true;
  }
  return verifyPasswordSync(candidatePassword, row.password_hash);
}

export async function logAdminAudit(
  adminId: number | null,
  adminUsername: string,
  action: string,
  targetType: string,
  targetId: string | number,
  details: Record<string, unknown>,
  ipAddress = '',
  executor: DbExecutor = db
) {
  await executor.run(
    `INSERT INTO admin_audit_logs (admin_id, admin_username, action, target_type, target_id, details_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    adminId,
    adminUsername,
    action,
    targetType,
    String(targetId),
    JSON.stringify(details),
    ipAddress
  );
}
