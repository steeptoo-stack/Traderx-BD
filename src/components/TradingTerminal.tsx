import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  Clock,
  Lock,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { api, formatBDT, formatPrice } from '../api';
import type {
  Asset,
  Candle,
  CandleTimeframe,
  PlatformCompliance,
  PlatformLimits,
  TradePosition,
  TradingHistoryEntry,
  UserSessionData,
} from '../types';
import { CandlestickChart } from './CandlestickChart';

interface CandleSeriesState {
  candles: Candle[];
  hasSufficientHistory: boolean;
  loading?: boolean;
}

interface TradingTerminalProps {
  assets: Asset[];
  livePrices: Record<string, number>;
  limits: PlatformLimits;
  compliance: PlatformCompliance;
  userSession: UserSessionData | null;
  serverTimeOffsetSec: number;
  onRequireAuth: () => void;
  onRefreshUser: () => void;
  candlesByKey: Record<string, CandleSeriesState>;
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  selectedTimeframe: CandleTimeframe;
  onSelectTimeframe: (tf: CandleTimeframe) => void;
  onNavigateDeposit: () => void;
}

const EXPIRATIONS = [
  { short: '15s', full: '15 seconds', seconds: 15 },
  { short: '30s', full: '30 seconds', seconds: 30 },
  { short: '1m', full: '1 minute', seconds: 60 },
  { short: '2m', full: '2 minutes', seconds: 120 },
  { short: '5m', full: '5 minutes', seconds: 300 },
];

