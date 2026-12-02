import React, { useState } from 'react';
import { ShieldAlert, ShieldCheck, History, Sliders, Ban, CheckCircle2, PauseCircle, Eye, Upload } from 'lucide-react';
import { api, formatBDT, formatPrice } from '../api';
import type {
  AccountPermissions,
  AccountStatusAction,
  AccountStatusAuditLog,
  AdminUserRecord,
  AppNotification,
  Asset,
  DepositRequest,
  SupportTicket,
  TradePosition,
  UserSummaryMetrics,
  WithdrawalRequest,
} from '../types';

/* -------------------------------------------------------------------------- */
/* SUPER ADMIN USER MANAGEMENT & ACCOUNT VERIFICATION (KYC)                   */
/* -------------------------------------------------------------------------- */

interface PendingActionModalState {
  user: Record<string, unknown>;
  mode: 'STATUS' | 'PERMISSIONS';
  action?: AccountStatusAction;
  canTrade?: boolean;
  canDeposit?: boolean;
  canWithdraw?: boolean;
}

export const AdminUsersView: React.FC<{
  users: Array<Record<string, unknown>>;
  summary?: UserSummaryMetrics | null;
  isSuperAdmin?: boolean;
  mode: 'USERS' | 'KYC';
  onSearch: (q: string, status?: string) => void;
  onRefresh: () => void;
}> = ({ users, summary, isSuperAdmin = false, mode, onSearch, onRefresh }) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [kycFilter, setKycFilter] = useState<string>('ALL');
  const [inspectingUser, setInspectingUser] = useState<Record<string, unknown> | null>(null);

  // Critical Super Admin action confirmation modal state
  const [modalState, setModalState] = useState<PendingActionModalState | null>(null);
  const [reason, setReason] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Account Details & History drawer/panel state
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyData, setHistoryData] = useState<{
    user: Record<string, unknown>;
    statusHistory: AccountStatusAuditLog[];
    balanceAdjustments: Array<Record<string, unknown>>;
    recentTrades: TradePosition[];
    recentDeposits: DepositRequest[];
    recentWithdrawals: WithdrawalRequest[];
  } | null>(null);
  const [historyTab, setHistoryTab] = useState<'DETAILS' | 'STATUS_HISTORY' | 'ACTIVITY'>('DETAILS');

  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const openStatusActionModal = (user: Record<string, unknown>, action: AccountStatusAction) => {
    setModalError(null);
    setReason('');
    setAdminPassword('');
    setModalState({ user, mode: 'STATUS', action });
  };

  const openPermissionsModal = (user: Record<string, unknown>) => {
    const perms = (user.permissions as AccountPermissions | undefined) || {
      canTrade: true,
      canDeposit: true,
      canWithdraw: true,
    };
    setModalError(null);
    setReason('');
    setAdminPassword('');
    setModalState({
      user,
      mode: 'PERMISSIONS',
      canTrade: perms.canTrade,
      canDeposit: perms.canDeposit,
      canWithdraw: perms.canWithdraw,
    });
  };

  const handleConfirmSuperAdminModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalState) return;
    setModalError(null);

    if (reason.trim().length < 5) {
      setModalError('Please enter an administrative reason (minimum 5 characters).');
      return;
    }
    if (!adminPassword.trim()) {
      setModalError('Super Admin password verification is required.');
      return;
    }

    const userId = Number(modalState.user.id);
    setModalSubmitting(true);
    try {
      if (modalState.mode === 'STATUS' && modalState.action) {
        await api.admin.updateUserStatus(userId, {
          action: modalState.action,
          reason: reason.trim(),
          adminPassword,
        });
        setActionMsg(
          `Super Admin action ${modalState.action} completed for ${String(modalState.user.username)} (#${userId}).`
        );
      } else if (modalState.mode === 'PERMISSIONS') {
        await api.admin.updateUserPermissions(userId, {
          canTrade: Boolean(modalState.canTrade),
          canDeposit: Boolean(modalState.canDeposit),
          canWithdraw: Boolean(modalState.canWithdraw),
          reason: reason.trim(),
          adminPassword,
        });
        setActionMsg(
          `Account permissions updated for ${String(modalState.user.username)} (#${userId}).`
        );
      }
      setModalState(null);
      setReason('');
      setAdminPassword('');
      onRefresh();
      if (historyData && Number(historyData.user.id) === userId) {
        const refreshed = await api.admin.getUserHistory(userId);
        setHistoryData(refreshed);
      }
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Authorization or update failed.');
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleOpenHistory = async (userId: number, initialTab: 'DETAILS' | 'STATUS_HISTORY' = 'DETAILS') => {
    setActionErr(null);
    setHistoryLoading(true);
    setHistoryTab(initialTab);
    try {
      const data = await api.admin.getUserHistory(userId);
      setHistoryData(data);
    } catch (err: unknown) {
      setActionErr(err instanceof Error ? err.message : 'Unable to load account history.');
    } finally {
      setHistoryLoading(false);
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

  const computedSummary: UserSummaryMetrics = summary || {
    totalUsers: users.length,
    activeUsers: users.filter(
      (u) => u.status === 'ACTIVE' && Number(u.is_permanently_restricted || 0) === 0 && Number(u.is_deleted || 0) === 0
    ).length,
    suspendedUsers: users.filter((u) => u.status === 'SUSPENDED' && Number(u.is_deleted || 0) === 0).length,
    disabledUsers: users.filter((u) => u.status === 'DISABLED' && Number(u.is_deleted || 0) === 0).length,
    restrictedUsers: users.filter((u) => Number(u.is_permanently_restricted || 0) === 1 && Number(u.is_deleted || 0) === 0).length,
    deletedUsers: users.filter((u) => Number(u.is_deleted || 0) === 1).length,
    recentlyRegisteredUsers: 0,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">
            {mode === 'KYC' ? 'Account Verification (KYC / AML)' : 'Super Admin User Management & Security'}
          </h2>
          <p className="text-xs text-slate-400">
            {mode === 'KYC'
              ? 'Inspect submitted identity details and NID records before verifying KYC and unlocking Real Wallet eligibility.'
              : 'Only the verified Super Admin may suspend, disable, activate, reactivate, restrict, or change user account permissions.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'KYC' ? (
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
          ) : (
            <div className="flex items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
              {(['ALL', 'ACTIVE', 'SUSPENDED', 'DISABLED', 'RESTRICTED', 'DELETED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setStatusFilter(st);
                    onSearch(query, st);
                  }}
                  className={`px-2 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-blue-600/30 text-blue-200 border border-blue-500/40'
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
              const nextQ = e.target.value;
              setQuery(nextQ);
              onSearch(nextQ, mode === 'USERS' ? statusFilter : 'ALL');
            }}
            placeholder="Search user ID, username, email..."
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none w-56"
          />
        </div>
      </div>

      {/* Summary KPI Cards in Users Mode */}
      {mode === 'USERS' && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: 'Total Registered Users', value: computedSummary.totalUsers, accent: 'text-slate-100' },
            { label: 'Active Users', value: computedSummary.activeUsers, accent: 'text-emerald-400' },
            { label: 'Suspended Users', value: computedSummary.suspendedUsers, accent: 'text-amber-400' },
            {
              label: 'Disabled / Restricted',
              value: computedSummary.disabledUsers,
              sub:
                [
                  computedSummary.restrictedUsers > 0 ? `${computedSummary.restrictedUsers} permanent` : '',
                  (computedSummary.deletedUsers || 0) > 0 ? `${computedSummary.deletedUsers} deleted` : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined,
              accent: 'text-rose-400',
            },
            { label: 'Recent (7 Days)', value: computedSummary.recentlyRegisteredUsers, accent: 'text-blue-400' },
          ].map((card) => (
            <div key={card.label} className="bg-[#111827] border border-slate-800/80 rounded-lg p-3.5">
              <div className="text-[11px] text-slate-400">{card.label}</div>
              <div className={`text-lg font-mono font-bold tabular-nums mt-0.5 ${card.accent}`}>
                {card.value}
              </div>
              {card.sub && <div className="text-[10px] text-rose-300 mt-0.5">{card.sub}</div>}
            </div>
          ))}
        </div>
      )}

      {mode === 'USERS' && !isSuperAdmin && (
        <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-800/60 text-xs text-amber-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            Read-Only Mode: Only the verified <strong>SUPER_ADMIN</strong> can suspend, disable, reactivate, restrict, or change user permissions.
          </span>
        </div>
      )}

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
                  <th className="py-2.5 px-3 font-medium">User & ID</th>
                  <th className="py-2.5 px-3 font-medium">Email / Registered</th>
                  <th className="py-2.5 px-3 font-medium text-right">Wallet Type & Balance</th>
                  <th className="py-2.5 px-3 font-medium">Status & Permissions</th>
                  <th className="py-2.5 px-3 font-medium text-right">Account Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredUsers.map((u) => {
                  const uid = Number(u.id);
                  const isDeleted = Number(u.is_deleted || 0) === 1;
                  const statusStr = String(u.status || 'ACTIVE');
                  const isRestricted = Number(u.is_permanently_restricted || 0) === 1;
                  const perms = (u.permissions as AccountPermissions | undefined) || {
                    canTrade: true,
                    canDeposit: true,
                    canWithdraw: true,
                  };
                  const walletTypeLabel = Number(u.real_unlocked || 0) === 1 ? 'DEMO + REAL' : 'DEMO ONLY';

                  return (
                    <tr key={uid} className="hover:bg-slate-800/30 align-top">
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-100">
                          {String(u.username)}{' '}
                          {Number(u.is_demo_sandbox || 0) === 1 && (
                            <span className="ml-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                              SANDBOX
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {String(u.account_uid || `TXBD-${100000 + uid}`)} (ID #{uid})
                        </div>
                        {mode === 'KYC' && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            NID: {String(u.nid_number || '—')} · KYC: {String(u.kyc_status)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">
                        <div className="text-slate-200">{String(u.email)}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          Joined: {String(u.created_at || '—')}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="text-[10px] text-slate-400 uppercase">{walletTypeLabel}</div>
                        <div className="text-emerald-400">
                          Demo: {formatBDT(Number(u.demo_balance || 0), true)}
                        </div>
                        <div className="text-slate-300 text-[11px]">
                          Real: {formatBDT(Number(u.real_balance || 0), true)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                              isDeleted
                                ? 'bg-rose-950/80 border-rose-700 text-rose-200'
                                : isRestricted
                                ? 'bg-rose-950/70 border-rose-700 text-rose-200'
                                : statusStr === 'ACTIVE'
                                ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                                : statusStr === 'SUSPENDED'
                                ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                                : 'bg-rose-950/50 border-rose-800/70 text-rose-300'
                            }`}
                          >
                            {isDeleted ? 'DELETED' : isRestricted ? 'PERMANENTLY RESTRICTED' : statusStr}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">
                            KYC: {String(u.kyc_status)}
                          </span>
                        </div>
                        {isDeleted && Boolean(u.deleted_at) && (
                          <div className="text-[10px] font-mono text-rose-300/90 mt-1">
                            Deleted: {String(u.deleted_at)} (Email Blocked)
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1 mt-1.5 text-[10px] font-mono">
                          <span className={perms.canTrade ? 'text-emerald-400' : 'text-rose-400'}>
                            {perms.canTrade ? 'Trade:ON' : 'Trade:OFF'}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className={perms.canDeposit ? 'text-emerald-400' : 'text-rose-400'}>
                            {perms.canDeposit ? 'Deposit:ON' : 'Deposit:OFF'}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className={perms.canWithdraw ? 'text-emerald-400' : 'text-rose-400'}>
                            {perms.canWithdraw ? 'Withdraw:ON' : 'Withdraw:OFF'}
                          </span>
                        </div>
                        {Boolean(u.status_reason) && (
                          <div className="text-[11px] text-slate-400 mt-1 max-w-xs truncate" title={String(u.status_reason)}>
                            Reason: {String(u.status_reason)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {mode === 'KYC' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectingUser(u)}
                              className="px-2.5 py-1 rounded bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30"
                            >
                              Review KYC
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenHistory(uid, 'DETAILS')}
                              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                            >
                              Details
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex flex-wrap justify-end gap-1.5 max-w-[320px]">
                            {isSuperAdmin && !isDeleted && statusStr === 'ACTIVE' && !isRestricted && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openStatusActionModal(u, 'SUSPEND')}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-600/20 border border-amber-500/40 text-amber-300 hover:bg-amber-600/30"
                                >
                                  <PauseCircle className="w-3 h-3" />
                                  Suspend
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openStatusActionModal(u, 'DISABLE')}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600/20 border border-rose-500/40 text-rose-300 hover:bg-rose-600/30"
                                >
                                  <Ban className="w-3 h-3" />
                                  Disable
                                </button>
                              </>
                            )}
                            {isSuperAdmin && !isDeleted && statusStr === 'SUSPENDED' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openStatusActionModal(u, 'ACTIVATE')}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Activate
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openStatusActionModal(u, 'DISABLE')}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600/20 border border-rose-500/40 text-rose-300 hover:bg-rose-600/30"
                                >
                                  Disable
                                </button>
                              </>
                            )}
                            {isSuperAdmin && !isDeleted && (statusStr === 'DISABLED' || isRestricted) && (
                              <button
                                type="button"
                                onClick={() => openStatusActionModal(u, 'REACTIVATE')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Reactivate
                              </button>
                            )}
                            {isSuperAdmin && !isDeleted && !isRestricted && (
                              <button
                                type="button"
                                onClick={() => openStatusActionModal(u, 'RESTRICT')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-950/80 border border-rose-700/70 text-rose-200 hover:bg-rose-900/70"
                                title="Permanent legal/operational restriction"
                              >
                                <ShieldAlert className="w-3 h-3" />
                                Restrict
                              </button>
                            )}
                            {isSuperAdmin && !isDeleted && (
                              <button
                                type="button"
                                onClick={() => openPermissionsModal(u)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                              >
                                <Sliders className="w-3 h-3" />
                                Permissions
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenHistory(uid, 'DETAILS')}
                              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                            >
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenHistory(uid, 'STATUS_HISTORY')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30"
                            >
                              <History className="w-3 h-3" />
                              History
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Super Admin Confirmation Modal (Status / Restrict / Permissions) */}
      {modalState && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmSuperAdminModal}
            className="w-full max-w-md bg-[#111827] border border-slate-700 rounded-xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-display font-bold text-slate-100 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-400" />
                  {modalState.mode === 'PERMISSIONS'
                    ? 'Update Account Permissions'
                    : `Confirm Account ${modalState.action}`}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Target: <strong className="text-slate-200">{String(modalState.user.username)}</strong> (
                  {String(modalState.user.account_uid || `#${modalState.user.id}`)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalState(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
            </div>

            {modalState.mode === 'STATUS' && modalState.action === 'RESTRICT' && (
              <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800 text-xs text-rose-200">
                Warning: Permanent restriction disables login, terminates active sessions, and flags the account as legally/operationally restricted until explicitly lifted by the Super Admin.
              </div>
            )}

            {modalState.mode === 'PERMISSIONS' && (
              <div className="space-y-2 p-3 rounded-lg bg-[#0A0E17] border border-slate-800 text-xs">
                <div className="font-medium text-slate-300 mb-1">Allowed Account Capabilities</div>
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(modalState.canTrade)}
                    onChange={(e) => setModalState({ ...modalState, canTrade: e.target.checked })}
                  />
                  <span>Allow Trading Execution (Demo / Terminal)</span>
                </label>
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(modalState.canDeposit)}
                    onChange={(e) => setModalState({ ...modalState, canDeposit: e.target.checked })}
                  />
                  <span>Allow Deposit Submissions</span>
                </label>
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(modalState.canWithdraw)}
                    onChange={(e) => setModalState({ ...modalState, canWithdraw: e.target.checked })}
                  />
                  <span>Allow Withdrawal Requests</span>
                </label>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Mandatory Audit Reason (min 5 characters)
              </label>
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain why this account status or permission change is authorized..."
                required
                className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Confirm Super Admin Password
              </label>
              <input
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Enter your Super Admin password to authorize"
                required
                className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>

            {modalError && (
              <div className="p-2.5 rounded bg-rose-950/60 border border-rose-800 text-xs text-rose-200">
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalState(null)}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modalSubmitting}
                className={`px-4 py-2 rounded-lg text-white text-xs font-semibold disabled:opacity-50 ${
                  modalState.action === 'ACTIVATE' || modalState.action === 'REACTIVATE'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : modalState.action === 'SUSPEND'
                    ? 'bg-amber-600 hover:bg-amber-500'
                    : modalState.action === 'DISABLE' || modalState.action === 'RESTRICT'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-blue-600 hover:bg-blue-500'
                }`}
              >
                {modalSubmitting ? 'Authorizing...' : 'Authorize & Record Audit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Account Details & Immutable Status History Panel */}
      {(historyLoading || historyData) && (
        <div className="bg-[#111827] border border-blue-500/40 rounded-lg p-5 space-y-4">
          {historyLoading ? (
            <div className="text-xs text-slate-400">Loading account details and audit trail...</div>
          ) : historyData ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-display font-bold text-slate-100">
                    Account Details & Security History — {String(historyData.user.username)} (
                    {String(historyData.user.account_uid || `#${historyData.user.id}`)})
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {String(historyData.user.email)} · Status:{' '}
                    <strong className="text-slate-200">
                      {Number(historyData.user.is_permanently_restricted || 0) === 1
                        ? 'PERMANENTLY RESTRICTED'
                        : String(historyData.user.status)}
                    </strong>
                    {historyData.user.status_updated_by_username
                      ? ` (Last changed by ${String(historyData.user.status_updated_by_username)} at ${String(historyData.user.status_updated_at)})`
                      : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
                    {(['DETAILS', 'STATUS_HISTORY', 'ACTIVITY'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setHistoryTab(tab)}
                        className={`px-2.5 py-1 text-[11px] rounded ${
                          historyTab === tab ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab === 'DETAILS'
                          ? 'Account Details'
                          : tab === 'STATUS_HISTORY'
                          ? `Status History (${historyData.statusHistory.length})`
                          : 'Trades & Wallet Activity'}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setHistoryData(null)}
                    className="text-xs text-slate-400 hover:text-slate-200 px-2"
                  >
                    Close
                  </button>
                </div>
              </div>

              {historyTab === 'DETAILS' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
                    <div className="text-slate-500">Full Name</div>
                    <div className="text-slate-100 mt-0.5">{String(historyData.user.full_name || '—')}</div>
                  </div>
                  <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
                    <div className="text-slate-500">Phone & NID</div>
                    <div className="font-mono text-slate-100 mt-0.5">
                      {String(historyData.user.phone || '—')} · {String(historyData.user.nid_number || '—')}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
                    <div className="text-slate-500">Registered / Last Login</div>
                    <div className="font-mono text-slate-200 mt-0.5 text-[11px]">
                      {String(historyData.user.created_at || '—')}
                      <br />
                      Login: {String(historyData.user.last_login_at || 'Never')}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-[#0A0E17] border border-slate-800">
                    <div className="text-slate-500">Wallet Balances</div>
                    <div className="font-mono text-emerald-400 mt-0.5">
                      Demo: {formatBDT(Number(historyData.user.demo_balance || 0), true)}
                    </div>
                    <div className="font-mono text-slate-300 text-[11px]">
                      Real: {formatBDT(Number(historyData.user.real_balance || 0), true)} (
                      {Number(historyData.user.real_unlocked || 0) === 1 ? 'Unlocked' : 'Locked'})
                    </div>
                  </div>
                </div>
              )}

              {historyTab === 'STATUS_HISTORY' && (
                <div className="overflow-x-auto bg-[#0A0E17] border border-slate-800 rounded-lg">
                  {historyData.statusHistory.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500">
                      No account status or permission changes recorded for this user.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="py-2 px-3">Timestamp</th>
                          <th className="py-2 px-3">Action</th>
                          <th className="py-2 px-3">Transition</th>
                          <th className="py-2 px-3">Admin</th>
                          <th className="py-2 px-3">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {historyData.statusHistory.map((log) => (
                          <tr key={log.id}>
                            <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                              {log.created_at}
                            </td>
                            <td className="py-2 px-3 font-mono text-blue-300">{log.action_type}</td>
                            <td className="py-2 px-3 font-mono text-slate-200">
                              {log.previous_status} → {log.new_status}
                            </td>
                            <td className="py-2 px-3 text-slate-200">
                              {log.admin_username} (#{log.admin_id})
                            </td>
                            <td className="py-2 px-3 text-slate-300">{log.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {historyTab === 'ACTIVITY' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  <div className="bg-[#0A0E17] border border-slate-800 rounded-lg p-3 space-y-2">
                    <div className="font-semibold text-slate-200">
                      Recent Trades ({historyData.recentTrades.length})
                    </div>
                    {historyData.recentTrades.length === 0 ? (
                      <div className="text-slate-500">No trades recorded.</div>
                    ) : (
                      <div className="divide-y divide-slate-800/70 max-h-48 overflow-y-auto">
                        {historyData.recentTrades.map((t) => (
                          <div key={t.id} className="py-1.5 flex items-center justify-between font-mono">
                            <span>
                              #{t.id} {t.asset_symbol} {t.direction} ({t.status})
                            </span>
                            <span className={t.profit_loss >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              {formatBDT(t.amount)} ({t.profit_loss >= 0 ? '+' : ''}
                              {formatBDT(t.profit_loss, true)})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="bg-[#0A0E17] border border-slate-800 rounded-lg p-3 space-y-2">
                    <div className="font-semibold text-slate-200">
                      Balance Adjustments ({historyData.balanceAdjustments.length})
                    </div>
                    {historyData.balanceAdjustments.length === 0 ? (
                      <div className="text-slate-500">No manual adjustments recorded.</div>
                    ) : (
                      <div className="divide-y divide-slate-800/70 max-h-48 overflow-y-auto">
                        {historyData.balanceAdjustments.map((ba) => (
                          <div key={String(ba.id)} className="py-1.5 flex items-center justify-between">
                            <span className="text-slate-300">
                              {String(ba.wallet_type)}: {String(ba.reason)}
                            </span>
                            <span className="font-mono text-slate-100">
                              {formatBDT(Number(ba.new_balance || 0), true)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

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
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'PAID' | 'REJECTED'>('ALL');
  const [selected, setSelected] = useState<WithdrawalRequest | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [paymentSentConfirmed, setPaymentSentConfirmed] = useState(false);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentProofUrl, setPaymentProofUrl] = useState<string>('');
  const [proofModalUrl, setProofModalUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const openReview = (w: WithdrawalRequest) => {
    setSelected(w);
    setAdminNotes(w.admin_notes || '');
    setRejectionReason('');
    setPaymentSentConfirmed(false);
    setPaymentReference('');
    setPaymentProofUrl('');
    setErr(null);
  };

  const handleProofFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErr(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErr('Payment proof image must be PNG, JPEG, or WebP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErr('Payment proof image must be smaller than 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPaymentProofUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleApprove = async (id: number) => {
    setErr(null);
    setMsg(null);
    setSubmitting(true);
    try {
      await api.admin.approveWithdrawal(id, adminNotes);
      setMsg(
        `Withdrawal #${id} APPROVED (funds remain reserved until you confirm payout with Mark as Paid).`
      );
      setSelected(null);
      setAdminNotes('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Approval failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkPaid = async (id: number) => {
    setErr(null);
    setMsg(null);
    if (!paymentSentConfirmed) {
      setErr('Please confirm that payment has been sent before marking this withdrawal as PAID.');
      return;
    }
    if (paymentReference.trim().length < 3) {
      setErr('Enter the payment transaction reference (minimum 3 characters).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.admin.markWithdrawalPaid(id, {
        paymentSentConfirmed: true,
        paymentReference: paymentReference.trim(),
        paymentProofUrl: paymentProofUrl.trim() || null,
        adminNotes: adminNotes.trim(),
      });
      const payout = res.payout as {
        totalBalance?: number;
        availableBalance?: number;
        paymentReference?: string;
      };
      setMsg(
        `Withdrawal #${id} marked PAID (Ref: ${payout.paymentReference || paymentReference.trim()}). Total Real Balance: ${formatBDT(
          Number(payout.totalBalance || 0),
          true
        )} · Available: ${formatBDT(Number(payout.availableBalance || 0), true)}.`
      );
      setSelected(null);
      setPaymentSentConfirmed(false);
      setPaymentReference('');
      setPaymentProofUrl('');
      setAdminNotes('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to mark withdrawal as Paid.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async (id: number) => {
    setErr(null);
    setMsg(null);
    if (rejectionReason.trim().length < 3) {
      setErr('Enter a rejection reason (minimum 3 characters).');
      return;
    }
    setSubmitting(true);
    try {
      await api.admin.rejectWithdrawal(id, rejectionReason.trim());
      setMsg(
        `Withdrawal #${id} rejected. Reserved amount has been returned to the user's Available Withdrawal Balance.`
      );
      setSelected(null);
      setRejectionReason('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Rejection failed.');
    } finally {
      setSubmitting(false);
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
          <h2 className="text-lg font-display font-bold text-slate-100">
            Manual Withdrawal Requests
          </h2>
          <p className="text-xs text-slate-400">
            Review Real Wallet withdrawals, approve for payout, reject to release reserved funds, or confirm manual payout with Mark as Paid.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
          {(['ALL', 'PENDING', 'APPROVED', 'PAID', 'REJECTED'] as const).map((st) => (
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
            <div className="p-6 text-center text-xs text-slate-500">
              No withdrawal requests match the selected filter.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Request ID</th>
                  <th className="py-2.5 px-3 font-medium">User / UID</th>
                  <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-3 font-medium">Method</th>
                  <th className="py-2.5 px-3 font-medium">Recipient Details &amp; Note</th>
                  <th className="py-2.5 px-3 font-medium">Request Date</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Payment Ref / Proof</th>
                  <th className="py-2.5 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filtered.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-800/30 align-top">
                    <td className="py-2.5 px-3 font-mono text-slate-400">#{w.id}</td>
                    <td className="py-2.5 px-3">
                      <div className="text-slate-100 font-medium">{w.username}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {w.account_uid || `User #${w.user_id}`}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-100 font-semibold">
                      {formatBDT(w.amount, true)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-200">{w.payment_method_name}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-mono text-slate-200">{w.destination_account}</div>
                      {w.user_note && (
                        <div className="text-[11px] text-slate-400 mt-0.5">Note: {w.user_note}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {w.created_at}
                    </td>
                    <td className="py-2.5 px-3 font-semibold">
                      <span
                        className={
                          w.status === 'PAID'
                            ? 'text-emerald-400'
                            : w.status === 'APPROVED'
                            ? 'text-blue-400'
                            : w.status === 'REJECTED'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                        }
                      >
                        {w.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[11px]">
                      {w.payment_reference ? (
                        <div className="font-mono text-emerald-300">{w.payment_reference}</div>
                      ) : w.rejection_reason ? (
                        <div className="text-rose-300 truncate max-w-[160px]" title={w.rejection_reason}>
                          {w.rejection_reason}
                        </div>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                      {w.payment_proof_url && (
                        w.payment_proof_url.startsWith('data:image/') ? (
                          <button
                            type="button"
                            onClick={() => setProofModalUrl(w.payment_proof_url!)}
                            className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 mt-0.5"
                          >
                            <Eye className="w-3 h-3" />
                            <span>View Proof</span>
                          </button>
                        ) : (
                          <div className="font-mono text-slate-400 truncate max-w-[160px]">
                            {w.payment_proof_url}
                          </div>
                        )
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {w.status === 'PENDING' || w.status === 'APPROVED' ? (
                        <button
                          type="button"
                          onClick={() => openReview(w)}
                          className="px-2.5 py-1 rounded bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30"
                        >
                          {w.status === 'APPROVED' ? 'Mark Paid / Review' : 'Review'}
                        </button>
                      ) : (
                        <span className="text-slate-500">
                          {w.paid_by_username || w.reviewed_by_username || 'Finalized'}
                        </span>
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-display font-semibold text-slate-100">
                Review Withdrawal #{selected.id} — {selected.username} ({selected.account_uid || `#${selected.user_id}`}) ·{' '}
                {formatBDT(selected.amount, true)}
              </h3>
              <p className="text-xs font-mono text-slate-400 mt-0.5">
                {selected.payment_method_name} → {selected.destination_account} · Current Status: {selected.status}
              </p>
              {selected.user_note && (
                <p className="text-xs text-slate-300 mt-1">User Note: {selected.user_note}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Column 1: Approve (PENDING -> APPROVED) */}
            <div className="p-3.5 rounded-lg bg-[#0A0E17] border border-slate-800 space-y-3">
              <div className="text-xs font-semibold text-blue-300">
                Step 1: Approve Request
              </div>
              <p className="text-[11px] text-slate-400">
                Marks the request APPROVED and keeps {formatBDT(selected.amount, true)} reserved while preparing manual transfer.
              </p>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Admin Notes (optional)</label>
                <input
                  type="text"
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  placeholder="Payout verification notes"
                  className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
                />
              </div>
              {selected.status === 'PENDING' ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleApprove(selected.id)}
                  className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  Approve (Queue Payout)
                </button>
              ) : (
                <div className="text-xs font-mono text-emerald-400">Already APPROVED — Ready for Mark as Paid</div>
              )}
            </div>

            {/* Column 2: Mark as Paid (PENDING/APPROVED -> PAID) */}
            <div className="p-3.5 rounded-lg bg-[#0A0E17] border border-emerald-800/50 space-y-3">
              <div className="text-xs font-semibold text-emerald-300">
                Step 2: Confirm Payout (Mark as Paid)
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">
                  Payment Transaction Reference (required)
                </label>
                <input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="e.g. BKASH-TX99281 or BANK-REF-104"
                  className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">
                  Payment Proof Screenshot or URL (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={paymentProofUrl.startsWith('data:') ? 'Image screenshot attached' : paymentProofUrl}
                    onChange={(e) => setPaymentProofUrl(e.target.value)}
                    placeholder="Optional proof URL or upload image"
                    className="flex-1 bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none"
                  />
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-blue-300 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleProofFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
              <label className="flex items-start gap-2 text-[11px] text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={paymentSentConfirmed}
                  onChange={(e) => setPaymentSentConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm {formatBDT(selected.amount, true)} has been sent to {selected.destination_account}.
                </span>
              </label>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleMarkPaid(selected.id)}
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                Mark as Paid &amp; Deduct Balance
              </button>
            </div>

            {/* Column 3: Reject */}
            <div className="p-3.5 rounded-lg bg-[#0A0E17] border border-rose-900/50 space-y-3">
              <div className="text-xs font-semibold text-rose-300">
                Reject Request
              </div>
              <p className="text-[11px] text-slate-400">
                Releases reserved {formatBDT(selected.amount, true)} immediately back to the user&apos;s Available Withdrawal Balance.
              </p>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">
                  Rejection Reason (required)
                </label>
                <input
                  type="text"
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="e.g. Invalid recipient number or ownership mismatch"
                  className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
                />
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleReject(selected.id)}
                className="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                Reject &amp; Release Reserved Funds
              </button>
            </div>
          </div>
        </div>
      )}

      {proofModalUrl && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-slate-700 rounded-lg p-4 max-w-xl w-full space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-display font-semibold text-slate-100">
                Withdrawal Payment Proof
              </span>
              <button
                type="button"
                onClick={() => setProofModalUrl(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Close
              </button>
            </div>
            <img
              src={proofModalUrl}
              alt="Withdrawal payout proof"
              className="max-h-[70vh] mx-auto rounded object-contain"
            />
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
        Live &amp; settled positions executed across Demo and Real Wallets.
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
                <th className="py-2.5 px-3 font-medium">Wallet</th>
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
                <tr key={`${t.wallet_type || 'DEMO'}-${t.id}`}>
                  <td className="py-2 px-3 font-mono text-slate-400">#{t.id}</td>
                  <td className="py-2 px-3 font-mono text-slate-300">{t.wallet_type || 'DEMO'}</td>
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
    const activeMinDeposit = Number(settings.min_deposit || 200);
    const activeMaxDeposit = Number(settings.max_deposit || 50000);
    const activeMinWithdrawal = Number(settings.min_withdrawal || 300);

    const minDepositInput = form.min_deposit ?? '200';
    const maxDepositInput = form.max_deposit ?? '50000';
    const minWithdrawalInput = form.min_withdrawal ?? '300';

    const validateAndSave = async (keys: Array<'min_deposit' | 'max_deposit' | 'min_withdrawal'>) => {
      setMsg(null);
      setErr(null);

      if (keys.includes('min_deposit') || keys.includes('max_deposit')) {
        const minD = Number(minDepositInput);
        const maxD = Number(maxDepositInput);
        if (!Number.isFinite(minD) || !Number.isFinite(maxD) || minD < 10 || minD >= maxD) {
          setErr('Minimum Deposit must be >= ৳10 and strictly less than Maximum Deposit.');
          return;
        }
      }
      if (keys.includes('min_withdrawal')) {
        const minW = Number(minWithdrawalInput);
        if (!Number.isFinite(minW) || minW < 10) {
          setErr('Minimum Withdrawal must be a valid amount >= ৳10.');
          return;
        }
      }

      const payload: Record<string, string> = {};
      if (keys.includes('min_deposit')) payload.min_deposit = String(Number(minDepositInput));
      if (keys.includes('max_deposit')) payload.max_deposit = String(Number(maxDepositInput));
      if (keys.includes('min_withdrawal')) payload.min_withdrawal = String(Number(minWithdrawalInput));

      try {
        await api.admin.updateSettings(payload);
        setMsg('Limits saved permanently and enforced immediately across Deposit, Withdrawal, and backend APIs.');
        onRefresh();
      } catch (e: unknown) {
        setErr(e instanceof Error ? e.message : 'Failed to save limit settings.');
      }
    };

    return (
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 max-w-2xl space-y-5">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">
            Deposit &amp; Withdrawal Limits
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Configure Minimum Deposit (default: ৳200), Maximum Deposit (default: ৳50,000), and Minimum Withdrawal (default: ৳300) independently.
          </p>
        </div>

        {/* Currently Active Saved Limits */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#0A0E17] border border-slate-800 rounded-lg p-3.5">
          <div>
            <div className="text-[11px] text-slate-400">Active Min Deposit</div>
            <div className="text-base font-mono font-bold tabular-nums text-blue-400 mt-0.5">
              ৳{activeMinDeposit.toLocaleString('en-BD')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Active Max Deposit</div>
            <div className="text-base font-mono font-bold tabular-nums text-slate-200 mt-0.5">
              ৳{activeMaxDeposit.toLocaleString('en-BD')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Active Min Withdrawal</div>
            <div className="text-base font-mono font-bold tabular-nums text-emerald-400 mt-0.5">
              ৳{activeMinWithdrawal.toLocaleString('en-BD')}
            </div>
          </div>
        </div>

        {/* Independent Deposit Limits */}
        <div className="border border-slate-800/80 rounded-lg p-4 space-y-3 bg-[#0D1320]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Deposit Limits (BDT)
            </h3>
            <span className="text-[11px] text-slate-500">Default Min: ৳200</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="admin-min-deposit" className="block text-xs text-slate-300 mb-1">
                Minimum Deposit Amount (BDT)
              </label>
              <input
                id="admin-min-deposit"
                type="number"
                min={10}
                value={minDepositInput}
                onChange={(e) => {
                  setForm({ ...form, min_deposit: e.target.value });
                  setMsg(null);
                  setErr(null);
                }}
                className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
              />
            </div>
            <div>
              <label htmlFor="admin-max-deposit" className="block text-xs text-slate-300 mb-1">
                Maximum Deposit Amount (BDT)
              </label>
              <input
                id="admin-max-deposit"
                type="number"
                min={20}
                value={maxDepositInput}
                onChange={(e) => {
                  setForm({ ...form, max_deposit: e.target.value });
                  setMsg(null);
                  setErr(null);
                }}
                className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => validateAndSave(['min_deposit', 'max_deposit'])}
            className="px-4 py-2 min-h-[38px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors"
          >
            Save Deposit Limits
          </button>
        </div>

        {/* Independent Withdrawal Limit */}
        <div className="border border-slate-800/80 rounded-lg p-4 space-y-3 bg-[#0D1320]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Withdrawal Limit (BDT)
            </h3>
            <span className="text-[11px] text-slate-500">Default Min: ৳300</span>
          </div>
          <div className="max-w-xs">
            <label htmlFor="admin-min-withdrawal" className="block text-xs text-slate-300 mb-1">
              Minimum Withdrawal Amount (BDT)
            </label>
            <input
              id="admin-min-withdrawal"
              type="number"
              min={10}
              value={minWithdrawalInput}
              onChange={(e) => {
                setForm({ ...form, min_withdrawal: e.target.value });
                setMsg(null);
                setErr(null);
              }}
              className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => validateAndSave(['min_withdrawal'])}
            className="px-4 py-2 min-h-[38px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors"
          >
            Save Withdrawal Limit
          </button>
        </div>

        {err && <p className="text-xs text-rose-400">{err}</p>}
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}

        <div className="pt-1">
          <button
            type="button"
            onClick={() => validateAndSave(['min_deposit', 'max_deposit', 'min_withdrawal'])}
            className="px-5 py-2.5 min-h-[42px] rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
          >
            Save All Deposit &amp; Withdrawal Limits
          </button>
        </div>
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

export const AdminAuditLogsView: React.FC<{
  logs: Array<Record<string, unknown>>;
  accountStatusLogs?: AccountStatusAuditLog[];
}> = ({ logs, accountStatusLogs = [] }) => {
  const [viewMode, setViewMode] = useState<'ALL' | 'ACCOUNT_SECURITY'>('ALL');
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
      !action.includes('USER_ACCOUNT') &&
      !action.includes('USER_PERMISSIONS') &&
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

  const filteredStatusLogs = accountStatusLogs.filter((entry) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.target_username.toLowerCase().includes(q) ||
      entry.target_account_uid.toLowerCase().includes(q) ||
      entry.admin_username.toLowerCase().includes(q) ||
      entry.action_type.toLowerCase().includes(q) ||
      entry.reason.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">Admin & Account Security Audit Logs</h2>
          <p className="text-xs text-slate-400">
            Immutable, append-only record protected by database triggers against edits or deletions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('ALL')}
              className={`px-2.5 py-1 rounded text-xs ${
                viewMode === 'ALL' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              General Admin Logs
            </button>
            <button
              type="button"
              onClick={() => setViewMode('ACCOUNT_SECURITY')}
              className={`px-2.5 py-1 rounded text-xs ${
                viewMode === 'ACCOUNT_SECURITY'
                  ? 'bg-blue-600/30 text-blue-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Account Status Trail ({accountStatusLogs.length})
            </button>
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search user, admin, action, reason..."
            className="w-full sm:w-72 bg-[#111827] border border-slate-700/80 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
          />
        </div>
      </div>

      {viewMode === 'ALL' ? (
        <>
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
        </>
      ) : (
        <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">Target User</th>
                  <th className="py-2.5 px-3 font-medium">Action</th>
                  <th className="py-2.5 px-3 font-medium">Status Transition</th>
                  <th className="py-2.5 px-3 font-medium">Super Admin</th>
                  <th className="py-2.5 px-3 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredStatusLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-3 text-center text-slate-500">
                      No account status audit entries recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredStatusLogs.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                        {entry.created_at}
                      </td>
                      <td className="py-2 px-3 text-slate-100">
                        {entry.target_username}{' '}
                        <span className="font-mono text-slate-500">({entry.target_account_uid})</span>
                      </td>
                      <td className="py-2 px-3 font-mono text-blue-300">{entry.action_type}</td>
                      <td className="py-2 px-3 font-mono text-slate-200">
                        {entry.previous_status} → {entry.new_status}
                      </td>
                      <td className="py-2 px-3 text-slate-200">
                        {entry.admin_username} (#{entry.admin_id})
                      </td>
                      <td className="py-2 px-3 text-slate-300">{entry.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
