import type { WebSocket, WebSocketServer } from 'ws';
import { db } from './db.ts';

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

export class MarketEngine {
  private wss: WebSocketServer | null = null;
  private timer: NodeJS.Timeout | null = null;
  private latestPrices: Map<number, number> = new Map();

  attachWebSocketServer(wss: WebSocketServer) {
    this.wss = wss;
    wss.on('connection', (ws: WebSocket) => {
      // Send initial live prices snapshot on connect
      const snapshot = this.getLivePricesSnapshot();
      ws.send(JSON.stringify({ type: 'market:snapshot', prices: snapshot }));
    });
  }

  getLivePricesSnapshot(): Record<string, number> {
    const assets = db.prepare('SELECT id, symbol FROM assets WHERE is_active = 1').all() as Array<{
      id: number;
      symbol: string;
    }>;
    const out: Record<string, number> = {};
    for (const a of assets) {
      const price = this.getCurrentPrice(a.id);
      if (price !== null) out[a.symbol] = price;
    }
    return out;
  }

  getCurrentPrice(assetId: number): number | null {
    const cached = this.latestPrices.get(assetId);
    if (cached !== undefined) return cached;
    const latest = db
      .prepare('SELECT close FROM market_data WHERE asset_id = ? ORDER BY timestamp DESC LIMIT 1')
      .get(assetId) as { close: number } | undefined;
    if (latest) {
      this.latestPrices.set(assetId, latest.close);
      return latest.close;
    }
    return null;
  }

