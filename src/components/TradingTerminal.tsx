import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  Clock,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { api, formatBDT, formatPrice } from '../api';
import { CHART_TIMEFRAME_OPTIONS, TIMEFRAME_SECONDS_MAP } from '../timeframes';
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
  walletMode: 'DEMO' | 'REAL';
  onChangeWalletMode: (mode: 'DEMO' | 'REAL') => void;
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

const EXPIRATION_OPTIONS = CHART_TIMEFRAME_OPTIONS;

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
  walletMode,
  onChangeWalletMode,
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
  const [amountInput, setAmountInput] = useState<string>(String(Math.max(100, limits.minTrade)));
  const [durationSeconds, setDurationSeconds] = useState<number>(
    TIMEFRAME_SECONDS_MAP[selectedTimeframe] || 60
  );
  const [expiryMenuOpen, setExpiryMenuOpen] = useState(false);
  const expiryDropdownRef = useRef<HTMLDivElement | null>(null);
  const lastSettledCheckRef = useRef<number>(0);
  const submitLockRef = useRef<boolean>(false);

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

  // Synchronize trade expiration automatically whenever the selected chart timeframe changes
  useEffect(() => {
    const tfSeconds = TIMEFRAME_SECONDS_MAP[selectedTimeframe];
    if (tfSeconds && EXPIRATION_OPTIONS.some((o) => o.seconds === tfSeconds)) {
      setDurationSeconds(tfSeconds);
    }
  }, [selectedTimeframe]);

  // Close expiration dropdown on outside tap/click
  useEffect(() => {
    if (!expiryMenuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (expiryDropdownRef.current && !expiryDropdownRef.current.contains(e.target as Node)) {
        setExpiryMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [expiryMenuOpen]);

  // Live countdown ticker & automatic backend settlement check right at expiration
  useEffect(() => {
    const id = setInterval(() => {
      const syncedNow = Math.floor(Date.now() / 1000) + serverTimeOffsetSec;
      setNowSec(syncedNow);
      if (
        userSession &&
        openPositions.some((p) => p.expires_at <= syncedNow) &&
        Date.now() - lastSettledCheckRef.current > 800
      ) {
        lastSettledCheckRef.current = Date.now();
        loadTrades();
        onRefreshUser();
      }
    }, 500);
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

  const isRealUnlocked = userSession?.realWallet?.is_unlocked === 1;
  const isSandboxAccount = userSession?.user?.is_demo_sandbox === 1;
  const canAccountTrade = userSession?.user?.permissions?.canTrade !== false;
  const realTotalBalance = userSession?.realWallet?.balance ?? 0;
  const realReservedBalance = userSession?.realWallet?.locked_balance ?? 0;
  const realAvailableBalance = Math.max(
    0,
    Number((realTotalBalance - realReservedBalance).toFixed(2))
  );
  const demoBalance = userSession?.demoAccount?.balance ?? 0;
  const activeWalletBalance = walletMode === 'REAL' ? realAvailableBalance : demoBalance;

  const realModeBlockedReason = useMemo(() => {
    if (!userSession) return null;
    if (!canAccountTrade) {
      return 'Trading has been restricted on this account by the Super Admin.';
    }
    if (walletMode !== 'REAL') return null;
    if (isSandboxAccount) {
      return 'Demo sandbox sessions cannot trade in Real Wallet mode. Switch to Demo Wallet or sign in with your account.';
    }
    if (!isRealUnlocked) {
      return 'Your Real Wallet is currently locked. Contact the Super Admin to unlock Real Wallet trading.';
    }
    return null;
  }, [userSession, canAccountTrade, walletMode, isSandboxAccount, isRealUnlocked]);

  const visibleOpenPositions = useMemo(
    () => openPositions.filter((p) => (p.wallet_type || 'DEMO') === walletMode),
    [openPositions, walletMode]
  );

  const visibleClosedPositions = useMemo(
    () => closedPositions.filter((p) => (p.wallet_type || 'DEMO') === walletMode),
    [closedPositions, walletMode]
  );

  const trackedTrade = useMemo(() => {
    const sameSymbol = visibleOpenPositions.filter((p) => p.asset_symbol === selectedAsset?.symbol);
    const list = sameSymbol.length > 0 ? sameSymbol : visibleOpenPositions;
    return list.length > 0 ? list[0] : null;
  }, [visibleOpenPositions, selectedAsset?.symbol]);

  const selectedExpiryOption =
    EXPIRATION_OPTIONS.find((o) => o.seconds === durationSeconds) || EXPIRATION_OPTIONS[3];

  const candleCloseEpoch = (Math.floor(nowSec / durationSeconds) + 1) * durationSeconds;
  const displayEndEpoch = trackedTrade ? trackedTrade.expires_at : candleCloseEpoch;
  const displayRemainingSec = trackedTrade
    ? Math.max(0, trackedTrade.expires_at - nowSec)
    : Math.max(0, candleCloseEpoch - nowSec);

  const stepAmount = (delta: number) => {
    const base = Number.isFinite(parsedAmount) ? parsedAmount : limits.minTrade;
    const next = Math.min(limits.maxTrade, Math.max(limits.minTrade, base + delta));
    setAmountInput(String(next));
    setErrorMsg(null);
  };

  useEffect(() => {
    setErrorMsg(null);
    setFeedbackMsg(null);
  }, [walletMode]);

  const handleOpenTrade = async (direction: 'UP' | 'DOWN') => {
    if (submitLockRef.current || submitting) return;
    setErrorMsg(null);
    setFeedbackMsg(null);

    if (!userSession) {
      onRequireAuth();
      return;
    }

    if (!canAccountTrade) {
      setErrorMsg('Trading has been restricted on this account by the Super Admin.');
      return;
    }

    if (walletMode === 'REAL') {
      if (isSandboxAccount) {
        setErrorMsg('Demo sandbox sessions cannot execute Real Wallet orders.');
        return;
      }
      if (!isRealUnlocked) {
        setErrorMsg(
          'Your Real Wallet is currently locked. Ask the Super Admin to unlock your Real Wallet before placing live trades.'
        );
        return;
      }
    }

    if (!amountValid) {
      setErrorMsg(
        `Trade amount must be between ${formatBDT(limits.minTrade)} and ${formatBDT(limits.maxTrade)}.`
      );
      return;
    }

    if (activeWalletBalance < parsedAmount) {
      setErrorMsg(
        walletMode === 'REAL'
          ? 'Insufficient available Real Wallet balance for this trade.'
          : 'Insufficient Demo Wallet balance.'
      );
      return;
    }

    const clientOrderId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await api.user.openTrade({
        symbol: selectedAsset.symbol,
        direction,
        amount: parsedAmount,
        durationSeconds,
        walletType: walletMode,
        alignToCandle: true,
        clientOrderId,
      });
      const tradeWithWallet: TradePosition = {
        ...res.trade,
        wallet_type: res.trade.wallet_type || walletMode,
      };
      // Immediately render this new entry marker on the chart without waiting for reload
      setOpenPositions((prev) => [
        tradeWithWallet,
        ...prev.filter(
          (existing) =>
            !(
              existing.id === tradeWithWallet.id &&
              (existing.wallet_type || 'DEMO') === (tradeWithWallet.wallet_type || walletMode)
            )
        ),
      ]);
      setFeedbackMsg(
        `${direction === 'UP' ? 'BUY' : 'SELL'} [${walletMode}] ${selectedAsset.symbol} @ ${formatPrice(
          res.trade.entry_price
        )} · Closes ${formatClockTime(res.trade.expires_at)}`
      );
      void loadTrades();
      onRefreshUser();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to execute order.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const quickAmounts = [50, 100, 500, 1000]
    .filter((v, idx, arr) => v >= limits.minTrade && v <= limits.maxTrade && arr.indexOf(v) === idx)
    .slice(0, 4);

  return (
    <div className="space-y-2 sm:space-y-3">
      {/* Main Responsive Grid: Larger Chart on left/top, Compact Controls below chart on mobile / right on desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 sm:gap-3 items-stretch">
        {/* A. Large Centered Candlestick Chart + Individual Trade Entry Markers */}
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
            openPositions={visibleOpenPositions}
            closedPositions={visibleClosedPositions}
          />
        </div>

        {/* Compact Mobile-First Trading Control Dock (Wallet Selector moved to Top Header) */}
        <div className="lg:col-span-4 xl:col-span-3 bg-[#111827] border border-slate-800/80 rounded-2xl p-2 sm:p-2.5 flex flex-col justify-between gap-1.5 sm:gap-2">
          {/* Compact Single-Row Market Selector */}
          <button
            type="button"
            onClick={() => setAssetPickerOpen(true)}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 min-h-[34px] rounded-xl bg-[#0A0E17] border border-slate-700/80 hover:border-blue-500/70 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display font-bold text-xs sm:text-sm text-slate-100 truncate">
                {selectedAsset?.symbol || 'EUR/USD'}
              </span>
              <span className="text-[11px] font-mono font-bold text-emerald-400 shrink-0">
                +{Math.round(payoutRate * 100)}%
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {formatPrice(currentPrice)}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </div>
          </button>

          {/* Compact 2-Column Time/Expiration Dropdown & Investment Controls */}
          <div className="grid grid-cols-2 gap-1.5">
            {/* Left: Candle-Synced Expiration Dropdown & Live Countdown */}
            <div className="bg-[#0A0E17] border border-slate-800/80 rounded-xl p-1.5 flex flex-col justify-between gap-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-slate-400 font-medium inline-flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5 text-blue-400 shrink-0" />
                  <span>{trackedTrade ? 'Closing' : 'Expiry'}</span>
                </span>
                <span
                  aria-label="Trade expiration countdown"
                  className={`text-[11px] font-mono font-bold tabular-nums ${
                    trackedTrade ? 'text-amber-300' : 'text-blue-400'
                  }`}
                >
                  {formatCountdown(displayRemainingSec)}
                </span>
              </div>

              {/* Compact Expiration Dropdown Selector */}
              <div ref={expiryDropdownRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={expiryMenuOpen}
                  aria-label={`Trade expiration ${selectedExpiryOption.fullLabel}`}
                  onClick={() => setExpiryMenuOpen((v) => !v)}
                  className="w-full min-h-[28px] px-2 py-0.5 rounded-lg bg-[#111827] border border-slate-700/80 hover:border-blue-500/70 flex items-center justify-between gap-1 text-[11px] font-mono font-semibold text-slate-100 transition-colors cursor-pointer"
                >
                  <span className="truncate">{selectedExpiryOption.fullLabel}</span>
                  <ChevronDown
                    className={`w-3 h-3 text-slate-400 shrink-0 transition-transform ${
                      expiryMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {expiryMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="Trade expiration options"
                    className="absolute bottom-full left-0 mb-1.5 w-36 bg-[#0D1320] border border-slate-700/90 rounded-xl shadow-2xl py-1 z-40"
                  >
                    {EXPIRATION_OPTIONS.map((opt) => {
                      const isActive = opt.seconds === durationSeconds;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onClick={() => {
                            setDurationSeconds(opt.seconds);
                            setExpiryMenuOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-blue-600/20 text-blue-300 font-semibold'
                              : 'text-slate-300 hover:bg-slate-800/70'
                          }`}
                        >
                          <span>{opt.fullLabel}</span>
                          <span className="font-mono text-[11px] opacity-75">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-[9.5px] font-mono tabular-nums text-slate-500 leading-none">
                <span>{trackedTrade ? 'End' : 'Close'}</span>
                <span className={trackedTrade ? 'text-amber-300/90' : 'text-slate-400'}>
                  {formatClockTime(displayEndEpoch)}
                </span>
              </div>
            </div>

            {/* Right: Compact Investment Amount Stepper & Quick Chips */}
            <div className="bg-[#0A0E17] border border-slate-800/80 rounded-xl p-1.5 flex flex-col justify-between gap-1">
              <div className="flex items-center justify-between gap-1">
                <label htmlFor="trade-amount" className="text-[10px] text-slate-400 font-medium">
                  Amount
                </label>
                <span className="text-[9px] font-mono text-slate-500">
                  {formatBDT(limits.minTrade)}–{formatBDT(limits.maxTrade)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Decrease amount"
                  onClick={() => stepAmount(-50)}
                  className="w-7 h-7 shrink-0 rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-600 flex items-center justify-center text-slate-200 transition-colors cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <div className="relative flex-1 min-w-0">
                  <span className="absolute left-1.5 top-1/2 -translate-y-1/2 font-mono text-[10.5px] text-slate-400 pointer-events-none">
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
                    className="w-full h-7 bg-[#111827] border border-slate-700/80 focus:border-blue-500 rounded-lg pl-4 pr-1 text-center text-[11.5px] font-mono font-bold tabular-nums text-slate-100 outline-none"
                  />
                </div>
                <button
                  type="button"
                  aria-label="Increase amount"
                  onClick={() => stepAmount(50)}
                  className="w-7 h-7 shrink-0 rounded-lg bg-[#111827] border border-slate-800 hover:border-slate-600 flex items-center justify-center text-slate-200 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1">
                {quickAmounts.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setAmountInput(String(q));
                      setErrorMsg(null);
                    }}
                    className={`h-6 px-0.5 text-[9.5px] font-mono tabular-nums rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      Number(amountInput) === q
                        ? 'bg-slate-800 border-slate-600 text-slate-100'
                        : 'bg-[#111827] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!amountValid && amountInput !== '' && (
            <p className="text-[10.5px] text-rose-400 px-1 leading-tight">
              Amount must be {formatBDT(limits.minTrade)} – {formatBDT(limits.maxTrade)}.
            </p>
          )}

          {/* Compact Payout & Total Return Readout */}
          <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
            <div className="text-slate-400">
              Payout{' '}
              <span className="font-mono font-semibold text-emerald-400">
                +{Math.round(payoutRate * 100)}% (+{formatBDT(netProfit, true)})
              </span>
            </div>
            <div className="text-slate-300 font-medium">
              Return{' '}
              <span className="font-mono font-bold tabular-nums text-slate-100">
                {formatBDT(potentialPayout, true)}
              </span>
            </div>
          </div>

          {/* Alerts */}
          {realModeBlockedReason && (
            <div className="p-1.5 rounded-xl bg-amber-950/35 border border-amber-700/50 text-[10.5px] text-amber-200 flex items-center justify-between gap-2">
              <span className="truncate">{realModeBlockedReason}</span>
              <div className="flex items-center gap-2 shrink-0">
                {walletMode === 'REAL' && (
                  <button
                    type="button"
                    onClick={() => onChangeWalletMode('DEMO')}
                    className="text-blue-300 font-semibold hover:underline cursor-pointer"
                  >
                    DEMO
                  </button>
                )}
                <button
                  type="button"
                  onClick={onNavigateDeposit}
                  className="text-emerald-300 font-semibold hover:underline cursor-pointer"
                >
                  Deposit
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-1.5 rounded-xl bg-rose-950/50 border border-rose-800/60 text-[11px] text-rose-200">
              {errorMsg}
            </div>
          )}
          {feedbackMsg && (
            <div className="p-1.5 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-[10.5px] text-emerald-200 font-mono">
              {feedbackMsg}
            </div>
          )}

          {/* Compact Green BUY & Red SELL Buttons */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={submitting || Boolean(realModeBlockedReason)}
              onClick={() => handleOpenTrade('UP')}
              className="flex items-center justify-center gap-1.5 py-2 min-h-[42px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed text-white font-display font-bold text-sm transition-all whitespace-nowrap cursor-pointer"
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>BUY</span>
            </button>
            <button
              type="button"
              disabled={submitting || Boolean(realModeBlockedReason)}
              onClick={() => handleOpenTrade('DOWN')}
              className="flex items-center justify-center gap-1.5 py-2 min-h-[42px] px-3 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed text-white font-display font-bold text-sm transition-all whitespace-nowrap cursor-pointer"
            >
              <ArrowDownRight className="w-4 h-4" />
              <span>SELL</span>
            </button>
          </div>
        </div>
      </div>

      {/* G. Open, Closed & History Dock Below Trading Interface */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-4 py-2 border-b border-slate-800/80">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { key: 'OPEN', label: `Open (${visibleOpenPositions.length})` },
                { key: 'CLOSED', label: `Closed (${visibleClosedPositions.length})` },
                { key: 'HISTORY', label: `History (${history.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveDockTab(tab.key)}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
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
            {walletMode === 'DEMO'
              ? 'Demo Wallet'
              : `Real Wallet · Avail ${formatBDT(realAvailableBalance)}`}
          </span>
        </div>

        <div className="overflow-x-auto">
          {!userSession ? (
            <div className="p-6 text-center text-xs text-slate-400">
              Sign in to view your live and historical trades.
            </div>
          ) : activeDockTab === 'OPEN' ? (
            visibleOpenPositions.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-500">
                No open positions right now. Choose an expiry and tap BUY or SELL to open a trade.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2 px-3.5 font-medium">Asset</th>
                    <th className="py-2 px-3.5 font-medium">Side</th>
                    <th className="py-2 px-3.5 font-medium text-right">Amount</th>
                    <th className="py-2 px-3.5 font-medium text-right">Entry</th>
                    <th className="py-2 px-3.5 font-medium text-right">Live</th>
                    <th className="py-2 px-3.5 font-medium text-right">End Time</th>
                    <th className="py-2 px-3.5 font-medium text-right">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {visibleOpenPositions.map((pos) => {
                    const remaining = Math.max(0, pos.expires_at - nowSec);
                    const liveP = livePrices[pos.asset_symbol] ?? pos.entry_price;
                    const winning =
                      (pos.direction === 'UP' && liveP > pos.entry_price) ||
                      (pos.direction === 'DOWN' && liveP < pos.entry_price);
                    return (
                      <tr key={`${pos.wallet_type || 'DEMO'}-${pos.id}`} className="hover:bg-slate-800/25">
                        <td className="py-2 px-3.5 font-semibold text-slate-200 whitespace-nowrap">
                          {pos.asset_symbol}
                        </td>
                        <td
                          className={`py-2 px-3.5 font-mono font-bold ${
                            pos.direction === 'UP' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pos.direction === 'UP' ? 'BUY' : 'SELL'}
                        </td>
                        <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-200">
                          {formatBDT(pos.amount)}
                        </td>
                        <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-300">
                          {formatPrice(pos.entry_price)}
                        </td>
                        <td
                          className={`py-2 px-3.5 text-right font-mono tabular-nums ${
                            winning ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatPrice(liveP)}
                        </td>
                        <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-400">
                          {formatClockTime(pos.expires_at)}
                        </td>
                        <td className="py-2 px-3.5 text-right font-mono font-bold tabular-nums text-blue-400">
                          {formatCountdown(remaining)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : activeDockTab === 'CLOSED' ? (
            visibleClosedPositions.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-500">
                No closed positions recorded yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2 px-3.5 font-medium">Asset</th>
                    <th className="py-2 px-3.5 font-medium">Side</th>
                    <th className="py-2 px-3.5 font-medium text-right">Amount</th>
                    <th className="py-2 px-3.5 font-medium text-right">Entry</th>
                    <th className="py-2 px-3.5 font-medium text-right">Exit</th>
                    <th className="py-2 px-3.5 font-medium">Result</th>
                    <th className="py-2 px-3.5 font-medium text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {visibleClosedPositions.map((pos) => (
                    <tr key={`${pos.wallet_type || 'DEMO'}-${pos.id}`} className="hover:bg-slate-800/25">
                      <td className="py-2 px-3.5 font-semibold text-slate-200 whitespace-nowrap">
                        {pos.asset_symbol}
                      </td>
                      <td className="py-2 px-3.5 font-mono text-slate-300">
                        {pos.direction === 'UP' ? 'BUY' : 'SELL'}
                      </td>
                      <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-200">
                        {formatBDT(pos.amount)}
                      </td>
                      <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-400">
                        {formatPrice(pos.entry_price)}
                      </td>
                      <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-300">
                        {pos.exit_price !== null ? formatPrice(pos.exit_price) : '—'}
                      </td>
                      <td
                        className={`py-2 px-3.5 font-semibold ${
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
                        className={`py-2 px-3.5 text-right font-mono tabular-nums ${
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
            <div className="p-5 text-center text-xs text-slate-500">
              Trading history will appear after your first trade settles.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2 px-3.5 font-medium">Closed</th>
                  <th className="py-2 px-3.5 font-medium">Wallet</th>
                  <th className="py-2 px-3.5 font-medium">Asset</th>
                  <th className="py-2 px-3.5 font-medium">Side</th>
                  <th className="py-2 px-3.5 font-medium text-right">Amount</th>
                  <th className="py-2 px-3.5 font-medium">Outcome</th>
                  <th className="py-2 px-3.5 font-medium text-right">P&amp;L</th>
                  <th className="py-2 px-3.5 font-medium text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-800/25">
                    <td className="py-2 px-3.5 font-mono text-slate-400 whitespace-nowrap">
                      {h.closed_at}
                    </td>
                    <td className="py-2 px-3.5 text-slate-300">{h.wallet_type}</td>
                    <td className="py-2 px-3.5 font-semibold text-slate-200">{h.asset_symbol}</td>
                    <td className="py-2 px-3.5 font-mono text-slate-300">
                      {h.direction === 'UP' ? 'BUY' : 'SELL'}
                    </td>
                    <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-200">
                      {formatBDT(h.amount)}
                    </td>
                    <td
                      className={`py-2 px-3.5 font-semibold ${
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
                      className={`py-2 px-3.5 text-right font-mono tabular-nums ${
                        h.profit_loss >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {h.profit_loss >= 0 ? '+' : ''}
                      {formatBDT(h.profit_loss, true)}
                    </td>
                    <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-200">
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
                Select Trading Market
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
                  placeholder="Search EUR/USD, BTC/USD, Gold..."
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
