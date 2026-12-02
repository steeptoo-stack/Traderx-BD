import { useCallback, useEffect, useRef, useState } from 'react';
import { Award, HelpCircle, Home, Lock, MessageSquare, ShieldCheck, User } from 'lucide-react';
import {
  api,
  formatBDT,
  getUserToken,
  getWebSocketUrl,
  setOnUserAuthInvalidated,
  setUserToken,
} from './api';
import {
  aggregateCandlesByInterval,
  DEFAULT_CANDLE_TIMEFRAME,
  TIMEFRAME_SECONDS_MAP,
} from './timeframes';
import type {
  AppNotification,
  Candle,
  CandleTimeframe,
  PublicConfig,
  SupportTicket,
  UserSessionData,
} from './types';
import { TradingTerminal } from './components/TradingTerminal';
import { DepositPage } from './components/DepositPage';
import { WithdrawalPage } from './components/WithdrawalPage';
import { ProfilePage } from './components/ProfilePage';
import { SupportPage } from './components/SupportPage';
import { RewardsPage } from './components/RewardsPage';
import { NotificationsPanel } from './components/NotificationsPanel';
import { AdminPortal } from './components/AdminPortal';
import { UserAuthModal } from './components/UserAuthModal';
import { ForgotPasswordPage } from './components/ForgotPasswordPage';
import { ResetPasswordPage } from './components/ResetPasswordPage';

type AppTab =
  | 'HOME'
  | 'SUPPORT'
  | 'PROFILE'
  | 'REWARDS'
  | 'MESSAGES'
  | 'DEPOSIT'
  | 'WITHDRAW'
  | 'ADMIN'
  | 'FORGOT_PASSWORD'
  | 'RESET_PASSWORD';

interface CandleSeriesState {
  candles: Candle[];
  hasSufficientHistory: boolean;
  loading?: boolean;
}