  start() {
    if (this.timer) return;
    // Prime latest prices
    const assets = db.prepare('SELECT * FROM assets WHERE is_active = 1').all() as AssetRow[];
    for (const a of assets) {
      this.getCurrentPrice(a.id);
    }

    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        console.error('MarketEngine tick error:', err);
      }
    }, 1000);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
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

  private tick() {
    const nowSec = Math.floor(Date.now() / 1000);
    const bucketTs = Math.floor(nowSec / CANDLE_SECONDS) * CANDLE_SECONDS;
    const assets = db.prepare('SELECT * FROM assets WHERE is_active = 1').all() as AssetRow[];

    const tickUpdates: Array<{
      assetId: number;
      symbol: string;
      price: number;
      candle: {
        timestamp: number;
        open: number;
        high: number;
        low: number;
        close: number;
        volume: number;
      };
    }> = [];

    const tx = db.transaction(() => {
      for (const a of assets) {
        const prevPrice = this.getCurrentPrice(a.id) ?? a.base_price;
        const decimals = prevPrice > 100 ? 2 : 5;
        // Independent stochastic market walk (never influenced by open user trades)
        const shock = (Math.random() - 0.5) * 2 * a.volatility * 0.45;
        const nextPrice = Number(Math.max(0.0001, prevPrice * (1 + shock)).toFixed(decimals));
        this.latestPrices.set(a.id, nextPrice);

        const existingCandle = db
          .prepare('SELECT * FROM market_data WHERE asset_id = ? AND timestamp = ?')
          .get(a.id, bucketTs) as CandleRow | undefined;

        let candleOut;
        if (existingCandle) {
          const newHigh = Math.max(existingCandle.high, nextPrice);
          const newLow = Math.min(existingCandle.low, nextPrice);
          const newVol = existingCandle.volume + Math.round(5 + Math.random() * 25);
          db.prepare(
            'UPDATE market_data SET high = ?, low = ?, close = ?, volume = ? WHERE id = ?'
          ).run(newHigh, newLow, nextPrice, newVol, existingCandle.id);
          candleOut = {
            timestamp: bucketTs,
            open: existingCandle.open,
            high: newHigh,
            low: newLow,
            close: nextPrice,
            volume: newVol,
          };
        } else {
          const open = prevPrice;
          const high = Math.max(open, nextPrice);
          const low = Math.min(open, nextPrice);
          const vol = Math.round(15 + Math.random() * 40);
          db.prepare(
            'INSERT INTO market_data (asset_id, timestamp, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(a.id, bucketTs, open, high, low, nextPrice, vol);
          candleOut = { timestamp: bucketTs, open, high, low, close: nextPrice, volume: vol };

          // Keep up to 4000 5-second candles per asset (~5.5 hours of high-res OHLC history)
          db.prepare(`
            DELETE FROM market_data
            WHERE asset_id = ? AND id NOT IN (
              SELECT id FROM market_data WHERE asset_id = ? ORDER BY timestamp DESC LIMIT 4000
            )
          `).run(a.id, a.id);
        }

        tickUpdates.push({
          assetId: a.id,
          symbol: a.symbol,
          price: nextPrice,
          candle: candleOut,
        });
      }
    });
    tx();

    this.broadcast({ type: 'market:tick', serverTime: nowSec, updates: tickUpdates });

    // Settle expired demo trades atomically
    this.settleDueTrades(nowSec);
  }

  settleDueTrades(nowSec = Math.floor(Date.now() / 1000)) {
    const expiredDemo = db
      .prepare("SELECT * FROM demo_trades WHERE status = 'OPEN' AND expires_at <= ?")
      .all(nowSec) as OpenTradeRow[];

    const expiredReal = db
      .prepare(
        "SELECT *, ROUND(amount * (1 + payout_rate), 2) as potential_payout FROM real_orders WHERE status = 'OPEN' AND expires_at <= ?"
      )
      .all(nowSec) as OpenTradeRow[];

    if (expiredDemo.length === 0 && expiredReal.length === 0) return;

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

    const settleTx = db.transaction(() => {
      for (const trade of expiredDemo) {
        const exitPrice = this.getCurrentPrice(trade.asset_id) ?? trade.entry_price;
        let outcome: 'WON' | 'LOST' | 'REFUNDED' = 'LOST';
        let creditAmount = 0;
        let profitLoss = -trade.amount;

        if (exitPrice === trade.entry_price) {
          outcome = 'REFUNDED';
          creditAmount = trade.amount;
          profitLoss = 0;
        } else if (
          (trade.direction === 'UP' && exitPrice > trade.entry_price) ||
          (trade.direction === 'DOWN' && exitPrice < trade.entry_price)
        ) {
          outcome = 'WON';
          creditAmount = Number((trade.amount * (1 + trade.payout_rate)).toFixed(2));
          profitLoss = Number((trade.amount * trade.payout_rate).toFixed(2));
        }

        const upd = db
          .prepare(`
            UPDATE demo_trades
            SET exit_price = ?, status = ?, profit_loss = ?, settled_at = ?
            WHERE id = ? AND status = 'OPEN'
          `)
          .run(exitPrice, outcome, profitLoss, nowSec, trade.id);
        if (upd.changes !== 1) continue;

        if (creditAmount > 0) {
          db.prepare(`
            UPDATE demo_accounts
            SET balance = ROUND(balance + ?, 2),
                total_pnl = ROUND(total_pnl + ?, 2),
                updated_at = datetime('now')
            WHERE user_id = ?
          `).run(creditAmount, profitLoss, trade.user_id);
        } else {
          db.prepare(`
            UPDATE demo_accounts
            SET total_pnl = ROUND(total_pnl + ?, 2),
                updated_at = datetime('now')
            WHERE user_id = ?
          `).run(profitLoss, trade.user_id);
        }

        const acct = db
          .prepare('SELECT balance FROM demo_accounts WHERE user_id = ?')
          .get(trade.user_id) as { balance: number };

        db.prepare(`
          INSERT INTO trading_history (
            user_id, wallet_type, trade_ref_id, asset_symbol, direction,
            amount, entry_price, exit_price, outcome, profit_loss, balance_after
          ) VALUES (?, 'DEMO', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          trade.user_id,
          trade.id,
          trade.asset_symbol,
          trade.direction,
          trade.amount,
          trade.entry_price,
          exitPrice,
          outcome,
          profitLoss,
          acct.balance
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
            ? `${trade.direction} position settled at entry price. Stake ৳${trade.amount.toLocaleString('en-BD')} refunded.`
            : `${trade.direction} position closed out-of-the-money at ${exitPrice}.`;

        db.prepare(`
          INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
          VALUES ('USER', ?, 'TRADE_CLOSED', ?, ?)
        `).run(trade.user_id, title, msg);

        settledEvents.push({
          tradeId: trade.id,
          userId: trade.user_id,
          walletType: 'DEMO',
          assetSymbol: trade.asset_symbol,
          outcome,
          profitLoss,
          exitPrice,
          newBalance: acct.balance,
        });
      }

      for (const trade of expiredReal) {
        const exitPrice = this.getCurrentPrice(trade.asset_id) ?? trade.entry_price;
        let outcome: 'WON' | 'LOST' | 'REFUNDED' = 'LOST';
        let creditAmount = 0;
        let profitLoss = -trade.amount;

        if (exitPrice === trade.entry_price) {
          outcome = 'REFUNDED';
          creditAmount = trade.amount;
          profitLoss = 0;
        } else if (
          (trade.direction === 'UP' && exitPrice > trade.entry_price) ||
          (trade.direction === 'DOWN' && exitPrice < trade.entry_price)
        ) {
          outcome = 'WON';
          creditAmount = Number((trade.amount * (1 + trade.payout_rate)).toFixed(2));
          profitLoss = Number((trade.amount * trade.payout_rate).toFixed(2));
        }

        const upd = db
          .prepare(`
            UPDATE real_orders
            SET exit_price = ?, status = ?, profit_loss = ?, settled_at = ?
            WHERE id = ? AND status = 'OPEN'
          `)
          .run(exitPrice, outcome, profitLoss, nowSec, trade.id);
        if (upd.changes !== 1) continue;

        if (creditAmount > 0) {
          db.prepare(`
            UPDATE wallets
            SET balance = ROUND(balance + ?, 2),
                updated_at = datetime('now')
            WHERE user_id = ?
          `).run(creditAmount, trade.user_id);
        }

        const wallet = db
          .prepare('SELECT balance, locked_balance FROM wallets WHERE user_id = ?')
          .get(trade.user_id) as { balance: number; locked_balance: number } | undefined;
        const balanceAfter = Number((wallet?.balance ?? 0).toFixed(2));

        db.prepare(`
          INSERT INTO trading_history (
            user_id, wallet_type, trade_ref_id, asset_symbol, direction,
            amount, entry_price, exit_price, outcome, profit_loss, balance_after
          ) VALUES (?, 'REAL', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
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
            ? `Real Wallet ${trade.direction} position settled at entry price. Stake ৳${trade.amount.toLocaleString('en-BD')} refunded.`
            : `Real Wallet ${trade.direction} position closed out-of-the-money at ${exitPrice}.`;

        db.prepare(`
          INSERT INTO notifications (recipient_type, recipient_id, category, title, message)
          VALUES ('USER', ?, 'TRADE_CLOSED', ?, ?)
        `).run(trade.user_id, title, msg);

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

    settleTx();

    for (const evt of settledEvents) {
      this.broadcast({ type: 'trade:settled', ...evt });
    }
  }
}

export const marketEngine = new MarketEngine();
