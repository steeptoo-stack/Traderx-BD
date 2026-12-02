import type { WebSocket, WebSocketServer } from 'ws';
import type { OHLCVCandle } from '../timeframes.ts';
import { db, sqlForUpdate, sqlNow, sqlRound2 } from './db.ts';

interface AssetRow {
  id: number;
  symbol: string;
  name: string;
  category: string;
  payout_rate: number;
  base_price: number;
  volatility: number;
}

interface CandleRow {
  id: number;
  asset_id: number;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface OpenTradeRow {
  id: number;
  user_id: number;
  asset_id: number;
  asset_symbol: string;
  direction: 'UP' | 'DOWN';
  amount: number;
  payout_rate: number;
  potential_payout: number;
  entry_price: number;
  duration_seconds: number;
  opened_at: number;
  expires_at: number;
}

const CANDLE_SECONDS = 5;
const ASSET_CACHE_TTL_MS = 30_000;
const DB_FLUSH_INTERVAL_MS = 15_000;
const MAINTENANCE_INTERVAL_MS = 10 * 60 * 1000;
const IDLE_PAUSE_MS = 90_000;
const MAX_LIVE_BUFFER_BUCKETS = 72;

export class MarketEngine {
  private wss: WebSocketServer | null = null;
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;

  private latestPrices: Map<number, number> = new Map();
  private liveCandles: Map<number, Map<number, OHLCVCandle>> = new Map();
  private dirtyCandles: Map<number, Map<number, OHLCVCandle>> = new Map();

  private cachedAssets: AssetRow[] = [];
  private assetsLoadedAt = 0;

  private earliestOpenExpiry: number | null = null;
  private lastActivityAt = Date.now();
  private lastDbFlushAt = Date.now();
  private lastMaintenanceAt = 0;
  private flushPromise: Promise<void> | null = null;

  markActivity() {
    this.lastActivityAt = Date.now();
  }

  invalidateAssetCache() {
    this.assetsLoadedAt = 0;
  }

  notifyTradeOpened(expiresAt: number) {
    this.markActivity();
    if (this.earliestOpenExpiry === null || expiresAt < this.earliestOpenExpiry) {
      this.earliestOpenExpiry = expiresAt;
    }
  }