function getInitialTabFromPath(): AppTab {
  if (typeof window !== 'undefined') {
    const path = window.location.pathname;
    if (path.startsWith('/admin')) return 'ADMIN';
    if (path.startsWith('/forgot-password')) return 'FORGOT_PASSWORD';
    if (path.startsWith('/reset-password')) return 'RESET_PASSWORD';
  }
  return 'HOME';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(getInitialTabFromPath);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [serverTimeOffsetSec, setServerTimeOffsetSec] = useState<number>(0);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('EUR/USD');
  const [selectedTimeframe, setSelectedTimeframe] = useState<CandleTimeframe>(
    DEFAULT_CANDLE_TIMEFRAME
  );
  const [candlesByKey, setCandlesByKey] = useState<Record<string, CandleSeriesState>>({});
  const [userSession, setUserSession] = useState<UserSessionData | null>(null);
  const [walletMode, setWalletMode] = useState<'DEMO' | 'REAL'>('DEMO');
  const [checkingAuth, setCheckingAuth] = useState<boolean>(true);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);

  const isAuthenticated = Boolean(userSession);
  const latestSelectionRef = useRef({ symbol: selectedSymbol, timeframe: selectedTimeframe });
  latestSelectionRef.current = { symbol: selectedSymbol, timeframe: selectedTimeframe };

  const navigateTab = useCallback((tab: AppTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const targetPath =
        tab === 'ADMIN'
          ? '/admin'
          : tab === 'FORGOT_PASSWORD'
          ? '/forgot-password'
          : tab === 'RESET_PASSWORD'
          ? '/reset-password'
          : '/';
      if (window.location.pathname !== targetPath || (targetPath === '/' && window.location.search)) {
        window.history.pushState({ tab }, '', targetPath);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setActiveTab(getInitialTabFromPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const fetchPublicConfig = useCallback(async () => {
    try {
      const data = await api.public.getConfig();
      setConfig(data);
      setLivePrices((prev) => ({ ...data.livePrices, ...prev }));
      if (data.assets.length > 0 && !data.assets.some((a) => a.symbol === selectedSymbol)) {
        setSelectedSymbol(data.assets[0].symbol);
      }
    } catch {
      // handled cleanly
    }
  }, [selectedSymbol]);

  const invalidateLocalSession = useCallback(() => {
    setUserToken(null);
    setUserSession(null);
    setNotifications([]);
    setSupportTickets([]);
  }, []);

  const fetchUserSession = useCallback(async () => {
    if (!getUserToken()) {
      const refreshed = await api.user.refreshSession();
      if (!refreshed.authenticated) {
        if (!refreshed.transientError) {
          invalidateLocalSession();
        }
        return false;
      }
    }
    try {
      const me = await api.user.me();
      setUserSession(me);
      const [notifRes, supRes] = await Promise.all([
        api.user.getNotifications().catch(() => null),
        api.user.getSupportTickets().catch(() => null),
      ]);
      if (notifRes) setNotifications(notifRes.notifications);
      if (supRes) setSupportTickets(supRes.tickets);
      return true;
    } catch (err: unknown) {
      const apiErr = err as Error & { status?: number };
      if (apiErr?.status === 401 || apiErr?.status === 403) {
        invalidateLocalSession();
      }
      return false;
    }
  }, [invalidateLocalSession]);

  const handleLogout = useCallback(() => {
    void api.user.logout().catch(() => {});
    invalidateLocalSession();
    navigateTab('HOME');
  }, [invalidateLocalSession, navigateTab]);

  const fetchCandlesForSymbol = useCallback(async (sym: string, tf: CandleTimeframe) => {
    const key = `${sym}:${tf}`;
    setCandlesByKey((prev) => {
      if (prev[key]) {
        return { ...prev, [key]: { ...prev[key], loading: true } };
      }
      // Instant local preview from cached 5s base candles while full server series fetches
      const base5s = prev[`${sym}:5s`]?.candles;
      if (base5s && base5s.length > 0) {
        const aggregated = aggregateCandlesByInterval(
          base5s,
          TIMEFRAME_SECONDS_MAP[tf],
          200
        );
        return {
          ...prev,
          [key]: {
            candles: aggregated,
            hasSufficientHistory: aggregated.length >= 2,
            loading: true,
          },
        };
      }
      return {
        ...prev,
        [key]: { candles: [], hasSufficientHistory: true, loading: true },
      };
    });

    try {
      const res = await api.public.getCandles(sym, tf);
      if (typeof res.serverTime === 'number') {
        setServerTimeOffsetSec(res.serverTime - Math.floor(Date.now() / 1000));
      }
      setCandlesByKey((prev) => ({
        ...prev,
        [key]: {
          candles: Array.isArray(res.candles) ? res.candles : [],
          hasSufficientHistory: Boolean(res.hasSufficientHistory),
          loading: false,
        },
      }));
    } catch {
      setCandlesByKey((prev) => ({
        ...prev,
        [key]: {
          candles: prev[key]?.candles || [],
          hasSufficientHistory: false,
          loading: false,
        },
      }));
    }
  }, []);

  useEffect(() => {
    setOnUserAuthInvalidated(() => {
      invalidateLocalSession();
    });
    return () => setOnUserAuthInvalidated(null);
  }, [invalidateLocalSession]);

  // Initial load: fetch public config and restore persistent HttpOnly session cookie if present
  useEffect(() => {
    let active = true;
    (async () => {
      await fetchPublicConfig();
      if (!getUserToken()) {
        let refreshResult = await api.user.refreshSession();
        if (!refreshResult.authenticated && refreshResult.transientError) {
          await new Promise((resolve) => setTimeout(resolve, 900));
          if (active) {
            refreshResult = await api.user.refreshSession();
          }
        }
      }
      if (getUserToken()) {
        await fetchUserSession();
      }
      if (active) {
        setCheckingAuth(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchPublicConfig, fetchUserSession]);

  useEffect(() => {
    if (isAuthenticated && selectedSymbol) {
      fetchCandlesForSymbol(selectedSymbol, selectedTimeframe);
    }
  }, [isAuthenticated, selectedSymbol, selectedTimeframe, fetchCandlesForSymbol]);

  useEffect(() => {
    if (activeTab === 'DEPOSIT' || activeTab === 'WITHDRAW') {
      void fetchPublicConfig();
    }
  }, [activeTab, fetchPublicConfig]);

  // Real-time WebSocket stream with automatic HTTP polling fallback if WS is unavailable
  useEffect(() => {
    if (!isAuthenticated) return;
    let wsOpen = false;
    let disposed = false;
    const ws = new WebSocket(getWebSocketUrl());

    ws.onopen = () => {
      wsOpen = true;
    };

    ws.onclose = () => {
      wsOpen = false;
    };

    ws.onerror = () => {
      wsOpen = false;
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'market:snapshot' && msg.prices) {
          setLivePrices(msg.prices);
        } else if (msg.type === 'market:tick' && Array.isArray(msg.updates)) {
          if (typeof msg.serverTime === 'number') {
            setServerTimeOffsetSec(msg.serverTime - Math.floor(Date.now() / 1000));
          }
          const priceUpdates: Record<string, number> = {};
          setCandlesByKey((prev) => {
            const next = { ...prev };
            for (const u of msg.updates) {
              priceUpdates[u.symbol] = u.price;
              const prefix = `${u.symbol}:`;
              for (const key of Object.keys(next)) {
                if (!key.startsWith(prefix)) continue;
                const tf = key.slice(prefix.length) as CandleTimeframe;
                const intervalSec = TIMEFRAME_SECONDS_MAP[tf];
                if (!intervalSec) continue;

                const series = next[key];
                const existing = series.candles;
                const tickTs = u.candle.timestamp;
                const bucketTs = Math.floor(tickTs / intervalSec) * intervalSec;

                if (existing.length > 0) {
                  const last = existing[existing.length - 1];
                  if (last.timestamp === bucketTs) {
                    const updatedCandle: Candle = {
                      timestamp: bucketTs,
                      open: last.open,
                      high: Math.max(last.high, u.candle.high, u.price),
                      low: Math.min(last.low, u.candle.low, u.price),
                      close: u.price,
                      volume: last.volume + 5,
                    };
                    next[key] = {
                      ...series,
                      candles: [...existing.slice(0, -1), updatedCandle],
                    };
                  } else if (bucketTs > last.timestamp) {
                    const newCandle: Candle = {
                      timestamp: bucketTs,
                      open: last.close,
                      high: Math.max(last.close, u.candle.high, u.price),
                      low: Math.min(last.close, u.candle.low, u.price),
                      close: u.price,
                      volume: u.candle.volume,
                    };
                    const updatedList = [...existing.slice(-199), newCandle];
                    next[key] = {
                      ...series,
                      candles: updatedList,
                      hasSufficientHistory: updatedList.length >= 2,
                    };
                  }
                } else {
                  const initialCandle: Candle = {
                    timestamp: bucketTs,
                    open: u.candle.open,
                    high: Math.max(u.candle.high, u.price),
                    low: Math.min(u.candle.low, u.price),
                    close: u.price,
                    volume: u.candle.volume,
                  };
                  next[key] = {
                    ...series,
                    candles: [initialCandle],
                    hasSufficientHistory: false,
                  };
                }
              }
            }
            return next;
          });
          setLivePrices((prev) => ({ ...prev, ...priceUpdates }));
        } else if (msg.type === 'trade:settled') {
          fetchUserSession();
        }
      } catch {
        // ignore malformed frames
      }
    };

    const fallbackPollId = setInterval(() => {
      const { symbol, timeframe } = latestSelectionRef.current;
      if (!wsOpen && !disposed && symbol) {
        fetchCandlesForSymbol(symbol, timeframe);
      }
    }, 5000);

    return () => {
      disposed = true;
      clearInterval(fallbackPollId);
      ws.close();
    };
  }, [isAuthenticated, fetchUserSession, fetchCandlesForSymbol]);

  const unreadNotifs = notifications.filter((n) => !n.is_read).length;

  // Standalone white-surface recovery pages
  if (activeTab === 'FORGOT_PASSWORD') {
    return <ForgotPasswordPage onBackToSignIn={() => navigateTab('HOME')} />;
  }

  if (activeTab === 'RESET_PASSWORD') {
    return (
      <ResetPasswordPage
        onBackToSignIn={() => navigateTab('HOME')}
        onRequestNewLink={() => navigateTab('FORGOT_PASSWORD')}
      />
    );
  }

  // Standalone Admin Portal (/admin)
  if (activeTab === 'ADMIN') {
    return (
      <div className="min-h-screen bg-[#0A0E17] text-slate-100 flex flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0D1320]/95 backdrop-blur-md">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-12 sm:h-14 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => navigateTab('HOME')}
              className="text-base sm:text-lg font-display font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              TRADERX BD
            </button>
            <button
              type="button"
              onClick={() => navigateTab('HOME')}
              className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
            >
              Back to Platform
            </button>
          </div>
        </header>
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 pb-10">
          <AdminPortal onPublicConfigChanged={fetchPublicConfig} />
        </main>
      </div>
    );
  }

  // Unauthenticated entry: always render clean white Login / Registration page immediately
  if (!userSession) {
    if (checkingAuth) {
      return (
        <div className="min-h-screen w-full bg-[#FFFFFF] text-slate-900 flex items-center justify-center">
          <div className="text-center space-y-2">
            <div className="w-8 h-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin mx-auto" />
            <p className="text-xs font-medium text-slate-500">Loading TRADERX BD...</p>
          </div>
        </div>
      );
    }
    return (
      <UserAuthModal
        open={true}
        onClose={() => {}}
        onAuthenticated={async () => {
          await Promise.all([fetchPublicConfig(), fetchUserSession()]);
          navigateTab('HOME');
        }}
        onForgotPassword={() => navigateTab('FORGOT_PASSWORD')}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0E17] text-slate-100 flex flex-col">
      {/* Compact 3-Zone Top Header Bar with Brand, Wallet Selector & Deposit */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0D1320]/95 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-2.5 sm:px-6 h-12 sm:h-[52px] flex items-center justify-between gap-2">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigateTab('HOME')}
            className="text-xs sm:text-base font-display font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            TRADERX BD
          </button>

          {/* Zone 2: Desktop Quick Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                { key: 'HOME', label: 'Home' },
                { key: 'DEPOSIT', label: 'Deposit' },
                { key: 'WITHDRAW', label: 'Withdraw' },
                { key: 'PROFILE', label: 'Profile' },
                { key: 'ADMIN', label: 'Admin' },
              ] as const
            ).map((nav) => (
              <button
                key={nav.key}
                type="button"
                onClick={() => navigateTab(nav.key)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === nav.key
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {nav.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Compact Header DEMO / REAL Wallet Selector + Deposit CTA */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div
              role="group"
              aria-label="Wallet selector"
              className="grid grid-cols-2 p-0.5 bg-[#0A0E17] border border-slate-800 rounded-xl shrink-0"
            >
              <button
                type="button"
                onClick={() => setWalletMode('DEMO')}
                className={`px-1.5 sm:px-2.5 py-0.5 sm:py-1 min-h-[30px] sm:min-h-[34px] rounded-lg text-left transition-colors cursor-pointer ${
                  walletMode === 'DEMO'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="text-[8px] sm:text-[8.5px] font-semibold uppercase tracking-wider leading-none opacity-90">
                  DEMO
                </div>
                <div className="text-[10px] sm:text-[11px] font-mono font-bold tabular-nums leading-tight mt-0.5 whitespace-nowrap">
                  {formatBDT(userSession.demoAccount.balance)}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setWalletMode('REAL')}
                className={`px-1.5 sm:px-2.5 py-0.5 sm:py-1 min-h-[30px] sm:min-h-[34px] rounded-lg text-left transition-colors cursor-pointer ${
                  walletMode === 'REAL'
                    ? userSession.realWallet.is_unlocked === 1
                      ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-0.5 text-[8px] sm:text-[8.5px] font-semibold uppercase tracking-wider leading-none">
                  {userSession.realWallet.is_unlocked === 1 ? (
                    <ShieldCheck className="w-2.5 h-2.5 text-emerald-400" />
                  ) : (
                    <Lock className="w-2.5 h-2.5" />
                  )}
                  <span>REAL</span>
                </div>
                <div className="text-[10px] sm:text-[11px] font-mono font-bold tabular-nums leading-tight mt-0.5 whitespace-nowrap">
                  {formatBDT(
                    Math.max(
                      0,
                      userSession.realWallet.balance - (userSession.realWallet.locked_balance || 0)
                    )
                  )}
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => navigateTab('DEPOSIT')}
              className="px-2.5 sm:px-3.5 py-1.5 min-h-[32px] sm:min-h-[36px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-[11px] sm:text-xs font-display font-bold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Deposit
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-2 sm:px-6 py-1.5 sm:py-3 space-y-2 pb-20 sm:pb-24">
        {activeTab === 'HOME' && config && (
          <TradingTerminal
            assets={config.assets}
            livePrices={livePrices}
            limits={config.limits}
            compliance={config.compliance}
            userSession={userSession}
            walletMode={walletMode}
            onChangeWalletMode={setWalletMode}
            serverTimeOffsetSec={serverTimeOffsetSec}
            onRequireAuth={invalidateLocalSession}
            onRefreshUser={fetchUserSession}
            candlesByKey={candlesByKey}
            selectedSymbol={selectedSymbol}
            onSelectSymbol={setSelectedSymbol}
            selectedTimeframe={selectedTimeframe}
            onSelectTimeframe={setSelectedTimeframe}
            onNavigateDeposit={() => navigateTab('DEPOSIT')}
          />
        )}

        {activeTab === 'DEPOSIT' && config && (
          <DepositPage
            paymentMethods={config.paymentMethods}
            limits={config.limits}
            compliance={config.compliance}
            userSession={userSession}
            onRequireAuth={invalidateLocalSession}
            onRefreshUser={fetchUserSession}
            onNavigateHome={() => navigateTab('HOME')}
          />
        )}

        {activeTab === 'WITHDRAW' && config && (
          <WithdrawalPage
            userSession={userSession}
            paymentMethods={config.paymentMethods}
            limits={config.limits}
            compliance={config.compliance}
            onRequireAuth={invalidateLocalSession}
            onRefreshUser={fetchUserSession}
            onNavigateProfile={() => navigateTab('PROFILE')}
          />
        )}

        {activeTab === 'PROFILE' && config && (
          <ProfilePage
            userSession={userSession}
            compliance={config.compliance}
            onRequireAuth={invalidateLocalSession}
            onRefreshUser={fetchUserSession}
            onLogout={handleLogout}
            onNavigateHome={() => navigateTab('HOME')}
            onNavigateDeposit={() => navigateTab('DEPOSIT')}
            onNavigateWithdraw={() => navigateTab('WITHDRAW')}
            onNavigateAdmin={() => navigateTab('ADMIN')}
          />
        )}

        {activeTab === 'SUPPORT' && (
          <SupportPage userSession={userSession} onRequireAuth={invalidateLocalSession} />
        )}

        {activeTab === 'REWARDS' && (
          <RewardsPage userSession={userSession} onRequireAuth={invalidateLocalSession} />
        )}

        {activeTab === 'MESSAGES' && (
          <NotificationsPanel
            notifications={notifications}
            supportTickets={supportTickets}
            onMarkAllRead={async () => {
              await api.user.markNotificationRead();
              fetchUserSession();
            }}
            onMarkOneRead={async (id) => {
              await api.user.markNotificationRead(id);
              fetchUserSession();
            }}
            onNavigateSupport={() => navigateTab('SUPPORT')}
          />
        )}
      </main>

      {/* Fixed 5-Item Bottom Navigation Bar */}
      <nav
        aria-label="Primary bottom navigation"
        className="fixed bottom-0 left-0 right-0 z-40 h-14 sm:h-16 bg-[#0D1320]/95 backdrop-blur-md border-t border-slate-800/80"
      >
        <div className="max-w-3xl mx-auto h-full grid grid-cols-5">
          {(
            [
              { key: 'HOME', label: 'Home', icon: Home },
              { key: 'SUPPORT', label: 'Help', icon: HelpCircle },
              { key: 'PROFILE', label: 'Profile', icon: User },
              { key: 'REWARDS', label: 'Rewards', icon: Award },
              {
                key: 'MESSAGES',
                label: unreadNotifs > 0 ? `Messages (${unreadNotifs})` : 'Messages',
                icon: MessageSquare,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigateTab(item.key)}
                className={`flex flex-col items-center justify-center gap-0.5 sm:gap-1 min-h-[44px] px-1 transition-colors cursor-pointer ${
                  isActive ? 'text-blue-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
                <span className="text-[10px] sm:text-[11px] font-medium truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
