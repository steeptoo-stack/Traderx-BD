import React, { useEffect, useState } from 'react';
import { ArrowDownLeft, Lock, ShieldCheck } from 'lucide-react';
import { api, formatBDT } from '../api';
import type {
  PaymentMethod,
  PlatformCompliance,
  PlatformLimits,
  UserSessionData,
  WithdrawalRequest,
} from '../types';

interface WithdrawalPageProps {
  userSession: UserSessionData | null;
  paymentMethods: PaymentMethod[];
  limits: PlatformLimits;
  compliance: PlatformCompliance;
  onRequireAuth: () => void;
  onRefreshUser: () => void;
  onNavigateProfile: () => void;
}

export const WithdrawalPage: React.FC<WithdrawalPageProps> = ({
  userSession,
  paymentMethods,
  limits,
  compliance: _compliance,
  onRequireAuth,
  onRefreshUser,
  onNavigateProfile,
}) => {
  const minWithdrawalLimit = limits.minWithdrawal > 0 ? limits.minWithdrawal : 300;
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [methodId, setMethodId] = useState<number>(paymentMethods[0]?.id || 0);
  const [destinationAccount, setDestinationAccount] = useState('');
  const [amountInput, setAmountInput] = useState(String(minWithdrawalLimit));
  const [amountTouched, setAmountTouched] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!amountTouched) {
      setAmountInput(String(minWithdrawalLimit));
    }
  }, [minWithdrawalLimit, amountTouched]);

  useEffect(() => {
    if (!methodId && paymentMethods.length > 0) {
      setMethodId(paymentMethods[0].id);
    }
  }, [paymentMethods, methodId]);

  const loadWithdrawals = async () => {
    if (!userSession) return;
    try {
      const res = await api.user.getWithdrawals();
      setWithdrawals(res.withdrawals);
    } catch {
      // handled cleanly
    }
  };

  useEffect(() => {
    loadWithdrawals();
  }, [userSession?.user.id]);

  if (!userSession) {
    return (
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-6 sm:p-8 text-center space-y-4">
        <h1 className="text-xl font-display font-bold text-slate-100">Withdraw Funds</h1>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Sign in to withdraw from your Real Wallet. Demo funds are virtual and cannot be withdrawn.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
        >
          Sign In
        </button>
      </div>
    );
  }

  const totalBalance = Number(userSession.realWallet.balance || 0);
  const reservedBalance = Number(userSession.realWallet.locked_balance || 0);
  const availableBalance = Math.max(0, Number((totalBalance - reservedBalance).toFixed(2)));

  const walletUnlocked = userSession.realWallet.is_unlocked === 1;
  const withdrawAllowed = userSession.user.permissions?.canWithdraw !== false;
  const canSubmitWithdrawal = walletUnlocked && withdrawAllowed;

  const selectedMethod = paymentMethods.find((m) => m.id === methodId);

  const parsedInputAmount = Number(amountInput);
  const isBelowMinWithdrawal =
    amountInput !== '' &&
    (!Number.isFinite(parsedInputAmount) ||
      parsedInputAmount <= 0 ||
      parsedInputAmount < minWithdrawalLimit);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    const parsedAmount = Number(amountInput);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount < minWithdrawalLimit) {
      setErrorMsg(`Minimum withdrawal amount is ${formatBDT(minWithdrawalLimit)}.`);
      return;
    }
    if (parsedAmount > availableBalance) {
      setErrorMsg(
        `Requested amount exceeds Available Withdrawal Balance (${formatBDT(availableBalance, true)}).`
      );
      return;
    }
    if (destinationAccount.trim().length < 5) {
      setErrorMsg('Enter a valid receiving account number or recipient details.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.user.submitWithdrawal({
        walletType: 'REAL',
        paymentMethodId: methodId,
        destinationAccount: destinationAccount.trim(),
        amount: parsedAmount,
        note: noteInput.trim() || undefined,
      });
      setStatusMsg(res.message);
      setDestinationAccount('');
      setNoteInput('');
      await loadWithdrawals();
      onRefreshUser();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit withdrawal request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div>
        <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-100">
          Withdraw Real Wallet Funds
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Requested amounts move to Reserved Balance until an administrator completes manual payout. Demo Wallet funds cannot be withdrawn.
        </p>
      </div>

      {/* Real Wallet Balance Summary (strictly separated from Demo) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Available Withdrawal</div>
          <div className="text-xl font-mono font-bold tabular-nums text-emerald-400 mt-1">
            {formatBDT(availableBalance, true)}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Total Real Balance</div>
          <div className="text-xl font-mono font-bold tabular-nums text-slate-100 mt-1">
            {formatBDT(totalBalance, true)}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Reserved (Pending)</div>
          <div className="text-xl font-mono font-bold tabular-nums text-amber-400 mt-1">
            {formatBDT(reservedBalance, true)}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4 flex items-center justify-between gap-2">
          <div>
            <div className="text-xs text-slate-400">Wallet Status</div>
            <div
              className={`text-sm font-semibold mt-1 flex items-center gap-1.5 ${
                canSubmitWithdrawal ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {canSubmitWithdrawal ? (
                <>
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Unlocked</span>
                </>
              ) : (
                <>
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>{!walletUnlocked ? 'Locked' : 'Disabled'}</span>
                </>
              )}
            </div>
          </div>
          {!canSubmitWithdrawal && (
            <button
              type="button"
              onClick={onNavigateProfile}
              className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 whitespace-nowrap"
            >
              View Wallet
            </button>
          )}
        </div>
      </div>

      {/* Withdrawal Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <ArrowDownLeft className="w-4 h-4 text-blue-400" />
            <h2 className="text-sm font-display font-semibold text-slate-100">
              New Withdrawal Request
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-400">
            Min {formatBDT(minWithdrawalLimit)}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {paymentMethods.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setMethodId(m.id);
                setErrorMsg(null);
              }}
              className={`p-3 rounded-xl border text-left transition-colors min-h-[56px] ${
                methodId === m.id
                  ? 'bg-[#131C2E] border-blue-500 text-slate-100'
                  : 'bg-[#0A0E17] border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="text-sm font-display font-semibold text-slate-100">{m.name}</div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">{m.account_label}</div>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="withdraw-account" className="block text-xs font-medium text-slate-300 mb-1.5">
              Recipient {selectedMethod?.name || ''} Account Details
            </label>
            <input
              id="withdraw-account"
              type="text"
              value={destinationAccount}
              onChange={(e) => setDestinationAccount(e.target.value)}
              placeholder={
                selectedMethod?.code === 'BANK'
                  ? 'Bank Name, Account Name & Account Number'
                  : selectedMethod?.code === 'BINANCE'
                  ? 'Enter your Binance Pay UID / Wallet'
                  : 'Enter your 11-digit mobile wallet number'
              }
              required
              className="w-full min-h-[44px] bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-100 outline-none"
            />
          </div>

          <div>
            <label htmlFor="withdraw-amount" className="block text-xs font-medium text-slate-300 mb-1.5">
              Withdrawal Amount (BDT)
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-400">
                ৳
              </span>
              <input
                id="withdraw-amount"
                type="number"
                min={minWithdrawalLimit}
                step="50"
                value={amountInput}
                onChange={(e) => {
                  setAmountTouched(true);
                  setAmountInput(e.target.value);
                  setErrorMsg(null);
                }}
                required
                className="w-full min-h-[44px] bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-xl pl-8 pr-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-100 outline-none"
              />
            </div>
            {isBelowMinWithdrawal && (
              <p className="mt-1.5 text-xs text-rose-400">
                Minimum withdrawal amount is {formatBDT(minWithdrawalLimit)}.
              </p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="withdraw-note" className="block text-xs font-medium text-slate-300 mb-1.5">
            Note (optional)
          </label>
          <input
            id="withdraw-note"
            type="text"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            maxLength={240}
            placeholder="Optional payout note or branch details for the administrator"
            className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-xl px-3.5 py-2 text-xs text-slate-100 outline-none"
          />
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !canSubmitWithdrawal}
          className="w-full sm:w-auto px-6 py-3 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-display font-semibold text-sm transition-colors"
        >
          {submitting
            ? 'Submitting Withdrawal...'
            : canSubmitWithdrawal
            ? 'Submit Withdrawal Request'
            : !walletUnlocked
            ? 'Real Wallet Locked by Admin'
            : 'Withdrawals Disabled by Admin'}
        </button>
      </form>

      {/* Withdrawal History */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-slate-100">Withdrawal History</h3>
          <span className="text-xs font-mono text-slate-400">{withdrawals.length} requests</span>
        </div>

        {withdrawals.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No withdrawal requests submitted yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">ID</th>
                  <th className="py-2.5 px-4 font-medium">Method</th>
                  <th className="py-2.5 px-4 font-medium">Recipient Details</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Ref / Admin Note</th>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {withdrawals.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-800/20">
                    <td className="py-2.5 px-4 font-mono text-slate-400">#{w.id}</td>
                    <td className="py-2.5 px-4 text-slate-200">{w.payment_method_name}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-mono text-slate-300">{w.destination_account}</div>
                      {w.user_note && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{w.user_note}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(w.amount, true)}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-semibold ${
                        w.status === 'PAID'
                          ? 'text-emerald-400'
                          : w.status === 'APPROVED'
                          ? 'text-blue-400'
                          : w.status === 'REJECTED'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {w.status}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300 font-mono">
                      {w.payment_reference || w.rejection_reason || w.admin_notes || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {w.created_at}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
