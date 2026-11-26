import { useCallback, useEffect, useState } from 'react';
import { api, formatBDT, getUserToken, setUserToken } from './api';
import type { AppNotification, Candle, PublicConfig, UserSessionData } from './types';
import { TradingTerminal } from './components/TradingTerminal';
import { DepositPage } from './components/DepositPage';
import { WalletPage } from './components/WalletPage';
import { NotificationsPanel } from './components/NotificationsPanel';
import { AdminPortal } from './components/AdminPortal';
import { UserAuthModal } from './components/UserAuthModal';

type AppTab = 'TERMINAL' | 'DEPOSIT' | 'WALLETS' | 'NOTIFICATIONS' | 'ADMIN';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('TERMINAL');
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [selectedSymbol, setSelectedSymbol] = useState<string>('EUR/USD');
  const [candlesBySymbol, setCandlesBySymbol] = useState<Record<string, Candle[]>>({});
  const [userSession, setUserSession] = useState<UserSessionData | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);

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

  const fetchUserSession = useCallback(async () => {
    if (!getUserToken()) {
      setUserSession(null);
      setNotifications([]);
      return;
    }
    try {
      const [me, notif] = await Promise.all([api.user.me(), api.user.getNotifications()]);
      setUserSession(me);
      setNotifications(notif.notifications);
    } catch {
      setUserToken(null);
      setUserSession(null);
    }
  }, []);

  const fetchCandlesForSymbol = useCallback(async (sym: string) => {
    try {
      const res = await api.public.getCandles(sym);
      setCandlesBySymbol((prev) => ({ ...prev, [sym]: res.candles }));
    } catch {
      // handled cleanly
    }
  }, []);

  // Initial load + auto-connect demo session (`trader123`) so terminal is immediately interactive
  useEffect(() => {
    (async () => {
      await fetchPublicConfig();
      try {
        const res = await api.user.demoSession();
        setUserToken(res.token);
        await fetchUserSession();
      } catch {
        // user can sign in manually
      }
    })();
  }, []);

  useEffect(() => {
    if (selectedSymbol) {
      fetchCandlesForSymbol(selectedSymbol);
    }
  }, [selectedSymbol, fetchCandlesForSymbol]);

  // Real-time WebSocket stream for live prices, candlesticks, and trade settlements
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'market:snapshot' && msg.prices) {
          setLivePrices(msg.prices);
        } else if (msg.type === 'market:tick' && Array.isArray(msg.updates)) {
          const priceUpdates: Record<string, number> = {};
          setCandlesBySymbol((prev) => {
            const next = { ...prev };
            for (const u of msg.updates) {
              priceUpdates[u.symbol] = u.price;
              const existing = next[u.symbol];
              if (existing && existing.length > 0) {
                const last = existing[existing.length - 1];
                if (last.timestamp === u.candle.timestamp) {
                  next[u.symbol] = [...existing.slice(0, -1), u.candle];
                } else {
                  next[u.symbol] = [...existing.slice(-139), u.candle];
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

    return () => {
      ws.close();
    };
  }, [fetchUserSession]);

  const unreadNotifs = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="min-h-screen bg-[#0A0E17] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-800/80 bg-[#0D1320]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('TERMINAL')}
            className="text-lg font-display font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            TRADERX BD
          </button>

          {/* Zone 2: 5 concise single-line navigation links */}
          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto text-sm font-medium">
            {(
              [
                { key: 'TERMINAL', label: 'Terminal' },
                { key: 'DEPOSIT', label: 'Deposit' },
                { key: 'WALLETS', label: 'Wallets' },
                {
                  key: 'NOTIFICATIONS',
                  label: unreadNotifs > 0 ? `Alerts (${unreadNotifs})` : 'Alerts',
                },
                { key: 'ADMIN', label: 'Admin' },
              ] as const
            ).map((nav) => (
              <button
                key={nav.key}
                type="button"
                onClick={() => setActiveTab(nav.key)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === nav.key
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {nav.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            {userSession ? (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-mono font-semibold text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                {userSession.user.username} · {formatBDT(userSession.demoAccount.balance)}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Environment & Compliance Strip (inside workspace, never in header) */}
        {config?.compliance.platformNotice && activeTab !== 'ADMIN' && (
          <div className="px-4 py-2.5 rounded-lg bg-[#111827] border border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span>{config.compliance.platformNotice}</span>
            {userSession && (
              <span className="font-mono tabular-nums text-slate-400">
                Demo: {formatBDT(userSession.demoAccount.balance, true)} · Real:{' '}
                {formatBDT(userSession.realWallet.balance, true)} (
                {userSession.realWallet.is_unlocked && config.compliance.realMoneyEnabled
                  ? 'Unlocked'
                  : 'Locked'}
                )
              </span>
            )}
          </div>
        )}

        {activeTab === 'TERMINAL' && config && (
          <TradingTerminal
            assets={config.assets}
            livePrices={livePrices}
            limits={config.limits}
            compliance={config.compliance}
            userSession={userSession}
            onRequireAuth={() => setAuthModalOpen(true)}
            onRefreshUser={fetchUserSession}
            candlesBySymbol={candlesBySymbol}
            selectedSymbol={selectedSymbol}
            onSelectSymbol={setSelectedSymbol}
          />
        )}

        {activeTab === 'DEPOSIT' && config && (
          <DepositPage
            paymentMethods={config.paymentMethods}
            limits={config.limits}
            compliance={config.compliance}
            userSession={userSession}
            onRequireAuth={() => setAuthModalOpen(true)}
            onRefreshUser={fetchUserSession}
          />
        )}

        {activeTab === 'WALLETS' && config && (
          <WalletPage
            userSession={userSession}
            paymentMethods={config.paymentMethods}
            limits={config.limits}
            compliance={config.compliance}
            onRequireAuth={() => setAuthModalOpen(true)}
            onRefreshUser={fetchUserSession}
            onNavigateDeposit={() => setActiveTab('DEPOSIT')}
          />
        )}

        {activeTab === 'NOTIFICATIONS' && (
          <NotificationsPanel
            notifications={notifications}
            onMarkAllRead={async () => {
              await api.user.markNotificationRead();
              fetchUserSession();
            }}
            onMarkOneRead={async (id) => {
              await api.user.markNotificationRead(id);
              fetchUserSession();
            }}
          />
        )}

        {activeTab === 'ADMIN' && (
          <AdminPortal onPublicConfigChanged={fetchPublicConfig} />
        )}
      </main>

      <UserAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={fetchUserSession}
      />
    </div>
  );
}
