import React, { useState } from 'react';
import { api, formatBDT, formatPrice } from '../api';
import type {
  AdminUserRecord,
  AppNotification,
  Asset,
  TradePosition,
  WithdrawalRequest,
} from '../types';

/* -------------------------------------------------------------------------- */
/* USERS & ACCOUNT VERIFICATION (KYC)                                         */
/* -------------------------------------------------------------------------- */

export const AdminUsersView: React.FC<{
  users: Array<Record<string, unknown>>;
  mode: 'USERS' | 'KYC';
  onSearch: (q: string) => void;
  onRefresh: () => void;
}> = ({ users, mode, onSearch, onRefresh }) => {
  const [query, setQuery] = useState('');

  const handleToggleStatus = async (id: number, current: string) => {
    await api.admin.updateUserStatus(id, current === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE');
    onRefresh();
  };

  const handleKyc = async (id: number, kycStatus: string, unlockRealWallet: boolean) => {
    await api.admin.updateUserKyc(id, kycStatus, unlockRealWallet);
    onRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">
            {mode === 'KYC' ? 'Account Verification (KYC / AML)' : 'Users Directory'}
          </h2>
          <p className="text-xs text-slate-400">
            {mode === 'KYC'
              ? 'Verify user identity profiles before unlocking Real Wallet eligibility.'
              : 'Manage trader accounts, inspect wallets, and control account status.'}
          </p>
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            onSearch(e.target.value);
          }}
          placeholder="Search user..."
          className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none w-56"
        />
      </div>

      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-slate-800/80">
              <tr>
                <th className="py-2.5 px-3 font-medium">User</th>
                <th className="py-2.5 px-3 font-medium">Profile / NID</th>
                <th className="py-2.5 px-3 font-medium text-right">Demo Wallet</th>
                <th className="py-2.5 px-3 font-medium text-right">Real Wallet</th>
                <th className="py-2.5 px-3 font-medium">KYC Status</th>
                <th className="py-2.5 px-3 font-medium">Account</th>
                <th className="py-2.5 px-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {users.map((u) => (
                <tr key={String(u.id)} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-100">
                      #{String(u.id)} · {String(u.username)}
                    </div>
                    <div className="text-[11px] text-slate-500">{String(u.email)}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-300">
                    <div>{String(u.full_name || '—')}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {String(u.phone || '—')} · NID: {String(u.nid_number || '—')}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-400">
                    {formatBDT(Number(u.demo_balance || 0), true)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                    {formatBDT(Number(u.real_balance || 0), true)}
                  </td>
                  <td className="py-2.5 px-3 text-slate-200">{String(u.kyc_status)}</td>
                  <td
                    className={`py-2.5 px-3 font-medium ${
                      u.status === 'ACTIVE' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {String(u.status)}
                  </td>
                  <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                    {mode === 'KYC' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleKyc(Number(u.id), 'VERIFIED', true)}
                          className="px-2.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300"
                        >
                          Verify KYC
                        </button>
                        <button
                          type="button"
                          onClick={() => handleKyc(Number(u.id), 'REJECTED', false)}
                          className="px-2.5 py-1 rounded bg-rose-600/20 border border-rose-500/40 text-rose-300"
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(Number(u.id), String(u.status))}
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                      >
                        {u.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* WITHDRAWALS & PLATFORM TRADING HISTORY                                     */
/* -------------------------------------------------------------------------- */

export const AdminWithdrawalsView: React.FC<{
  withdrawals: WithdrawalRequest[];
  onRefresh: () => void;
}> = ({ withdrawals, onRefresh }) => {
  const [err, setErr] = useState<string | null>(null);

  const handleApprove = async (id: number) => {
    setErr(null);
    try {
      await api.admin.approveWithdrawal(id);
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Approval failed.');
    }
  };

  const handleReject = async (id: number) => {
    setErr(null);
    try {
      await api.admin.rejectWithdrawal(id, 'Rejected by administrator during compliance review');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Rejection failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-display font-bold text-slate-100">Withdrawal Requests</h2>
        <p className="text-xs text-slate-400">
          Review pending withdrawal requests across Demo Simulation and authorized Real Wallets.
        </p>
      </div>
      {err && <div className="p-3 rounded bg-rose-950/50 border border-rose-800 text-xs text-rose-200">{err}</div>}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {withdrawals.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No withdrawal requests submitted.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-3 font-medium">User</th>
                  <th className="py-2.5 px-3 font-medium">Wallet / Method</th>
                  <th className="py-2.5 px-3 font-medium">Destination</th>
                  <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {withdrawals.map((w) => (
                  <tr key={w.id}>
                    <td className="py-2.5 px-3 text-slate-200">{w.username}</td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {w.wallet_type} · {w.payment_method_name}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">{w.destination_account}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(w.amount, true)}
                    </td>
                    <td className="py-2.5 px-3 text-amber-400">{w.status}</td>
                    <td className="py-2.5 px-3 text-right space-x-2">
                      {w.status === 'PENDING' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleApprove(w.id)}
                            className="px-2.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReject(w.id)}
                            className="px-2.5 py-1 rounded bg-rose-600/20 border border-rose-500/40 text-rose-300"
                          >
                            Reject
                          </button>
                        </>
                      ) : (
                        <span className="text-slate-500">{w.reviewed_by_username || 'Processed'}</span>
                      )}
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

export const AdminTradesView: React.FC<{ trades: TradePosition[] }> = ({ trades }) => (
  <div className="space-y-4">
    <div>
      <h2 className="text-lg font-display font-bold text-slate-100">Platform Trading History</h2>
      <p className="text-xs text-slate-400">
        Live & settled positions executed across the Demo Trading Terminal.
      </p>
    </div>
    <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
      <div className="overflow-x-auto">
        {trades.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No trades executed yet.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-slate-800/80">
              <tr>
                <th className="py-2.5 px-3 font-medium">Trade</th>
                <th className="py-2.5 px-3 font-medium">User</th>
                <th className="py-2.5 px-3 font-medium">Asset</th>
                <th className="py-2.5 px-3 font-medium">Dir</th>
                <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                <th className="py-2.5 px-3 font-medium text-right">Entry</th>
                <th className="py-2.5 px-3 font-medium text-right">Exit</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">P&L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {trades.map((t) => (
                <tr key={t.id}>
                  <td className="py-2 px-3 font-mono text-slate-400">#{t.id}</td>
                  <td className="py-2 px-3 text-slate-200">{t.username}</td>
                  <td className="py-2 px-3 text-slate-200">{t.asset_symbol}</td>
                  <td className={t.direction === 'UP' ? 'py-2 px-3 text-emerald-400' : 'py-2 px-3 text-rose-400'}>
                    {t.direction}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-100">
                    {formatBDT(t.amount)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-400">
                    {formatPrice(t.entry_price)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                    {t.exit_price !== null ? formatPrice(t.exit_price) : '—'}
                  </td>
                  <td className="py-2 px-3 text-slate-300">{t.status}</td>
                  <td
                    className={`py-2 px-3 text-right font-mono tabular-nums ${
                      t.profit_loss >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {t.profit_loss >= 0 ? '+' : ''}
                    {formatBDT(t.profit_loss, true)}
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

/* -------------------------------------------------------------------------- */
/* ADMIN NOTIFICATIONS & BROADCASTS                                           */
/* -------------------------------------------------------------------------- */

export const AdminNotificationsView: React.FC<{
  notifications: AppNotification[];
  onRefresh: () => void;
}> = ({ notifications, onRefresh }) => {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [sentMsg, setSentMsg] = useState<string | null>(null);

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setSentMsg(null);
    await api.admin.broadcastNotification({
      title,
      message,
      targetUserId: targetUserId ? Number(targetUserId) : undefined,
    });
    setSentMsg('System notification dispatched.');
    setTitle('');
    setMessage('');
    setTargetUserId('');
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">Admin Notifications</h2>
          <p className="text-xs text-slate-400">
            Inbound deposit/KYC alerts and outbound system announcements.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            await api.admin.markNotificationsRead();
            onRefresh();
          }}
          className="text-xs text-blue-400 hover:text-blue-300"
        >
          Mark all read
        </button>
      </div>

      <form
        onSubmit={handleBroadcast}
        className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-3"
      >
        <h3 className="text-sm font-display font-semibold text-slate-100">
          Send User Notification / Platform Broadcast
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="Notification Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            className="sm:col-span-2 bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <input
            type="number"
            placeholder="Target User ID (blank = all)"
            value={targetUserId}
            onChange={(e) => setTargetUserId(e.target.value)}
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none"
          />
        </div>
        <textarea
          rows={2}
          placeholder="Message body..."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
        />
        {sentMsg && <p className="text-xs text-emerald-400">{sentMsg}</p>}
        <button
          type="submit"
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          Send Notification
        </button>
      </form>

      <div className="bg-[#111827] border border-slate-800/80 rounded-lg divide-y divide-slate-800/70">
        {notifications.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No admin notifications yet.</div>
        ) : (
          notifications.map((n) => (
            <div key={n.id} className="p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-100">{n.title}</span>
                <span className="font-mono text-slate-500">{n.created_at}</span>
              </div>
              <p className="text-xs text-slate-300 mt-1">{n.message}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* ADMIN SECURITY & AUDIT LOGS                                                */
/* -------------------------------------------------------------------------- */

export const AdminSecurityView: React.FC<{
  admins: AdminUserRecord[];
  roles: Array<{ id: number; name: string; description: string }>;
  onRefresh: () => void;
}> = ({ admins, roles, onRefresh }) => {
  const [totpData, setTotpData] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [subUser, setSubUser] = useState('');
  const [subEmail, setSubEmail] = useState('');
  const [subPw, setSubPw] = useState('');
  const [subRoleId, setSubRoleId] = useState<number>(roles[1]?.id || 2);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleEnroll2FA = async () => {
    setErr(null);
    const res = await api.admin.setupTotp();
    setTotpData(res);
  };

  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await api.admin.verifyTotp(totpCode);
      setMsg('Two-Factor Authentication enabled for your admin account.');
      setTotpData(null);
      setTotpCode('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Invalid 2FA code.');
    }
  };

  const handleChangePw = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await api.admin.changePassword(curPw, newPw);
      setMsg('Administrator password updated securely.');
      setCurPw('');
      setNewPw('');
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to change password.');
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await api.admin.createAdmin({
        username: subUser,
        email: subEmail,
        password: subPw,
        roleId: subRoleId,
      });
      setMsg('New role-based administrator created.');
      setSubUser('');
      setSubEmail('');
      setSubPw('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to create admin.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-display font-bold text-slate-100">
          Admin Security, 2FA & RBAC
        </h2>
        <p className="text-xs text-slate-400">
          Manage Two-Factor Authentication, password rotation, and role-based administrator access.
        </p>
      </div>

      {err && <div className="p-3 rounded bg-rose-950/50 border border-rose-800 text-xs text-rose-200">{err}</div>}
      {msg && <div className="p-3 rounded bg-emerald-950/40 border border-emerald-800 text-xs text-emerald-200">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-3">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            Two-Factor Authentication (TOTP)
          </h3>
          {!totpData ? (
            <button
              type="button"
              onClick={handleEnroll2FA}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              Generate / Rotate 2FA QR Secret
            </button>
          ) : (
            <form onSubmit={handleVerify2FA} className="space-y-3">
              <div className="flex items-center gap-4">
                <img src={totpData.qrDataUrl} alt="2FA QR" className="w-28 h-28 bg-white p-1.5 rounded" />
                <div className="text-xs space-y-1.5">
                  <div className="text-slate-400">Secret Key:</div>
                  <div className="font-mono text-slate-100 break-all">{totpData.secret}</div>
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  required
                  className="flex-1 bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  Verify & Enable
                </button>
              </div>
            </form>
          )}
        </div>

        <form
          onSubmit={handleChangePw}
          className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-3"
        >
          <h3 className="text-sm font-display font-semibold text-slate-100">Change Password</h3>
          <input
            type="password"
            placeholder="Current Password"
            value={curPw}
            onChange={(e) => setCurPw(e.target.value)}
            required
            className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <input
            type="password"
            placeholder="New Password (min 10 chars)"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            minLength={10}
            required
            className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium"
          >
            Update Password
          </button>
        </form>
      </div>

      {/* RBAC Admins List & Add */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
        <h3 className="text-sm font-display font-semibold text-slate-100">
          Role-Based Admin Accounts
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-slate-800/80">
              <tr>
                <th className="py-2 px-3 font-medium">Username</th>
                <th className="py-2 px-3 font-medium">Email</th>
                <th className="py-2 px-3 font-medium">Role</th>
                <th className="py-2 px-3 font-medium">2FA</th>
                <th className="py-2 px-3 font-medium">Status</th>
                <th className="py-2 px-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {admins.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 px-3 font-medium text-slate-100">{a.username}</td>
                  <td className="py-2 px-3 text-slate-300">{a.email}</td>
                  <td className="py-2 px-3 font-mono text-blue-300">{a.role_name}</td>
                  <td className="py-2 px-3 text-slate-300">
                    {a.totp_enabled ? 'Enabled' : 'Not Configured'}
                  </td>
                  <td className={a.is_active ? 'py-2 px-3 text-emerald-400' : 'py-2 px-3 text-rose-400'}>
                    {a.is_active ? 'Active' : 'Disabled'}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        await api.admin.toggleAdmin(a.id);
                        onRefresh();
                      }}
                      className="text-xs text-slate-300 hover:text-white"
                    >
                      Toggle
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={handleCreateAdmin} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-3 border-t border-slate-800/80">
          <input
            type="text"
            placeholder="Username"
            value={subUser}
            onChange={(e) => setSubUser(e.target.value)}
            required
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <input
            type="email"
            placeholder="Email"
            value={subEmail}
            onChange={(e) => setSubEmail(e.target.value)}
            required
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <input
            type="password"
            placeholder="Password (10+ chars)"
            value={subPw}
            onChange={(e) => setSubPw(e.target.value)}
            minLength={10}
            required
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <select
            value={subRoleId}
            onChange={(e) => setSubRoleId(Number(e.target.value))}
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          >
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 px-3 py-2"
          >
            Create Admin
          </button>
        </form>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* SETTINGS, LIMITS & AUDIT LOGS                                              */
/* -------------------------------------------------------------------------- */

export const AdminSettingsView: React.FC<{
  mode: 'PLATFORM' | 'DEPOSIT_LIMITS' | 'TRADING_LIMITS';
  settings: Record<string, string>;
  assets: Asset[];
  onRefresh: () => void;
}> = ({ mode, settings, assets, onRefresh }) => {
  const [form, setForm] = useState<Record<string, string>>(settings);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  React.useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSave = async (keys: string[]) => {
    setMsg(null);
    setErr(null);
    const payload: Record<string, string> = {};
    for (const k of keys) {
      if (form[k] !== undefined) payload[k] = form[k];
    }
    try {
      await api.admin.updateSettings(payload);
      setMsg('Settings saved and enforced across frontend and backend.');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to save settings.');
    }
  };

  if (mode === 'DEPOSIT_LIMITS') {
    return (
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 max-w-xl space-y-4">
        <h2 className="text-lg font-display font-bold text-slate-100">Deposit Limits</h2>
        <p className="text-xs text-slate-400">
          Enforced on the Deposit page and backend validation (default: ৳500 – ৳50,000).
        </p>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Minimum Deposit (৳)</label>
            <input
              type="number"
              value={form.min_deposit || '500'}
              onChange={(e) => setForm({ ...form, min_deposit: e.target.value })}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Maximum Deposit (৳)</label>
            <input
              type="number"
              value={form.max_deposit || '50000'}
              onChange={(e) => setForm({ ...form, max_deposit: e.target.value })}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
            />
          </div>
        </div>
        {err && <p className="text-xs text-rose-400">{err}</p>}
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}
        <button
          type="button"
          onClick={() => handleSave(['min_deposit', 'max_deposit'])}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          Update Deposit Limits
        </button>
      </div>
    );
  }

  if (mode === 'TRADING_LIMITS') {
    return (
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 max-w-xl space-y-4">
        <h2 className="text-lg font-display font-bold text-slate-100">Trading Limits</h2>
        <p className="text-xs text-slate-400">
          Enforced on the Trading Terminal and backend trade execution API (default: ৳30 – ৳3,000).
        </p>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Minimum Trade (৳)</label>
            <input
              type="number"
              value={form.min_trade || '30'}
              onChange={(e) => setForm({ ...form, min_trade: e.target.value })}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Maximum Trade (৳)</label>
            <input
              type="number"
              value={form.max_trade || '3000'}
              onChange={(e) => setForm({ ...form, max_trade: e.target.value })}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
            />
          </div>
        </div>
        {err && <p className="text-xs text-rose-400">{err}</p>}
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}
        <button
          type="button"
          onClick={() => handleSave(['min_trade', 'max_trade'])}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          Update Trading Limits
        </button>
      </div>
    );
  }

  const gates = [
    { key: 'legal_approval_verified', label: 'Legal and regulatory approvals verified' },
    { key: 'business_accounts_verified', label: 'Verified business payment accounts configured' },
    { key: 'gateway_integrated', label: 'Authorized payment gateway integration complete' },
    { key: 'kyc_aml_enforced', label: 'KYC and AML compliance workflows active' },
    { key: 'ledger_audited', label: 'Secure financial ledger reconciliation verified' },
    { key: 'security_tested', label: 'Independent security testing completed' },
  ];

  return (
    <div className="space-y-5">
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
        <h2 className="text-lg font-display font-bold text-slate-100">Platform Settings & Compliance</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Demo Starting Balance (৳)</label>
            <input
              type="number"
              value={form.demo_starting_balance || '10000'}
              onChange={(e) => setForm({ ...form, demo_starting_balance: e.target.value })}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Platform Banner Notice</label>
            <input
              type="text"
              value={form.platform_notice || ''}
              onChange={(e) => setForm({ ...form, platform_notice: e.target.value })}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
            />
          </div>
        </div>

        {/* Real-Money Safety Checklist */}
        <div className="p-4 rounded-lg bg-[#0A0E17] border border-slate-800 space-y-2.5">
          <div className="text-xs font-semibold text-amber-300">
            Real-Money Safety Gates (Required Before Activating Live Funds)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {gates.map((g) => (
              <label key={g.key} className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form[g.key] === 'true'}
                  onChange={(e) =>
                    setForm({ ...form, [g.key]: e.target.checked ? 'true' : 'false' })
                  }
                />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-6 pt-2 border-t border-slate-800">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.real_money_enabled === 'true'}
                onChange={(e) =>
                  setForm({ ...form, real_money_enabled: e.target.checked ? 'true' : 'false' })
                }
              />
              <span>Enable Real-Money Deposits / Withdrawals</span>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.real_trading_enabled === 'true'}
                onChange={(e) =>
                  setForm({ ...form, real_trading_enabled: e.target.checked ? 'true' : 'false' })
                }
              />
              <span>Enable Real-Money Trading Terminal</span>
            </label>
          </div>
        </div>

        {err && <p className="text-xs text-rose-400">{err}</p>}
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}

        <button
          type="button"
          onClick={() =>
            handleSave([
              'demo_starting_balance',
              'platform_notice',
              'legal_approval_verified',
              'business_accounts_verified',
              'gateway_integrated',
              'kyc_aml_enforced',
              'ledger_audited',
              'security_tested',
              'real_money_enabled',
              'real_trading_enabled',
            ])
          }
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          Save Platform Configuration
        </button>
      </div>

      {/* Supported Assets */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-display font-semibold text-slate-100">Supported Trading Assets</h3>
        <div className="divide-y divide-slate-800/70">
          {assets.map((a) => (
            <div key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <span className="font-semibold text-slate-100">{a.symbol}</span>{' '}
                <span className="text-slate-400">· {a.name}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-slate-300">
                  Payout: {Math.round(a.payout_rate * 100)}%
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await api.admin.updateAsset(a.id, a.payout_rate, a.is_active !== 1);
                    onRefresh();
                  }}
                  className={`px-2.5 py-1 rounded border ${
                    a.is_active === 1
                      ? 'border-emerald-500/40 text-emerald-300'
                      : 'border-slate-700 text-slate-400'
                  }`}
                >
                  {a.is_active === 1 ? 'Active' : 'Disabled'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const AdminAuditLogsView: React.FC<{ logs: Array<Record<string, unknown>> }> = ({ logs }) => (
  <div className="space-y-4">
    <div>
      <h2 className="text-lg font-display font-bold text-slate-100">Admin Audit Logs</h2>
      <p className="text-xs text-slate-400">
        Immutable record of administrator sign-ins, deposit approvals, balance edits, and setting changes.
      </p>
    </div>
    <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-slate-400 border-b border-slate-800/80">
            <tr>
              <th className="py-2.5 px-3 font-medium">Timestamp</th>
              <th className="py-2.5 px-3 font-medium">Admin</th>
              <th className="py-2.5 px-3 font-medium">Action</th>
              <th className="py-2.5 px-3 font-medium">Target</th>
              <th className="py-2.5 px-3 font-medium">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {logs.map((l) => (
              <tr key={String(l.id)}>
                <td className="py-2 px-3 font-mono text-slate-400">{String(l.created_at)}</td>
                <td className="py-2 px-3 text-slate-200">{String(l.admin_username)}</td>
                <td className="py-2 px-3 font-mono text-blue-300">{String(l.action)}</td>
                <td className="py-2 px-3 font-mono text-slate-400">
                  {String(l.target_type)} #{String(l.target_id)}
                </td>
                <td className="py-2 px-3 font-mono text-[11px] text-slate-400 max-w-md truncate">
                  {String(l.details_json)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  </div>
);
