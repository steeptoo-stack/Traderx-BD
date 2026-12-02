import 'dotenv/config';
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Pool, PoolClient } from 'pg';
import { createPgPool, initPostgresSchemaOnly, isPooledPostgresUrl } from '../src/server/db';

interface TablePlan {
  name: string;
  pk: string;
  hasSerialId: boolean;
  timestampCols: string[];
}

// Strict foreign-key topological order covering all 30 application tables
const TABLE_PLANS: TablePlan[] = [
  { name: 'admin_roles', pk: 'id', hasSerialId: true, timestampCols: [] },
  {
    name: 'admin_users',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['locked_until', 'last_login_at', 'created_at'],
  },
  {
    name: 'users',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['status_updated_at', 'deleted_at', 'created_at', 'last_login_at'],
  },
  { name: 'user_profiles', pk: 'id', hasSerialId: true, timestampCols: ['updated_at'] },
  { name: 'wallets', pk: 'id', hasSerialId: true, timestampCols: ['updated_at'] },
  { name: 'demo_accounts', pk: 'id', hasSerialId: true, timestampCols: ['updated_at'] },
  {
    name: 'payment_methods',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['verified_at', 'updated_at'],
  },
  { name: 'payment_qr_codes', pk: 'id', hasSerialId: true, timestampCols: ['created_at'] },
  {
    name: 'deposit_requests',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['reviewed_at', 'created_at'],
  },
  { name: 'deposit_transactions', pk: 'id', hasSerialId: true, timestampCols: ['created_at'] },
  {
    name: 'withdrawal_requests',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['paid_at', 'reviewed_at', 'created_at'],
  },
  { name: 'balance_adjustments', pk: 'id', hasSerialId: true, timestampCols: ['created_at'] },
  { name: 'real_wallet_ledger', pk: 'id', hasSerialId: true, timestampCols: ['created_at'] },
  { name: 'assets', pk: 'id', hasSerialId: true, timestampCols: ['created_at'] },
  { name: 'market_data', pk: 'id', hasSerialId: true, timestampCols: [] },
  { name: 'demo_trades', pk: 'id', hasSerialId: true, timestampCols: [] },
  { name: 'real_orders', pk: 'id', hasSerialId: true, timestampCols: [] },
  { name: 'trade_idempotency', pk: 'idempotency_key', hasSerialId: false, timestampCols: [] },
  { name: 'trading_history', pk: 'id', hasSerialId: true, timestampCols: ['closed_at'] },
  { name: 'notifications', pk: 'id', hasSerialId: true, timestampCols: ['created_at'] },
  { name: 'admin_audit_logs', pk: 'id', hasSerialId: true, timestampCols: ['created_at'] },
  { name: 'system_settings', pk: 'key', hasSerialId: false, timestampCols: ['updated_at'] },
  {
    name: 'support_tickets',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['created_at', 'updated_at'],
  },
  { name: 'password_reset_tokens', pk: 'id', hasSerialId: true, timestampCols: [] },
  { name: 'auth_rate_limits', pk: 'key', hasSerialId: false, timestampCols: [] },
  {
    name: 'account_status_audit_logs',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['created_at'],
  },
  { name: 'super_admin_status_gates', pk: 'user_id', hasSerialId: false, timestampCols: [] },
  {
    name: 'deleted_email_blocklist',
    pk: 'id',
    hasSerialId: true,
    timestampCols: ['deleted_at'],
  },
  { name: 'user_sessions', pk: 'id', hasSerialId: true, timestampCols: [] },
  { name: 'admin_sessions', pk: 'id', hasSerialId: true, timestampCols: [] },
];

interface CliOptions {
  verifyOnly: boolean;
  sqlitePath: string;
}

function parseCliArgs(argv: string[]): CliOptions {
  let verifyOnly = false;
  let sqliteArg = '';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--verify-only') {
      verifyOnly = true;
    } else if (arg === '--sqlite' && argv[i + 1]) {
      sqliteArg = argv[++i];
    } else if (arg.startsWith('--sqlite=')) {
      sqliteArg = arg.slice('--sqlite='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log(`
TRADERX BD — Safe SQLite to PostgreSQL Migration Tool (Non-Destructive)

Usage:
  npm run db:migrate [-- --sqlite <path-to-sqlite-file>]
  npm run db:verify  [-- --sqlite <path-to-sqlite-file>]

Environment variables:
  DATABASE_URL   Required PostgreSQL connection string.
                 For Neon PostgreSQL migrations, prefer the Neon DIRECT URL (without "-pooler").
                 For Render production runtime, use the Neon POOLED URL (with "-pooler").
  SQLITE_PATH    Optional path to source SQLite file (default: ./data/traderx_bd.sqlite)
`);
      process.exit(0);
    }
  }

  const defaultDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  const resolvedSqlite = path.resolve(
    sqliteArg || process.env.SQLITE_PATH || path.join(defaultDir, 'traderx_bd.sqlite')
  );

  return { verifyOnly, sqlitePath: resolvedSqlite };
}

