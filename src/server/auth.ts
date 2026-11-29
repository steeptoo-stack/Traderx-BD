import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import QRCode from 'qrcode';
import { db, verifyPasswordSync } from './db.ts';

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
  exp: number;
}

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

export function checkAuthRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): { allowed: boolean; retryAfterSec: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const existing = db
    .prepare('SELECT count, window_start FROM auth_rate_limits WHERE key = ?')
    .get(key) as { count: number; window_start: number } | undefined;

  if (!existing || nowSec - existing.window_start >= windowSeconds) {
    db.prepare(
      `INSERT INTO auth_rate_limits (key, count, window_start)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start`
    ).run(key, nowSec);
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSec = Math.max(1, windowSeconds - (nowSec - existing.window_start));
    return { allowed: false, retryAfterSec };
  }

  db.prepare('UPDATE auth_rate_limits SET count = count + 1 WHERE key = ?').run(key);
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
  const user = db
    .prepare(
      `SELECT id, account_uid, username, email, status, status_reason, is_permanently_restricted,
              account_permissions_json, kyc_status, is_demo_sandbox, is_deleted, deleted_at,
              token_version, created_at
       FROM users WHERE id = ?`
    )
    .get(payload.userId) as
    | {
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
      }
    | undefined;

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
}

function loadAndVerifyAdmin(req: AuthedRequest, res: Response): boolean {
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
  const row = db
    .prepare(`
      SELECT a.id, a.username, a.email, a.is_active, r.name as role_name, r.permissions_json
      FROM admin_users a
      JOIN admin_roles r ON a.role_id = r.id
      WHERE a.id = ?
    `)
    .get(payload.adminId) as
    | {
        id: number;
        username: string;
        email: string;
        is_active: number;
        role_name: string;
        permissions_json: string;
      }
    | undefined;

  if (!row || !row.is_active) {
    res.status(403).json({ error: 'Administrator account is disabled or missing.' });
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
    if (!loadAndVerifyAdmin(req, res)) return;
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
  };
}

export function requireSuperAdmin() {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!loadAndVerifyAdmin(req, res)) return;
    const { roleName, permissions } = req.admin!;
    if (roleName !== 'SUPER_ADMIN' || !permissions.includes('*')) {
      res.status(403).json({
        error:
          'Super Admin authority required. Only the verified platform Owner / Super Admin may modify account statuses, restrictions, or permissions.',
      });
      return;
    }
    next();
  };
}

export function verifySuperAdminPassword(adminId: number, candidatePassword: string): boolean {
  if (typeof candidatePassword !== 'string' || !candidatePassword) return false;
  const row = db
    .prepare(`
      SELECT a.password_hash, a.is_active, r.name as role_name
      FROM admin_users a
      JOIN admin_roles r ON a.role_id = r.id
      WHERE a.id = ?
    `)
    .get(adminId) as
    | { password_hash: string; is_active: number; role_name: string }
    | undefined;
  if (!row || !row.is_active || row.role_name !== 'SUPER_ADMIN') return false;

  const envPw = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  if (envPw && envPw.length > 0 && timingSafeEqualStrings(candidatePassword, envPw)) {
    return true;
  }
  return verifyPasswordSync(candidatePassword, row.password_hash);
}

export function logAdminAudit(
  adminId: number | null,
  adminUsername: string,
  action: string,
  targetType: string,
  targetId: string | number,
  details: Record<string, unknown>,
  ipAddress = ''
) {
  db.prepare(`
    INSERT INTO admin_audit_logs (admin_id, admin_username, action, target_type, target_id, details_json, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(adminId, adminUsername, action, targetType, String(targetId), JSON.stringify(details), ipAddress);
}
