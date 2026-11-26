import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Clock, Lock } from 'lucide-react';
import { api, formatBDT, formatPrice } from '../api';
import type {
  Asset,
  Candle,
  PlatformCompliance,
  PlatformLimits,
  TradePosition,
  TradingHistoryEntry,
  UserSessionData,
} from '../types';
import { CandlestickChart } from './CandlestickChart';

interface TradingTerminalProps {
  assets: Asset[];
  livePrices: Record<string, number>;
  limits: PlatformLimits;
  compliance: PlatformCompliance;
  userSession: UserSessionData | null;
  onRequireAuth: () => void;
  onRefreshUser: () => void;
  candlesBySymbol: Record<string, Candle[]>;
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
}

const EXPIRATIONS = [
  { label: '15s', seconds: 15 },
  { label: '30s', seconds: 30 },
  { label: '1m', seconds: 60 },
  { label: '2m', seconds: 120 },
  { label: '5m', seconds: 300 },
];

export const TradingTerminal: React.FC<TradingTerminalProps> = ({
  assets,
  livePrices,
  limits,
  compliance,
  userSession,
  onRequireAuth,
  onRefreshUser,
  candlesBySymbol,
  selectedSymbol,
  onSelectSymbol,
}) => {
  const [walletMode, setWalletMode] = useState<'DEMO' | 'REAL'>('DEMO');
  const [amountInput, setAmountInput] = useState<string>('100');
  const [durationSeconds, setDurationSeconds] = useState<number>(30);
  const [openPositions, setOpenPositions] = useState<TradePosition[]>([]);
  const [closedPositions, setClosedPositions] = useState<TradePosition[]>([]);
  const [history, setHistory] = useState<TradingHistoryEntry[]>([]);
  const [activeDockTab, setActiveDockTab] = useState<'OPEN' | 'CLOSED' | 'HISTORY'>('OPEN');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState<number>(Math.floor(Date.now() / 1000));

  const selectedAsset = useMemo(
    () => assets.find((a) => a.symbol === selectedSymbol) || assets[0],
    [assets, selectedSymbol]
  );

  const loadTrades = async () => {
    if (!userSession) return;
    try {
      const res = await api.user.getTrades();
      setOpenPositions(res.openPositions);
      setClosedPositions(res.closedPositions);
      setHistory(res.history);
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    loadTrades();
  }, [userSession?.user.id]);

  // Countdown tick + periodic sync when open trades expire
  useEffect(() => {
    const id = setInterval(() => {
      const current = Math.floor(Date.now() / 1000);
      setNowSec(current);
      if (userSession && openPositions.some((p) => p.expires_at <= current)) {
        loadTrades();
        onRefreshUser();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [openPositions, userSession?.user.id]);

  const parsedAmount = Number(amountInput);
  const amountValid =
    Number.isFinite(parsedAmount) &&
    parsedAmount >= limits.minTrade &&
    parsedAmount <= limits.maxTrade;

  const payoutRate = selectedAsset?.payout_rate ?? 0.85;
  const potentialPayout = amountValid ? parsedAmount * (1 + payoutRate) : 0;
  const netProfit = amountValid ? parsedAmount * payoutRate : 0;

  const currentPrice =
    (selectedAsset && livePrices[selectedAsset.symbol]) ||
    candlesBySymbol[selectedSymbol]?.slice(-1)[0]?.close ||
    selectedAsset?.base_price ||
    0;

  const handleOpenTrade = async (direction: 'UP' | 'DOWN') => {
    setErrorMsg(null);
    setFeedbackMsg(null);

    if (!userSession) {
      onRequireAuth();
      return;
    }

    if (walletMode === 'REAL') {
      setErrorMsg(
        'Real-money trading is disabled until legal approvals, verified business payment accounts, and KYC/AML compliance are active.'
      );
      return;
    }

    if (!amountValid) {
      setErrorMsg(
        `Trade amount must be between ${formatBDT(limits.minTrade)} and ${formatBDT(limits.maxTrade)}.`
      );
      return;
    }

    if (userSession.demoAccount.balance < parsedAmount) {
      setErrorMsg('Insufficient Demo Wallet balance. Adjust or deposit funds to continue.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.user.openTrade({
        symbol: selectedAsset.symbol,
        direction,
        amount: parsedAmount,
        durationSeconds,
        walletType: 'DEMO',
      });
      setFeedbackMsg(
        `${direction} position opened on ${selectedAsset.symbol} at ${formatPrice(
          res.trade.entry_price
        )} for ${formatBDT(parsedAmount)}.`
      );
      await loadTrades();
      onRefreshUser();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to execute order.');
    } finally {
      setSubmitting(false);
    }
  };

  const quickAmounts = [
    limits.minTrade,
    100,
    500,
    1000,
    limits.maxTrade,
  ].filter((v, idx, arr) => v >= limits.minTrade && v <= limits.maxTrade && arr.indexOf(v) === idx);

  return (
    <div className="space-y-4">
      {/* Asset Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {assets.map((asset) => {
          const isSel = asset.symbol === selectedAsset?.symbol;
          const live = livePrices[asset.symbol] ?? asset.base_price;
          return (
            <button
              key={asset.id}
              type="button"
              onClick={() => onSelectSymbol(asset.symbol)}
              className={`flex items-center gap-3 px-3.5 py-2 rounded-lg border text-left transition-colors shrink-0 ${
                isSel
                  ? 'bg-[#131C2E] border-blue-500/60 text-slate-100'
                  : 'bg-[#0F1624] border-slate-800/80 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <div>
                <div className="text-xs font-display font-semibold text-slate-100 whitespace-nowrap">
                  {asset.symbol}
                </div>
                <div className="text-[11px] text-slate-500 whitespace-nowrap">
                  {asset.category} · {Math.round(asset.payout_rate * 100)}%
                </div>
              </div>
              <div className="font-mono text-xs tabular-nums text-slate-200">
                {formatPrice(live)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Chart + Execution Ticket Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Chart Workspace */}
        <div className="lg:col-span-8 xl:col-span-9 min-h-[420px]">
          <CandlestickChart
            symbol={selectedAsset?.symbol || 'EUR/USD'}
            candles={candlesBySymbol[selectedAsset?.symbol || 'EUR/USD'] || []}
            openPositions={openPositions}
          />
        </div>

        {/* Order Execution Ticket */}
        <div className="lg:col-span-4 xl:col-span-3 bg-[#111827] border border-slate-800/80 rounded-lg p-4 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            {/* Wallet Mode Selector */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs text-slate-400 font-medium">Execution Wallet</span>
                <span className="text-xs font-mono tabular-nums text-slate-300">
                  {userSession
                    ? walletMode === 'DEMO'
                      ? formatBDT(userSession.demoAccount.balance, true)
                      : formatBDT(userSession.realWallet.balance, true)
                    : 'Sign in required'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#0A0E17] border border-slate-800/80 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setWalletMode('DEMO');
                    setErrorMsg(null);
                  }}
                  className={`py-1.5 text-xs font-medium rounded transition-colors ${
                    walletMode === 'DEMO'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Demo Wallet
                </button>
                <button
                  type="button"
                  onClick={() => setWalletMode('REAL')}
                  className={`py-1.5 text-xs font-medium rounded flex items-center justify-center gap-1.5 transition-colors ${
                    walletMode === 'REAL'
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Lock className="w-3 h-3" />
                  <span>Real Wallet</span>
                </button>
              </div>
              {walletMode === 'REAL' && !compliance.realTradingEnabled && (
                <p className="mt-2 text-xs text-amber-300/90 leading-relaxed">
                  Real-money trading is disabled by default until regulatory authorization and verified payment channels are active.
                </p>
              )}
            </div>

            {/* Trade Amount */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="trade-amount" className="text-xs text-slate-400 font-medium">
                  Trade Amount (BDT)
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {formatBDT(limits.minTrade)} – {formatBDT(limits.maxTrade)}
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-400">
                  ৳
                </span>
                <input
                  id="trade-amount"
                  type="number"
                  min={limits.minTrade}
                  max={limits.maxTrade}
                  step="10"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setErrorMsg(null);
                  }}
                  className="w-full bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-lg pl-8 pr-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {quickAmounts.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setAmountInput(String(q));
                      setErrorMsg(null);
                    }}
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded border transition-colors ${
                      Number(amountInput) === q
                        ? 'bg-slate-800 border-slate-600 text-slate-100'
                        : 'bg-[#0A0E17] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {formatBDT(q)}
                  </button>
                ))}
              </div>
              {!amountValid && amountInput !== '' && (
                <p className="mt-1.5 text-xs text-rose-400">
                  Amount must be between {formatBDT(limits.minTrade)} and {formatBDT(limits.maxTrade)}.
                </p>
              )}
            </div>

            {/* Expiration */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs text-slate-400 font-medium">Expiration</span>
                <span className="text-xs font-mono text-slate-400 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {durationSeconds}s
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {EXPIRATIONS.map((exp) => (
                  <button
                    key={exp.seconds}
                    type="button"
                    onClick={() => setDurationSeconds(exp.seconds)}
                    className={`py-1.5 text-xs font-mono rounded border transition-colors ${
                      durationSeconds === exp.seconds
                        ? 'bg-blue-600/20 border-blue-500/70 text-blue-300'
                        : 'bg-[#0A0E17] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {exp.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Payout Summary */}
            <div className="pt-3 border-t border-slate-800/80 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Asset Quote</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {formatPrice(currentPrice)}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>Payout Rate</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  +{Math.round(payoutRate * 100)}%
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>Potential Profit</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  +{formatBDT(netProfit, true)}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-200 font-medium pt-1">
                <span>Total Return</span>
                <span className="font-mono tabular-nums text-sm text-slate-100">
                  {formatBDT(potentialPayout, true)}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            {errorMsg && (
              <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}
            {feedbackMsg && (
              <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
                {feedbackMsg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={submitting || walletMode === 'REAL'}
                onClick={() => handleOpenTrade('UP')}
                className="flex items-center justify-center gap-1.5 py-3 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-display font-semibold text-sm transition-colors whitespace-nowrap"
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>UP / BUY</span>
              </button>
              <button
                type="button"
                disabled={submitting || walletMode === 'REAL'}
                onClick={() => handleOpenTrade('DOWN')}
                className="flex items-center justify-center gap-1.5 py-3 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-display font-semibold text-sm transition-colors whitespace-nowrap"
              >
                <ArrowDownRight className="w-4 h-4" />
                <span>DOWN / SELL</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Positions & Trading History Dock */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800/80">
          <div className="flex items-center gap-1">
            {(
              [
                { key: 'OPEN', label: `Open Positions (${openPositions.length})` },
                { key: 'CLOSED', label: `Closed Positions (${closedPositions.length})` },
                { key: 'HISTORY', label: `Trading History (${history.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveDockTab(tab.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeDockTab === tab.key
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 font-mono">
            Min {formatBDT(limits.minTrade)} · Max {formatBDT(limits.maxTrade)}
          </span>
        </div>

        <div className="overflow-x-auto">
          {!userSession ? (
            <div className="p-6 text-center text-sm text-slate-400">
              Sign in or launch the Demo Sandbox session to track live positions and trading history.
            </div>
          ) : activeDockTab === 'OPEN' ? (
            openPositions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No open positions. Select an amount between {formatBDT(limits.minTrade)} and{' '}
                {formatBDT(limits.maxTrade)} and click UP / BUY or DOWN / SELL to execute a demo trade.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Asset</th>
                    <th className="py-2.5 px-4 font-medium">Direction</th>
                    <th className="py-2.5 px-4 font-medium text-right">Stake</th>
                    <th className="py-2.5 px-4 font-medium text-right">Entry Price</th>
                    <th className="py-2.5 px-4 font-medium text-right">Live Price</th>
                    <th className="py-2.5 px-4 font-medium text-right">Potential Payout</th>
                    <th className="py-2.5 px-4 font-medium text-right">Countdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {openPositions.map((pos) => {
                    const remaining = Math.max(0, pos.expires_at - nowSec);
                    const liveP = livePrices[pos.asset_symbol] ?? pos.entry_price;
                    const winning =
                      (pos.direction === 'UP' && liveP > pos.entry_price) ||
                      (pos.direction === 'DOWN' && liveP < pos.entry_price);
                    return (
                      <tr key={pos.id} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-4 font-medium text-slate-200">{pos.asset_symbol}</td>
                        <td
                          className={`py-2.5 px-4 font-mono font-medium ${
                            pos.direction === 'UP' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pos.direction}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                          {formatBDT(pos.amount)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                          {formatPrice(pos.entry_price)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                            winning ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatPrice(liveP)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                          {formatBDT(pos.potential_payout, true)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-blue-400">
                          {remaining}s
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : activeDockTab === 'CLOSED' ? (
            closedPositions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No closed demo positions recorded yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Asset</th>
                    <th className="py-2.5 px-4 font-medium">Direction</th>
                    <th className="py-2.5 px-4 font-medium text-right">Stake</th>
                    <th className="py-2.5 px-4 font-medium text-right">Entry</th>
                    <th className="py-2.5 px-4 font-medium text-right">Exit</th>
                    <th className="py-2.5 px-4 font-medium">Result</th>
                    <th className="py-2.5 px-4 font-medium text-right">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {closedPositions.map((pos) => (
                    <tr key={pos.id} className="hover:bg-slate-800/30">
                      <td className="py-2.5 px-4 font-medium text-slate-200">{pos.asset_symbol}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-300">{pos.direction}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                        {formatBDT(pos.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                        {formatPrice(pos.entry_price)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                        {pos.exit_price !== null ? formatPrice(pos.exit_price) : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-4 font-medium ${
                          pos.status === 'WON'
                            ? 'text-emerald-400'
                            : pos.status === 'REFUNDED'
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {pos.status}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                          pos.profit_loss >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pos.profit_loss >= 0 ? '+' : ''}
                        {formatBDT(pos.profit_loss, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : history.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Trading ledger history will appear once your first trade settles.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Closed At</th>
                  <th className="py-2.5 px-4 font-medium">Wallet</th>
                  <th className="py-2.5 px-4 font-medium">Asset</th>
                  <th className="py-2.5 px-4 font-medium">Direction</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium">Outcome</th>
                  <th className="py-2.5 px-4 font-medium text-right">P&L</th>
                  <th className="py-2.5 px-4 font-medium text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono text-slate-400">{h.closed_at}</td>
                    <td className="py-2.5 px-4 text-slate-300">{h.wallet_type}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-200">{h.asset_symbol}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">{h.direction}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                      {formatBDT(h.amount)}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-medium ${
                        h.outcome === 'WON'
                          ? 'text-emerald-400'
                          : h.outcome === 'REFUNDED'
                          ? 'text-amber-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {h.outcome}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                        h.profit_loss >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {h.profit_loss >= 0 ? '+' : ''}
                      {formatBDT(h.profit_loss, true)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                      {formatBDT(h.balance_after, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