function quoteIdent(ident: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(ident)) {
    throw new Error(`Unsafe SQL identifier blocked: ${ident}`);
  }
  return `"${ident}"`;
}

/**
 * Opens the source SQLite database strictly in read-only mode.
 * If the source directory is read-only and SQLite needs a writable -shm file to read -wal,
 * creates an isolated temporary read copy in os.tmpdir() without EVER altering the original file.
 */
function openSqliteReadOnly(sqlitePath: string): {
  conn: Database.Database;
  cleanupTempDir: () => void;
} {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`Source SQLite database not found at: ${sqlitePath}`);
  }

  try {
    const conn = new Database(sqlitePath, { readonly: true, fileMustExist: true });
    conn.prepare('SELECT COUNT(*) as c FROM sqlite_master').get();
    return { conn, cleanupTempDir: () => {} };
  } catch (directErr) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'traderx-sqlite-ro-'));
    const tempDb = path.join(tempDir, path.basename(sqlitePath));
    fs.copyFileSync(sqlitePath, tempDb);
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${sqlitePath}${suffix}`;
      if (fs.existsSync(sidecar)) {
        fs.copyFileSync(sidecar, `${tempDb}${suffix}`);
      }
    }
    try {
      const conn = new Database(tempDb, { readonly: true, fileMustExist: true });
      conn.prepare('SELECT COUNT(*) as c FROM sqlite_master').get();
      return {
        conn,
        cleanupTempDir: () => {
          fs.rmSync(tempDir, { recursive: true, force: true });
        },
      };
    } catch {
      fs.rmSync(tempDir, { recursive: true, force: true });
      throw directErr;
    }
  }
}

function getSqliteTableColumns(conn: Database.Database, table: string): Set<string> {
  const exists = conn
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { name: string } | undefined;
  if (!exists) return new Set();
  const cols = conn.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as Array<{ name: string }>;
  return new Set(cols.map((c) => c.name));
}

async function getPostgresTableColumns(client: PoolClient, table: string): Promise<Set<string>> {
  const res = await client.query<{ column_name: string }>(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`,
    [table]
  );
  return new Set(res.rows.map((r) => r.column_name));
}

function normalizeCellValue(
  col: string,
  val: unknown,
  timestampSet: Set<string>
): unknown {
  if (val === undefined) return null;
  if (timestampSet.has(col)) {
    if (val === null) return null;
    if (typeof val === 'string' && val.trim() === '') return null;
  }
  return val;
}

