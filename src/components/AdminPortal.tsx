import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  CheckCircle2,
  CreditCard,
  FileText,
  LayoutDashboard,
  Lock,
  LogOut,
  QrCode,
  RefreshCw,
  Scale,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wallet,
} from 'lucide-react';
import { api, formatBDT, getAdminToken, setAdminToken, setOnAdminAuthInvalidated } from '../api';
import type {
  AccountStatusAuditLog,
  AdminDashboardStats,
  AdminUserRecord,
  AppNotification,
  Asset,
  BalanceAdjustment,
  DepositRequest,
  PaymentMethod,
  RealWalletLedgerEntry,
  SupportTicket,
  TradePosition,
  UserSummaryMetrics,
  WithdrawalRequest,
} from '../types';
import { AdminAuthGate } from './AdminAuthGate';
import {
  AdminBalanceView,
  AdminDepositsView,
  AdminPaymentMethodsView,
  AdminQrView,
} from './AdminFinanceViews';
import {
  AdminAuditLogsView,
  AdminNotificationsView,
  AdminSecurityView,
  AdminSettingsView,
  AdminTradesView,
  AdminUsersView,
  AdminWithdrawalsView,
} from './AdminOperationsViews';

type AdminSection =
  | 'DASHBOARD'
  | 'USERS'
  | 'DEPOSITS'
  | 'PAYMENT_METHODS'
  | 'QR_CODES'
  | 'BALANCE_MANAGEMENT'
  | 'WITHDRAWALS'
  | 'TRADING_HISTORY'
  | 'KYC'
  | 'NOTIFICATIONS'
  | 'SECURITY'
  | 'AUDIT_LOGS'
  | 'PLATFORM_SETTINGS'
  | 'DEPOSIT_LIMITS'
  | 'TRADING_LIMITS';

const NAV_ITEMS: Array<{ key: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'DASHBOARD', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'USERS', label: 'Users', icon: Users },
  { key: 'DEPOSITS', label: 'Deposit Requests', icon: CheckCircle2 },
  { key: 'PAYMENT_METHODS', label: 'Payment Methods', icon: CreditCard },
  { key: 'QR_CODES', label: 'QR Code Management', icon: QrCode },
  { key: 'BALANCE_MANAGEMENT', label: 'Wallet Management', icon: Wallet },
  { key: 'WITHDRAWALS', label: 'Withdrawal Requests', icon: Scale },
  { key: 'TRADING_HISTORY', label: 'Trading History', icon: Activity },
  { key: 'KYC', label: 'Account Verification', icon: ShieldCheck },
  { key: 'NOTIFICATIONS', label: 'Notifications', icon: Bell },
  { key: 'SECURITY', label: 'Admin Security', icon: Lock },
  { key: 'AUDIT_LOGS', label: 'Audit Logs', icon: FileText },
  { key: 'PLATFORM_SETTINGS', label: 'Platform Settings', icon: Settings },
  { key: 'DEPOSIT_LIMITS', label: 'Deposit & Withdrawal Limits', icon: SlidersHorizontal },
  { key: 'TRADING_LIMITS', label: 'Trading Limits', icon: SlidersHorizontal },
];

