import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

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

const DATA_DIR = resolveDataDir();
const DB_PATH = path.join(DATA_DIR, 'traderx_bd.sqlite');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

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

export function initDatabase() {
  db.exec(`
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
      min_deposit REAL NOT NULL DEFAULT 500,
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

  runSchemaMigrations();
  seedInitialData();
}

function hasColumn(table: string, col: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === col);
}

function runSchemaMigrations() {
  if (!hasColumn('users', 'account_uid')) {
    db.exec('ALTER TABLE users ADD COLUMN account_uid TEXT');
  }
  if (!hasColumn('users', 'token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }
  if (!hasColumn('users', 'status_reason')) {
    db.exec("ALTER TABLE users ADD COLUMN status_reason TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn('users', 'status_updated_at')) {
    db.exec('ALTER TABLE users ADD COLUMN status_updated_at TEXT');
  }
  if (!hasColumn('users', 'status_updated_by_admin_id')) {
    db.exec('ALTER TABLE users ADD COLUMN status_updated_by_admin_id INTEGER REFERENCES admin_users(id)');
  }
  if (!hasColumn('users', 'is_permanently_restricted')) {
    db.exec('ALTER TABLE users ADD COLUMN is_permanently_restricted INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('users', 'account_permissions_json')) {
    db.exec(
      'ALTER TABLE users ADD COLUMN account_permissions_json TEXT NOT NULL DEFAULT \'{"canTrade":true,"canDeposit":true,"canWithdraw":true}\''
    );
  }
  if (!hasColumn('users', 'is_deleted')) {
    db.exec('ALTER TABLE users ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('users', 'deleted_at')) {
    db.exec('ALTER TABLE users ADD COLUMN deleted_at TEXT');
  }
  if (!hasColumn('admin_users', 'token_version')) {
    db.exec('ALTER TABLE admin_users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }

  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_account_uid ON users(account_uid)');
  db.prepare(
    "UPDATE users SET account_uid = 'TXBD-' || (100000 + id) WHERE account_uid IS NULL OR account_uid = ''"
  ).run();

  // Safely repair/normalize broken statuses without altering legitimately suspended/disabled accounts
  db.exec('DROP TRIGGER IF EXISTS trg_users_status_superadmin_only');
  db.exec('DROP TRIGGER IF EXISTS trg_users_permissions_superadmin_only');
  db.prepare(
    "UPDATE users SET status = 'ACTIVE' WHERE LOWER(TRIM(COALESCE(status, ''))) IN ('', 'active') AND status != 'ACTIVE'"
  ).run();
  db.prepare('UPDATE users SET token_version = 1 WHERE token_version IS NULL OR token_version < 1').run();
  db.prepare('UPDATE admin_users SET token_version = 1 WHERE token_version IS NULL OR token_version < 1').run();
  db.prepare(
    'UPDATE users SET account_permissions_json = \'{"canTrade":true,"canDeposit":true,"canWithdraw":true}\' WHERE account_permissions_json IS NULL OR TRIM(account_permissions_json) = \'\''
  ).run();

  // Ensure every existing user account has its required profile, demo wallet, and real wallet records
  db.prepare("INSERT OR IGNORE INTO user_profiles (user_id, country) SELECT id, 'Bangladesh' FROM users").run();
  db.prepare(
    "INSERT OR IGNORE INTO demo_accounts (user_id, currency, balance, total_deposited, total_pnl) SELECT id, 'BDT', 10000, 10000, 0 FROM users"
  ).run();
  db.prepare(
    "INSERT OR IGNORE INTO wallets (user_id, currency, balance, locked_balance, is_unlocked, compliance_approved) SELECT id, 'BDT', 0, 0, 0, 0 FROM users"
  ).run();
  db.prepare(
    `INSERT OR IGNORE INTO deleted_email_blocklist (normalized_email, deleted_user_id, account_uid, reason, deleted_at)
     SELECT lower(trim(email)), id, COALESCE(account_uid, ''), 'USER_SELF_DELETE', COALESCE(deleted_at, datetime('now'))
     FROM users
     WHERE is_deleted = 1`
  ).run();

  if (!hasColumn('user_profiles', 'avatar_data_url')) {
    db.exec("ALTER TABLE user_profiles ADD COLUMN avatar_data_url TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn('deposit_requests', 'sender_account')) {
    db.exec("ALTER TABLE deposit_requests ADD COLUMN sender_account TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn('balance_adjustments', 'adjustment_type')) {
    db.exec("ALTER TABLE balance_adjustments ADD COLUMN adjustment_type TEXT NOT NULL DEFAULT 'ADMIN_ADJUSTMENT'");
  }
  if (!hasColumn('withdrawal_requests', 'is_reserved')) {
    db.exec('ALTER TABLE withdrawal_requests ADD COLUMN is_reserved INTEGER NOT NULL DEFAULT 0');
  }

  // Safely upgrade existing withdrawal_requests table if its CHECK constraint lacks 'PAID'
  const wrTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'withdrawal_requests'")
    .get() as { sql?: string } | undefined;
  if (wrTableDef?.sql && !wrTableDef.sql.includes("'PAID'")) {
    db.pragma('foreign_keys = OFF');
    const migrateWr = db.transaction(() => {
      db.exec(`
        CREATE TABLE withdrawal_requests_v2 (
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
        INSERT INTO withdrawal_requests_v2 (
          id, user_id, wallet_type, payment_method_id, payment_method_name,
          destination_account, amount, is_reserved, status, admin_notes,
          rejection_reason, reviewed_by_admin_id, reviewed_at, created_at
        )
        SELECT id, user_id, wallet_type, payment_method_id, payment_method_name,
               destination_account, amount, is_reserved, status, admin_notes,
               rejection_reason, reviewed_by_admin_id, reviewed_at, created_at
        FROM withdrawal_requests;
        DROP TABLE withdrawal_requests;
        ALTER TABLE withdrawal_requests_v2 RENAME TO withdrawal_requests;
      `);
    });
    migrateWr();
    db.pragma('foreign_keys = ON');
  }

  if (!hasColumn('withdrawal_requests', 'user_note')) {
    db.exec("ALTER TABLE withdrawal_requests ADD COLUMN user_note TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn('withdrawal_requests', 'payment_reference')) {
    db.exec("ALTER TABLE withdrawal_requests ADD COLUMN payment_reference TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn('withdrawal_requests', 'payment_proof_url')) {
    db.exec('ALTER TABLE withdrawal_requests ADD COLUMN payment_proof_url TEXT');
  }
  if (!hasColumn('withdrawal_requests', 'paid_by_admin_id')) {
    db.exec('ALTER TABLE withdrawal_requests ADD COLUMN paid_by_admin_id INTEGER REFERENCES admin_users(id)');
  }
  if (!hasColumn('withdrawal_requests', 'paid_at')) {
    db.exec('ALTER TABLE withdrawal_requests ADD COLUMN paid_at TEXT');
  }

  // Immutable Audit Triggers: Account status audit logs and real wallet ledgers cannot be modified or deleted
  db.exec(`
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

function seedInitialData() {
  // 1. Admin Roles (upsert permissions cleanly so RBAC remains consistent across upgrades)
  const upsertRole = db.prepare(`
    INSERT INTO admin_roles (name, description, permissions_json)
    VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      description = excluded.description,
      permissions_json = excluded.permissions_json
  `);
  upsertRole.run(
    'SUPER_ADMIN',
    'Full platform, account security, financial, and compliance authority',
    JSON.stringify(['*'])
  );
  upsertRole.run(
    'FINANCE_ADMIN',
    'Deposit approvals, payment methods, QR codes, withdrawals, and balance adjustments',
    JSON.stringify(['deposits', 'payments', 'balances', 'withdrawals', 'users:read', 'dashboard'])
  );
  upsertRole.run(
    'COMPLIANCE_ADMIN',
    'KYC verification, audit logs, and real-money compliance checks (read-only user status)',
    JSON.stringify(['kyc', 'audit', 'users:read', 'dashboard'])
  );
  upsertRole.run(
    'SUPPORT_ADMIN',
    'Read-only user, trade, and notification support operations',
    JSON.stringify(['users:read', 'trades:read', 'notifications', 'dashboard'])
  );

  // 2. System Settings
  const defaultSettings: Record<string, string> = {
    min_deposit: '500',
    max_deposit: '50000',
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

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }

  // 3. Payment Methods (Initial configuration — unverified & inactive until admin verifies ownership & channel validity)
  const pmCount = (db.prepare('SELECT COUNT(*) as c FROM payment_methods').get() as { c: number }).c;
  if (pmCount === 0) {
    const insertPm = db.prepare(`
      INSERT INTO payment_methods (
        code, name, account_label, account_value, channel_type, verification_status,
        is_active, instructions, min_deposit, max_deposit, display_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertPm.run(
      'BINANCE',
      'Binance',
      'Binance Pay UID',
      '1186663113',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Open Binance Pay -> Send via UID -> Enter the configured UID, transfer the exact BDT equivalent, and submit your Binance Order / TxID for admin verification.',
      500,
      50000,
      1
    );
    insertPm.run(
      'BKASH',
      'bKash',
      'bKash Number',
      '01721216545',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Send payment through an authorized bKash merchant/commercial channel once verified by Admin. Enter the exact BDT amount (৳500–৳50,000) and your bKash TrxID.',
      500,
      50000,
      2
    );
    insertPm.run(
      'NAGAD',
      'Nagad',
      'Nagad Number',
      '01721216545',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Send payment through an authorized Nagad commercial channel once verified by Admin. Enter the exact BDT amount (৳500–৳50,000) and your Nagad TxnID.',
      500,
      50000,
      3
    );
    insertPm.run(
      'ROCKET',
      'Rocket',
      'Rocket Number',
      '01721216545',
      'PERSONAL_UNVERIFIED',
      'PENDING_VERIFICATION',
      0,
      'Send payment through an authorized Rocket commercial channel once verified by Admin. Enter the exact BDT amount (৳500–৳50,000) and your Rocket Transaction ID.',
      500,
      50000,
      4
    );
  }

  // Ensure Bank Transfer channel exists for manual withdrawal payouts without altering existing payment methods
  const hasBankMethod = db.prepare("SELECT id FROM payment_methods WHERE code = 'BANK'").get();
  if (!hasBankMethod) {
    db.prepare(`
      INSERT INTO payment_methods (
        code, name, account_label, account_value, channel_type, verification_status,
        is_active, instructions, min_deposit, max_deposit, display_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'BANK',
      'Bank Transfer',
      'Bank Account Number',
      'Pending Admin Setup',
      'BANK_TRANSFER',
      'PENDING_VERIFICATION',
      0,
      'Provide your Bank Name, Branch, Account Holder Name, and Bank Account Number for manual Real Wallet withdrawal payouts.',
      500,
      50000,
      5
    );
  }

  // 4. Assets & Initial Historical Market Data
  const assetCount = (db.prepare('SELECT COUNT(*) as c FROM assets').get() as { c: number }).c;
  if (assetCount === 0) {
    const insertAsset = db.prepare(`
      INSERT INTO assets (symbol, name, category, payout_rate, base_price, volatility, is_active)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    const assetsSeed = [
      { symbol: 'EUR/USD', name: 'Euro / US Dollar', category: 'Forex', payout: 0.85, base: 1.0842, vol: 0.00035 },
      { symbol: 'GBP/USD', name: 'British Pound / US Dollar', category: 'Forex', payout: 0.84, base: 1.2695, vol: 0.0004 },
      { symbol: 'BTC/USD', name: 'Bitcoin / US Dollar', category: 'Crypto', payout: 0.88, base: 94250.0, vol: 0.0014 },
      { symbol: 'ETH/USD', name: 'Ethereum / US Dollar', category: 'Crypto', payout: 0.86, base: 3420.5, vol: 0.0016 },
      { symbol: 'XAU/USD', name: 'Gold Spot / US Dollar', category: 'Commodities', payout: 0.82, base: 2648.2, vol: 0.00065 },
      { symbol: 'USD/BDT', name: 'US Dollar / BDT Index', category: 'Regional FX', payout: 0.8, base: 119.5, vol: 0.00025 },
    ];

    const nowSec = Math.floor(Date.now() / 1000);
    const candleInterval = 5; // 5-second base candles
    const currentBucket = Math.floor(nowSec / candleInterval) * candleInterval;
    const insertCandle = db.prepare(`
      INSERT INTO market_data (asset_id, timestamp, open, high, low, close, volume)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const seedCandlesTx = db.transaction(() => {
      for (const a of assetsSeed) {
        const res = insertAsset.run(a.symbol, a.name, a.category, a.payout, a.base, a.vol);
        const assetId = Number(res.lastInsertRowid);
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
          insertCandle.run(assetId, ts, open, high, low, close, volume);
          price = close;
        }
      }
    });
    seedCandlesTx();
  }

  // 5. Seed Demo Sandbox Trader (`trader123`) so manual balance management & demo trading work cleanly out of the box
  const demoUser = db.prepare('SELECT id FROM users WHERE username = ?').get('trader123') as { id: number } | undefined;
  if (!demoUser) {
    const tx = db.transaction(() => {
      const dummyHash = hashPasswordSync(crypto.randomBytes(24).toString('hex'));
      const res = db
        .prepare(
          'INSERT INTO users (username, email, password_hash, status, kyc_status, is_demo_sandbox) VALUES (?, ?, ?, ?, ?, 1)'
        )
        .run('trader123', 'trader123@traderxbd.demo', dummyHash, 'ACTIVE', 'DEMO_SANDBOX');
      const userId = Number(res.lastInsertRowid);
      db.prepare('UPDATE users SET account_uid = ? WHERE id = ?').run(`TXBD-${100000 + userId}`, userId);
      db.prepare(
        'INSERT INTO user_profiles (user_id, full_name, phone, country) VALUES (?, ?, ?, ?)'
      ).run(userId, 'Demo Sandbox Trader', '01700000000', 'Bangladesh');
      db.prepare(
        'INSERT INTO demo_accounts (user_id, currency, balance, total_deposited, total_pnl) VALUES (?, ?, ?, ?, ?)'
      ).run(userId, 'BDT', 10000, 10000, 0);
      db.prepare(
        'INSERT INTO wallets (user_id, currency, balance, locked_balance, is_unlocked, compliance_approved) VALUES (?, ?, 0, 0, 0, 0)'
      ).run(userId, 'BDT');
      db.prepare(
        'INSERT INTO notifications (recipient_type, recipient_id, category, title, message) VALUES (?, ?, ?, ?, ?)'
      ).run(
        'USER',
        userId,
        'WELCOME',
        'Demo Trading Environment Ready',
        'Your virtual Demo Wallet is funded with ৳10,000. Real-money deposits and trading remain locked until regulatory authorization.'
      );
    });
    tx();
  }
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : fallback;
}

export function getNumericSetting(key: string, fallback: number): number {
  const val = Number(getSetting(key, String(fallback)));
  return Number.isFinite(val) ? val : fallback;
}

export function getAllSettings(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM system_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}