async function migrateTable(
  sqlite: Database.Database,
  client: PoolClient,
  plan: TablePlan
): Promise<{ sourceCount: number; insertedCount: number; skippedCount: number }> {
  const sqliteCols = getSqliteTableColumns(sqlite, plan.name);
  if (sqliteCols.size === 0) {
    return { sourceCount: 0, insertedCount: 0, skippedCount: 0 };
  }

  const pgCols = await getPostgresTableColumns(client, plan.name);
  const sharedCols = [...sqliteCols].filter((c) => pgCols.has(c));
  if (sharedCols.length === 0) {
    throw new Error(`No shared columns found for table ${plan.name}`);
  }

  const colListSql = sharedCols.map(quoteIdent).join(', ');
  const rows = sqlite
    .prepare(`SELECT ${colListSql} FROM ${quoteIdent(plan.name)} ORDER BY ${quoteIdent(plan.pk)} ASC`)
    .all() as Record<string, unknown>[];

  if (rows.length === 0) {
    return { sourceCount: 0, insertedCount: 0, skippedCount: 0 };
  }

  // Fetch existing PKs so re-runs skip existing rows cleanly (never touching balances or firing BEFORE INSERT triggers on existing rows)
  const existingRes = await client.query<Record<string, unknown>>(
    `SELECT ${quoteIdent(plan.pk)} AS pk FROM ${quoteIdent(plan.name)}`
  );
  const existingPks = new Set(existingRes.rows.map((r) => String(r.pk)));

  const pendingRows = rows.filter((r) => !existingPks.has(String(r[plan.pk])));
  const skippedCount = rows.length - pendingRows.length;

  if (pendingRows.length === 0) {
    return { sourceCount: rows.length, insertedCount: 0, skippedCount };
  }

  const tsSet = new Set(plan.timestampCols);
  const maxParamsPerQuery = 10000;
  const chunkSize = Math.max(1, Math.min(200, Math.floor(maxParamsPerQuery / sharedCols.length)));

  let insertedCount = 0;
  for (let offset = 0; offset < pendingRows.length; offset += chunkSize) {
    const chunk = pendingRows.slice(offset, offset + chunkSize);
    const values: unknown[] = [];
    const tuplesSql: string[] = [];

    let paramIdx = 1;
    for (const row of chunk) {
      const placeholders: string[] = [];
      for (const col of sharedCols) {
        values.push(normalizeCellValue(col, row[col], tsSet));
        placeholders.push(`$${paramIdx++}`);
      }
      tuplesSql.push(`(${placeholders.join(', ')})`);
    }

    const sql = `INSERT INTO ${quoteIdent(plan.name)} (${colListSql}) VALUES ${tuplesSql.join(', ')} ON CONFLICT DO NOTHING`;
    const res = await client.query(sql, values);
    insertedCount += res.rowCount ?? 0;
  }

  return { sourceCount: rows.length, insertedCount, skippedCount };
}