  attachWebSocketServer(wss: WebSocketServer) {
    this.wss = wss;
    wss.on('connection', (ws: WebSocket) => {
      this.markActivity();
      void this.getLivePricesSnapshot()
        .then((snapshot) => {
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'market:snapshot', prices: snapshot }));
          }
        })
        .catch(() => {});
    });
  }

  private async getActiveAssets(): Promise<AssetRow[]> {
    const now = Date.now();
    if (this.cachedAssets.length > 0 && now - this.assetsLoadedAt < ASSET_CACHE_TTL_MS) {
      return this.cachedAssets;
    }
    const assets = await db.all<AssetRow>('SELECT * FROM assets WHERE is_active = 1 ORDER BY id ASC');
    this.cachedAssets = assets;
    this.assetsLoadedAt = now;
    return assets;
  }

  async getLivePricesSnapshot(): Promise<Record<string, number>> {
    this.markActivity();
    const assets = await this.getActiveAssets();
    const out: Record<string, number> = {};
    for (const a of assets) {
      const price = await this.getCurrentPrice(a.id);
      if (price !== null) out[a.symbol] = price;
    }
    return out;
  }

  async getCurrentPrice(assetId: number): Promise<number | null> {
    this.markActivity();
    const cached = this.latestPrices.get(assetId);
    if (cached !== undefined) return cached;
    const latest = await db.get<{ close: number; timestamp: number; open: number; high: number; low: number; volume: number }>(
      'SELECT timestamp, open, high, low, close, volume FROM market_data WHERE asset_id = ? ORDER BY timestamp DESC LIMIT 1',
      assetId
    );
    if (latest) {
      const closePrice = Number(latest.close);
      this.latestPrices.set(assetId, closePrice);
      this.setLiveCandle(assetId, {
        timestamp: Number(latest.timestamp),
        open: Number(latest.open),
        high: Number(latest.high),
        low: Number(latest.low),
        close: closePrice,
        volume: Number(latest.volume),
      });
      return closePrice;
    }
    return null;
  }

  mergeCandlesWithBuffer(assetId: number, dbRows: OHLCVCandle[]): OHLCVCandle[] {
    this.markActivity();
    const buffered = this.liveCandles.get(assetId);
    if (!buffered || buffered.size === 0) {
      return dbRows;
    }

    const byTs = new Map<number, OHLCVCandle>();
    for (const row of dbRows) {
      const ts = Number(row.timestamp);
      byTs.set(ts, {
        timestamp: ts,
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        volume: Number(row.volume),
      });
    }

    for (const [ts, c] of buffered.entries()) {
      const existing = byTs.get(ts);
      if (existing) {
        byTs.set(ts, {
          timestamp: ts,
          open: existing.open,
          high: Math.max(existing.high, c.high),
          low: Math.min(existing.low, c.low),
          close: c.close,
          volume: Math.max(existing.volume, c.volume),
        });
      } else {
        byTs.set(ts, { ...c });
      }
    }

    return [...byTs.values()].sort((a, b) => a.timestamp - b.timestamp);
  }

  private setLiveCandle(assetId: number, candle: OHLCVCandle) {
    let map = this.liveCandles.get(assetId);
    if (!map) {
      map = new Map();
      this.liveCandles.set(assetId, map);
    }
    map.set(candle.timestamp, { ...candle });
    if (map.size > MAX_LIVE_BUFFER_BUCKETS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
  }

  private markDirtyCandle(assetId: number, candle: OHLCVCandle) {
    let map = this.dirtyCandles.get(assetId);
    if (!map) {
      map = new Map();
      this.dirtyCandles.set(assetId, map);
    }
    map.set(candle.timestamp, { ...candle });
  }

  private async refreshEarliestOpenExpiry() {
    const nextRow = await db.get<{ min_exp: number | null }>(
      `SELECT MIN(expires_at) AS min_exp FROM (
         SELECT expires_at FROM demo_trades WHERE status = 'OPEN'
         UNION ALL
         SELECT expires_at FROM real_orders WHERE status = 'OPEN'
       ) AS open_trades`
    );
    this.earliestOpenExpiry =
      nextRow?.min_exp !== null && nextRow?.min_exp !== undefined ? Number(nextRow.min_exp) : null;
  }

  async start() {
    if (this.timer) return;
    this.lastActivityAt = Date.now();
    this.lastDbFlushAt = Date.now();
    try {
      const assets = await this.getActiveAssets();
      for (const a of assets) {
        await this.getCurrentPrice(a.id);
      }
      await this.refreshEarliestOpenExpiry();
    } catch (err) {
      console.error('MarketEngine startup price prime error:', err);
    }

    this.timer = setInterval(() => {
      if (this.isTicking) return;
      this.isTicking = true;
      void this.tick()
        .catch((err) => {
          console.error('MarketEngine tick error:', err);
        })
        .finally(() => {
          this.isTicking = false;
        });
    }, 1000);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async stopAndFlush(): Promise<void> {
    this.stop();
    await this.flushPendingCandles();
  }

  private broadcast(payload: unknown) {
    if (!this.wss) return;
    const raw = JSON.stringify(payload);
    for (const client of this.wss.clients) {
      if (client.readyState === 1) {
        client.send(raw);
      }
    }
  }

  private isIdle(nowMs: number): boolean {
    const hasWsClients = Boolean(this.wss && this.wss.clients.size > 0);
    if (hasWsClients || this.earliestOpenExpiry !== null) {
      return false;
    }
    return nowMs - this.lastActivityAt > IDLE_PAUSE_MS;
  }

  private async tick() {
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    // When no clients are active and no open trades exist, flush once and let Neon compute auto-suspend cleanly.
    if (this.isIdle(nowMs)) {
      if (this.dirtyCandles.size > 0) {
        await this.flushPendingCandles();
      }
      return;
    }

    if (this.wss && this.wss.clients.size > 0) {
      this.lastActivityAt = nowMs;
    }

    const bucketTs = Math.floor(nowSec / CANDLE_SECONDS) * CANDLE_SECONDS;
    const assets = await this.getActiveAssets();

    const tickUpdates: Array<{
      assetId: number;
      symbol: string;
      price: number;
      candle: OHLCVCandle;
    }> = [];

    for (const a of assets) {
      const prevPrice = this.latestPrices.get(a.id) ?? (await this.getCurrentPrice(a.id)) ?? a.base_price;
      const decimals = prevPrice > 100 ? 2 : 5;
      const shock = (Math.random() - 0.5) * 2 * a.volatility * 0.45;
      const nextPrice = Number(Math.max(0.0001, prevPrice * (1 + shock)).toFixed(decimals));
      this.latestPrices.set(a.id, nextPrice);

      const assetLiveMap = this.liveCandles.get(a.id);
      const existingCandle = assetLiveMap?.get(bucketTs);

      let candleOut: OHLCVCandle;
      if (existingCandle) {
        candleOut = {
          timestamp: bucketTs,
          open: Number(existingCandle.open),
          high: Math.max(Number(existingCandle.high), nextPrice),
          low: Math.min(Number(existingCandle.low), nextPrice),
          close: nextPrice,
          volume: Number(existingCandle.volume) + Math.round(5 + Math.random() * 25),
        };
      } else {
        const open = prevPrice;
        candleOut = {
          timestamp: bucketTs,
          open,
          high: Math.max(open, nextPrice),
          low: Math.min(open, nextPrice),
          close: nextPrice,
          volume: Math.round(15 + Math.random() * 40),
        };
      }

      this.setLiveCandle(a.id, candleOut);
      this.markDirtyCandle(a.id, candleOut);

      tickUpdates.push({
        assetId: a.id,
        symbol: a.symbol,
        price: nextPrice,
        candle: candleOut,
      });
    }

    this.broadcast({ type: 'market:tick', serverTime: nowSec, updates: tickUpdates });

    const dueForSettlement =
      this.earliestOpenExpiry !== null && nowSec >= this.earliestOpenExpiry;
    const dueForDbSync = nowMs - this.lastDbFlushAt >= DB_FLUSH_INTERVAL_MS;

    if (dueForSettlement) {
      await this.settleDueTrades(nowSec);
    }

    if (dueForDbSync) {
      this.lastDbFlushAt = nowMs;
      await this.flushPendingCandles();
      if (!dueForSettlement) {
        await this.settleDueTrades(nowSec);
      }
      if (nowMs - this.lastMaintenanceAt >= MAINTENANCE_INTERVAL_MS) {
        this.lastMaintenanceAt = nowMs;
        await this.runPeriodicMaintenance(nowSec);
      }
    }
  }

  async flushPendingCandles(): Promise<void> {
    if (this.flushPromise) {
      return this.flushPromise;
    }
    if (this.dirtyCandles.size === 0) {
      return;
    }

    const snapshot = new Map<number, Map<number, OHLCVCandle>>();
    for (const [assetId, bucketMap] of this.dirtyCandles.entries()) {
      if (bucketMap.size > 0) {
        snapshot.set(assetId, new Map(bucketMap));
      }
    }
    this.dirtyCandles.clear();

    if (snapshot.size === 0) return;

    this.flushPromise = (async () => {
      try {
        await db.transaction(async (tx) => {
          for (const [assetId, bucketMap] of snapshot.entries()) {
            const timestamps = [...bucketMap.keys()].sort((a, b) => a - b);
            if (timestamps.length === 0) continue;

            const placeholders = timestamps.map(() => '?').join(', ');
            const existingRows = await tx.all<CandleRow>(
              `SELECT id, asset_id, timestamp, open, high, low, close, volume
               FROM market_data
               WHERE asset_id = ? AND timestamp IN (${placeholders})`,
              assetId,
              ...timestamps
            );
            const existingByTs = new Map(existingRows.map((r) => [Number(r.timestamp), r]));

            const toInsert: OHLCVCandle[] = [];
            for (const ts of timestamps) {
              const buffered = bucketMap.get(ts)!;
              const existing = existingByTs.get(ts);
              if (existing) {
                const newHigh = Math.max(Number(existing.high), buffered.high);
                const newLow = Math.min(Number(existing.low), buffered.low);
                const newVol = Math.max(Number(existing.volume), buffered.volume);
                await tx.run(
                  'UPDATE market_data SET high = ?, low = ?, close = ?, volume = ? WHERE id = ?',
                  newHigh,
                  newLow,
                  buffered.close,
                  newVol,
                  existing.id
                );
              } else {
                toInsert.push(buffered);
              }
            }

            if (toInsert.length > 0) {
              const tuplesSql = toInsert.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
              const params: unknown[] = [];
              for (const c of toInsert) {
                params.push(assetId, c.timestamp, c.open, c.high, c.low, c.close, c.volume);
              }
              await tx.run(
                `INSERT INTO market_data (asset_id, timestamp, open, high, low, close, volume)
                 VALUES ${tuplesSql}`,
                ...params
              );
            }
          }
        });
      } catch (err) {
        // Re-queue snapshot if DB write failed (e.g. transient Neon cold-start) so newer ticks merge cleanly
        for (const [assetId, bucketMap] of snapshot.entries()) {
          let targetMap = this.dirtyCandles.get(assetId);
          if (!targetMap) {
            targetMap = new Map();
            this.dirtyCandles.set(assetId, targetMap);
          }
          for (const [ts, c] of bucketMap.entries()) {
            if (!targetMap.has(ts)) {
              targetMap.set(ts, c);
            }
          }
        }
        console.error('[TRADERX BD] MarketEngine candle flush error (will retry):', err);
      } finally {
        this.flushPromise = null;
      }
    })();

    return this.flushPromise;
  }

  private async runPeriodicMaintenance(nowSec: number): Promise<void> {
    try {
      const assets = await this.getActiveAssets();
      await db.transaction(async (tx) => {
        for (const a of assets) {
          // Keep up to 4000 5-second candles per asset (~5.5 hours of high-res OHLC history)
          await tx.run(
            `DELETE FROM market_data
             WHERE asset_id = ? AND id NOT IN (
               SELECT id FROM market_data WHERE asset_id = ? ORDER BY timestamp DESC LIMIT 4000
             )`,
            a.id,
            a.id
          );
        }
        // Clean up expired trade idempotency keys in background instead of inside POST /trades/open
        await tx.run('DELETE FROM trade_idempotency WHERE created_at < ?', nowSec - 3600);
      });
    } catch (err) {
      console.error('[TRADERX BD] MarketEngine periodic maintenance error:', err);
    }
  }

  async settleDueTrades(nowSec = Math.floor(Date.now() / 1000)) {
    const expiredDemo = await db.all<OpenTradeRow>(
      "SELECT * FROM demo_trades WHERE status = 'OPEN' AND expires_at <= ?",
      nowSec
    );

    const expiredReal = await db.all<OpenTradeRow>(
      `SELECT *, ${sqlRound2('amount * (1 + payout_rate)')} as potential_payout
       FROM real_orders WHERE status = 'OPEN' AND expires_at <= ?`,
      nowSec
    );

    if (expiredDemo.length === 0 && expiredReal.length === 0) {
      await this.refreshEarliestOpenExpiry();
      return;
    }

    const settledEvents: Array<{
      tradeId: number;
      userId: number;
      walletType: 'DEMO' | 'REAL';
      assetSymbol: string;
      outcome: string;
      profitLoss: number;
      exitPrice: number;
      newBalance: number;
    }> = [];

    await db.transaction(async (tx) => {
      for (const trade of expiredDemo) {
        const exitPrice = (await this.getCurrentPrice(trade.asset_id)) ?? trade.entry_price;
        let outcome: 'WON' | 'LOST' | 'REFUNDED' = 'LOST';
        let creditAmount = 0;
        let profitLoss = -Number(trade.amount);

        if (exitPrice === Number(trade.entry_price)) {
          outcome = 'REFUNDED';
          creditAmount = Number(trade.amount);
          profitLoss = 0;
        } else if (
          (trade.direction === 'UP' && exitPrice > Number(trade.entry_price)) ||
          (trade.direction === 'DOWN' && exitPrice < Number(trade.entry_price))
        ) {
          outcome = 'WON';
          creditAmount = Number((Number(trade.amount) * (1 + Number(trade.payout_rate))).toFixed(2));
          profitLoss = Number((Number(trade.amount) * Number(trade.payout_rate)).toFixed(2));
        }

        const upd = await tx.run(
          `UPDATE demo_trades
           SET exit_price = ?, status = ?, profit_loss = ?, settled_at = ?
           WHERE id = ? AND status = 'OPEN'`,
          exitPrice,
          outcome,
          profitLoss,
          nowSec,
          trade.id
        );
        if (upd.changes !== 1) continue;

        if (creditAmount > 0) {
          await tx.run(
            `UPDATE demo_accounts
             SET balance = ${sqlRound2('balance + ?')},
                 total_pnl = ${sqlRound2('total_pnl + ?')},
                 updated_at = ${sqlNow()}
             WHERE user_id = ?`,
            creditAmount,
            profitLoss,
            trade.user_id
          );
        } else {
          await tx.run(
            `UPDATE demo_accounts
             SET total_pnl = ${sqlRound2('total_pnl + ?')},
                 updated_at = ${sqlNow()}
             WHERE user_id = ?`,
            profitLoss,
            trade.user_id
          );
        }

        const acct = await tx.get<{ balance: number }>(
          'SELECT balance FROM demo_accounts WHERE user_id = ?',
          trade.user_id
        );
        const newBal = Number((acct?.balance ?? 0).toFixed(2));

        await tx.run(
          `INSERT INTO trading_history (
             user_id, wallet_type, trade_ref_id, asset_symbol, direction,
             amount, entry_price, exit_price, outcome, profit_loss, balance_after
           ) VALUES (?, 'DEMO', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          trade.user_id,
          trade.id,
          trade.asset_symbol,
          trade.direction,
          trade.amount,
          trade.entry_price,
          exitPrice,
          outcome,
          profitLoss,
          newBal
        );

        const title =
          outcome === 'WON'
            ? `Trade Won (${trade.asset_symbol})`
            : outcome === 'REFUNDED'
            ? `Trade Refunded (${trade.asset_symbol})`
            : `Trade Closed (${trade.asset_symbol})`;
        const msg =
          outcome === 'WON'
            ? `${trade.direction} position settled in-the-money. Net profit: +৳${profitLoss.toLocaleString('en-BD')}.`
            : outcome === 'REFUNDED'
            ? `${trade.direction} position settled at entry price. Stake ৳${Number(trade.amount).toLocaleString('en-BD')} refunded.`
            : `${trade.direction} position closed out-of-the-money at ${exitPrice}.`;

        await tx.run(
          `INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
           VALUES ('USER', ?, 'TRADE_CLOSED', ?, ?)`,
          trade.user_id,
          title,
          msg
        );

        settledEvents.push({
          tradeId: trade.id,
          userId: trade.user_id,
          walletType: 'DEMO',
          assetSymbol: trade.asset_symbol,
          outcome,
          profitLoss,
          exitPrice,
          newBalance: newBal,
        });
      }

      for (const trade of expiredReal) {
        const exitPrice = (await this.getCurrentPrice(trade.asset_id)) ?? trade.entry_price;
        let outcome: 'WON' | 'LOST' | 'REFUNDED' = 'LOST';
        let creditAmount = 0;
        let profitLoss = -Number(trade.amount);

        if (exitPrice === Number(trade.entry_price)) {
          outcome = 'REFUNDED';
          creditAmount = Number(trade.amount);
          profitLoss = 0;
        } else if (
          (trade.direction === 'UP' && exitPrice > Number(trade.entry_price)) ||
          (trade.direction === 'DOWN' && exitPrice < Number(trade.entry_price))
        ) {
          outcome = 'WON';
          creditAmount = Number((Number(trade.amount) * (1 + Number(trade.payout_rate))).toFixed(2));
          profitLoss = Number((Number(trade.amount) * Number(trade.payout_rate)).toFixed(2));
        }

        const upd = await tx.run(
          `UPDATE real_orders
           SET exit_price = ?, status = ?, profit_loss = ?, settled_at = ?
           WHERE id = ? AND status = 'OPEN'`,
          exitPrice,
          outcome,
          profitLoss,
          nowSec,
          trade.id
        );
        if (upd.changes !== 1) continue;

        if (creditAmount > 0) {
          await tx.run(
            `UPDATE wallets
             SET balance = ${sqlRound2('balance + ?')},
                 updated_at = ${sqlNow()}
             WHERE user_id = ?`,
            creditAmount,
            trade.user_id
          );
        }

        const wallet = await tx.get<{ balance: number; locked_balance: number }>(
          `SELECT balance, locked_balance FROM wallets WHERE user_id = ?${sqlForUpdate()}`,
          trade.user_id
        );
        const balanceAfter = Number((wallet?.balance ?? 0).toFixed(2));

        await tx.run(
          `INSERT INTO trading_history (
             user_id, wallet_type, trade_ref_id, asset_symbol, direction,
             amount, entry_price, exit_price, outcome, profit_loss, balance_after
           ) VALUES (?, 'REAL', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          trade.user_id,
          trade.id,
          trade.asset_symbol,
          trade.direction,
          trade.amount,
          trade.entry_price,
          exitPrice,
          outcome,
          profitLoss,
          balanceAfter
        );

        const title =
          outcome === 'WON'
            ? `[Real] Trade Won (${trade.asset_symbol})`
            : outcome === 'REFUNDED'
            ? `[Real] Trade Refunded (${trade.asset_symbol})`
            : `[Real] Trade Closed (${trade.asset_symbol})`;
        const msg =
          outcome === 'WON'
            ? `Real Wallet ${trade.direction} position settled in-the-money. Net profit: +৳${profitLoss.toLocaleString('en-BD')}.`
            : outcome === 'REFUNDED'
            ? `Real Wallet ${trade.direction} position settled at entry price. Stake ৳${Number(trade.amount).toLocaleString('en-BD')} refunded.`
            : `Real Wallet ${trade.direction} position closed out-of-the-money at ${exitPrice}.`;

        await tx.run(
          `INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
           VALUES ('USER', ?, 'TRADE_CLOSED', ?, ?)`,
          trade.user_id,
          title,
          msg
        );

        settledEvents.push({
          tradeId: trade.id,
          userId: trade.user_id,
          walletType: 'REAL',
          assetSymbol: trade.asset_symbol,
          outcome,
          profitLoss,
          exitPrice,
          newBalance: balanceAfter,
        });
      }
    });

    await this.refreshEarliestOpenExpiry();

    for (const evt of settledEvents) {
      this.broadcast({ type: 'trade:settled', ...evt });
    }
  }
}

export const marketEngine = new MarketEngine();
