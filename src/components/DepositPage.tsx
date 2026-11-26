import React, { useEffect, useState } from 'react';
import { Check, Copy, Lock, ShieldAlert, Upload } from 'lucide-react';
import { api, formatBDT } from '../api';
import type {
  DepositRequest,
  PaymentMethod,
  PlatformCompliance,
  PlatformLimits,
  UserSessionData,
} from '../types';

interface DepositPageProps {
  paymentMethods: PaymentMethod[];
  limits: PlatformLimits;
  compliance: PlatformCompliance;
  userSession: UserSessionData | null;
  onRequireAuth: () => void;
  onRefreshUser: () => void;
}

export const DepositPage: React.FC<DepositPageProps> = ({
  paymentMethods,
  limits,
  compliance,
  userSession,
  onRequireAuth,
  onRefreshUser,
}) => {
  const [walletType, setWalletType] = useState<'DEMO' | 'REAL'>('DEMO');
  const [selectedMethodId, setSelectedMethodId] = useState<number>(paymentMethods[0]?.id || 0);
  const [amountInput, setAmountInput] = useState<string>('1000');
  const [transactionId, setTransactionId] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [screenshotName, setScreenshotName] = useState<string>('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);

  useEffect(() => {
    if (!selectedMethodId && paymentMethods.length > 0) {
      setSelectedMethodId(paymentMethods[0].id);
    }
  }, [paymentMethods, selectedMethodId]);

  const loadDeposits = async () => {
    if (!userSession) return;
    try {
      const res = await api.user.getDeposits();
      setDeposits(res.deposits);
    } catch {
      // handled silently
    }
  };

  useEffect(() => {
    loadDeposits();
  }, [userSession?.user.id]);

  const selectedMethod = paymentMethods.find((m) => m.id === selectedMethodId) || paymentMethods[0];
  const parsedAmount = Number(amountInput);
  const amountValid =
    Number.isFinite(parsedAmount) &&
    parsedAmount >= limits.minDeposit &&
    parsedAmount <= limits.maxDeposit;

  const handleCopy = async (method: PaymentMethod) => {
    try {
      await navigator.clipboard.writeText(method.account_value);
      setCopiedId(method.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // clipboard blocked
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    if (!file) {
      setScreenshotDataUrl(null);
      setScreenshotName('');
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErrorMsg('Please upload a PNG, JPEG, or WebP payment screenshot.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('Screenshot file size must be under 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScreenshotDataUrl(reader.result);
        setScreenshotName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!userSession) {
      onRequireAuth();
      return;
    }
    if (!selectedMethod) {
      setErrorMsg('Please select a payment method.');
      return;
    }
    if (walletType === 'REAL' && !compliance.realMoneyEnabled) {
      setErrorMsg(
        'Real-money deposits are disabled until all legal, regulatory, KYC/AML, and verified commercial payment channel checks are complete.'
      );
      return;
    }
    if (
      walletType === 'REAL' &&
      (selectedMethod.verification_status !== 'VERIFIED' || selectedMethod.is_active !== 1)
    ) {
      setErrorMsg(
        `${selectedMethod.name} is awaiting admin ownership and payment-channel verification before receiving live deposits.`
      );
      return;
    }
    if (!amountValid) {
      setErrorMsg(
        `Deposit amount must be between ${formatBDT(limits.minDeposit)} and ${formatBDT(
          limits.maxDeposit
        )}.`
      );
      return;
    }
    if (transactionId.trim().length < 4) {
      setErrorMsg('Please enter a valid Transaction ID (minimum 4 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.user.submitDeposit({
        walletType,
        paymentMethodId: selectedMethod.id,
        amount: parsedAmount,
        transactionId: transactionId.trim(),
        screenshotDataUrl,
      });
      setSuccessMsg(res.message);
      setTransactionId('');
      setScreenshotDataUrl(null);
      setScreenshotName('');
      await loadDeposits();
      onRefreshUser();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit deposit request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-100">Deposit Funds (BDT)</h1>
          <p className="text-sm text-slate-400 mt-1">
            Deposit limits: Minimum {formatBDT(limits.minDeposit)} · Maximum{' '}
            {formatBDT(limits.maxDeposit)}. All requests require administrator verification before balance credit.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#111827] border border-slate-800/80 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setWalletType('DEMO');
              setErrorMsg(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
              walletType === 'DEMO'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Demo Deposit Simulation
          </button>
          <button
            type="button"
            onClick={() => {
              setWalletType('REAL');
              setErrorMsg(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 transition-colors ${
              walletType === 'REAL'
                ? 'bg-slate-800 text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Lock className="w-3 h-3" />
            <span>Real Wallet Deposit</span>
          </button>
        </div>
      </div>

      {walletType === 'REAL' && !compliance.realMoneyEnabled && (
        <div className="p-4 rounded-lg bg-amber-950/30 border border-amber-700/50 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-200/90 space-y-1">
            <p className="font-semibold text-amber-200">
              Real-Money Deposits Disabled Until Authorized
            </p>
            <p>
              Real-money payment processing remains disabled by default until legal approvals, verified business payment accounts, gateway integration, and KYC/AML compliance are completed. Use Demo Deposit Simulation to test the full approval workflow safely.
            </p>
          </div>
        </div>
      )}

      {/* 4 Payment Methods Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {paymentMethods.map((method) => {
          const isSelected = selectedMethod?.id === method.id;
          const isVerified = method.verification_status === 'VERIFIED' && method.is_active === 1;
          return (
            <button
              key={method.id}
              type="button"
              onClick={() => {
                setSelectedMethodId(method.id);
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`text-left p-4 rounded-lg border transition-colors ${
                isSelected
                  ? 'bg-[#131C2E] border-blue-500/80'
                  : 'bg-[#111827] border-slate-800/80 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display font-semibold text-base text-slate-100">
                  {method.name}
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    isVerified ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {isVerified ? 'Verified Active' : 'Pending Verification'}
                </span>
              </div>
              <div className="mt-2 text-xs text-slate-400">{method.account_label}</div>
              <div className="mt-0.5 font-mono text-sm tabular-nums text-slate-200">
                {method.account_value}
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                {method.qr_image_data_url ? 'QR available' : 'No QR uploaded'} ·{' '}
                {formatBDT(limits.minDeposit)}–{formatBDT(limits.maxDeposit)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Payment Details & Submission Form */}
      {selectedMethod && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Method Details + QR */}
          <div className="lg:col-span-5 bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800/80 pb-3">
              <div>
                <div className="text-xs text-slate-400">Selected Payment Method</div>
                <h2 className="text-lg font-display font-semibold text-slate-100 mt-0.5">
                  {selectedMethod.name}
                </h2>
              </div>
              <span
                className={`text-xs font-medium ${
                  selectedMethod.verification_status === 'VERIFIED' && selectedMethod.is_active === 1
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }`}
              >
                {selectedMethod.verification_status === 'VERIFIED' && selectedMethod.is_active === 1
                  ? 'Verified Channel'
                  : 'Initial Config (Unverified)'}
              </span>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0A0E17] border border-slate-800 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs text-slate-400">{selectedMethod.account_label}</div>
                <div className="font-mono text-base font-semibold tabular-nums text-slate-100 mt-0.5">
                  {selectedMethod.account_value}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(selectedMethod)}
                className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 transition-colors shrink-0"
              >
                {copiedId === selectedMethod.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            {selectedMethod.qr_image_data_url ? (
              <div className="p-4 rounded-lg bg-[#0A0E17] border border-slate-800 flex flex-col items-center">
                <img
                  src={selectedMethod.qr_image_data_url}
                  alt={`${selectedMethod.name} payment QR code`}
                  referrerPolicy="no-referrer"
                  className="w-44 h-44 object-contain rounded bg-white p-2"
                />
                <span className="text-xs text-slate-400 mt-2">
                  Scan {selectedMethod.name} QR Code
                </span>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-[#0A0E17] border border-slate-800/80 text-xs text-slate-500 text-center">
                No QR code uploaded for {selectedMethod.name} yet. Administrators can upload one in QR Code Management.
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-300">Payment Instructions</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                {selectedMethod.instructions}
              </p>
              {selectedMethod.verification_status !== 'VERIFIED' && (
                <p className="text-xs text-amber-300/90 pt-1">
                  Compliance note: This account is an initial configuration value. Administrators must verify ownership and authorized commercial channel status before activating live customer deposits.
                </p>
              )}
            </div>
          </div>

          {/* Deposit Request Form */}
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-7 bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4"
          >
            <div className="border-b border-slate-800/80 pb-3">
              <h2 className="text-lg font-display font-semibold text-slate-100">
                Submit {walletType === 'DEMO' ? 'Demo' : 'Real'} Deposit Request
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Target review time: within 1 hour (processing target, not an automatic credit guarantee).
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="deposit-amount" className="text-xs font-medium text-slate-300">
                  Deposit Amount (BDT)
                </label>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {formatBDT(limits.minDeposit)} – {formatBDT(limits.maxDeposit)}
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-400">
                  ৳
                </span>
                <input
                  id="deposit-amount"
                  type="number"
                  min={limits.minDeposit}
                  max={limits.maxDeposit}
                  step="50"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setErrorMsg(null);
                  }}
                  required
                  className="w-full bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-lg pl-8 pr-3 py-2.5 text-sm font-mono tabular-nums text-slate-100 outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-2 mt-2">
                {[500, 1000, 2500, 5000, 10000, 25000, 50000]
                  .filter((v) => v >= limits.minDeposit && v <= limits.maxDeposit)
                  .map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmountInput(String(preset))}
                      className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded border transition-colors ${
                        Number(amountInput) === preset
                          ? 'bg-slate-800 border-slate-600 text-slate-100'
                          : 'bg-[#0A0E17] border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {formatBDT(preset)}
                    </button>
                  ))}
              </div>
              {!amountValid && amountInput !== '' && (
                <p className="mt-1.5 text-xs text-rose-400">
                  Invalid amount. Deposit must be between {formatBDT(limits.minDeposit)} and{' '}
                  {formatBDT(limits.maxDeposit)}.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="tx-id" className="block text-xs font-medium text-slate-300 mb-1.5">
                Transaction ID (TrxID / Binance Order ID)
              </label>
              <input
                id="tx-id"
                type="text"
                value={transactionId}
                onChange={(e) => setTransactionId(e.target.value)}
                placeholder="e.g. TXN8K29104BD"
                required
                className="w-full bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-lg px-3 py-2.5 text-sm font-mono text-slate-100 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Payment Screenshot (Optional, PNG/JPG/WebP up to 2 MB)
              </label>
              <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#0A0E17] border border-dashed border-slate-700 hover:border-slate-500 cursor-pointer transition-colors">
                <span className="text-xs text-slate-400 truncate">
                  {screenshotName ? `Selected: ${screenshotName}` : 'Upload payment confirmation screenshot'}
                </span>
                <span className="flex items-center gap-1.5 text-xs text-blue-400 shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Choose Image</span>
                </span>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} className="hidden" />
              </label>
              {screenshotDataUrl && (
                <div className="mt-2 flex items-center gap-3">
                  <img
                    src={screenshotDataUrl}
                    alt="Uploaded payment proof preview"
                    className="w-16 h-16 object-cover rounded border border-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScreenshotDataUrl(null);
                      setScreenshotName('');
                    }}
                    className="text-xs text-rose-400 hover:text-rose-300"
                  >
                    Remove attachment
                  </button>
                </div>
              )}
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            {successMsg && (
              <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-700/60 text-xs text-emerald-200 leading-relaxed">
                {successMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-display font-semibold text-sm transition-colors"
            >
              {submitting ? 'Submitting Request...' : 'Submit Deposit Request'}
            </button>
          </form>
        </div>
      )}

      {/* User Deposit History */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-slate-100">Deposit History</h3>
          <span className="text-xs text-slate-500 font-mono">{deposits.length} records</span>
        </div>
        <div className="overflow-x-auto">
          {!userSession ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Sign in or open Demo Sandbox to view your deposit requests.
            </div>
          ) : deposits.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No deposit requests submitted yet.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Wallet</th>
                  <th className="py-2.5 px-4 font-medium">Payment Method</th>
                  <th className="py-2.5 px-4 font-medium">Transaction ID</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Reviewer Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {deposits.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono text-slate-400">{d.created_at}</td>
                    <td className="py-2.5 px-4 text-slate-300">{d.wallet_type}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-200">{d.payment_method_name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">{d.transaction_id}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(d.amount, true)}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-medium ${
                        d.status === 'APPROVED'
                          ? 'text-emerald-400'
                          : d.status === 'REJECTED'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {d.status}
                    </td>
                    <td className="py-2.5 px-4 text-slate-400">
                      {d.rejection_reason || d.info_request_note || '—'}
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