async function resetSerialSequences(client: PoolClient): Promise<void> {
  for (const plan of TABLE_PLANS) {
    if (!plan.hasSerialId) continue;
    const stats = await client.query<{ max_id: number; has_rows: boolean }>(
      `SELECT COALESCE(MAX(id), 0)::BIGINT AS max_id, COUNT(*) > 0 AS has_rows FROM ${quoteIdent(plan.name)}`
    );
    const maxId = Number(stats.rows[0]?.max_id ?? 0);
    const hasRows = Boolean(stats.rows[0]?.has_rows);
    const targetVal = Math.max(1, maxId);
    await client.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), $2, $3)`, [
      plan.name,
      targetVal,
      hasRows,
    ]);
  }
}

interface VerificationReport {
  passed: boolean;
  mismatches: string[];
  tableStats: Array<{ table: string; sqliteCount: number; postgresCount: number }>;
  financialSummary: {
    sqliteRealBalance: number;
    pgRealBalance: number;
    sqliteRealLocked: number;
    pgRealLocked: number;
    sqliteDemoBalance: number;
    pgDemoBalance: number;
    sqliteDepositTotal: number;
    pgDepositTotal: number;
    sqliteWithdrawalTotal: number;
    pgWithdrawalTotal: number;
  };
}

async function verifyMigration(sqlite: Database.Database, pool: Pool): Promise<VerificationReport> {
  const mismatches: string[] = [];
  const tableStats: Array<{ table: string; sqliteCount: number; postgresCount: number }> = [];

  for (const plan of TABLE_PLANS) {
    const sqliteCols = getSqliteTableColumns(sqlite, plan.name);
    const sqliteCount =
      sqliteCols.size === 0
        ? 0
        : Number(
            (
              sqlite
                .prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(plan.name)}`)
                .get() as { c: number }
            ).c
          );

    const pgRes = await pool.query<{ c: number }>(`SELECT COUNT(*) AS c FROM ${quoteIdent(plan.name)}`);
    const postgresCount = Number(pgRes.rows[0]?.c ?? 0);

    tableStats.push({ table: plan.name, sqliteCount, postgresCount });
    if (postgresCount < sqliteCount) {
      mismatches.push(
        `Row count mismatch on ${plan.name}: SQLite=${sqliteCount}, PostgreSQL=${postgresCount}`
      );
    }
  }

  const getSqliteSum = (table: string, col: string): number => {
    const cols = getSqliteTableColumns(sqlite, table);
    if (!cols.has(col)) return 0;
    const row = sqlite
      .prepare(`SELECT COALESCE(SUM(${quoteIdent(col)}), 0) AS total FROM ${quoteIdent(table)}`)
      .get() as { total: number };
    return Number(Number(row.total ?? 0).toFixed(2));
  };

  const getPgSum = async (table: string, col: string): Promise<number> => {
    const res = await pool.query<{ total: number }>(
      `SELECT COALESCE(SUM(${quoteIdent(col)}), 0)::double precision AS total FROM ${quoteIdent(table)}`
    );
    return Number(Number(res.rows[0]?.total ?? 0).toFixed(2));
  };

  const sqliteRealBalance = getSqliteSum('wallets', 'balance');
  const pgRealBalance = await getPgSum('wallets', 'balance');
  const sqliteRealLocked = getSqliteSum('wallets', 'locked_balance');
  const pgRealLocked = await getPgSum('wallets', 'locked_balance');
  const sqliteDemoBalance = getSqliteSum('demo_accounts', 'balance');
  const pgDemoBalance = await getPgSum('demo_accounts', 'balance');
  const sqliteDepositTotal = getSqliteSum('deposit_requests', 'amount');
  const pgDepositTotal = await getPgSum('deposit_requests', 'amount');
  const sqliteWithdrawalTotal = getSqliteSum('withdrawal_requests', 'amount');
  const pgWithdrawalTotal = await getPgSum('withdrawal_requests', 'amount');

  if (Math.abs(sqliteRealBalance - pgRealBalance) > 0.01) {
    mismatches.push(`Real Wallet total balance mismatch: SQLite=${sqliteRealBalance}, PG=${pgRealBalance}`);
  }
  if (Math.abs(sqliteRealLocked - pgRealLocked) > 0.01) {
    mismatches.push(`Real Wallet locked balance mismatch: SQLite=${sqliteRealLocked}, PG=${pgRealLocked}`);
  }
  if (Math.abs(sqliteDemoBalance - pgDemoBalance) > 0.01) {
    mismatches.push(`Demo Wallet total balance mismatch: SQLite=${sqliteDemoBalance}, PG=${pgDemoBalance}`);
  }
  if (Math.abs(sqliteDepositTotal - pgDepositTotal) > 0.01) {
    mismatches.push(`Deposit requests total mismatch: SQLite=${sqliteDepositTotal}, PG=${pgDepositTotal}`);
  }
  if (Math.abs(sqliteWithdrawalTotal - pgWithdrawalTotal) > 0.01) {
    mismatches.push(`Withdrawal requests total mismatch: SQLite=${sqliteWithdrawalTotal}, PG=${pgWithdrawalTotal}`);
  }

  // Verify every single user account ID, email, status, and balances match
  const sqliteUsers = sqlite
    .prepare(
      `SELECT u.id, u.email, u.username, u.status, u.is_deleted,
              COALESCE(w.balance, 0) AS real_balance,
              COALESCE(d.balance, 0) AS demo_balance
       FROM users u
       LEFT JOIN wallets w ON w.user_id = u.id
       LEFT JOIN demo_accounts d ON d.user_id = u.id
       ORDER BY u.id ASC`
    )
    .all() as Array<{
    id: number;
    email: string;
    username: string;
    status: string;
    is_deleted: number;
    real_balance: number;
    demo_balance: number;
  }>;

  const pgUsersRes = await pool.query<{
    id: number;
    email: string;
    username: string;
    status: string;
    is_deleted: number;
    real_balance: number;
    demo_balance: number;
  }>(
    `SELECT u.id, u.email, u.username, u.status, u.is_deleted,
            COALESCE(w.balance, 0) AS real_balance,
            COALESCE(d.balance, 0) AS demo_balance
     FROM users u
     LEFT JOIN wallets w ON w.user_id = u.id
     LEFT JOIN demo_accounts d ON d.user_id = u.id`
  );
  const pgUserById = new Map(pgUsersRes.rows.map((u) => [Number(u.id), u]));

  for (const su of sqliteUsers) {
    const pu = pgUserById.get(Number(su.id));
    if (!pu) {
      mismatches.push(`Missing migrated user id=${su.id} (${su.email})`);
      continue;
    }
    if (pu.email !== su.email || pu.username !== su.username || pu.status !== su.status) {
      mismatches.push(`User metadata mismatch for id=${su.id} (${su.email})`);
    }
    if (Math.abs(Number(pu.real_balance) - Number(su.real_balance)) > 0.01) {
      mismatches.push(`User id=${su.id} Real Wallet mismatch: SQLite=${su.real_balance}, PG=${pu.real_balance}`);
    }
    if (Math.abs(Number(pu.demo_balance) - Number(su.demo_balance)) > 0.01) {
      mismatches.push(`User id=${su.id} Demo Wallet mismatch: SQLite=${su.demo_balance}, PG=${pu.demo_balance}`);
    }
  }

  return {
    passed: mismatches.length === 0,
    mismatches,
    tableStats,
    financialSummary: {
      sqliteRealBalance,
      pgRealBalance,
      sqliteRealLocked,
      pgRealLocked,
      sqliteDemoBalance,
      pgDemoBalance,
      sqliteDepositTotal,
      pgDepositTotal,
      sqliteWithdrawalTotal,
      pgWithdrawalTotal,
    },
  };
}

