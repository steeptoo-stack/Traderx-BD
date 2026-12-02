import React, { useEffect, useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { api, formatBDT } from '../api';
import type {
  PaymentMethod,
  PlatformCompliance,
  PlatformLimits,
  UserSessionData,
  WithdrawalRequest,
} from '../types';

interface WalletPageProps {
  userSession: UserSessionData | null;
  paymentMethods: PaymentMethod[];
  limits: PlatformLimits;
  compliance: PlatformCompliance;
  onRequireAuth: () => void;
  onRefreshUser: () => void;
  onNavigateDeposit: () => void;
}

export const WalletPage: React.FC<WalletPageProps> = ({
  userSession,
  paymentMethods,
  limits,
  compliance: _compliance,
  onRequireAuth,
  onRefreshUser,
  onNavigateDeposit,
}) => {
  const minWithdrawalLimit = limits.minWithdrawal > 0 ? limits.minWithdrawal : 300;
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [wMethodId, setWMethodId] = useState<number>(paymentMethods[0]?.id || 0);
  const [wAccount, setWAccount] = useState('');
  const [wAmount, setWAmount] = useState(String(minWithdrawalLimit));
  const [wAmountTouched, setWAmountTouched] = useState(false);
  const [wStatus, setWStatus] = useState<string | null>(null);
  const [wError, setWError] = useState<string | null>(null);

  useEffect(() => {
    if (!wAmountTouched) {
      setWAmount(String(minWithdrawalLimit));
    }
  }, [minWithdrawalLimit, wAmountTouched]);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [nidNumber, setNidNumber] = useState('');
  const [address, setAddress] = useState('');
  const [kycMsg, setKycMsg] = useState<string | null>(null);

  useEffect(() => {
    if (userSession?.profile) {
      setFullName(userSession.profile.full_name || '');
      setPhone(userSession.profile.phone || '');
      setNidNumber(userSession.profile.nid_number || '');
      setAddress(userSession.profile.address || '');
    }
  }, [userSession?.user.id]);

  useEffect(() => {
    if (!wMethodId && paymentMethods.length > 0) setWMethodId(paymentMethods[0].id);
  }, [paymentMethods, wMethodId]);

  const loadWithdrawals = async () => {
    if (!userSession) return;
    try {
      const res = await api.user.getWithdrawals();
      setWithdrawals(res.withdrawals);
    } catch {
      // handled silently
    }
  };

  useEffect(() => {
    loadWithdrawals();
  }, [userSession?.user.id]);

  if (!userSession) {
    return (
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-8 text-center space-y-3">
        <h2 className="text-lg font-display font-semibold text-slate-100">
          Sign In to View Demo &amp; Real Wallets
        </h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Separate ledgers track your virtual Demo Wallet and admin-controlled Real Wallet.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
        >
          Sign In
        </button>
      </div>
    );
  }

  const totalReal = Number(userSession.realWallet.balance || 0);
  const reservedReal = Number(userSession.realWallet.locked_balance || 0);
  const availableReal = Math.max(0, Number((totalReal - reservedReal).toFixed(2)));
  const isRealUnlocked = userSession.realWallet.is_unlocked === 1;
  const canWithdraw = isRealUnlocked && userSession.user.permissions?.canWithdraw !== false;

  const handleRealWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    setWError(null);
    setWStatus(null);
    const parsedAmount = Number(wAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount < minWithdrawalLimit) {
      setWError(`Minimum withdrawal amount is ${formatBDT(minWithdrawalLimit)}.`);
      return;
    }
    if (parsedAmount > availableReal) {
      setWError(
        `Requested amount exceeds Available Withdrawal Balance (${formatBDT(availableReal, true)}).`
      );
      return;
    }
    try {
      const res = await api.user.submitWithdrawal({
        walletType: 'REAL',
        paymentMethodId: wMethodId,
        destinationAccount: wAccount,
        amount: parsedAmount,
      });
      setWStatus(res.message);
      setWAccount('');
      await loadWithdrawals();
      onRefreshUser();
    } catch (err: unknown) {
      setWError(err instanceof Error ? err.message : 'Unable to submit withdrawal request.');
    }
  };

  const handleSaveKyc = async (e: React.FormEvent) => {
    e.preventDefault();
    setKycMsg(null);
    try {
      await api.user.updateProfile({
        fullName,
        phone,
        nidNumber,
        address,
        submitKyc: true,
      });
      setKycMsg('Profile & KYC verification details submitted for compliance review.');
      onRefreshUser();
    } catch (err: unknown) {
      setKycMsg(err instanceof Error ? err.message : 'Failed to update profile.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-100">Wallets &amp; Ledger</h1>
          <p className="text-sm text-slate-400 mt-1">
            Demo virtual funds and Real Wallet balances are strictly isolated in separate database ledgers.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateDeposit}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
        >
          Deposit Request
        </button>
      </div>

      {/* Dual Wallet Separation Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* DEMO WALLET (No Withdrawal Button) */}
        <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between border-b border-slate-800/80 pb-3">
            <div>
              <div className="text-xs text-blue-400 font-medium">Virtual Trading Funds</div>
              <h2 className="text-lg font-display font-semibold text-slate-100 mt-0.5">
                Demo Wallet
              </h2>
            </div>
            <span className="text-xs text-emerald-400 font-medium">Trading Active</span>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <div className="text-xs text-slate-400">Demo Balance</div>
              <div className="text-xl font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                {formatBDT(userSession.demoAccount.balance, true)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Starting Demo</div>
              <div className="text-sm font-mono tabular-nums text-slate-200 mt-1">
                {formatBDT(userSession.demoAccount.total_deposited, true)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Demo Net P&amp;L</div>
              <div
                className={`text-sm font-mono tabular-nums mt-1 ${
                  userSession.demoAccount.total_pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {userSession.demoAccount.total_pnl >= 0 ? '+' : ''}
                {formatBDT(userSession.demoAccount.total_pnl, true)}
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Virtual balance for practice trading only. Demo balance cannot be withdrawn, transferred to Real Wallet, or affect Real balances.
          </p>
        </div>

        {/* REAL WALLET */}
        <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between border-b border-slate-800/80 pb-3">
            <div>
              <div className="text-xs text-emerald-400 font-medium">Admin-Controlled Real Ledger</div>
              <h2 className="text-lg font-display font-semibold text-slate-100 mt-0.5">
                Real Wallet
              </h2>
            </div>
            <span className="flex items-center gap-1 text-xs font-medium">
              {isRealUnlocked ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Unlocked</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-amber-400">Locked</span>
                </>
              )}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <div className="text-xs text-slate-400">Available Withdrawal</div>
              <div className="text-xl font-mono font-bold tabular-nums text-emerald-400 mt-0.5">
                {formatBDT(availableReal, true)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Total Real Balance</div>
              <div className="text-sm font-mono tabular-nums text-slate-100 mt-1">
                {formatBDT(totalReal, true)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Reserved</div>
              <div className="text-sm font-mono tabular-nums text-amber-300 mt-1">
                {formatBDT(reservedReal, true)}
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Real Wallet supports verified deposits, Admin Credits, and manual withdrawals. Pending withdrawals move to Reserved Balance until paid.
          </p>
        </div>
      </div>

      {/* KYC Profile + Real Wallet Withdrawal Request */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            Account Verification &amp; KYC Profile
          </h3>
          <form onSubmit={handleSaveKyc} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Full Legal Name</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Mobile Number</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">National ID (NID)</label>
                <input
                  type="text"
                  value={nidNumber}
                  onChange={(e) => setNidNumber(e.target.value)}
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
            </div>
            {kycMsg && <p className="text-xs text-emerald-400">{kycMsg}</p>}
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 transition-colors"
            >
              Submit KYC Details
            </button>
          </form>
        </div>

        <div className="lg:col-span-6 bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            Real Wallet Withdrawal Request (Min {formatBDT(minWithdrawalLimit)})
          </h3>
          <form onSubmit={handleRealWithdraw} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Method</label>
                <select
                  value={wMethodId}
                  onChange={(e) => setWMethodId(Number(e.target.value))}
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-2.5 py-2 text-xs text-slate-100 outline-none"
                >
                  {paymentMethods.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Recipient Account</label>
                <input
                  type="text"
                  value={wAccount}
                  onChange={(e) => setWAccount(e.target.value)}
                  placeholder="Account / UID"
                  required
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Amount (৳)</label>
                <input
                  type="number"
                  min={minWithdrawalLimit}
                  value={wAmount}
                  onChange={(e) => {
                    setWAmountTouched(true);
                    setWAmount(e.target.value);
                    setWError(null);
                  }}
                  required
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-slate-100 outline-none"
                />
              </div>
            </div>
            {wError && <p className="text-xs text-rose-400">{wError}</p>}
            {wStatus && <p className="text-xs text-emerald-400">{wStatus}</p>}
            <button
              type="submit"
              disabled={!canWithdraw}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-xs font-medium text-white transition-colors"
            >
              {canWithdraw ? 'Submit Real Withdrawal Request' : 'Real Wallet Locked / Disabled'}
            </button>
          </form>

          {withdrawals.length > 0 && (
            <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
              {withdrawals.slice(0, 4).map((w) => (
                <div key={w.id} className="flex items-center justify-between text-xs text-slate-300">
                  <span>
                    {w.payment_method_name} · <span className="font-mono">{w.destination_account}</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatBDT(w.amount)} ·{' '}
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
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Real Wallet Transparent Ledger */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            Real Wallet Ledger &amp; Admin Credits
          </h3>
          <span className="text-xs text-slate-500 font-mono">
            {(userSession.realWalletLedger?.length || userSession.balanceAdjustments.length)} entries
          </span>
        </div>
        <div className="overflow-x-auto">
          {userSession.realWalletLedger && userSession.realWalletLedger.length > 0 ? (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Type</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium text-right">Available After</th>
                  <th className="py-2.5 px-4 font-medium text-right">Total After</th>
                  <th className="py-2.5 px-4 font-medium">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {userSession.realWalletLedger.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-400">{entry.created_at}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-200">{entry.entry_type}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(entry.amount, true)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-400">
                      {formatBDT(entry.available_after, true)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                      {formatBDT(entry.total_after, true)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{entry.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : userSession.balanceAdjustments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No Real Wallet ledger entries recorded yet.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Wallet</th>
                  <th className="py-2.5 px-4 font-medium text-right">Previous</th>
                  <th className="py-2.5 px-4 font-medium text-right">Adjustment</th>
                  <th className="py-2.5 px-4 font-medium text-right">New Balance</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {userSession.balanceAdjustments.map((adj) => (
                  <tr key={adj.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-400">{adj.created_at}</td>
                    <td className="py-2.5 px-4 text-slate-300">{adj.wallet_type}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                      {formatBDT(adj.previous_balance, true)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                        adj.adjustment_amount >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {adj.adjustment_amount >= 0 ? '+' : ''}
                      {formatBDT(adj.adjustment_amount, true)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(adj.new_balance, true)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{adj.reason}</td>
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
