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
  compliance,
  onRequireAuth,
  onRefreshUser,
  onNavigateDeposit,
}) => {
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [wMethodId, setWMethodId] = useState<number>(paymentMethods[0]?.id || 0);
  const [wAccount, setWAccount] = useState('');
  const [wAmount, setWAmount] = useState('500');
  const [wStatus, setWStatus] = useState<string | null>(null);
  const [wError, setWError] = useState<string | null>(null);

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
          Sign In to View Demo & Real Wallets
        </h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Separate ledgers track your virtual Demo Wallet and compliance-gated Real Wallet.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
        >
          Sign In / Launch Demo Sandbox
        </button>
      </div>
    );
  }

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    setWError(null);
    setWStatus(null);
    try {
      const res = await api.user.submitWithdrawal({
        walletType: 'DEMO',
        paymentMethodId: wMethodId,
        destinationAccount: wAccount,
        amount: Number(wAmount),
      });
      setWStatus(res.message);
      setWAccount('');
      loadWithdrawals();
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
          <h1 className="text-2xl font-display font-bold text-slate-100">Wallets & Ledger</h1>
          <p className="text-sm text-slate-400 mt-1">
            Demo virtual funds and Real Wallet balances are strictly isolated in separate database ledgers.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateDeposit}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
        >
          Request Deposit
        </button>
      </div>

      {/* Dual Wallet Separation Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* DEMO WALLET */}
        <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between border-b border-slate-800/80 pb-3">
            <div>
              <div className="text-xs text-blue-400 font-medium">Virtual Sandbox Funds</div>
              <h2 className="text-lg font-display font-semibold text-slate-100 mt-0.5">
                Demo Wallet
              </h2>
            </div>
            <span className="text-xs text-emerald-400 font-medium">Active</span>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <div className="text-xs text-slate-400">Available Virtual</div>
              <div className="text-xl font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                {formatBDT(userSession.demoAccount.balance, true)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Total Demo Funded</div>
              <div className="text-sm font-mono tabular-nums text-slate-200 mt-1">
                {formatBDT(userSession.demoAccount.total_deposited, true)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Demo Net P&L</div>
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
            Virtual balance for strategy testing, demo deposit simulation, and admin-audited virtual balance adjustments. Virtual funds carry no cash value.
          </p>
        </div>

        {/* REAL WALLET */}
        <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between border-b border-slate-800/80 pb-3">
            <div>
              <div className="text-xs text-amber-400 font-medium">Verified Commercial Ledger</div>
              <h2 className="text-lg font-display font-semibold text-slate-100 mt-0.5">
                Real Wallet
              </h2>
            </div>
            <span className="flex items-center gap-1 text-xs text-amber-400 font-medium">
              {userSession.realWallet.is_unlocked && compliance.realMoneyEnabled ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Unlocked</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Locked</span>
                </>
              )}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <div className="text-xs text-slate-400">Verified Balance</div>
              <div className="text-xl font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                {formatBDT(userSession.realWallet.balance, true)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">KYC Status</div>
              <div className="text-sm font-medium text-slate-200 mt-1">
                {userSession.user.kyc_status}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Platform Gate</div>
              <div className="text-sm font-medium text-amber-300 mt-1">
                {compliance.realMoneyEnabled ? 'Authorized' : 'Disabled'}
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Real Wallet remains locked until legal and regulatory approvals, verified business payment accounts, KYC/AML compliance, and security testing are verified.
          </p>
        </div>
      </div>

      {/* Balance Adjustment Audit Trail + Demo Withdrawal Simulation + KYC */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            Account Verification & KYC Profile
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
            Demo Withdrawal Simulation (Min {formatBDT(limits.minDeposit)})
          </h3>
          <form onSubmit={handleWithdraw} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Channel</label>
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
                <label className="block text-xs text-slate-400 mb-1">Destination Account</label>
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
                  min={limits.minDeposit}
                  value={wAmount}
                  onChange={(e) => setWAmount(e.target.value)}
                  required
                  className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-slate-100 outline-none"
                />
              </div>
            </div>
            {wError && <p className="text-xs text-rose-400">{wError}</p>}
            {wStatus && <p className="text-xs text-emerald-400">{wStatus}</p>}
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 transition-colors"
            >
              Request Demo Withdrawal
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
                        w.status === 'APPROVED'
                          ? 'text-emerald-400'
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

      {/* Balance Adjustments Ledger */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            Admin Balance Adjustment Ledger
          </h3>
          <span className="text-xs text-slate-500 font-mono">
            {userSession.balanceAdjustments.length} entries
          </span>
        </div>
        <div className="overflow-x-auto">
          {userSession.balanceAdjustments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No manual balance adjustments recorded for your account.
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