async function main() {
  const { verifyOnly, sqlitePath } = parseCliArgs(process.argv.slice(2));
  const databaseUrl = (process.env.DATABASE_URL || '').trim();

  if (!databaseUrl) {
    console.error('[TRADERX BD Migration] ERROR: DATABASE_URL environment variable is not set.');
    console.error(
      'Set DATABASE_URL to your Neon PostgreSQL Direct connection URL (without "-pooler") and try again.'
    );
    process.exit(1);
  }

  if (isPooledPostgresUrl(databaseUrl)) {
    console.log(
      '[TRADERX BD Migration] Note: Pooled ("-pooler") DATABASE_URL detected. Neon Direct URL is recommended for large bulk migrations.'
    );
  }

  console.log(`[TRADERX BD Migration] Source SQLite (read-only): ${sqlitePath}`);
  console.log(`[TRADERX BD Migration] Mode: ${verifyOnly ? 'VERIFY ONLY' : 'MIGRATE + VERIFY'}`);

  const { conn: sqlite, cleanupTempDir } = openSqliteReadOnly(sqlitePath);
  const pool = createPgPool(databaseUrl);

  try {
    if (!verifyOnly) {
      console.log('[TRADERX BD Migration] Step 1/4: Creating PostgreSQL tables, indexes, and triggers...');
      await initPostgresSchemaOnly(pool);

      console.log('[TRADERX BD Migration] Step 2/4: Copying all 30 tables in atomic transaction...');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const plan of TABLE_PLANS) {
          const stats = await migrateTable(sqlite, client, plan);
          console.log(
            `  - ${plan.name.padEnd(28)} source=${String(stats.sourceCount).padStart(5)} inserted=${String(
              stats.insertedCount
            ).padStart(5)} skipped=${String(stats.skippedCount).padStart(5)}`
          );
        }

        console.log('[TRADERX BD Migration] Step 3/4: Resetting PostgreSQL SERIAL id sequences...');
        await resetSerialSequences(client);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    console.log('[TRADERX BD Migration] Step 4/4: Running integrity & balance verification...');
    const report = await verifyMigration(sqlite, pool);

    console.log('\n--- Verification Summary ---');
    console.log(
      `Real Wallet Total: SQLite ৳${report.financialSummary.sqliteRealBalance.toFixed(2)} | PostgreSQL ৳${report.financialSummary.pgRealBalance.toFixed(2)}`
    );
    console.log(
      `Real Wallet Locked: SQLite ৳${report.financialSummary.sqliteRealLocked.toFixed(2)} | PostgreSQL ৳${report.financialSummary.pgRealLocked.toFixed(2)}`
    );
    console.log(
      `Demo Wallet Total: SQLite ৳${report.financialSummary.sqliteDemoBalance.toFixed(2)} | PostgreSQL ৳${report.financialSummary.pgDemoBalance.toFixed(2)}`
    );
    console.log(
      `Deposits Total: SQLite ৳${report.financialSummary.sqliteDepositTotal.toFixed(2)} | PostgreSQL ৳${report.financialSummary.pgDepositTotal.toFixed(2)}`
    );
    console.log(
      `Withdrawals Total: SQLite ৳${report.financialSummary.sqliteWithdrawalTotal.toFixed(2)} | PostgreSQL ৳${report.financialSummary.pgWithdrawalTotal.toFixed(2)}`
    );

    if (!report.passed) {
      console.error('\n[TRADERX BD Migration] VERIFICATION FAILED:');
      for (const m of report.mismatches) {
        console.error(`  * ${m}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log('\n[TRADERX BD Migration] SUCCESS: All tables, IDs, and wallet balances verified cleanly.');
    console.log('[TRADERX BD Migration] Your original SQLite database was not modified or deleted.');
  } finally {
    sqlite.close();
    cleanupTempDir();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[TRADERX BD Migration] Fatal error:', err);
  process.exit(1);
});
