import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Pool, type PoolClient, types as pgTypes } from 'pg';

// Parse PostgreSQL INT8 (BIGINT / COUNT(*)) and NUMERIC cleanly as JS numbers
pgTypes.setTypeParser(20, (val: string) => Number(val));
pgTypes.setTypeParser(1700, (val: string) => Number(val));

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface DbExecutor {
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<RunResult>;
  insertGetId(sql: string, ...params: unknown[]): Promise<number>;
  exec(sql: string): Promise<void>;
}

const RAW_DATABASE_URL = (process.env.DATABASE_URL || '').trim();
export const isPostgres = RAW_DATABASE_URL.length > 0;
export const dbDialect: 'postgres' | 'sqlite' = isPostgres ? 'postgres' : 'sqlite';

interface PreparedPgConfig {
  connectionString: string;
  ssl: false | { rejectUnauthorized: boolean };
  isPooled: boolean;
}

export function isPooledPostgresUrl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const pgbouncer = (parsed.searchParams.get('pgbouncer') || '').toLowerCase();
    return host.includes('-pooler') || pgbouncer === 'true' || pgbouncer === '1';
  } catch {
    return connectionString.toLowerCase().includes('-pooler');
  }
}

function preparePostgresConfig(connectionString: string): PreparedPgConfig {
  const isPooled = isPooledPostgresUrl(connectionString);
  const envSsl = (process.env.DATABASE_SSL || '').trim().toLowerCase();
  const envRejectUnauth = (process.env.DATABASE_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase();
  const pgSslMode = (process.env.PGSSLMODE || '').trim().toLowerCase();

  const parseBooleanFlag = (val: string): boolean | null => {
    if (val === 'true' || val === '1') return true;
    if (val === 'false' || val === '0') return false;
    return null;
  };

  try {
    const parsed = new URL(connectionString);
    const hostname = parsed.hostname.toLowerCase();
    const urlSslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    const urlSsl = (parsed.searchParams.get('ssl') || '').toLowerCase();

    const forceDisable =
      envSsl === 'false' ||
      envSsl === '0' ||
      envSsl === 'disable' ||
      pgSslMode === 'disable' ||
      urlSslMode === 'disable' ||
      urlSsl === 'false' ||
      urlSsl === '0';

    if (forceDisable) {
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('ssl');
      parsed.searchParams.delete('uselibpqcompat');
      return { connectionString: parsed.toString(), ssl: false, isPooled };
    }

    const forceEnable =
      envSsl === 'true' ||
      envSsl === '1' ||
      envSsl === 'require' ||
      envSsl === 'verify-full' ||
      envSsl === 'no-verify' ||
      pgSslMode === 'require' ||
      pgSslMode === 'verify-ca' ||
      pgSslMode === 'verify-full' ||
      pgSslMode === 'no-verify' ||
      pgSslMode === 'prefer' ||
      urlSslMode === 'require' ||
      urlSslMode === 'verify-ca' ||
      urlSslMode === 'verify-full' ||
      urlSslMode === 'no-verify' ||
      urlSslMode === 'prefer' ||
      urlSsl === 'true' ||
      urlSsl === '1';

    // Dotless internal hostnames (e.g. localhost or private service names) default to non-SSL unless requested.
    // Cloud Postgres hosts (including Neon *.neon.tech) always use SSL with TLS certificate verification.
    const isRemotePublicHost =
      Boolean(hostname) && hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '::1' && hostname.includes('.');

    if (!forceEnable && !isRemotePublicHost) {
      return { connectionString: parsed.toString(), ssl: false, isPooled };
    }

    // Preserve strict TLS certificate verification by default; only disable when explicitly opted out.
    const explicitRejectFlag = parseBooleanFlag(envRejectUnauth);
    const disableCertVerify =
      explicitRejectFlag === false ||
      envSsl === 'no-verify' ||
      pgSslMode === 'no-verify' ||
      urlSslMode === 'no-verify';
    const rejectUnauthorized = !disableCertVerify;

    // Normalize sslmode for pg-connection-string v2+ to prevent deprecation warnings on Neon's ?sslmode=require URLs
    if (
      parsed.searchParams.has('sslmode') ||
      parsed.searchParams.has('uselibpqcompat')
    ) {
      parsed.searchParams.delete('uselibpqcompat');
      parsed.searchParams.set('sslmode', rejectUnauthorized ? 'verify-full' : 'no-verify');
    } else if (urlSsl === 'true' || urlSsl === '1') {
      parsed.searchParams.delete('ssl');
      parsed.searchParams.set('sslmode', rejectUnauthorized ? 'verify-full' : 'no-verify');
    }

    return {
      connectionString: parsed.toString(),
      ssl: { rejectUnauthorized },
      isPooled,
    };
  } catch {
    const disable = envSsl === 'false' || envSsl === '0' || envSsl === 'disable' || pgSslMode === 'disable';
    const rejectUnauthorized = envRejectUnauth !== 'false' && envSsl !== 'no-verify' && pgSslMode !== 'no-verify';
    return {
      connectionString,
      ssl: disable ? false : { rejectUnauthorized },
      isPooled,
    };
  }
}

export function createPgPool(connectionString = RAW_DATABASE_URL): Pool {
  const prepared = preparePostgresConfig(connectionString);
  const pool = new Pool({
    connectionString: prepared.connectionString,
    ssl: prepared.ssl,
    max: Number(process.env.PG_POOL_MAX || 12),
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 15000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  });

  // Skip session-level SET TIME ZONE on Neon/PgBouncer transaction-pooled URLs;
  // Neon runs in UTC by default and TIMESTAMPTZ stores UTC instants consistently.
  if (!prepared.isPooled) {
    pool.on('connect', (client) => {
      client.query("SET TIME ZONE 'UTC'").catch(() => {});
    });
  }

  pool.on('error', (err) => {
    console.error('[TRADERX BD PostgreSQL Pool Error]', err);
  });

  return pool;
}

// Convert `?` positional placeholders outside single-quoted string literals to `$1, $2, ...`
export function toPgParams(sql: string): string {
  let out = '';
  let idx = 1;
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      out += `$${idx++}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function resolveDataDir(): string {
  const preferred = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  try {
    if (!fs.existsSync(preferred)) {
      fs.mkdirSync(preferred, { recursive: true });
    }
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'traderx_bd_data');
    if (!fs.existsSync(fallback)) {
      fs.mkdirSync(fallback, { recursive: true });
    }
    return fallback;
  }
}

let pgPool: Pool | null = null;
let sqliteConn: Database.Database | null = null;
let sqlitePathResolved = '';
let sqliteTxChain: Promise<unknown> = Promise.resolve();

if (isPostgres) {
  pgPool = createPgPool(RAW_DATABASE_URL);
} else {
  const dataDir = resolveDataDir();
  sqlitePathResolved = path.join(dataDir, 'traderx_bd.sqlite');
  sqliteConn = new Database(sqlitePathResolved);
  sqliteConn.pragma('journal_mode = WAL');
  sqliteConn.pragma('foreign_keys = ON');
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      `[TRADERX BD] WARNING: DATABASE_URL is not set in production. Using SQLite at ${sqlitePathResolved}. Configure Neon PostgreSQL DATABASE_URL for permanent storage.`
    );
  }
}

export function getDatabaseRuntimeInfo() {
  if (isPostgres) {
    const prepared = preparePostgresConfig(RAW_DATABASE_URL);
    return {
      engine: 'postgresql' as const,
      sslEnabled: Boolean(prepared.ssl),
      pooled: prepared.isPooled,
    };
  }
  return {
    engine: 'sqlite' as const,
    sqlitePath: sqlitePathResolved,
  };
}

function makePgExecutor(client: Pool | PoolClient): DbExecutor {
  return {
    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const res = await client.query(toPgParams(sql), params);
      return (res.rows[0] as T | undefined) ?? undefined;
    },
    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const res = await client.query(toPgParams(sql), params);
      return res.rows as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<RunResult> {
      const res = await client.query(toPgParams(sql), params);
      const firstRow = res.rows?.[0] as { id?: unknown } | undefined;
      return {
        changes: res.rowCount ?? 0,
        lastInsertRowid: firstRow && firstRow.id !== undefined ? Number(firstRow.id) : 0,
      };
    },
    async insertGetId(sql: string, ...params: unknown[]): Promise<number> {
      const hasReturning = /\bRETURNING\b/i.test(sql);
      const finalSql = hasReturning ? sql : `${sql.trim().replace(/;+$/, '')} RETURNING id`;
      const res = await client.query(toPgParams(finalSql), params);
      return Number((res.rows[0] as { id: number } | undefined)?.id ?? 0);
    },
    async exec(sql: string): Promise<void> {
      await client.query(sql);
    },
  };
}

function makeSqliteExecutor(conn: Database.Database): DbExecutor {
  return {
    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      return conn.prepare(sql).get(...params) as T | undefined;
    },
    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      return conn.prepare(sql).all(...params) as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<RunResult> {
      const res = conn.prepare(sql).run(...params);
      return {
        changes: res.changes,
        lastInsertRowid: Number(res.lastInsertRowid ?? 0),
      };
    },
    async insertGetId(sql: string, ...params: unknown[]): Promise<number> {
      const res = conn.prepare(sql).run(...params);
      return Number(res.lastInsertRowid ?? 0);
    },
    async exec(sql: string): Promise<void> {
      conn.exec(sql);
    },
  };
}

const rootExecutor: DbExecutor = isPostgres
  ? makePgExecutor(pgPool!)
  : makeSqliteExecutor(sqliteConn!);

export const db: DbExecutor & {
  isPostgres: boolean;
  dialect: 'postgres' | 'sqlite';
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  getPgPool(): Pool | null;
  getSqlite(): Database.Database | null;
} = {
  ...rootExecutor,
  isPostgres,
  dialect: dbDialect,
  getPgPool() {
    return pgPool;
  },
  getSqlite() {
    return sqliteConn;
  },
  async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    if (isPostgres) {
      const client = await pgPool!.connect();
      const txExec = makePgExecutor(client);
      try {
        await client.query('BEGIN');
        const result = await fn(txExec);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback error if connection dropped
        }
        throw err;
      } finally {
        client.release();
      }
    }

    const conn = sqliteConn!;
    const runTx = async (): Promise<T> => {
      const txExec = makeSqliteExecutor(conn);
      conn.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(txExec);
        conn.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          if (conn.inTransaction) {
            conn.exec('ROLLBACK');
          }
        } catch {
          // Ignore rollback error
        }
        throw err;
      }
    };

    const next = sqliteTxChain.then(runTx, runTx);
    sqliteTxChain = next.catch(() => {});
    return next;
  },
};

// Portable SQL dialect helpers
export function sqlNow(): string {
  return isPostgres ? 'NOW()' : "datetime('now')";
}

export function sqlUnixNow(): string {
  return isPostgres ? 'EXTRACT(EPOCH FROM NOW())::BIGINT' : 'unixepoch()';
}

export function sqlRound2(expr: string): string {
  return isPostgres ? `ROUND((${expr})::numeric, 2)::double precision` : `ROUND(${expr}, 2)`;
}

export function sqlGreatestZero(expr: string): string {
  return isPostgres ? `GREATEST(0, ${expr})` : `MAX(0, ${expr})`;
}

export function sqlCreatedWithinLastDays(col: string, days: number): string {
  const safeDays = Math.max(1, Math.floor(days));
  return isPostgres
    ? `${col} >= NOW() - INTERVAL '${safeDays} days'`
    : `datetime(${col}) >= datetime('now', '-${safeDays} days')`;
}

export function sqlForUpdate(): string {
  return isPostgres ? ' FOR UPDATE' : '';
}

export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordSync(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// ---------------------------------------------------------------------------
// POSTGRESQL SCHEMA & TRIGGERS (IDEMPOTENT, NON-DESTRUCTIVE)
// ---------------------------------------------------------------------------

export async function initPostgresSchemaOnly(targetPool: Pool = pgPool!): Promise<void> {
  const client = await targetPool.connect();
  try {
    await client.query('BEGIN');
    // Transaction-scoped advisory lock works safely with both Neon Pooled (-pooler / PgBouncer) and Direct URLs
    await client.query('SELECT pg_advisory_xact_lock(94810234)');

    await client.query(`
      CREATE TABLE IF NOT EXISTS admin_roles (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        permissions_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role_id INTEGER NOT NULL REFERENCES admin_roles(id),
        totp_secret TEXT,
        totp_enabled INTEGER NOT NULL DEFAULT 0,
        backup_codes_hash_json TEXT NOT NULL DEFAULT '[]',
        is_active INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TIMESTAMPTZ,
        token_version INTEGER NOT NULL DEFAULT 1,
        last_login_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        account_uid TEXT UNIQUE,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        status_reason TEXT NOT NULL DEFAULT '',
        status_updated_at TIMESTAMPTZ,
        status_updated_by_admin_id INTEGER REFERENCES admin_users(id),
        is_permanently_restricted INTEGER NOT NULL DEFAULT 0,
        account_permissions_json TEXT NOT NULL DEFAULT '{"canTrade":true,"canDeposit":true,"canWithdraw":true}',
        kyc_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
        is_demo_sandbox INTEGER NOT NULL DEFAULT 0,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        deleted_at TIMESTAMPTZ,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login_at TIMESTAMPTZ
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_account_uid ON users(account_uid);

      CREATE TABLE IF NOT EXISTS user_profiles (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        full_name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT 'Bangladesh',
        nid_number TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        avatar_data_url TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS wallets (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        currency TEXT NOT NULL DEFAULT 'BDT',
        balance DOUBLE PRECISION NOT NULL DEFAULT 0,
        locked_balance DOUBLE PRECISION NOT NULL DEFAULT 0,
        is_unlocked INTEGER NOT NULL DEFAULT 0,
        compliance_approved INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS demo_accounts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        currency TEXT NOT NULL DEFAULT 'BDT',
        balance DOUBLE PRECISION NOT NULL DEFAULT 10000,
        total_deposited DOUBLE PRECISION NOT NULL DEFAULT 10000,
        total_pnl DOUBLE PRECISION NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS payment_methods (
        id SERIAL PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        account_label TEXT NOT NULL,
        account_value TEXT NOT NULL,
        channel_type TEXT NOT NULL DEFAULT 'PERSONAL_UNVERIFIED',
        verification_status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
        verified_by_admin_id INTEGER REFERENCES admin_users(id),
        verified_at TIMESTAMPTZ,
        is_active INTEGER NOT NULL DEFAULT 0,
        instructions TEXT NOT NULL DEFAULT '',
        min_deposit DOUBLE PRECISION NOT NULL DEFAULT 200,
        max_deposit DOUBLE PRECISION NOT NULL DEFAULT 50000,
        display_order INTEGER NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS payment_qr_codes (
        id SERIAL PRIMARY KEY,
        payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id) ON DELETE CASCADE,
        label TEXT NOT NULL DEFAULT 'Primary QR',
        image_data_url TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        uploaded_by_admin_id INTEGER REFERENCES admin_users(id),
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS deposit_requests (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
        payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id),
        payment_method_name TEXT NOT NULL,
        amount DOUBLE PRECISION NOT NULL,
        sender_account TEXT NOT NULL DEFAULT '',
        transaction_id TEXT NOT NULL UNIQUE,
        screenshot_data_url TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'INFO_REQUESTED')),
        admin_notes TEXT NOT NULL DEFAULT '',
        rejection_reason TEXT NOT NULL DEFAULT '',
        info_request_note TEXT NOT NULL DEFAULT '',
        reviewed_by_admin_id INTEGER REFERENCES admin_users(id),
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS deposit_transactions (
        id SERIAL PRIMARY KEY,
        deposit_request_id INTEGER NOT NULL UNIQUE REFERENCES deposit_requests(id),
        user_id INTEGER NOT NULL REFERENCES users(id),
        wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
        amount DOUBLE PRECISION NOT NULL,
        balance_before DOUBLE PRECISION NOT NULL,
        balance_after DOUBLE PRECISION NOT NULL,
        payment_method_name TEXT NOT NULL,
        transaction_id TEXT NOT NULL UNIQUE,
        approved_by_admin_id INTEGER NOT NULL REFERENCES admin_users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS withdrawal_requests (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
        payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id),
        payment_method_name TEXT NOT NULL,
        destination_account TEXT NOT NULL,
        amount DOUBLE PRECISION NOT NULL,
        is_reserved INTEGER NOT NULL DEFAULT 0,
        user_note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'PAID', 'REJECTED')),
        admin_notes TEXT NOT NULL DEFAULT '',
        rejection_reason TEXT NOT NULL DEFAULT '',
        payment_reference TEXT NOT NULL DEFAULT '',
        payment_proof_url TEXT,
        paid_by_admin_id INTEGER REFERENCES admin_users(id),
        paid_at TIMESTAMPTZ,
        reviewed_by_admin_id INTEGER REFERENCES admin_users(id),
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS balance_adjustments (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
        adjustment_type TEXT NOT NULL DEFAULT 'ADMIN_ADJUSTMENT',
        previous_balance DOUBLE PRECISION NOT NULL,
        new_balance DOUBLE PRECISION NOT NULL,
        adjustment_amount DOUBLE PRECISION NOT NULL,
        reason TEXT NOT NULL,
        admin_id INTEGER NOT NULL REFERENCES admin_users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS real_wallet_ledger (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        entry_type TEXT NOT NULL CHECK (entry_type IN (
          'ADMIN_CREDIT',
          'ADMIN_DEBIT',
          'VERIFIED_DEPOSIT',
          'WITHDRAWAL_RESERVE',
          'WITHDRAWAL_PAID',
          'WITHDRAWAL_REJECT_RELEASE'
        )),
        amount DOUBLE PRECISION NOT NULL,
        total_before DOUBLE PRECISION NOT NULL,
        total_after DOUBLE PRECISION NOT NULL,
        reserved_before DOUBLE PRECISION NOT NULL,
        reserved_after DOUBLE PRECISION NOT NULL,
        available_before DOUBLE PRECISION NOT NULL,
        available_after DOUBLE PRECISION NOT NULL,
        reference_type TEXT NOT NULL DEFAULT '',
        reference_id TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        admin_id INTEGER REFERENCES admin_users(id),
        admin_username TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_real_wallet_ledger_user ON real_wallet_ledger(user_id, id DESC);

      CREATE TABLE IF NOT EXISTS assets (
        id SERIAL PRIMARY KEY,
        symbol TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        payout_rate DOUBLE PRECISION NOT NULL DEFAULT 0.85,
        base_price DOUBLE PRECISION NOT NULL,
        volatility DOUBLE PRECISION NOT NULL DEFAULT 0.0008,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS market_data (
        id SERIAL PRIMARY KEY,
        asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        timestamp BIGINT NOT NULL,
        open DOUBLE PRECISION NOT NULL,
        high DOUBLE PRECISION NOT NULL,
        low DOUBLE PRECISION NOT NULL,
        close DOUBLE PRECISION NOT NULL,
        volume DOUBLE PRECISION NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_market_data_asset_ts ON market_data(asset_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS demo_trades (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        asset_id INTEGER NOT NULL REFERENCES assets(id),
        asset_symbol TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('UP', 'DOWN')),
        amount DOUBLE PRECISION NOT NULL,
        payout_rate DOUBLE PRECISION NOT NULL,
        potential_payout DOUBLE PRECISION NOT NULL,
        entry_price DOUBLE PRECISION NOT NULL,
        exit_price DOUBLE PRECISION,
        duration_seconds INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'WON', 'LOST', 'REFUNDED')),
        profit_loss DOUBLE PRECISION NOT NULL DEFAULT 0,
        opened_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        settled_at BIGINT
      );

      CREATE TABLE IF NOT EXISTS real_orders (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        asset_id INTEGER NOT NULL REFERENCES assets(id),
        asset_symbol TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('UP', 'DOWN')),
        amount DOUBLE PRECISION NOT NULL,
        payout_rate DOUBLE PRECISION NOT NULL,
        entry_price DOUBLE PRECISION NOT NULL,
        exit_price DOUBLE PRECISION,
        duration_seconds INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'WON', 'LOST', 'REFUNDED')),
        profit_loss DOUBLE PRECISION NOT NULL DEFAULT 0,
        opened_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        settled_at BIGINT
      );

      CREATE INDEX IF NOT EXISTS idx_real_orders_user_status ON real_orders(user_id, status, expires_at);

      CREATE TABLE IF NOT EXISTS trade_idempotency (
        idempotency_key TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
        trade_id INTEGER NOT NULL,
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS trading_history (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
        trade_ref_id INTEGER NOT NULL,
        asset_symbol TEXT NOT NULL,
        direction TEXT NOT NULL,
        amount DOUBLE PRECISION NOT NULL,
        entry_price DOUBLE PRECISION NOT NULL,
        exit_price DOUBLE PRECISION NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('WON', 'LOST', 'REFUNDED')),
        profit_loss DOUBLE PRECISION NOT NULL,
        balance_after DOUBLE PRECISION NOT NULL,
        closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id SERIAL PRIMARY KEY,
        recipient_type TEXT NOT NULL CHECK (recipient_type IN ('USER', 'ADMIN')),
        recipient_id INTEGER NOT NULL DEFAULT 0,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS admin_audit_logs (
        id SERIAL PRIMARY KEY,
        admin_id INTEGER REFERENCES admin_users(id),
        admin_username TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL DEFAULT '',
        details_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_by_admin_id INTEGER REFERENCES admin_users(id),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS support_tickets (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        category TEXT NOT NULL DEFAULT 'GENERAL',
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'REPLIED', 'CLOSED')),
        admin_reply TEXT NOT NULL DEFAULT '',
        replied_by_admin_id INTEGER REFERENCES admin_users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at BIGINT NOT NULL,
        used_at BIGINT,
        invalidated_at BIGINT,
        requested_ip TEXT NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT
      );

      CREATE INDEX IF NOT EXISTS idx_pwd_reset_user ON password_reset_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_pwd_reset_expires ON password_reset_tokens(expires_at);

      CREATE TABLE IF NOT EXISTS auth_rate_limits (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        window_start BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS account_status_audit_logs (
        id SERIAL PRIMARY KEY,
        target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_username TEXT NOT NULL,
        target_account_uid TEXT NOT NULL DEFAULT '',
        previous_status TEXT NOT NULL,
        new_status TEXT NOT NULL,
        action_type TEXT NOT NULL,
        admin_id INTEGER NOT NULL REFERENCES admin_users(id),
        admin_username TEXT NOT NULL,
        reason TEXT NOT NULL,
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_acct_status_audit_user ON account_status_audit_logs(target_user_id, id DESC);

      CREATE TABLE IF NOT EXISTS super_admin_status_gates (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        admin_id INTEGER NOT NULL REFERENCES admin_users(id),
        expected_status TEXT NOT NULL CHECK (expected_status IN ('ACTIVE', 'SUSPENDED', 'DISABLED')),
        expires_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS deleted_email_blocklist (
        id SERIAL PRIMARY KEY,
        normalized_email TEXT NOT NULL UNIQUE,
        deleted_user_id INTEGER NOT NULL REFERENCES users(id),
        account_uid TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT 'USER_SELF_DELETE',
        deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_deleted_email_blocklist_email
        ON deleted_email_blocklist(normalized_email);

      CREATE TABLE IF NOT EXISTS user_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        token_version INTEGER NOT NULL DEFAULT 1,
        expires_at BIGINT NOT NULL,
        revoked_at BIGINT,
        user_agent TEXT NOT NULL DEFAULT '',
        ip_address TEXT NOT NULL DEFAULT '',
        last_used_at BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT,
        created_at BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT
      );

      CREATE INDEX IF NOT EXISTS idx_user_sessions_user
        ON user_sessions(user_id, revoked_at, expires_at);

      CREATE TABLE IF NOT EXISTS admin_sessions (
        id SERIAL PRIMARY KEY,
        admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        token_version INTEGER NOT NULL DEFAULT 1,
        expires_at BIGINT NOT NULL,
        revoked_at BIGINT,
        user_agent TEXT NOT NULL DEFAULT '',
        ip_address TEXT NOT NULL DEFAULT '',
        last_used_at BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT,
        created_at BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT
      );

      CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin
        ON admin_sessions(admin_id, revoked_at, expires_at);
    `);

    // PL/pgSQL Functions & Security/Immutability Triggers
    await client.query(`
      CREATE OR REPLACE FUNCTION fn_real_wallet_ledger_immutable()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'Real wallet ledger entries are immutable and cannot be modified.';
        END IF;
        RAISE EXCEPTION 'Real wallet ledger entries are permanent and cannot be deleted.';
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_real_wallet_ledger_no_update ON real_wallet_ledger;
      CREATE TRIGGER trg_real_wallet_ledger_no_update
      BEFORE UPDATE ON real_wallet_ledger
      FOR EACH ROW EXECUTE FUNCTION fn_real_wallet_ledger_immutable();

      DROP TRIGGER IF EXISTS trg_real_wallet_ledger_no_delete ON real_wallet_ledger;
      CREATE TRIGGER trg_real_wallet_ledger_no_delete
      BEFORE DELETE ON real_wallet_ledger
      FOR EACH ROW EXECUTE FUNCTION fn_real_wallet_ledger_immutable();

      CREATE OR REPLACE FUNCTION fn_balance_adjustments_immutable()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'Balance adjustment logs are immutable and cannot be modified.';
        END IF;
        RAISE EXCEPTION 'Balance adjustment logs are permanent and cannot be deleted.';
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_balance_adjustments_no_update ON balance_adjustments;
      CREATE TRIGGER trg_balance_adjustments_no_update
      BEFORE UPDATE ON balance_adjustments
      FOR EACH ROW EXECUTE FUNCTION fn_balance_adjustments_immutable();

      DROP TRIGGER IF EXISTS trg_balance_adjustments_no_delete ON balance_adjustments;
      CREATE TRIGGER trg_balance_adjustments_no_delete
      BEFORE DELETE ON balance_adjustments
      FOR EACH ROW EXECUTE FUNCTION fn_balance_adjustments_immutable();

      CREATE OR REPLACE FUNCTION fn_account_status_audit_immutable()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'Account status audit logs are immutable and cannot be modified.';
        END IF;
        RAISE EXCEPTION 'Account status audit logs are permanent and cannot be deleted.';
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_account_status_audit_no_update ON account_status_audit_logs;
      CREATE TRIGGER trg_account_status_audit_no_update
      BEFORE UPDATE ON account_status_audit_logs
      FOR EACH ROW EXECUTE FUNCTION fn_account_status_audit_immutable();

      DROP TRIGGER IF EXISTS trg_account_status_audit_no_delete ON account_status_audit_logs;
      CREATE TRIGGER trg_account_status_audit_no_delete
      BEFORE DELETE ON account_status_audit_logs
      FOR EACH ROW EXECUTE FUNCTION fn_account_status_audit_immutable();

      CREATE OR REPLACE FUNCTION fn_users_status_insert_valid()
      RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.status NOT IN ('ACTIVE', 'SUSPENDED', 'DISABLED') THEN
          RAISE EXCEPTION 'Invalid user account status.';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_users_status_insert_valid ON users;
      CREATE TRIGGER trg_users_status_insert_valid
      BEFORE INSERT ON users
      FOR EACH ROW EXECUTE FUNCTION fn_users_status_insert_valid();

      CREATE OR REPLACE FUNCTION fn_users_status_superadmin_only()
      RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.status IS DISTINCT FROM OLD.status OR NEW.is_permanently_restricted IS DISTINCT FROM OLD.is_permanently_restricted THEN
          IF NEW.status NOT IN ('ACTIVE', 'SUSPENDED', 'DISABLED') THEN
            RAISE EXCEPTION 'Invalid user account status value.';
          END IF;
          IF NOT EXISTS (
            SELECT 1
            FROM super_admin_status_gates g
            JOIN admin_users a ON g.admin_id = a.id
            JOIN admin_roles r ON a.role_id = r.id
            WHERE g.user_id = NEW.id
              AND g.expected_status = NEW.status
              AND a.is_active = 1
              AND r.name = 'SUPER_ADMIN'
              AND g.expires_at >= EXTRACT(EPOCH FROM NOW())::BIGINT
          ) THEN
            RAISE EXCEPTION 'Account status and restriction changes require verified Super Admin authorization.';
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_users_status_superadmin_only ON users;
      CREATE TRIGGER trg_users_status_superadmin_only
      BEFORE UPDATE OF status, is_permanently_restricted ON users
      FOR EACH ROW EXECUTE FUNCTION fn_users_status_superadmin_only();

      CREATE OR REPLACE FUNCTION fn_users_permissions_superadmin_only()
      RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.account_permissions_json IS DISTINCT FROM OLD.account_permissions_json THEN
          IF NOT EXISTS (
            SELECT 1
            FROM super_admin_status_gates g
            JOIN admin_users a ON g.admin_id = a.id
            JOIN admin_roles r ON a.role_id = r.id
            WHERE g.user_id = NEW.id
              AND a.is_active = 1
              AND r.name = 'SUPER_ADMIN'
              AND g.expires_at >= EXTRACT(EPOCH FROM NOW())::BIGINT
          ) THEN
            RAISE EXCEPTION 'Account permission changes require verified Super Admin authorization.';
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_users_permissions_superadmin_only ON users;
      CREATE TRIGGER trg_users_permissions_superadmin_only
      BEFORE UPDATE OF account_permissions_json ON users
      FOR EACH ROW EXECUTE FUNCTION fn_users_permissions_superadmin_only();

      CREATE OR REPLACE FUNCTION fn_deleted_email_blocklist_immutable()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'Deleted email blocklist records are permanent and cannot be modified.';
        END IF;
        RAISE EXCEPTION 'Deleted email blocklist records are permanent and cannot be deleted.';
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_deleted_email_blocklist_no_update ON deleted_email_blocklist;
      CREATE TRIGGER trg_deleted_email_blocklist_no_update
      BEFORE UPDATE ON deleted_email_blocklist
      FOR EACH ROW EXECUTE FUNCTION fn_deleted_email_blocklist_immutable();

      DROP TRIGGER IF EXISTS trg_deleted_email_blocklist_no_delete ON deleted_email_blocklist;
      CREATE TRIGGER trg_deleted_email_blocklist_no_delete
      BEFORE DELETE ON deleted_email_blocklist
      FOR EACH ROW EXECUTE FUNCTION fn_deleted_email_blocklist_immutable();

      CREATE OR REPLACE FUNCTION fn_users_no_undelete()
      RETURNS TRIGGER AS $$
      BEGIN
        IF OLD.is_deleted = 1 AND NEW.is_deleted != 1 THEN
          RAISE EXCEPTION 'Permanently deleted accounts cannot be restored.';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_users_no_undelete ON users;
      CREATE TRIGGER trg_users_no_undelete
      BEFORE UPDATE OF is_deleted ON users
      FOR EACH ROW EXECUTE FUNCTION fn_users_no_undelete();

      CREATE OR REPLACE FUNCTION fn_users_block_deleted_email()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF EXISTS (
            SELECT 1 FROM deleted_email_blocklist
            WHERE normalized_email = lower(trim(NEW.email))
          ) THEN
            RAISE EXCEPTION 'This email address has been permanently blocked due to account deletion. Please use a different email address.';
          END IF;
        ELSIF TG_OP = 'UPDATE' THEN
          IF NEW.email IS DISTINCT FROM OLD.email AND EXISTS (
            SELECT 1 FROM deleted_email_blocklist
            WHERE normalized_email = lower(trim(NEW.email))
              AND deleted_user_id != NEW.id
          ) THEN
            RAISE EXCEPTION 'This email address has been permanently blocked due to account deletion. Please use a different email address.';
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_users_block_deleted_email_insert ON users;
      CREATE TRIGGER trg_users_block_deleted_email_insert
      BEFORE INSERT ON users
      FOR EACH ROW EXECUTE FUNCTION fn_users_block_deleted_email();

      DROP TRIGGER IF EXISTS trg_users_block_deleted_email_update ON users;
      CREATE TRIGGER trg_users_block_deleted_email_update
      BEFORE UPDATE OF email ON users
      FOR EACH ROW EXECUTE FUNCTION fn_users_block_deleted_email();
    `);

    // Ensure any existing rows have valid defaults without modifying balances or credentials
    await client.query(`
      UPDATE users SET account_uid = 'TXBD-' || (100000 + id) WHERE account_uid IS NULL OR account_uid = '';
      INSERT INTO user_profiles (user_id, country)
      SELECT id, 'Bangladesh' FROM users ON CONFLICT (user_id) DO NOTHING;
      INSERT INTO demo_accounts (user_id, currency, balance, total_deposited, total_pnl)
      SELECT id, 'BDT', 10000, 10000, 0 FROM users ON CONFLICT (user_id) DO NOTHING;
      INSERT INTO wallets (user_id, currency, balance, locked_balance, is_unlocked, compliance_approved)
      SELECT id, 'BDT', 0, 0, 0, 0 FROM users ON CONFLICT (user_id) DO NOTHING;
      INSERT INTO deleted_email_blocklist (normalized_email, deleted_user_id, account_uid, reason, deleted_at)
      SELECT lower(trim(email)), id, COALESCE(account_uid, ''), 'USER_SELF_DELETE', COALESCE(deleted_at, NOW())
      FROM users
      WHERE is_deleted = 1
      ON CONFLICT (normalized_email) DO NOTHING;
    `);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// SQLITE SCHEMA & TRIGGERS (LOCAL FALLBACK ONLY)
// ---------------------------------------------------------------------------

function hasSqliteColumn(conn: Database.Database, table: string, col: string): boolean {
  const cols = conn.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === col);
}

function initSqliteSchemaAndMigrations(conn: Database.Database) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_uid TEXT UNIQUE,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      kyc_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
      is_demo_sandbox INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'Bangladesh',
      nid_number TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      avatar_data_url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      permissions_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES admin_roles(id),
      totp_secret TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      backup_codes_hash_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wallets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      currency TEXT NOT NULL DEFAULT 'BDT',
      balance REAL NOT NULL DEFAULT 0,
      locked_balance REAL NOT NULL DEFAULT 0,
      is_unlocked INTEGER NOT NULL DEFAULT 0,
      compliance_approved INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS demo_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      currency TEXT NOT NULL DEFAULT 'BDT',
      balance REAL NOT NULL DEFAULT 10000,
      total_deposited REAL NOT NULL DEFAULT 10000,
      total_pnl REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_methods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      account_label TEXT NOT NULL,
      account_value TEXT NOT NULL,
      channel_type TEXT NOT NULL DEFAULT 'PERSONAL_UNVERIFIED',
      verification_status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
      verified_by_admin_id INTEGER REFERENCES admin_users(id),
      verified_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 0,
      instructions TEXT NOT NULL DEFAULT '',
      min_deposit REAL NOT NULL DEFAULT 200,
      max_deposit REAL NOT NULL DEFAULT 50000,
      display_order INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_qr_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'Primary QR',
      image_data_url TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      uploaded_by_admin_id INTEGER REFERENCES admin_users(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS deposit_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
      payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id),
      payment_method_name TEXT NOT NULL,
      amount REAL NOT NULL,
      sender_account TEXT NOT NULL DEFAULT '',
      transaction_id TEXT NOT NULL,
      screenshot_data_url TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'INFO_REQUESTED')),
      admin_notes TEXT NOT NULL DEFAULT '',
      rejection_reason TEXT NOT NULL DEFAULT '',
      info_request_note TEXT NOT NULL DEFAULT '',
      reviewed_by_admin_id INTEGER REFERENCES admin_users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(transaction_id)
    );

    CREATE TABLE IF NOT EXISTS deposit_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      deposit_request_id INTEGER NOT NULL UNIQUE REFERENCES deposit_requests(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
      amount REAL NOT NULL,
      balance_before REAL NOT NULL,
      balance_after REAL NOT NULL,
      payment_method_name TEXT NOT NULL,
      transaction_id TEXT NOT NULL UNIQUE,
      approved_by_admin_id INTEGER NOT NULL REFERENCES admin_users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS withdrawal_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
      payment_method_id INTEGER NOT NULL REFERENCES payment_methods(id),
      payment_method_name TEXT NOT NULL,
      destination_account TEXT NOT NULL,
      amount REAL NOT NULL,
      is_reserved INTEGER NOT NULL DEFAULT 0,
      user_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'PAID', 'REJECTED')),
      admin_notes TEXT NOT NULL DEFAULT '',
      rejection_reason TEXT NOT NULL DEFAULT '',
      payment_reference TEXT NOT NULL DEFAULT '',
      payment_proof_url TEXT,
      paid_by_admin_id INTEGER REFERENCES admin_users(id),
      paid_at TEXT,
      reviewed_by_admin_id INTEGER REFERENCES admin_users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS balance_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
      adjustment_type TEXT NOT NULL DEFAULT 'ADMIN_ADJUSTMENT',
      previous_balance REAL NOT NULL,
      new_balance REAL NOT NULL,
      adjustment_amount REAL NOT NULL,
      reason TEXT NOT NULL,
      admin_id INTEGER NOT NULL REFERENCES admin_users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS real_wallet_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL CHECK (entry_type IN (
        'ADMIN_CREDIT',
        'ADMIN_DEBIT',
        'VERIFIED_DEPOSIT',
        'WITHDRAWAL_RESERVE',
        'WITHDRAWAL_PAID',
        'WITHDRAWAL_REJECT_RELEASE'
      )),
      amount REAL NOT NULL,
      total_before REAL NOT NULL,
      total_after REAL NOT NULL,
      reserved_before REAL NOT NULL,
      reserved_after REAL NOT NULL,
      available_before REAL NOT NULL,
      available_after REAL NOT NULL,
      reference_type TEXT NOT NULL DEFAULT '',
      reference_id TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      admin_id INTEGER REFERENCES admin_users(id),
      admin_username TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_real_wallet_ledger_user ON real_wallet_ledger(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      payout_rate REAL NOT NULL DEFAULT 0.85,
      base_price REAL NOT NULL,
      volatility REAL NOT NULL DEFAULT 0.0008,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS market_data (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      timestamp INTEGER NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_market_data_asset_ts ON market_data(asset_id, timestamp DESC);

    CREATE TABLE IF NOT EXISTS demo_trades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      asset_id INTEGER NOT NULL REFERENCES assets(id),
      asset_symbol TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('UP', 'DOWN')),
      amount REAL NOT NULL,
      payout_rate REAL NOT NULL,
      potential_payout REAL NOT NULL,
      entry_price REAL NOT NULL,
      exit_price REAL,
      duration_seconds INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'WON', 'LOST', 'REFUNDED')),
      profit_loss REAL NOT NULL DEFAULT 0,
      opened_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      settled_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS real_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      asset_id INTEGER NOT NULL REFERENCES assets(id),
      asset_symbol TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('UP', 'DOWN')),
      amount REAL NOT NULL,
      payout_rate REAL NOT NULL,
      entry_price REAL NOT NULL,
      exit_price REAL,
      duration_seconds INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'WON', 'LOST', 'REFUNDED')),
      profit_loss REAL NOT NULL DEFAULT 0,
      opened_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      settled_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_real_orders_user_status ON real_orders(user_id, status, expires_at);

    CREATE TABLE IF NOT EXISTS trade_idempotency (
      idempotency_key TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
      trade_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trading_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wallet_type TEXT NOT NULL CHECK (wallet_type IN ('DEMO', 'REAL')),
      trade_ref_id INTEGER NOT NULL,
      asset_symbol TEXT NOT NULL,
      direction TEXT NOT NULL,
      amount REAL NOT NULL,
      entry_price REAL NOT NULL,
      exit_price REAL NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('WON', 'LOST', 'REFUNDED')),
      profit_loss REAL NOT NULL,
      balance_after REAL NOT NULL,
      closed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_type TEXT NOT NULL CHECK (recipient_type IN ('USER', 'ADMIN')),
      recipient_id INTEGER NOT NULL DEFAULT 0,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER REFERENCES admin_users(id),
      admin_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by_admin_id INTEGER REFERENCES admin_users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL DEFAULT 'GENERAL',
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'REPLIED', 'CLOSED')),
      admin_reply TEXT NOT NULL DEFAULT '',
      replied_by_admin_id INTEGER REFERENCES admin_users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      invalidated_at INTEGER,
      requested_ip TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_pwd_reset_user ON password_reset_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_pwd_reset_expires ON password_reset_tokens(expires_at);

    CREATE TABLE IF NOT EXISTS auth_rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      window_start INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS account_status_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_username TEXT NOT NULL,
      target_account_uid TEXT NOT NULL DEFAULT '',
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      action_type TEXT NOT NULL,
      admin_id INTEGER NOT NULL REFERENCES admin_users(id),
      admin_username TEXT NOT NULL,
      reason TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_acct_status_audit_user ON account_status_audit_logs(target_user_id, id DESC);

    CREATE TABLE IF NOT EXISTS super_admin_status_gates (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      admin_id INTEGER NOT NULL REFERENCES admin_users(id),
      expected_status TEXT NOT NULL CHECK (expected_status IN ('ACTIVE', 'SUSPENDED', 'DISABLED')),
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deleted_email_blocklist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      normalized_email TEXT NOT NULL UNIQUE,
      deleted_user_id INTEGER NOT NULL REFERENCES users(id),
      account_uid TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT 'USER_SELF_DELETE',
      deleted_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_deleted_email_blocklist_email
      ON deleted_email_blocklist(normalized_email);

    CREATE TABLE IF NOT EXISTS user_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      token_version INTEGER NOT NULL DEFAULT 1,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      user_agent TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      last_used_at INTEGER NOT NULL DEFAULT (unixepoch()),
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_user_sessions_user
      ON user_sessions(user_id, revoked_at, expires_at);

    CREATE TABLE IF NOT EXISTS admin_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      token_version INTEGER NOT NULL DEFAULT 1,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      user_agent TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      last_used_at INTEGER NOT NULL DEFAULT (unixepoch()),
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin
      ON admin_sessions(admin_id, revoked_at, expires_at);
  `);

  if (!hasSqliteColumn(conn, 'users', 'account_uid')) conn.exec('ALTER TABLE users ADD COLUMN account_uid TEXT');
  if (!hasSqliteColumn(conn, 'users', 'token_version')) {
    conn.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }
  if (!hasSqliteColumn(conn, 'users', 'status_reason')) {
    conn.exec("ALTER TABLE users ADD COLUMN status_reason TEXT NOT NULL DEFAULT ''");
  }
  if (!hasSqliteColumn(conn, 'users', 'status_updated_at')) {
    conn.exec('ALTER TABLE users ADD COLUMN status_updated_at TEXT');
  }
  if (!hasSqliteColumn(conn, 'users', 'status_updated_by_admin_id')) {
    conn.exec('ALTER TABLE users ADD COLUMN status_updated_by_admin_id INTEGER REFERENCES admin_users(id)');
  }
  if (!hasSqliteColumn(conn, 'users', 'is_permanently_restricted')) {
    conn.exec('ALTER TABLE users ADD COLUMN is_permanently_restricted INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasSqliteColumn(conn, 'users', 'account_permissions_json')) {
    conn.exec(
      'ALTER TABLE users ADD COLUMN account_permissions_json TEXT NOT NULL DEFAULT \'{"canTrade":true,"canDeposit":true,"canWithdraw":true}\''
    );
  }
  if (!hasSqliteColumn(conn, 'users', 'is_deleted')) {
    conn.exec('ALTER TABLE users ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasSqliteColumn(conn, 'users', 'deleted_at')) {
    conn.exec('ALTER TABLE users ADD COLUMN deleted_at TEXT');
  }
  if (!hasSqliteColumn(conn, 'admin_users', 'token_version')) {
    conn.exec('ALTER TABLE admin_users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }

  conn.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_account_uid ON users(account_uid)');
  conn
    .prepare("UPDATE users SET account_uid = 'TXBD-' || (100000 + id) WHERE account_uid IS NULL OR account_uid = ''")
    .run();

  conn.exec('DROP TRIGGER IF EXISTS trg_users_status_superadmin_only');
  conn.exec('DROP TRIGGER IF EXISTS trg_users_permissions_superadmin_only');
  conn
    .prepare("UPDATE users SET status = 'ACTIVE' WHERE LOWER(TRIM(COALESCE(status, ''))) IN ('', 'active') AND status != 'ACTIVE'")
    .run();
  conn.prepare('UPDATE users SET token_version = 1 WHERE token_version IS NULL OR token_version < 1').run();
  conn.prepare('UPDATE admin_users SET token_version = 1 WHERE token_version IS NULL OR token_version < 1').run();
  conn
    .prepare(
      'UPDATE users SET account_permissions_json = \'{"canTrade":true,"canDeposit":true,"canWithdraw":true}\' WHERE account_permissions_json IS NULL OR TRIM(account_permissions_json) = \'\''
    )
    .run();

  conn.prepare("INSERT OR IGNORE INTO user_profiles (user_id, country) SELECT id, 'Bangladesh' FROM users").run();
  conn
    .prepare(
      "INSERT OR IGNORE INTO demo_accounts (user_id, currency, balance, total_deposited, total_pnl) SELECT id, 'BDT', 10000, 10000, 0 FROM users"
    )
    .run();
  conn
    .prepare(
      "INSERT OR IGNORE INTO wallets (user_id, currency, balance, locked_balance, is_unlocked, compliance_approved) SELECT id, 'BDT', 0, 0, 0, 0 FROM users"
    )
    .run();
  conn
    .prepare(
      `INSERT OR IGNORE INTO deleted_email_blocklist (normalized_email, deleted_user_id, account_uid, reason, deleted_at)
       SELECT lower(trim(email)), id, COALESCE(account_uid, ''), 'USER_SELF_DELETE', COALESCE(deleted_at, datetime('now'))
       FROM users
       WHERE is_deleted = 1`
    )
    .run();

  if (!hasSqliteColumn(conn, 'user_profiles', 'avatar_data_url')) {
    conn.exec("ALTER TABLE user_profiles ADD COLUMN avatar_data_url TEXT NOT NULL DEFAULT ''");
  }
  if (!hasSqliteColumn(conn, 'deposit_requests', 'sender_account')) {
    conn.exec("ALTER TABLE deposit_requests ADD COLUMN sender_account TEXT NOT NULL DEFAULT ''");
  }
  if (!hasSqliteColumn(conn, 'balance_adjustments', 'adjustment_type')) {
    conn.exec("ALTER TABLE balance_adjustments ADD COLUMN adjustment_type TEXT NOT NULL DEFAULT 'ADMIN_ADJUSTMENT'");
  }
  if (!hasSqliteColumn(conn, 'withdrawal_requests', 'is_reserved')) {
    conn.exec('ALTER TABLE withdrawal_requests ADD COLUMN is_reserved INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasSqliteColumn(conn, 'withdrawal_requests', 'user_note')) {
    conn.exec("ALTER TABLE withdrawal_requests ADD COLUMN user_note TEXT NOT NULL DEFAULT ''");
  }
  if (!hasSqliteColumn(conn, 'withdrawal_requests', 'payment_reference')) {
    conn.exec("ALTER TABLE withdrawal_requests ADD COLUMN payment_reference TEXT NOT NULL DEFAULT ''");
  }
  if (!hasSqliteColumn(conn, 'withdrawal_requests', 'payment_proof_url')) {
    conn.exec('ALTER TABLE withdrawal_requests ADD COLUMN payment_proof_url TEXT');
  }
  if (!hasSqliteColumn(conn, 'withdrawal_requests', 'paid_by_admin_id')) {
    conn.exec('ALTER TABLE withdrawal_requests ADD COLUMN paid_by_admin_id INTEGER REFERENCES admin_users(id)');
  }
  if (!hasSqliteColumn(conn, 'withdrawal_requests', 'paid_at')) {
    conn.exec('ALTER TABLE withdrawal_requests ADD COLUMN paid_at TEXT');
  }

  conn.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_real_wallet_ledger_no_update
    BEFORE UPDATE ON real_wallet_ledger
    BEGIN
      SELECT RAISE(ABORT, 'Real wallet ledger entries are immutable and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_real_wallet_ledger_no_delete
    BEFORE DELETE ON real_wallet_ledger
    BEGIN
      SELECT RAISE(ABORT, 'Real wallet ledger entries are permanent and cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_balance_adjustments_no_update
    BEFORE UPDATE ON balance_adjustments
    BEGIN
      SELECT RAISE(ABORT, 'Balance adjustment logs are immutable and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_balance_adjustments_no_delete
    BEFORE DELETE ON balance_adjustments
    BEGIN
      SELECT RAISE(ABORT, 'Balance adjustment logs are permanent and cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_account_status_audit_no_update
    BEFORE UPDATE ON account_status_audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'Account status audit logs are immutable and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_account_status_audit_no_delete
    BEFORE DELETE ON account_status_audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'Account status audit logs are permanent and cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_users_status_insert_valid
    BEFORE INSERT ON users
    WHEN NEW.status NOT IN ('ACTIVE', 'SUSPENDED', 'DISABLED')
    BEGIN
      SELECT RAISE(ABORT, 'Invalid user account status.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_users_status_superadmin_only
    BEFORE UPDATE OF status, is_permanently_restricted ON users
    WHEN (NEW.status != OLD.status OR NEW.is_permanently_restricted != OLD.is_permanently_restricted)
    BEGIN
      SELECT CASE
        WHEN NEW.status NOT IN ('ACTIVE', 'SUSPENDED', 'DISABLED') THEN
          RAISE(ABORT, 'Invalid user account status value.')
        WHEN NOT EXISTS (
          SELECT 1
          FROM super_admin_status_gates g
          JOIN admin_users a ON g.admin_id = a.id
          JOIN admin_roles r ON a.role_id = r.id
          WHERE g.user_id = NEW.id
            AND g.expected_status = NEW.status
            AND a.is_active = 1
            AND r.name = 'SUPER_ADMIN'
            AND g.expires_at >= unixepoch()
        ) THEN
          RAISE(ABORT, 'Account status and restriction changes require verified Super Admin authorization.')
      END;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_users_permissions_superadmin_only
    BEFORE UPDATE OF account_permissions_json ON users
    WHEN NEW.account_permissions_json != OLD.account_permissions_json
    BEGIN
      SELECT CASE
        WHEN NOT EXISTS (
          SELECT 1
          FROM super_admin_status_gates g
          JOIN admin_users a ON g.admin_id = a.id
          JOIN admin_roles r ON a.role_id = r.id
          WHERE g.user_id = NEW.id
            AND a.is_active = 1
            AND r.name = 'SUPER_ADMIN'
            AND g.expires_at >= unixepoch()
        ) THEN
          RAISE(ABORT, 'Account permission changes require verified Super Admin authorization.')
      END;
    END;

    CREATE TRIGGER IF NOT EXISTS trg_deleted_email_blocklist_no_update
    BEFORE UPDATE ON deleted_email_blocklist
    BEGIN
      SELECT RAISE(ABORT, 'Deleted email blocklist records are permanent and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_deleted_email_blocklist_no_delete
    BEFORE DELETE ON deleted_email_blocklist
    BEGIN
      SELECT RAISE(ABORT, 'Deleted email blocklist records are permanent and cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_users_no_undelete
    BEFORE UPDATE OF is_deleted ON users
    WHEN OLD.is_deleted = 1 AND NEW.is_deleted != 1
    BEGIN
      SELECT RAISE(ABORT, 'Permanently deleted accounts cannot be restored.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_users_block_deleted_email_insert
    BEFORE INSERT ON users
    WHEN EXISTS (
      SELECT 1 FROM deleted_email_blocklist
      WHERE normalized_email = lower(trim(NEW.email))
    )
    BEGIN
      SELECT RAISE(ABORT, 'This email address has been permanently blocked due to account deletion. Please use a different email address.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_users_block_deleted_email_update
    BEFORE UPDATE OF email ON users
    WHEN EXISTS (
      SELECT 1 FROM deleted_email_blocklist
      WHERE normalized_email = lower(trim(NEW.email))
        AND deleted_user_id != NEW.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'This email address has been permanently blocked due to account deletion. Please use a different email address.');
    END;
  `);
}

export async function initSchemaOnly(): Promise<void> {
  if (isPostgres) {
    await initPostgresSchemaOnly(pgPool!);
  } else {
    initSqliteSchemaAndMigrations(sqliteConn!);
  }
}

export async function initDatabase(): Promise<void> {
  await initSchemaOnly();
  await seedInitialData();
}

export async function seedInitialData(): Promise<void> {
  // 1. Admin Roles
  const roleSql = `
    INSERT INTO admin_roles (name, description, permissions_json)
    VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      description = excluded.description,
      permissions_json = excluded.permissions_json
  `;
  await db.run(
    roleSql,
    'SUPER_ADMIN',
    'Full platform, account security, financial, and compliance authority',
    JSON.stringify(['*'])
  );
  await db.run(
    roleSql,
    'FINANCE_ADMIN',
    'Deposit approvals, payment methods, QR codes, withdrawals, and balance adjustments',
    JSON.stringify(['deposits', 'payments', 'balances', 'withdrawals', 'users:read', 'dashboard'])
  );
  await db.run(
    roleSql,
    'COMPLIANCE_ADMIN',
    'KYC verification, audit logs, and real-money compliance checks (read-only user status)',
    JSON.stringify(['kyc', 'audit', 'users:read', 'dashboard'])
  );
  await db.run(
    roleSql,
    'SUPPORT_ADMIN',
    'Read-only user, trade, and notification support operations',
    JSON.stringify(['users:read', 'trades:read', 'notifications', 'dashboard'])
  );

  // 2. System Settings
  const defaultSettings: Record<string, string> = {
    min_deposit: '200',
    max_deposit: '50000',
    min_withdrawal: '300',
    min_trade: '30',
    max_trade: '3000',
    demo_starting_balance: '10000',
    real_money_enabled: 'false',
    real_trading_enabled: 'false',
    legal_approval_verified: 'false',
    business_accounts_verified: 'false',
    gateway_integrated: 'false',
    kyc_aml_enforced: 'false',
    ledger_audited: 'false',
    security_tested: 'false',
    require_deposit_screenshot: 'false',
    platform_notice:
      'Demo Environment Active — Real-money trading and commercial payment processing remain disabled until legal authorization and verified business payment channels are active.',
  };

  for (const [k, v] of Object.entries(defaultSettings)) {
    await db.run('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING', k, v);
  }

  // Upgrade untouched legacy default min_deposit ('500' with updated_by_admin_id IS NULL) to '200'
  // without ever overwriting values explicitly configured by an administrator.
  await db.run(
    "UPDATE system_settings SET value = '200' WHERE key = 'min_deposit' AND value = '500' AND updated_by_admin_id IS NULL"
  );

  // 3. Payment Methods
  const pmCountRow = await db.get<{ c: number }>('SELECT COUNT(*) as c FROM payment_methods');
  if ((pmCountRow?.c ?? 0) === 0) {
    const insertPmSql = `
      INSERT INTO payment_methods (
        code, name, account_label, account_value, channel_type, verification_status,
        is_active, instructions, min_deposit, max_deposit, display_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (code) DO NOTHING
    `;
    await db.run(
      insertPmSql,
      'BINANCE',
      'Binance',
      'Binance Pay UID',
      '1186663113',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Open Binance Pay -> Send via UID -> Enter the configured UID, transfer the exact BDT equivalent, and submit your Binance Order / TxID for admin verification.',
      200,
      50000,
      1
    );
    await db.run(
      insertPmSql,
      'BKASH',
      'bKash',
      'bKash Number',
      '01721216545',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Send payment through an authorized bKash merchant/commercial channel once verified by Admin. Enter the exact BDT amount (৳200–৳50,000) and your bKash TrxID.',
      200,
      50000,
      2
    );
    await db.run(
      insertPmSql,
      'NAGAD',
      'Nagad',
      'Nagad Number',
      '01721216545',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Send payment through an authorized Nagad commercial channel once verified by Admin. Enter the exact BDT amount (৳200–৳50,000) and your Nagad TxnID.',
      200,
      50000,
      3
    );
    await db.run(
      insertPmSql,
      'ROCKET',
      'Rocket',
      'Rocket Number',
      '01721216545',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Send payment through an authorized Rocket commercial channel once verified by Admin. Enter the exact BDT amount (৳200–৳50,000) and your Rocket Transaction ID.',
      200,
      50000,
      4
    );
  }

  const hasBankMethod = await db.get("SELECT id FROM payment_methods WHERE code = 'BANK'");
  if (!hasBankMethod) {
    await db.run(
      `INSERT INTO payment_methods (
        code, name, account_label, account_value, channel_type, verification_status,
        is_active, instructions, min_deposit, max_deposit, display_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (code) DO NOTHING`,
      'BANK',
      'Bank Transfer',
      'Bank Account Number',
      'Pending Admin Setup',
      'BANK_TRANSFER',
      'PENDING_VERIFICATION',
      0,
      'Provide your Bank Name, Branch, Account Holder Name, and Bank Account Number for manual Real Wallet withdrawal payouts.',
      200,
      50000,
      5
    );
  }

  // 4. Assets & Initial Historical Market Data
  const assetCountRow = await db.get<{ c: number }>('SELECT COUNT(*) as c FROM assets');
  if ((assetCountRow?.c ?? 0) === 0) {
    const assetsSeed = [
      { symbol: 'EUR/USD', name: 'Euro / US Dollar', category: 'Forex', payout: 0.85, base: 1.0842, vol: 0.00035 },
      { symbol: 'GBP/USD', name: 'British Pound / US Dollar', category: 'Forex', payout: 0.84, base: 1.2695, vol: 0.0004 },
      { symbol: 'BTC/USD', name: 'Bitcoin / US Dollar', category: 'Crypto', payout: 0.88, base: 94250.0, vol: 0.0014 },
      { symbol: 'ETH/USD', name: 'Ethereum / US Dollar', category: 'Crypto', payout: 0.86, base: 3420.5, vol: 0.0016 },
      { symbol: 'XAU/USD', name: 'Gold Spot / US Dollar', category: 'Commodities', payout: 0.82, base: 2648.2, vol: 0.00065 },
      { symbol: 'USD/BDT', name: 'US Dollar / BDT Index', category: 'Regional FX', payout: 0.8, base: 119.5, vol: 0.00025 },
    ];

    const nowSec = Math.floor(Date.now() / 1000);
    const candleInterval = 5;
    const currentBucket = Math.floor(nowSec / candleInterval) * candleInterval;

    await db.transaction(async (tx) => {
      for (const a of assetsSeed) {
        const assetId = await tx.insertGetId(
          `INSERT INTO assets (symbol, name, category, payout_rate, base_price, volatility, is_active)
           VALUES (?, ?, ?, ?, ?, ?, 1)`,
          a.symbol,
          a.name,
          a.category,
          a.payout,
          a.base,
          a.vol
        );
        let price = a.base;
        for (let i = 360; i >= 0; i--) {
          const ts = currentBucket - i * candleInterval;
          const open = price;
          const drift = (Math.random() - 0.498) * price * a.vol;
          const close = Number((open + drift).toFixed(price > 100 ? 2 : 5));
          const wickUp = Math.abs(Math.random() * price * a.vol * 0.7);
          const wickDown = Math.abs(Math.random() * price * a.vol * 0.7);
          const high = Number((Math.max(open, close) + wickUp).toFixed(price > 100 ? 2 : 5));
          const low = Number((Math.min(open, close) - wickDown).toFixed(price > 100 ? 2 : 5));
          const volume = Math.round(100 + Math.random() * 900);
          await tx.run(
            `INSERT INTO market_data (asset_id, timestamp, open, high, low, close, volume)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            assetId,
            ts,
            open,
            high,
            low,
            close,
            volume
          );
          price = close;
        }
      }
    });
  }

  // 5. Seed Demo Sandbox Trader (`trader123`) if missing
  const demoUser = await db.get<{ id: number }>('SELECT id FROM users WHERE username = ?', 'trader123');
  if (!demoUser) {
    await db.transaction(async (tx) => {
      const dummyHash = hashPasswordSync(crypto.randomBytes(24).toString('hex'));
      const userId = await tx.insertGetId(
        'INSERT INTO users (username, email, password_hash, status, kyc_status, is_demo_sandbox) VALUES (?, ?, ?, ?, ?, 1)',
        'trader123',
        'trader123@traderxbd.demo',
        dummyHash,
        'ACTIVE',
        'DEMO_SANDBOX'
      );
      await tx.run('UPDATE users SET account_uid = ? WHERE id = ?', `TXBD-${100000 + userId}`, userId);
      await tx.run(
        'INSERT INTO user_profiles (user_id, full_name, phone, country) VALUES (?, ?, ?, ?)',
        userId,
        'Demo Sandbox Trader',
        '01700000000',
        'Bangladesh'
      );
      await tx.run(
        'INSERT INTO demo_accounts (user_id, currency, balance, total_deposited, total_pnl) VALUES (?, ?, ?, ?, ?)',
        userId,
        'BDT',
        10000,
        10000,
        0
      );
      await tx.run(
        'INSERT INTO wallets (user_id, currency, balance, locked_balance, is_unlocked, compliance_approved) VALUES (?, ?, 0, 0, 0, 0)',
        userId,
        'BDT'
      );
      await tx.run(
        'INSERT INTO notifications (recipient_type, recipient_id, category, title, message) VALUES (?, ?, ?, ?, ?)',
        'USER',
        userId,
        'WELCOME',
        'Demo Trading Environment Ready',
        'Your virtual Demo Wallet is funded with ৳10,000. Real-money deposits and trading remain locked until regulatory authorization.'
      );
    });
  }
}

export async function getSetting(key: string, fallback = ''): Promise<string> {
  const row = await db.get<{ value: string }>('SELECT value FROM system_settings WHERE key = ?', key);
  return row ? row.value : fallback;
}

export async function getNumericSetting(key: string, fallback: number): Promise<number> {
  const val = Number(await getSetting(key, String(fallback)));
  return Number.isFinite(val) ? val : fallback;
}

export async function getAllSettings(): Promise<Record<string, string>> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM system_settings');
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}
