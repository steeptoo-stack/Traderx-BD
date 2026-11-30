// Short-lived access tokens kept strictly in JS memory — never persisted to localStorage or sessionStorage.
// Persistent authentication across browser reloads is backed by server-verified HttpOnly session cookies.
let userToken: string | null = null;
let adminToken: string | null = null;

type AuthInvalidatedListener = () => void;
let onUserAuthInvalidated: AuthInvalidatedListener | null = null;
let onAdminAuthInvalidated: AuthInvalidatedListener | null = null;

export function setOnUserAuthInvalidated(cb: AuthInvalidatedListener | null) {
  onUserAuthInvalidated = cb;
}

export function setOnAdminAuthInvalidated(cb: AuthInvalidatedListener | null) {
  onAdminAuthInvalidated = cb;
}

export function setUserToken(token: string | null) {
  userToken = token;
}

export function getUserToken(): string | null {
  return userToken;
}

export function setAdminToken(token: string | null) {
  adminToken = token;
}

export function getAdminToken(): string | null {
  return adminToken;
}

export function formatBDT(value: number, showDecimals = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  return (
    '৳' +
    safe.toLocaleString('en-BD', {
      minimumFractionDigits: showDecimals ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}

export function formatPrice(price: number): string {
  if (!Number.isFinite(price)) return '—';
  return price > 100 ? price.toFixed(2) : price.toFixed(5);
}

function resolveApiBase(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL || '').trim();
  const normalized = raw.replace(/\/+$/, '').replace(/\/api$/i, '');
  if (normalized) return normalized;

  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (
      host === 'traderx-bd.vercel.app' ||
      /^traderx-bd-[a-z0-9-]+\.vercel\.app$/.test(host)
    ) {
      return 'https://traderx-bd-backend.onrender.com';
    }
  }
  return '';
}

const API_BASE = resolveApiBase();

export function apiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${cleanPath}`;
}

export function getWebSocketUrl(): string {
  if (API_BASE) {
    try {
      const parsed = new URL(API_BASE);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${parsed.host}/ws`;
    } catch {
      // fall back to window.location
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export interface RefreshUserSessionResponse {
  authenticated: boolean;
  token?: string;
  userId?: number;
  username?: string;
  email?: string;
  accountUid?: string;
  role?: 'USER';
  isDemoSandbox?: number;
  error?: string;
  status?: number;
  transientError?: boolean;
}

export interface RefreshAdminSessionResponse {
  authenticated: boolean;
  token?: string;
  admin?: import('./types').AdminUserRecord;
  error?: string;
  status?: number;
  transientError?: boolean;
}

let userRefreshInFlight: Promise<RefreshUserSessionResponse> | null = null;
let adminRefreshInFlight: Promise<RefreshAdminSessionResponse> | null = null;

async function refreshUserSessionInternal(): Promise<RefreshUserSessionResponse> {
  if (userRefreshInFlight) return userRefreshInFlight;
  userRefreshInFlight = (async () => {
    try {
      const res = await fetch(apiUrl('/api/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.authenticated && typeof data?.token === 'string') {
        setUserToken(data.token);
        return { ...data, authenticated: true, transientError: false };
      }
      if (res.status === 401 || res.status === 403) {
        setUserToken(null);
        return {
          authenticated: false,
          status: res.status,
          error: data?.error || 'Session expired. Please sign in again.',
          transientError: false,
        };
      }
      return {
        authenticated: false,
        status: res.status,
        error: data?.error || `Temporary server error (${res.status}).`,
        transientError: true,
      };
    } catch {
      return {
        authenticated: false,
        error: 'Network error while restoring session.',
        transientError: true,
      };
    } finally {
      userRefreshInFlight = null;
    }
  })();
  return userRefreshInFlight;
}

async function refreshAdminSessionInternal(): Promise<RefreshAdminSessionResponse> {
  if (adminRefreshInFlight) return adminRefreshInFlight;
  adminRefreshInFlight = (async () => {
    try {
      const res = await fetch(apiUrl('/api/admin/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.authenticated && typeof data?.token === 'string' && data?.admin) {
        setAdminToken(data.token);
        return { ...data, authenticated: true, transientError: false };
      }
      if (res.status === 401 || res.status === 403) {
        setAdminToken(null);
        return {
          authenticated: false,
          status: res.status,
          error: data?.error || 'Administrator session expired.',
          transientError: false,
        };
      }
      return {
        authenticated: false,
        status: res.status,
        error: data?.error || `Temporary server error (${res.status}).`,
        transientError: true,
      };
    } catch {
      return {
        authenticated: false,
        error: 'Network error while restoring administrator session.',
        transientError: true,
      };
    } finally {
      adminRefreshInFlight = null;
    }
  })();
  return adminRefreshInFlight;
}

const SKIP_REFRESH_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/demo-session',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/admin/auth/login',
  '/api/admin/auth/bootstrap',
  '/api/admin/auth/refresh',
  '/api/admin/auth/logout',
]);

async function request<T>(
  url: string,
  options: RequestInit = {},
  tokenKind: 'user' | 'admin' | 'none' = 'none',
  retriedAfterRefresh = false
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (tokenKind === 'user' && userToken) {
    headers.set('Authorization', `Bearer ${userToken}`);
  } else if (tokenKind === 'admin' && adminToken) {
    headers.set('Authorization', `Bearer ${adminToken}`);
  }

  const targetUrl = apiUrl(url);
  const res = await fetch(targetUrl, {
    ...options,
    credentials: 'include',
    headers,
  });
  const data = await res.json().catch(() => ({}));

  if (
    !res.ok &&
    res.status === 401 &&
    !retriedAfterRefresh &&
    tokenKind !== 'none' &&
    !SKIP_REFRESH_PATHS.has(url)
  ) {
    if (tokenKind === 'user') {
      const refreshed = await refreshUserSessionInternal();
      if (refreshed.authenticated && refreshed.token) {
        return request<T>(url, options, tokenKind, true);
      }
      if (!refreshed.transientError) {
        setUserToken(null);
        onUserAuthInvalidated?.();
      } else {
        const transientErr = new Error(refreshed.error || 'Temporary network error restoring session.') as Error & {
          status?: number;
          transient?: boolean;
        };
        transientErr.status = refreshed.status || 503;
        transientErr.transient = true;
        throw transientErr;
      }
    } else if (tokenKind === 'admin') {
      const refreshed = await refreshAdminSessionInternal();
      if (refreshed.authenticated && refreshed.token) {
        return request<T>(url, options, tokenKind, true);
      }
      if (!refreshed.transientError) {
        setAdminToken(null);
        onAdminAuthInvalidated?.();
      } else {
        const transientErr = new Error(refreshed.error || 'Temporary network error restoring administrator session.') as Error & {
          status?: number;
          transient?: boolean;
        };
        transientErr.status = refreshed.status || 503;
        transientErr.transient = true;
        throw transientErr;
      }
    }
  }

  if (!res.ok) {
    const err = new Error(
      data.error || `Request failed (${res.status}) at ${targetUrl}`
    ) as Error & {
      status?: number;
      requires2FA?: boolean;
    };
    err.status = res.status;
    err.requires2FA = Boolean(data.requires2FA);
    throw err;
  }
  return data as T;
}

export const api = {
  public: {
    getConfig: () => request<import('./types').PublicConfig>('/api/config/public'),
    getCandles: (symbol: string, timeframe: import('./types').CandleTimeframe = '1m') =>
      request<import('./types').CandlesResponse>(
        `/api/market/candles/${encodeURIComponent(symbol)}?tf=${encodeURIComponent(timeframe)}`
      ),
  },
  user: {
    register: (body: {
      username: string;
      email: string;
      password: string;
      fullName?: string;
      phone?: string;
    }) =>
      request<{ token: string; userId: number; username: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    login: (body: { identifier: string; password: string }) =>
      request<{ token: string; userId: number; username: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    demoSession: () =>
      request<{ token: string; userId: number; username: string }>('/api/auth/demo-session', {
        method: 'POST',
      }),
    refreshSession: () => refreshUserSessionInternal(),
    logout: () =>
      request<{ ok: boolean }>('/api/auth/logout', {
        method: 'POST',
      }),
    forgotPassword: (email: string) =>
      request<{ ok: boolean; message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    validateResetToken: (token: string) =>
      request<{ valid: boolean; expiresAt?: number; error?: string }>(
        '/api/auth/validate-reset-token',
        {
          method: 'POST',
          body: JSON.stringify({ token }),
        }
      ),
    resetPassword: (body: { token: string; newPassword: string; confirmPassword: string }) =>
      request<{ ok: boolean; message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    me: () => request<import('./types').UserSessionData>('/api/auth/me', {}, 'user'),
    updateProfile: (body: {
      fullName: string;
      phone: string;
      country?: string;
      nidNumber: string;
      address: string;
      avatarDataUrl?: string | null;
      submitKyc?: boolean;
    }) =>
      request<{ ok: boolean }>(
        '/api/user/profile',
        { method: 'PUT', body: JSON.stringify(body) },
        'user'
      ),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ ok: boolean; message: string }>(
        '/api/user/change-password',
        { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) },
        'user'
      ),
    getDeletionEligibility: () =>
      request<import('./types').DeletionEligibilityResponse>(
        '/api/user/deletion-eligibility',
        {},
        'user'
      ),
    deleteAccount: (body: {
      currentPassword: string;
      confirmationText: string;
      acknowledged: boolean;
    }) =>
      request<{ ok: boolean; message: string }>(
        '/api/user/delete-account',
        { method: 'POST', body: JSON.stringify(body) },
        'user'
      ),
    getRewards: () =>
      request<import('./types').RewardsStats>('/api/user/rewards', {}, 'user'),
    getSupportTickets: () =>
      request<{ tickets: import('./types').SupportTicket[] }>('/api/user/support', {}, 'user'),
    submitSupportTicket: (body: { category: string; subject: string; message: string }) =>
      request<{ ok: boolean; ticketId: number }>(
        '/api/user/support',
        { method: 'POST', body: JSON.stringify(body) },
        'user'
      ),
    getNotifications: () =>
      request<{ notifications: import('./types').AppNotification[] }>(
        '/api/user/notifications',
        {},
        'user'
      ),
    markNotificationRead: (id?: number) =>
      request<{ ok: boolean }>(
        '/api/user/notifications/read',
        { method: 'POST', body: JSON.stringify({ id }) },
        'user'
      ),
    openTrade: (body: {
      symbol: string;
      direction: 'UP' | 'DOWN';
      amount: number;
      durationSeconds: number;
      walletType: 'DEMO' | 'REAL';
      alignToCandle?: boolean;
      clientOrderId?: string;
    }) =>
      request<{ trade: import('./types').TradePosition; balance: number; availableBalance?: number }>(
        '/api/trades/open',
        { method: 'POST', body: JSON.stringify(body) },
        'user'
      ),
    getTrades: () =>
      request<{
        serverTime: number;
        openPositions: import('./types').TradePosition[];
        closedPositions: import('./types').TradePosition[];
        history: import('./types').TradingHistoryEntry[];
      }>('/api/trades', {}, 'user'),
    submitDeposit: (body: {
      walletType: 'REAL';
      paymentMethodId: number;
      amount: number;
      senderAccount: string;
      transactionId: string;
      screenshotDataUrl?: string | null;
    }) =>
      request<{
        depositId: number;
        status: string;
        message: string;
        deposit: {
          id: number;
          amount: number;
          paymentMethodName: string;
          senderAccount: string;
          transactionId: string;
          status: string;
        };
      }>(
        '/api/deposits',
        { method: 'POST', body: JSON.stringify(body) },
        'user'
      ),
    getDeposits: () =>
      request<{ deposits: import('./types').DepositRequest[] }>('/api/deposits', {}, 'user'),
    submitWithdrawal: (body: {
      walletType: 'REAL';
      paymentMethodId?: number;
      paymentMethod?: string;
      destinationAccount: string;
      amount: number;
      note?: string;
    }) =>
      request<{
        ok: boolean;
        withdrawalId?: number;
        walletSummary?: {
          totalBalance: number;
          reservedBalance: number;
          availableBalance: number;
        };
        message: string;
      }>(
        '/api/withdrawals',
        { method: 'POST', body: JSON.stringify(body) },
        'user'
      ),
    getWithdrawals: () =>
      request<{ withdrawals: import('./types').WithdrawalRequest[] }>('/api/withdrawals', {}, 'user'),
    getWalletLedger: () =>
      request<{ ledger: import('./types').RealWalletLedgerEntry[] }>('/api/user/wallet-ledger', {}, 'user'),
  },
  admin: {
    authStatus: () =>
      request<{ initialized: boolean; envPasswordConfigured: boolean }>('/api/admin/auth/status'),
    bootstrapTotpPreview: (username: string) =>
      request<{ secret: string; qrDataUrl: string }>('/api/admin/auth/bootstrap-totp-preview', {
        method: 'POST',
        body: JSON.stringify({ username }),
      }),
    bootstrap: (body: {
      username: string;
      email: string;
      password: string;
      totpSecret?: string;
      totpCode?: string;
    }) =>
      request<{ token: string; admin: import('./types').AdminUserRecord }>(
        '/api/admin/auth/bootstrap',
        { method: 'POST', body: JSON.stringify(body) }
      ),
    login: (body: { identifier: string; password: string; totpCode?: string }) =>
      request<{ token: string; admin: import('./types').AdminUserRecord }>('/api/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    refreshSession: () => refreshAdminSessionInternal(),
    logout: () =>
      request<{ ok: boolean }>('/api/admin/auth/logout', {
        method: 'POST',
      }),
    me: () => request<{ admin: import('./types').AdminUserRecord }>('/api/admin/auth/me', {}, 'admin'),
    getDashboard: () =>
      request<{
        stats: import('./types').AdminDashboardStats;
        recentDeposits: import('./types').DepositRequest[];
        recentAudits: Array<Record<string, unknown>>;
      }>('/api/admin/dashboard', {}, 'admin'),
    getUsers: (q = '', status = 'ALL') =>
      request<{
        users: Array<Record<string, unknown>>;
        summary?: import('./types').UserSummaryMetrics;
      }>(
        `/api/admin/users?q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}`,
        {},
        'admin'
      ),
    updateUserStatus: (
      id: number,
      body: {
        action: import('./types').AccountStatusAction;
        reason: string;
        adminPassword: string;
      }
    ) =>
      request<{ ok: boolean; result: Record<string, unknown> }>(
        `/api/admin/users/${id}/status`,
        { method: 'PATCH', body: JSON.stringify(body) },
        'admin'
      ),
    updateUserPermissions: (
      id: number,
      body: {
        canTrade: boolean;
        canDeposit: boolean;
        canWithdraw: boolean;
        reason: string;
        adminPassword: string;
      }
    ) =>
      request<{ ok: boolean; permissions: import('./types').AccountPermissions }>(
        `/api/admin/users/${id}/permissions`,
        { method: 'PATCH', body: JSON.stringify(body) },
        'admin'
      ),
    getUserHistory: (id: number) =>
      request<{
        user: Record<string, unknown>;
        statusHistory: import('./types').AccountStatusAuditLog[];
        balanceAdjustments: Array<Record<string, unknown>>;
        realWalletLedger?: import('./types').RealWalletLedgerEntry[];
        recentTrades: import('./types').TradePosition[];
        recentDeposits: import('./types').DepositRequest[];
        recentWithdrawals: import('./types').WithdrawalRequest[];
      }>(`/api/admin/users/${id}/history`, {}, 'admin'),
    getAccountStatusLogs: () =>
      request<{ logs: import('./types').AccountStatusAuditLog[] }>(
        '/api/admin/account-status-logs',
        {},
        'admin'
      ),
    updateUserKyc: (id: number, kycStatus: string, unlockRealWallet: boolean) =>
      request<{ ok: boolean }>(
        `/api/admin/users/${id}/kyc`,
        { method: 'PATCH', body: JSON.stringify({ kycStatus, unlockRealWallet }) },
        'admin'
      ),
    getDeposits: (status = 'ALL') =>
      request<{ deposits: import('./types').DepositRequest[] }>(
        `/api/admin/deposits?status=${encodeURIComponent(status)}`,
        {},
        'admin'
      ),
    approveDeposit: (id: number, body: { adminNotes?: string; verifiedProviderRecord?: boolean }) =>
      request<{ ok: boolean }>(
        `/api/admin/deposits/${id}/approve`,
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    rejectDeposit: (id: number, body: { rejectionReason: string; adminNotes?: string }) =>
      request<{ ok: boolean }>(
        `/api/admin/deposits/${id}/reject`,
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    requestDepositInfo: (id: number, body: { infoRequestNote: string; adminNotes?: string }) =>
      request<{ ok: boolean }>(
        `/api/admin/deposits/${id}/request-info`,
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    getPaymentMethods: () =>
      request<{
        methods: import('./types').PaymentMethod[];
        qrCodes: Array<{
          id: number;
          payment_method_id: number;
          payment_method_name: string;
          label: string;
          image_data_url: string;
          is_active: number;
          uploaded_by_username: string;
          created_at: string;
        }>;
      }>('/api/admin/payment-methods', {}, 'admin'),
    addPaymentMethod: (body: Record<string, unknown>) =>
      request<{ ok: boolean }>(
        '/api/admin/payment-methods',
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    updatePaymentMethod: (id: number, body: Record<string, unknown>) =>
      request<{ ok: boolean; accountChanged?: boolean }>(
        `/api/admin/payment-methods/${id}`,
        { method: 'PUT', body: JSON.stringify(body) },
        'admin'
      ),
    verifyPaymentMethod: (
      id: number,
      body: { channelType: string; activateImmediately: boolean; ownershipConfirmed: boolean }
    ) =>
      request<{ ok: boolean }>(
        `/api/admin/payment-methods/${id}/verify`,
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    deletePaymentMethod: (id: number) =>
      request<{ ok: boolean }>(`/api/admin/payment-methods/${id}`, { method: 'DELETE' }, 'admin'),
    uploadQrCode: (body: { paymentMethodId: number; label: string; imageDataUrl: string }) =>
      request<{ ok: boolean }>(
        '/api/admin/qr-codes',
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    deleteQrCode: (id: number) =>
      request<{ ok: boolean }>(`/api/admin/qr-codes/${id}`, { method: 'DELETE' }, 'admin'),
    updateWalletControls: (
      userId: number,
      body: {
        isUnlocked?: boolean;
        canWithdraw?: boolean;
        canDeposit?: boolean;
        reason: string;
      }
    ) =>
      request<{ ok: boolean; controls: Record<string, unknown> }>(
        `/api/admin/wallets/${userId}/controls`,
        { method: 'PATCH', body: JSON.stringify(body) },
        'admin'
      ),
    creditRealWallet: (body: {
      userId: number;
      amount: number;
      creditType: 'ADMIN_CREDIT';
      reason: string;
    }) =>
      request<{ ok: boolean; credit: Record<string, unknown> }>(
        '/api/admin/wallets/credit',
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    debitRealWallet: (body: { userId: number; amount: number; reason: string }) =>
      request<{ ok: boolean; debit: Record<string, unknown> }>(
        '/api/admin/wallets/debit',
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    getWalletLedger: (userId?: number) =>
      request<{ ledger: import('./types').RealWalletLedgerEntry[] }>(
        userId ? `/api/admin/wallets/ledger?userId=${encodeURIComponent(String(userId))}` : '/api/admin/wallets/ledger',
        {},
        'admin'
      ),
    adjustBalance: (body: {
      userId: number;
      walletType: 'DEMO' | 'REAL';
      newBalance: number;
      reason: string;
    }) =>
      request<{ ok: boolean; adjustment: Record<string, unknown> }>(
        '/api/admin/balances/adjust',
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    getBalanceHistory: () =>
      request<{ adjustments: import('./types').BalanceAdjustment[] }>(
        '/api/admin/balances/history',
        {},
        'admin'
      ),
    getWithdrawals: () =>
      request<{ withdrawals: import('./types').WithdrawalRequest[] }>(
        '/api/admin/withdrawals',
        {},
        'admin'
      ),
    approveWithdrawal: (id: number, adminNotes?: string) =>
      request<{ ok: boolean }>(
        `/api/admin/withdrawals/${id}/approve`,
        { method: 'POST', body: JSON.stringify({ adminNotes }) },
        'admin'
      ),
    markWithdrawalPaid: (
      id: number,
      body: {
        paymentSentConfirmed: boolean;
        paymentReference: string;
        paymentProofUrl?: string | null;
        adminNotes?: string;
      }
    ) =>
      request<{ ok: boolean; payout: Record<string, unknown> }>(
        `/api/admin/withdrawals/${id}/mark-paid`,
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    rejectWithdrawal: (id: number, rejectionReason: string) =>
      request<{ ok: boolean }>(
        `/api/admin/withdrawals/${id}/reject`,
        { method: 'POST', body: JSON.stringify({ rejectionReason }) },
        'admin'
      ),
    getTrades: () =>
      request<{ trades: import('./types').TradePosition[] }>('/api/admin/trades', {}, 'admin'),
    getNotifications: () =>
      request<{ notifications: import('./types').AppNotification[] }>(
        '/api/admin/notifications',
        {},
        'admin'
      ),
    markNotificationsRead: () =>
      request<{ ok: boolean }>('/api/admin/notifications/read', { method: 'POST' }, 'admin'),
    broadcastNotification: (body: { title: string; message: string; targetUserId?: number }) =>
      request<{ ok: boolean }>(
        '/api/admin/notifications/broadcast',
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    getSupportTickets: () =>
      request<{ tickets: import('./types').SupportTicket[] }>('/api/admin/support', {}, 'admin'),
    replySupportTicket: (id: number, body: { reply: string; status: 'REPLIED' | 'CLOSED' }) =>
      request<{ ok: boolean }>(
        `/api/admin/support/${id}/reply`,
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    getAuditLogs: () =>
      request<{ logs: Array<Record<string, unknown>> }>('/api/admin/audit-logs', {}, 'admin'),
    getSettings: () =>
      request<{ settings: Record<string, string>; assets: import('./types').Asset[] }>(
        '/api/admin/settings',
        {},
        'admin'
      ),
    updateSettings: (settings: Record<string, string>) =>
      request<{ ok: boolean; settings: Record<string, string> }>(
        '/api/admin/settings',
        { method: 'PUT', body: JSON.stringify({ settings }) },
        'admin'
      ),
    updateAsset: (id: number, payoutRate: number, isActive: boolean) =>
      request<{ ok: boolean }>(
        `/api/admin/assets/${id}`,
        { method: 'PUT', body: JSON.stringify({ payoutRate, isActive }) },
        'admin'
      ),
    setupTotp: () =>
      request<{ secret: string; qrDataUrl: string }>(
        '/api/admin/security/totp/setup',
        { method: 'POST' },
        'admin'
      ),
    verifyTotp: (code: string) =>
      request<{ ok: boolean }>(
        '/api/admin/security/totp/verify',
        { method: 'POST', body: JSON.stringify({ code }) },
        'admin'
      ),
    changePassword: async (currentPassword: string, newPassword: string) => {
      const res = await request<{ ok: boolean; token?: string }>(
        '/api/admin/security/password',
        { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) },
        'admin'
      );
      if (res.token) {
        setAdminToken(res.token);
      }
      return res;
    },
    getAdmins: () =>
      request<{
        admins: import('./types').AdminUserRecord[];
        roles: Array<{ id: number; name: string; description: string }>;
      }>('/api/admin/security/admins', {}, 'admin'),
    createAdmin: (body: { username: string; email: string; password: string; roleId: number }) =>
      request<{ ok: boolean }>(
        '/api/admin/security/admins',
        { method: 'POST', body: JSON.stringify(body) },
        'admin'
      ),
    toggleAdmin: (id: number) =>
      request<{ ok: boolean }>(
        `/api/admin/security/admins/${id}/toggle`,
        { method: 'PATCH' },
        'admin'
      ),
  },
};
