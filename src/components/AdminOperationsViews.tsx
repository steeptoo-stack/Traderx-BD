import React, { useState } from 'react';
import { api, formatBDT, formatPrice } from '../api';
import type {
  AdminUserRecord,
  AppNotification,
  Asset,
  SupportTicket,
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
  const [kycFilter, setKycFilter] = useState<string>('ALL');
  const [inspectingUser, setInspectingUser] = useState<Record<string, unknown> | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const handleToggleStatus = async (id: number, current: string) => {
    setActionMsg(null);
    setActionErr(null);
    try {
      const next = current === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      await api.admin.updateUserStatus(id, next);
      setActionMsg(`User #${id} status updated to ${next}.`);
      onRefresh();
    } catch (e: unknown) {
      setActionErr(e instanceof Error ? e.message : 'Unable to update user status.');
    }
  };

  const handleKyc = async (id: number, kycStatus: string, unlockRealWallet: boolean) => {
    setActionMsg(null);
    setActionErr(null);
    try {
      await api.admin.updateUserKyc(id, kycStatus, unlockRealWallet);
      setActionMsg(`User #${id} KYC updated to ${kycStatus}.`);
      setInspectingUser(null);
      onRefresh();
    } catch (e: unknown) {
      setActionErr(e instanceof Error ? e.message : 'Unable to update KYC status.');
    }
  };

  const filteredUsers =
    mode === 'KYC' && kycFilter !== 'ALL'
      ? users.filter((u) => String(u.kyc_status) === kycFilter)
      : users;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">
            {mode === 'KYC' ? 'Account Verification (KYC / AML)' : 'Users Directory'}
          </h2>
          <p className="text-xs text-slate-400">
            {mode === 'KYC'
              ? 'Inspect submitted identity details and NID records before verifying KYC and unlocking Real Wallet eligibility.'
              : 'Manage trader accounts, inspect wallets, and control account status.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'KYC' && (
            <div className="flex items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
              {['ALL', 'PENDING_KYC', 'VERIFIED', 'UNVERIFIED', 'REJECTED'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setKycFilter(st)}
                  className={`px-2 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                    kycFilter === st
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              onSearch(e.target.value);
            }}
            placeholder="Search user ID, username, email..."
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none w-56"
          />
        </div>
      </div>

      {actionErr && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
          {actionErr}
        </div>
      )}
      {actionMsg && (
        <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
          {actionMsg}
        </div>
      )}

      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {filteredUsers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No users match the current filter.
            </div>
          ) : (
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
                {filteredUsers.map((u) => (
                  <tr key={String(u.id)} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-100">
                        {String(u.account_uid || `#${u.id}`)} · {String(u.username)}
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
                      {Number(u.real_locked_balance || 0) > 0 && (
                        <div className="text-[11px] text-amber-400">
                          Reserved: {formatBDT(Number(u.real_locked_balance), true)}
                        </div>
                      )}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-medium ${
                        u.kyc_status === 'VERIFIED'
                          ? 'text-emerald-400'
                          : u.kyc_status === 'REJECTED'
                          ? 'text-rose-400'
                          : u.kyc_status === 'PENDING_KYC'
                          ? 'text-amber-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {String(u.kyc_status)}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-medium ${
                        u.status === 'ACTIVE' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {String(u.status)}
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                      {mode === 'KYC' ? (
                        <button
                          type="button"
                          onClick={() => setInspectingUser(u)}
                          className="px-2.5 py-1 rounded bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30"
                        >
                          Review KYC
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setInspectingUser(u)}
                            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(Number(u.id), String(u.status))}
                            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                          >
                            {u.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {inspectingUser && (
        <div className="bg-[#111827] border border-blue-500/40 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-display font-semibold text-slate-100">
                KYC & Account Inspection — #{String(inspectingUser.id)} ({String(inspectingUser.username)})
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">{String(inspectingUser.email)}</p>
            </div>
            <button
              type="button"
              onClick={() => setInspectingUser(null)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
              <div className="text-slate-500">Full Name</div>
              <div className="text-slate-100 mt-0.5">{String(inspectingUser.full_name || '—')}</div>
            </div>
            <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
              <div className="text-slate-500">Phone</div>
              <div className="font-mono text-slate-100 mt-0.5">{String(inspectingUser.phone || '—')}</div>
            </div>
            <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
              <div className="text-slate-500">National ID (NID)</div>
              <div className="font-mono text-slate-100 mt-0.5">{String(inspectingUser.nid_number || '—')}</div>
            </div>
            <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
              <div className="text-slate-500">Country / Address</div>
              <div className="text-slate-100 mt-0.5 truncate">
                {String(inspectingUser.country || 'Bangladesh')} · {String(inspectingUser.address || '—')}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => handleKyc(Number(inspectingUser.id), 'VERIFIED', true)}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              Verify KYC & Unlock Real Wallet
            </button>
            <button
              type="button"
              onClick={() => handleKyc(Number(inspectingUser.id), 'VERIFIED', false)}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium"
            >
              Verify KYC Only (Keep Real Wallet Locked)
            </button>
            <button
              type="button"
              onClick={() => handleKyc(Number(inspectingUser.id), 'REJECTED', false)}
              className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
            >
              Reject KYC
            </button>
          </div>
        </div>
      )}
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
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [selected, setSelected] = useState<WithdrawalRequest | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleApprove = async (id: number) => {
    setErr(null);
    setMsg(null);
    try {
      await api.admin.approveWithdrawal(id, adminNotes);
      setMsg(`Withdrawal #${id} approved and wallet debited.`);
      setSelected(null);
      setAdminNotes('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Approval failed.');
    }
  };

  const handleReject = async (id: number) => {
    setErr(null);
    setMsg(null);
    if (rejectionReason.trim().length < 3) {
      setErr('Enter a rejection reason (minimum 3 characters).');
      return;
    }
    try {
      await api.admin.rejectWithdrawal(id, rejectionReason.trim());
      setMsg(`Withdrawal #${id} rejected and user notified.`);
      setSelected(null);
      setRejectionReason('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Rejection failed.');
    }
  };

  const filtered =
    statusFilter === 'ALL'
      ? withdrawals
      : withdrawals.filter((w) => w.status === statusFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">Withdrawal Requests</h2>
          <p className="text-xs text-slate-400">
            Review pending withdrawal requests across Demo Simulation and authorized Real Wallets.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
          {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 text-xs rounded transition-colors ${
                statusFilter === st ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {err && <div className="p-3 rounded bg-rose-950/50 border border-rose-800 text-xs text-rose-200">{err}</div>}
      {msg && <div className="p-3 rounded bg-emerald-950/40 border border-emerald-800 text-xs text-emerald-200">{msg}</div>}

      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No withdrawal requests match the selected filter.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-3 font-medium">User</th>
                  <th className="py-2.5 px-3 font-medium">Wallet / Method</th>
                  <th className="py-2.5 px-3 font-medium">Destination</th>
                  <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-3 font-medium">Requested</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filtered.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 text-slate-200">{w.username}</td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {w.wallet_type} · {w.payment_method_name}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">{w.destination_account}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(w.amount, true)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{w.created_at}</td>
                    <td
                      className={`py-2.5 px-3 font-medium ${
                        w.status === 'APPROVED'
                          ? 'text-emerald-400'
                          : w.status === 'REJECTED'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {w.status}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {w.status === 'PENDING' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(w);
                            setAdminNotes('');
                            setRejectionReason('');
                            setErr(null);
                          }}
                          className="px-2.5 py-1 rounded bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30"
                        >
                          Review
                        </button>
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

      {selected && (
        <div className="bg-[#111827] border border-blue-500/40 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-display font-semibold text-slate-100">
                Review Withdrawal #{selected.id} — {selected.username} ({formatBDT(selected.amount, true)})
              </h3>
              <p className="text-xs font-mono text-slate-400 mt-0.5">
                {selected.wallet_type} · {selected.payment_method_name} → {selected.destination_account}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <label className="block text-xs text-slate-300">Admin Notes (optional)</label>
              <input
                type="text"
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder="Payout batch / settlement reference"
                className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              />
              <button
                type="button"
                onClick={() => handleApprove(selected.id)}
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                Approve & Debit {selected.wallet_type} Wallet
              </button>
            </div>

            <div className="space-y-3">
              <label className="block text-xs text-slate-300">Rejection Reason (required to reject)</label>
              <input
                type="text"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g. Unverified destination account"
                className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              />
              <button
                type="button"
                onClick={() => handleReject(selected.id)}
                className="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                Reject Withdrawal Request
              </button>
            </div>
          </div>
        </div>
      )}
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
  supportTickets?: SupportTicket[];
  onRefresh: () => void;
}> = ({ notifications, supportTickets = [], onRefresh }) => {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [sentMsg, setSentMsg] = useState<string | null>(null);
  const [replyTextById, setReplyTextById] = useState<Record<number, string>>({});
  const [ticketFeedback, setTicketFeedback] = useState<string | null>(null);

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

  const handleReplyTicket = async (ticketId: number, status: 'REPLIED' | 'CLOSED') => {
    const reply = (replyTextById[ticketId] || '').trim();
    if (!reply) return;
    setTicketFeedback(null);
    await api.admin.replySupportTicket(ticketId, { reply, status });
    setTicketFeedback(`Ticket #${ticketId} updated and user notified.`);
    setReplyTextById((prev) => ({ ...prev, [ticketId]: '' }));
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">Admin Notifications & Support</h2>
          <p className="text-xs text-slate-400">
            Inbound deposit/KYC alerts, user support tickets, and outbound announcements.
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

      {/* Support Tickets Queue */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            User Support Tickets ({supportTickets.length})
          </h3>
          {ticketFeedback && <span className="text-xs text-emerald-400">{ticketFeedback}</span>}
        </div>
        {supportTickets.length === 0 ? (
          <div className="text-xs text-slate-500">No support tickets submitted yet.</div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {supportTickets.map((t) => (
              <div key={t.id} className="py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-100">
                    #{t.id} · {t.subject}{' '}
                    <span className="font-normal text-slate-400">
                      ({t.username} · {t.account_uid || `#${t.user_id}`})
                    </span>
                  </div>
                  <span
                    className={`font-medium ${
                      t.status === 'OPEN'
                        ? 'text-amber-400'
                        : t.status === 'REPLIED'
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {t.category} · {t.status}
                  </span>
                </div>
                <p className="text-slate-300">{t.message}</p>
                {t.admin_reply && (
                  <p className="text-emerald-300 font-mono text-[11px]">
                    Admin Reply: {t.admin_reply}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    placeholder="Write support reply..."
                    value={replyTextById[t.id] || ''}
                    onChange={(e) =>
                      setReplyTextById((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    className="flex-1 min-w-[200px] bg-[#0A0E17] border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-100 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleReplyTicket(t.id, 'REPLIED')}
                    className="px-3 py-1.5 rounded bg-blue-600/20 border border-blue-500/50 text-blue-300 hover:bg-blue-600/30"
                  >
                    Reply
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReplyTicket(t.id, 'CLOSED')}
                    className="px-3 py-1.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                  >
                    Reply & Close
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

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
                checked={form.require_deposit_screenshot === 'true'}
                onChange={(e) =>
                  setForm({
                    ...form,
                    require_deposit_screenshot: e.target.checked ? 'true' : 'false',
                  })
                }
              />
              <span>Require Deposit Payment Screenshot</span>
            </label>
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
              'require_deposit_screenshot',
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

const AUDIT_CATEGORIES = [
  { key: 'ALL', label: 'All Events' },
  { key: 'AUTH', label: 'Auth & Security' },
  { key: 'DEPOSIT', label: 'Deposits' },
  { key: 'WITHDRAWAL', label: 'Withdrawals' },
  { key: 'KYC', label: 'KYC & Users' },
  { key: 'BALANCE', label: 'Balances' },
  { key: 'PAYMENT', label: 'Payments & QR' },
  { key: 'SETTINGS', label: 'Settings & Assets' },
] as const;

export const AdminAuditLogsView: React.FC<{ logs: Array<Record<string, unknown>> }> = ({ logs }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<(typeof AUDIT_CATEGORIES)[number]['key']>('ALL');

  const filteredLogs = logs.filter((entry) => {
    const action = String(entry.action || '').toUpperCase();
    const adminName = String(entry.admin_username || '').toLowerCase();
    const targetType = String(entry.target_type || '').toLowerCase();
    const targetId = String(entry.target_id || '').toLowerCase();
    const details = String(entry.details_json || '').toLowerCase();

    if (category === 'AUTH') {
      if (
        !action.includes('LOGIN') &&
        !action.includes('ADMIN_') &&
        !action.includes('2FA') &&
        !action.includes('PASSWORD')
      ) {
        return false;
      }
    } else if (category === 'DEPOSIT' && !action.includes('DEPOSIT')) {
      return false;
    } else if (category === 'WITHDRAWAL' && !action.includes('WITHDRAWAL')) {
      return false;
    } else if (
      category === 'KYC' &&
      !action.includes('KYC') &&
      !action.includes('USER_STATUS')
    ) {
      return false;
    } else if (category === 'BALANCE' && !action.includes('BALANCE')) {
      return false;
    } else if (
      category === 'PAYMENT' &&
      !action.includes('PAYMENT') &&
      !action.includes('QR')
    ) {
      return false;
    } else if (
      category === 'SETTINGS' &&
      !action.includes('SETTINGS') &&
      !action.includes('ASSET')
    ) {
      return false;
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      action.toLowerCase().includes(q) ||
      adminName.includes(q) ||
      targetType.includes(q) ||
      targetId.includes(q) ||
      details.includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">Admin Audit Logs</h2>
          <p className="text-xs text-slate-400">
            Immutable record of administrator sign-ins, KYC reviews, deposit &amp; withdrawal approvals, balance edits, and setting changes.
          </p>
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search admin, action, target ID, or details..."
          className="w-full sm:w-72 bg-[#111827] border border-slate-700/80 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {AUDIT_CATEGORIES.map((cat) => (
          <button
            key={cat.key}
            type="button"
            onClick={() => setCategory(cat.key)}
            className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
              category === cat.key
                ? 'bg-blue-600/20 border-blue-500/60 text-blue-300'
                : 'bg-[#111827] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {cat.label}
          </button>
        ))}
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
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 px-3 text-center text-slate-500">
                    No audit records match the active filter.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((l) => (
                  <tr key={String(l.id)}>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {String(l.created_at)}
                    </td>
                    <td className="py-2 px-3 text-slate-200">{String(l.admin_username)}</td>
                    <td className="py-2 px-3 font-mono text-blue-300 whitespace-nowrap">
                      {String(l.action)}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {String(l.target_type)} #{String(l.target_id)}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-400 max-w-md truncate">
                      {String(l.details_json)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