export const AdminPortal: React.FC<{ onPublicConfigChanged: () => void }> = ({
  onPublicConfigChanged,
}) => {
  const [adminUser, setAdminUser] = useState<AdminUserRecord | null>(null);
  const [checkingAdminAuth, setCheckingAdminAuth] = useState<boolean>(true);
  const [section, setSection] = useState<AdminSection>('DASHBOARD');

  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [recentDeposits, setRecentDeposits] = useState<DepositRequest[]>([]);
  const [recentAudits, setRecentAudits] = useState<Array<Record<string, unknown>>>([]);
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [userSummary, setUserSummary] = useState<UserSummaryMetrics | null>(null);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [depositStatusFilter, setDepositStatusFilter] = useState('ALL');
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [qrCodes, setQrCodes] = useState<
    Array<{
      id: number;
      payment_method_id: number;
      payment_method_name: string;
      label: string;
      image_data_url: string;
      is_active: number;
      uploaded_by_username: string;
      created_at: string;
    }>
  >([]);
  const [adjustments, setAdjustments] = useState<BalanceAdjustment[]>([]);
  const [walletLedger, setWalletLedger] = useState<RealWalletLedgerEntry[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [trades, setTrades] = useState<TradePosition[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [admins, setAdmins] = useState<AdminUserRecord[]>([]);
  const [roles, setRoles] = useState<Array<{ id: number; name: string; description: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [accountStatusLogs, setAccountStatusLogs] = useState<AccountStatusAuditLog[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [assets, setAssets] = useState<Asset[]>([]);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [loadingSection, setLoadingSection] = useState(false);

  const loadSectionData = async (sec: AdminSection = section) => {
    if (!adminUser) return;
    setSectionError(null);
    setLoadingSection(true);
    try {
      if (sec === 'DASHBOARD') {
        const res = await api.admin.getDashboard();
        setStats(res.stats);
        setRecentDeposits(res.recentDeposits);
        setRecentAudits(res.recentAudits);
      } else if (sec === 'USERS' || sec === 'KYC') {
        const res = await api.admin.getUsers();
        setUsers(res.users);
        setUserSummary(res.summary ?? null);
      } else if (sec === 'DEPOSITS') {
        const res = await api.admin.getDeposits(depositStatusFilter);
        setDeposits(res.deposits);
      } else if (sec === 'PAYMENT_METHODS' || sec === 'QR_CODES') {
        const res = await api.admin.getPaymentMethods();
        setPaymentMethods(res.methods);
        setQrCodes(res.qrCodes);
      } else if (sec === 'BALANCE_MANAGEMENT') {
        const [uRes, bRes, lRes] = await Promise.all([
          api.admin.getUsers(),
          api.admin.getBalanceHistory(),
          api.admin.getWalletLedger(),
        ]);
        setUsers(uRes.users);
        setUserSummary(uRes.summary ?? null);
        setAdjustments(bRes.adjustments);
        setWalletLedger(lRes.ledger);
      } else if (sec === 'WITHDRAWALS') {
        const res = await api.admin.getWithdrawals();
        setWithdrawals(res.withdrawals);
      } else if (sec === 'TRADING_HISTORY') {
        const res = await api.admin.getTrades();
        setTrades(res.trades);
      } else if (sec === 'NOTIFICATIONS') {
        const [nRes, sRes] = await Promise.all([
          api.admin.getNotifications(),
          api.admin.getSupportTickets(),
        ]);
        setNotifications(nRes.notifications);
        setSupportTickets(sRes.tickets);
      } else if (sec === 'SECURITY') {
        const res = await api.admin.getAdmins();
        setAdmins(res.admins);
        setRoles(res.roles);
      } else if (sec === 'AUDIT_LOGS') {
        const [auditRes, statusAuditRes] = await Promise.all([
          api.admin.getAuditLogs(),
          api.admin.getAccountStatusLogs().catch(() => ({ logs: [] as AccountStatusAuditLog[] })),
        ]);
        setAuditLogs(auditRes.logs);
        setAccountStatusLogs(statusAuditRes.logs);
      } else if (
        sec === 'PLATFORM_SETTINGS' ||
        sec === 'DEPOSIT_LIMITS' ||
        sec === 'TRADING_LIMITS'
      ) {
        const res = await api.admin.getSettings();
        setSettings(res.settings);
        setAssets(res.assets);
      }
    } catch (err: unknown) {
      const apiErr = err as Error & { status?: number };
      if (apiErr?.status === 401) {
        setAdminToken(null);
        setAdminUser(null);
        return;
      }
      setSectionError(
        apiErr instanceof Error ? apiErr.message : 'Failed to load administrator data.'
      );
    } finally {
      setLoadingSection(false);
    }
  };

  useEffect(() => {
    setOnAdminAuthInvalidated(() => {
      setAdminToken(null);
      setAdminUser(null);
    });
    return () => setOnAdminAuthInvalidated(null);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (getAdminToken()) {
          const me = await api.admin.me();
          if (active && me?.admin) {
            setAdminUser(me.admin);
          }
          return;
        }
        let refreshed = await api.admin.refreshSession();
        if (!refreshed.authenticated && refreshed.transientError) {
          await new Promise((resolve) => setTimeout(resolve, 900));
          if (active) {
            refreshed = await api.admin.refreshSession();
          }
        }
        if (active && refreshed.authenticated && refreshed.admin) {
          setAdminUser(refreshed.admin);
        }
      } catch {
        // Admin auth gate remains visible if session cannot be restored
      } finally {
        if (active) {
          setCheckingAdminAuth(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (adminUser) {
      loadSectionData(section);
    }
  }, [adminUser, section, depositStatusFilter]);

  if (!adminUser) {
    if (checkingAdminAuth) {
      return (
        <div className="py-16 flex items-center justify-center">
          <div className="text-center space-y-2">
            <div className="w-7 h-7 rounded-full border-2 border-blue-500 border-t-transparent animate-spin mx-auto" />
            <p className="text-xs font-medium text-slate-400">Verifying administrator session...</p>
          </div>
        </div>
      );
    }
    return (
      <div className="py-6">
        <AdminAuthGate
          onAuthenticated={(adm) => {
            setAdminUser(adm);
          }}
        />
      </div>
    );
  }

  const refreshAndSyncPublic = async () => {
    await loadSectionData(section);
    onPublicConfigChanged();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Admin 15-Section Sidebar */}
      <aside className="lg:col-span-3 xl:col-span-2 bg-[#111827] border border-slate-800/80 rounded-lg p-3 space-y-3">
        <div className="px-2 py-2 border-b border-slate-800/80">
          <div className="text-xs font-display font-bold text-slate-100 truncate">
            {adminUser.username}
          </div>
          <div className="text-[11px] font-mono text-blue-400">{adminUser.roleName}</div>
        </div>

        <nav className="space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs transition-colors text-left ${
                  active
                    ? 'bg-blue-600/20 text-blue-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="pt-2 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => {
              void api.admin.logout().catch(() => {});
              setAdminToken(null);
              setAdminUser(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-xs text-rose-400 hover:bg-rose-950/30 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out Admin</span>
          </button>
        </div>
      </aside>

      {/* Main Admin Workspace */}
      <div className="lg:col-span-9 xl:col-span-10 space-y-5">
        <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-300">
            <span className="font-mono font-semibold text-slate-100">{adminUser.username}</span>
            <span className="text-slate-600">|</span>
            <span className="font-mono text-blue-300">{adminUser.roleName}</span>
            <span className="text-slate-600">|</span>
            <span className={adminUser.totpEnabled ? 'text-emerald-400' : 'text-amber-400'}>
              2FA: {adminUser.totpEnabled ? 'Enabled' : 'Not Enrolled'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => loadSectionData(section)}
            disabled={loadingSection}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-700/80 text-slate-300 hover:text-white hover:border-slate-600 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingSection ? 'animate-spin' : ''}`} />
            <span>{loadingSection ? 'Syncing...' : 'Refresh'}</span>
          </button>
        </div>

        {sectionError && (
          <div className="px-4 py-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
            {sectionError}
          </div>
        )}

        {section === 'DASHBOARD' && (
          <div className="space-y-5">
            <div>
              <h1 className="text-xl font-display font-bold text-slate-100">
                TRADERX BD Admin Dashboard
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Live operational metrics across users, deposits, wallets, and demo trading activity.
              </p>
            </div>

            {stats && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: 'Total Users', value: String(stats.totalUsers) },
                  { label: 'Active Users', value: String(stats.activeUsers) },
                  { label: 'Pending Deposits', value: String(stats.pendingDeposits), accent: 'text-amber-400' },
                  { label: 'Approved Deposits', value: String(stats.approvedDeposits), accent: 'text-emerald-400' },
                  { label: 'Rejected Deposits', value: String(stats.rejectedDeposits), accent: 'text-rose-400' },
                  { label: 'Total Verified Deposits', value: formatBDT(stats.totalVerifiedDeposits, true) },
                  { label: 'Total Demo Balances', value: formatBDT(stats.totalDemoBalances, true) },
                  { label: 'Total Demo Volume', value: formatBDT(stats.totalDemoVolume, true) },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-[#111827] border border-slate-800/80 rounded-lg p-4"
                  >
                    <div className="text-xs text-slate-400">{kpi.label}</div>
                    <div
                      className={`text-lg font-mono font-bold tabular-nums mt-1 ${
                        kpi.accent || 'text-slate-100'
                      }`}
                    >
                      {kpi.value}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
                  <span className="text-xs font-display font-semibold text-slate-100">
                    Recent Deposit Queue
                  </span>
                  <button
                    type="button"
                    onClick={() => setSection('DEPOSITS')}
                    className="text-xs text-blue-400 hover:text-blue-300"
                  >
                    Manage All
                  </button>
                </div>
                <div className="divide-y divide-slate-800/60">
                  {recentDeposits.length === 0 ? (
                    <div className="p-5 text-center text-xs text-slate-500">
                      No deposit requests recorded yet.
                    </div>
                  ) : (
                    recentDeposits.map((d) => (
                      <div key={d.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-medium text-slate-200">{d.username}</span>{' '}
                          <span className="text-slate-500">
                            · {d.payment_method_name} ({d.wallet_type})
                          </span>
                        </div>
                        <div className="font-mono tabular-nums">
                          <span className="text-slate-100 mr-2">{formatBDT(d.amount)}</span>
                          <span
                            className={
                              d.status === 'APPROVED'
                                ? 'text-emerald-400'
                                : d.status === 'REJECTED'
                                ? 'text-rose-400'
                                : 'text-amber-400'
                            }
                          >
                            {d.status}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
                  <span className="text-xs font-display font-semibold text-slate-100">
                    Recent Admin Audit Trail
                  </span>
                  <button
                    type="button"
                    onClick={() => setSection('AUDIT_LOGS')}
                    className="text-xs text-blue-400 hover:text-blue-300"
                  >
                    Full Log
                  </button>
                </div>
                <div className="divide-y divide-slate-800/60">
                  {recentAudits.map((a) => (
                    <div key={String(a.id)} className="px-4 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-mono text-blue-300">{String(a.action)}</span>
                        <span className="text-slate-500 ml-2">by {String(a.admin_username)}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">
                        {String(a.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'USERS' && (
          <AdminUsersView
            users={users}
            summary={userSummary}
            isSuperAdmin={adminUser.roleName === 'SUPER_ADMIN'}
            mode="USERS"
            onSearch={async (q, st) => {
              const res = await api.admin.getUsers(q, st || 'ALL');
              setUsers(res.users);
              if (res.summary) setUserSummary(res.summary);
            }}
            onRefresh={() => loadSectionData('USERS')}
          />
        )}

        {section === 'KYC' && (
          <AdminUsersView
            users={users}
            summary={userSummary}
            isSuperAdmin={adminUser.roleName === 'SUPER_ADMIN'}
            mode="KYC"
            onSearch={async (q, st) => {
              const res = await api.admin.getUsers(q, st || 'ALL');
              setUsers(res.users);
              if (res.summary) setUserSummary(res.summary);
            }}
            onRefresh={() => loadSectionData('KYC')}
          />
        )}

        {section === 'DEPOSITS' && (
          <AdminDepositsView
            deposits={deposits}
            statusFilter={depositStatusFilter}
            onChangeStatusFilter={setDepositStatusFilter}
            onRefresh={refreshAndSyncPublic}
          />
        )}

        {section === 'PAYMENT_METHODS' && (
          <AdminPaymentMethodsView methods={paymentMethods} onRefresh={refreshAndSyncPublic} />
        )}

        {section === 'QR_CODES' && (
          <AdminQrView
            methods={paymentMethods}
            qrCodes={qrCodes}
            onRefresh={refreshAndSyncPublic}
          />
        )}

        {section === 'BALANCE_MANAGEMENT' && (
          <AdminBalanceView
            users={users}
            adjustments={adjustments}
            ledger={walletLedger}
            isSuperAdmin={adminUser.roleName === 'SUPER_ADMIN'}
            onSearch={async (q) => setUsers((await api.admin.getUsers(q)).users)}
            onRefresh={() => loadSectionData('BALANCE_MANAGEMENT')}
          />
        )}

        {section === 'WITHDRAWALS' && (
          <AdminWithdrawalsView
            withdrawals={withdrawals}
            onRefresh={() => loadSectionData('WITHDRAWALS')}
          />
        )}

        {section === 'TRADING_HISTORY' && <AdminTradesView trades={trades} />}

        {section === 'NOTIFICATIONS' && (
          <AdminNotificationsView
            notifications={notifications}
            supportTickets={supportTickets}
            onRefresh={() => loadSectionData('NOTIFICATIONS')}
          />
        )}

        {section === 'SECURITY' && (
          <AdminSecurityView
            admins={admins}
            roles={roles}
            onRefresh={() => loadSectionData('SECURITY')}
          />
        )}

        {section === 'AUDIT_LOGS' && (
          <AdminAuditLogsView logs={auditLogs} accountStatusLogs={accountStatusLogs} />
        )}

        {section === 'PLATFORM_SETTINGS' && (
          <AdminSettingsView
            mode="PLATFORM"
            settings={settings}
            assets={assets}
            onRefresh={refreshAndSyncPublic}
          />
        )}

        {section === 'DEPOSIT_LIMITS' && (
          <AdminSettingsView
            mode="DEPOSIT_LIMITS"
            settings={settings}
            assets={assets}
            onRefresh={refreshAndSyncPublic}
          />
        )}

        {section === 'TRADING_LIMITS' && (
          <AdminSettingsView
            mode="TRADING_LIMITS"
            settings={settings}
            assets={assets}
            onRefresh={refreshAndSyncPublic}
          />
        )}
      </div>
    </div>
  );
};