function formatClockTime(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const TradingTerminal: React.FC<TradingTerminalProps> = ({
  assets,
  livePrices,
  limits,
  compliance,
  userSession,
  serverTimeOffsetSec,
  onRequireAuth,
  onRefreshUser,
  candlesByKey,
  selectedSymbol,
  onSelectSymbol,
  selectedTimeframe,
  onSelectTimeframe,
  onNavigateDeposit,
}) => {
  const [walletMode, setWalletMode] = useState<'DEMO' | 'REAL'>('DEMO');
  const [amountInput, setAmountInput] = useState<string>(String(Math.max(100, limits.minTrade)));
  const [durationSeconds, setDurationSeconds] = useState<number>(30);
  const [openPositions, setOpenPositions] = useState<TradePosition[]>([]);
  const [closedPositions, setClosedPositions] = useState<TradePosition[]>([]);
  const [history, setHistory] = useState<TradingHistoryEntry[]>([]);
  const [activeDockTab, setActiveDockTab] = useState<'OPEN' | 'CLOSED' | 'HISTORY'>('OPEN');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState<number>(
    Math.floor(Date.now() / 1000) + serverTimeOffsetSec
  );

  const [assetPickerOpen, setAssetPickerOpen] = useState(false);
  const [assetQuery, setAssetQuery] = useState('');
  const [assetCategory, setAssetCategory] = useState<string>('ALL');

  const selectedAsset = useMemo(
    () => assets.find((a) => a.symbol === selectedSymbol) || assets[0],
    [assets, selectedSymbol]
  );

  const categories = useMemo(() => {
    const cats = Array.from(new Set(assets.map((a) => a.category)));
    return ['ALL', ...cats];
  }, [assets]);

  const filteredAssets = useMemo(() => {
    const q = assetQuery.trim().toLowerCase();
    return assets.filter((a) => {
      if (assetCategory !== 'ALL' && a.category !== assetCategory) return false;
      if (!q) return true;
      return (
        a.symbol.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q)
      );
    });
  }, [assets, assetCategory, assetQuery]);

  const loadTrades = async () => {
    if (!userSession) return;
    try {
      const res = await api.user.getTrades();
      setOpenPositions(Array.isArray(res.openPositions) ? res.openPositions : []);
      setClosedPositions(Array.isArray(res.closedPositions) ? res.closedPositions : []);
      setHistory(Array.isArray(res.history) ? res.history : []);
    } catch {
      // handled cleanly
    }
  };

  useEffect(() => {
    loadTrades();
  }, [userSession?.user.id]);

  useEffect(() => {
    const id = setInterval(() => {
      const syncedNow = Math.floor(Date.now() / 1000) + serverTimeOffsetSec;
      setNowSec(syncedNow);
      if (userSession && openPositions.some((p) => p.expires_at <= syncedNow)) {
        loadTrades();
        onRefreshUser();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [openPositions, userSession?.user.id, serverTimeOffsetSec]);

  const parsedAmount = Number(amountInput);
  const amountValid =
    Number.isFinite(parsedAmount) &&
    parsedAmount >= limits.minTrade &&
    parsedAmount <= limits.maxTrade;

  const payoutRate = selectedAsset?.payout_rate ?? 0.85;
  const potentialPayout = amountValid ? parsedAmount * (1 + payoutRate) : 0;
  const netProfit = amountValid ? parsedAmount * payoutRate : 0;

  const activeSeriesKey = `${selectedAsset?.symbol || selectedSymbol}:${selectedTimeframe}`;
  const rawSeries = candlesByKey?.[activeSeriesKey];
  const activeSeries = {
    candles: Array.isArray(rawSeries?.candles) ? rawSeries.candles : [],
    hasSufficientHistory: rawSeries?.hasSufficientHistory ?? true,
    loading: rawSeries?.loading ?? !rawSeries,
  };

  const currentPrice =
    (selectedAsset && livePrices[selectedAsset.symbol]) ||
    activeSeries.candles.slice(-1)[0]?.close ||
    selectedAsset?.base_price ||
    0;

  const selectedExpiryMeta =
    EXPIRATIONS.find((e) => e.seconds === durationSeconds) || EXPIRATIONS[1];

  // Active open trade on currently viewed symbol (or earliest expiring trade)
  const trackedTrade = useMemo(() => {
    const sameSymbol = openPositions.filter((p) => p.asset_symbol === selectedAsset?.symbol);
    const list = sameSymbol.length > 0 ? sameSymbol : openPositions;
    return list.length > 0 ? list[0] : null;
  }, [openPositions, selectedAsset?.symbol]);

  const displayStartEpoch = trackedTrade ? trackedTrade.opened_at : nowSec;
  const displayEndEpoch = trackedTrade ? trackedTrade.expires_at : nowSec + durationSeconds;
  const displayRemainingSec = trackedTrade
    ? Math.max(0, trackedTrade.expires_at - nowSec)
    : durationSeconds;

  const stepAmount = (delta: number) => {
    const base = Number.isFinite(parsedAmount) ? parsedAmount : limits.minTrade;
    const next = Math.min(limits.maxTrade, Math.max(limits.minTrade, base + delta));
    setAmountInput(String(next));
    setErrorMsg(null);
  };

  const handleOpenTrade = async (direction: 'UP' | 'DOWN') => {
    setErrorMsg(null);
    setFeedbackMsg(null);

    if (!userSession) {
      onRequireAuth();
      return;
    }

    if (walletMode === 'REAL') {
      setErrorMsg(
        'Real-money trading requires regulatory authorization and KYC verification. Switch to Demo Wallet to place practice orders.'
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
      setErrorMsg('Insufficient Demo Wallet balance.');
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
        `${direction === 'UP' ? 'BUY' : 'SELL'} ${selectedAsset.symbol} @ ${formatPrice(
          res.trade.entry_price
        )} (${formatBDT(parsedAmount)})`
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
    <div className="space-y-3 sm:space-y-4">
      {/* Top Asset Selector + Wallet Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-[#111827] border border-slate-800/80 rounded-2xl p-2.5 sm:p-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setAssetPickerOpen(true)}
            className="flex items-center gap-2.5 px-3.5 py-2 min-h-[44px] rounded-xl bg-[#0A0E17] border border-slate-700/80 hover:border-blue-500/70 transition-colors"
          >
            <div className="text-left">
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-sm text-slate-100">
                  {selectedAsset?.symbol || 'EUR/USD'}
                </span>
                <span className="text-xs font-mono font-semibold text-emerald-400">
                  +{Math.round(payoutRate * 100)}%
                </span>
              </div>
              <div className="text-[11px] text-slate-400 truncate max-w-[140px] sm:max-w-none">
                {selectedAsset?.category} · {formatPrice(currentPrice)}
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          {/* Desktop Quick Asset Strip */}
          <div className="hidden xl:flex items-center gap-1.5 overflow-x-auto">
            {assets.slice(0, 5).map((asset) => {
              const isSel = asset.symbol === selectedAsset?.symbol;
              return (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => onSelectSymbol(asset.symbol)}
                  className={`px-3 py-2 min-h-[44px] rounded-xl text-left border transition-colors shrink-0 ${
                    isSel
                      ? 'bg-[#131C2E] border-blue-500/60 text-slate-100'
                      : 'bg-[#0A0E17] border-slate-800/80 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="text-xs font-display font-semibold">{asset.symbol}</div>
                  <div className="text-[11px] font-mono tabular-nums text-emerald-400">
                    +{Math.round(asset.payout_rate * 100)}%
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Separated Wallet Mode Selector */}
        <div className="flex items-center gap-2 ml-auto">
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setWalletMode('DEMO');
                setErrorMsg(null);
              }}
              className={`px-3 py-1.5 min-h-[38px] rounded-lg text-left transition-colors ${
                walletMode === 'DEMO' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="text-[10px] font-semibold uppercase tracking-wider opacity-90">
                DEMO
              </div>
              <div className="text-xs font-mono font-bold tabular-nums">
                {userSession ? formatBDT(userSession.demoAccount.balance) : '—'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setWalletMode('REAL');
                setErrorMsg(null);
              }}
              className={`px-3 py-1.5 min-h-[38px] rounded-lg text-left transition-colors ${
                walletMode === 'REAL'
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider">
                <Lock className="w-2.5 h-2.5" />
                <span>REAL</span>
              </div>
              <div className="text-xs font-mono font-bold tabular-nums">
                {userSession ? formatBDT(userSession.realWallet.balance) : '—'}
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* Main Responsive Trading Grid: Chart + Execution & Synchronized Timer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-stretch">
        {/* Large Responsive Candlestick Chart with Timeframe Selector */}
        <div className="lg:col-span-8 xl:col-span-9">
          <CandlestickChart
            symbol={selectedAsset?.symbol || 'EUR/USD'}
            assetName={selectedAsset?.name}
            payoutRate={payoutRate}
            timeframe={selectedTimeframe}
            onSelectTimeframe={onSelectTimeframe}
            candles={activeSeries.candles}
            hasSufficientHistory={activeSeries.hasSufficientHistory}
            loading={activeSeries.loading}
            serverTimeOffsetSec={serverTimeOffsetSec}
            openPositions={openPositions}
          />
        </div>

        {/* Mobile-First Order & Timer Control Ticket */}
        <div className="lg:col-span-4 xl:col-span-3 bg-[#111827] border border-slate-800/80 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3.5">
          <div className="space-y-3.5">
            {/* Trade Expiration & Live Countdown Panel (separate from chart candle timeframe) */}
            <div className="bg-[#0A0E17] border border-slate-800/80 rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-medium flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-400" />
                  <span>Trade Expiration</span>
                </span>
                <span className="font-mono font-semibold text-blue-300">
                  {selectedExpiryMeta.full}
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1">
                {EXPIRATIONS.map((exp) => (
                  <button
                    key={exp.seconds}
                    type="button"
                    onClick={() => setDurationSeconds(exp.seconds)}
                    className={`py-2 min-h-[40px] text-xs font-mono font-semibold rounded-lg border transition-colors ${
                      durationSeconds === exp.seconds
                        ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                        : 'bg-[#111827] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {exp.short}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-slate-800/70 text-[11px]">
                <div>
                  <div className="text-slate-500">Start</div>
                  <div className="font-mono tabular-nums text-slate-200">
                    {formatClockTime(displayStartEpoch)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">End</div>
                  <div className="font-mono tabular-nums text-slate-200">
                    {formatClockTime(displayEndEpoch)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-slate-500">
                    {trackedTrade ? 'Active Timer' : 'Countdown'}
                  </div>
                  <div
                    className={`font-mono font-bold tabular-nums ${
                      trackedTrade ? 'text-amber-300' : 'text-blue-400'
                    }`}
                  >
                    {formatCountdown(displayRemainingSec)}
                  </div>
                </div>
              </div>
            </div>

            {/* Investment Amount Stepper */}
            <div>
              <div className="flex items-center justify-between mb-1.5 text-xs">
                <label htmlFor="trade-amount" className="text-slate-400 font-medium">
                  Investment (BDT)
                </label>
                <span className="font-mono text-[11px] text-slate-500">
                  {formatBDT(limits.minTrade)} – {formatBDT(limits.maxTrade)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Decrease amount"
                  onClick={() => stepAmount(-50)}
                  className="w-11 h-11 shrink-0 rounded-xl bg-[#0A0E17] border border-slate-800 hover:border-slate-600 flex items-center justify-center text-slate-200 transition-colors"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <div className="relative flex-1">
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
                    className="w-full h-11 bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-xl pl-7 pr-2.5 text-center text-sm font-mono font-bold tabular-nums text-slate-100 outline-none"
                  />
                </div>
                <button
                  type="button"
                  aria-label="Increase amount"
                  onClick={() => stepAmount(50)}
                  className="w-11 h-11 shrink-0 rounded-xl bg-[#0A0E17] border border-slate-800 hover:border-slate-600 flex items-center justify-center text-slate-200 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                </button>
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
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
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
                  Enter an amount between {formatBDT(limits.minTrade)} and {formatBDT(limits.maxTrade)}.
                </p>
              )}
            </div>

            {/* Clean Payout Readout */}
            <div className="bg-[#0A0E17] border border-slate-800/80 rounded-xl p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Payout</span>
                <span className="font-mono font-semibold text-emerald-400">
                  +{Math.round(payoutRate * 100)}% (+{formatBDT(netProfit, true)})
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-200 font-semibold">
                <span>Total Return</span>
                <span className="font-mono tabular-nums text-sm text-slate-100">
                  {formatBDT(potentialPayout, true)}
                </span>
              </div>
            </div>
          </div>

          {/* Alerts + Primary Green BUY / Red SELL Action Buttons */}
          <div className="space-y-2.5">
            {walletMode === 'REAL' && !compliance.realTradingEnabled && (
              <div className="p-2.5 rounded-xl bg-amber-950/35 border border-amber-700/50 text-xs text-amber-200 space-y-1.5">
                <p>
                  Real Wallet trading is locked pending regulatory approval &amp; KYC verification.
                </p>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setWalletMode('DEMO')}
                    className="text-blue-300 font-semibold hover:underline"
                  >
                    Switch to DEMO
                  </button>
                  <button
                    type="button"
                    onClick={onNavigateDeposit}
                    className="text-emerald-300 font-semibold hover:underline"
                  >
                    Fund Real Wallet
                  </button>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}
            {feedbackMsg && (
              <div className="p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200 font-mono">
                {feedbackMsg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={submitting || walletMode === 'REAL'}
                onClick={() => handleOpenTrade('UP')}
                className="flex items-center justify-center gap-1.5 py-3.5 min-h-[50px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed text-white font-display font-bold text-sm transition-all whitespace-nowrap"
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>BUY</span>
              </button>
              <button
                type="button"
                disabled={submitting || walletMode === 'REAL'}
                onClick={() => handleOpenTrade('DOWN')}
                className="flex items-center justify-center gap-1.5 py-3.5 min-h-[50px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed text-white font-display font-bold text-sm transition-all whitespace-nowrap"
              >
                <ArrowDownRight className="w-4 h-4" />
                <span>SELL</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Positions & Trading History Dock */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800/80">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { key: 'OPEN', label: `Open (${openPositions.length})` },
                { key: 'CLOSED', label: `Closed (${closedPositions.length})` },
                { key: 'HISTORY', label: `History (${history.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveDockTab(tab.key)}
                className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  activeDockTab === tab.key
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-500 font-mono">
            {walletMode === 'DEMO' ? 'DEMO Wallet Active' : 'REAL Wallet Selected'}
          </span>
        </div>

        <div className="overflow-x-auto">
          {!userSession ? (
            <div className="p-6 text-center text-xs text-slate-400">
              Sign in or start Demo trading to track active positions.
            </div>
          ) : activeDockTab === 'OPEN' ? (
            openPositions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No open positions right now. Choose an expiry and tap BUY or SELL to open a Demo trade.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Asset</th>
                    <th className="py-2.5 px-4 font-medium">Side</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-4 font-medium text-right">Entry</th>
                    <th className="py-2.5 px-4 font-medium text-right">Live</th>
                    <th className="py-2.5 px-4 font-medium text-right">End Time</th>
                    <th className="py-2.5 px-4 font-medium text-right">Remaining</th>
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
                      <tr key={pos.id} className="hover:bg-slate-800/25">
                        <td className="py-2.5 px-4 font-semibold text-slate-200">
                          {pos.asset_symbol}
                        </td>
                        <td
                          className={`py-2.5 px-4 font-mono font-bold ${
                            pos.direction === 'UP' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pos.direction === 'UP' ? 'BUY' : 'SELL'}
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
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                          {formatClockTime(pos.expires_at)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-blue-400">
                          {formatCountdown(remaining)}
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
                No closed positions recorded yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Asset</th>
                    <th className="py-2.5 px-4 font-medium">Side</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-4 font-medium text-right">Entry</th>
                    <th className="py-2.5 px-4 font-medium text-right">Exit</th>
                    <th className="py-2.5 px-4 font-medium">Result</th>
                    <th className="py-2.5 px-4 font-medium text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {closedPositions.map((pos) => (
                    <tr key={pos.id} className="hover:bg-slate-800/25">
                      <td className="py-2.5 px-4 font-semibold text-slate-200">
                        {pos.asset_symbol}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-300">
                        {pos.direction === 'UP' ? 'BUY' : 'SELL'}
                      </td>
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
                        className={`py-2.5 px-4 font-semibold ${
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
              Trading history will appear after your first trade settles.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Closed</th>
                  <th className="py-2.5 px-4 font-medium">Wallet</th>
                  <th className="py-2.5 px-4 font-medium">Asset</th>
                  <th className="py-2.5 px-4 font-medium">Side</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium">Outcome</th>
                  <th className="py-2.5 px-4 font-medium text-right">P&amp;L</th>
                  <th className="py-2.5 px-4 font-medium text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-800/25">
                    <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">
                      {h.closed_at}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{h.wallet_type}</td>
                    <td className="py-2.5 px-4 font-semibold text-slate-200">{h.asset_symbol}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">
                      {h.direction === 'UP' ? 'BUY' : 'SELL'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                      {formatBDT(h.amount)}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-semibold ${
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

      {/* Categorized Asset Picker Drawer / Modal */}
      {assetPickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#111827] border-t sm:border border-slate-800 rounded-t-2xl sm:rounded-2xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-display font-bold text-slate-100">
                Select Trading Asset
              </h2>
              <button
                type="button"
                onClick={() => setAssetPickerOpen(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 border-b border-slate-800/80 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={assetQuery}
                  onChange={(e) => setAssetQuery(e.target.value)}
                  placeholder="Search EUR/USD, BTC/USDT, Gold..."
                  className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setAssetCategory(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                      assetCategory === cat
                        ? 'bg-blue-600 text-white'
                        : 'bg-[#0A0E17] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-800/60">
              {filteredAssets.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No matching assets found.
                </div>
              ) : (
                filteredAssets.map((asset) => {
                  const isSel = asset.symbol === selectedAsset?.symbol;
                  const live = livePrices[asset.symbol] ?? asset.base_price;
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(asset.symbol);
                        setAssetPickerOpen(false);
                      }}
                      className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
                        isSel ? 'bg-blue-950/30' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-display font-semibold text-slate-100">
                          {asset.symbol}
                        </div>
                        <div className="text-xs text-slate-400">
                          {asset.name} · {asset.category}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs font-mono font-bold tabular-nums text-slate-100">
                          {formatPrice(live)}
                        </div>
                        <div className="text-xs font-mono font-semibold text-emerald-400">
                          +{Math.round(asset.payout_rate * 100)}% payout
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
