import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ShieldAlert,
  Upload,
} from 'lucide-react';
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
  onNavigateHome: () => void;
}

type DepositStep = 'AMOUNT' | 'METHOD' | 'INSTRUCTIONS' | 'CONFIRMATION';

const PRESET_AMOUNTS = [200, 500, 1000, 2000, 5000, 10000];

export const DepositPage: React.FC<DepositPageProps> = ({
  paymentMethods,
  limits,
  compliance,
  userSession,
  onRequireAuth,
  onRefreshUser,
  onNavigateHome,
}) => {
  const minDepositLimit = limits.minDeposit > 0 ? limits.minDeposit : 200;
  const maxDepositLimit = limits.maxDeposit > minDepositLimit ? limits.maxDeposit : 50000;
  const [step, setStep] = useState<DepositStep>('AMOUNT');
  const [amountInput, setAmountInput] = useState<string>(String(minDepositLimit));
  const [amountTouched, setAmountTouched] = useState(false);
  const [selectedMethodId, setSelectedMethodId] = useState<number>(0);

  useEffect(() => {
    if (!amountTouched) {
      setAmountInput(String(minDepositLimit));
    }
  }, [minDepositLimit, amountTouched]);

  const [senderAccount, setSenderAccount] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [screenshotName, setScreenshotName] = useState('');
  const [confirmedTransfer, setConfirmedTransfer] = useState(false);

  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedSummary, setSubmittedSummary] = useState<{
    id: number;
    amount: number;
    paymentMethodName: string;
    senderAccount: string;
    transactionId: string;
    status: string;
  } | null>(null);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);

  useEffect(() => {
    if (!selectedMethodId && paymentMethods.length > 0) {
      const verified = paymentMethods.find(
        (m) => m.verification_status === 'VERIFIED' && m.is_active === 1
      );
      setSelectedMethodId((verified || paymentMethods[0]).id);
    }
  }, [paymentMethods, selectedMethodId]);

  const loadDeposits = async () => {
    if (!userSession) return;
    try {
      const res = await api.user.getDeposits();
      setDeposits(res.deposits);
    } catch {
      // handled cleanly
    }
  };

  useEffect(() => {
    loadDeposits();
  }, [userSession?.user.id]);

  const selectedMethod =
    paymentMethods.find((m) => m.id === selectedMethodId) || paymentMethods[0];
  const parsedAmount = Number(amountInput);
  const amountValid =
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    parsedAmount >= minDepositLimit &&
    parsedAmount <= maxDepositLimit;

  const getAmountValidationMessage = () => {
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return `Please enter a valid deposit amount. Minimum deposit amount is ${formatBDT(minDepositLimit)}.`;
    }
    if (parsedAmount < minDepositLimit) {
      return `Minimum deposit amount is ${formatBDT(minDepositLimit)}. Deposit amount must be between ${formatBDT(minDepositLimit)} and ${formatBDT(maxDepositLimit)}.`;
    }
    if (parsedAmount > maxDepositLimit) {
      return `Maximum deposit amount is ${formatBDT(maxDepositLimit)}. Deposit amount must be between ${formatBDT(minDepositLimit)} and ${formatBDT(maxDepositLimit)}.`;
    }
    return null;
  };

  const handleCopy = async (method: PaymentMethod) => {
    try {
      await navigator.clipboard.writeText(method.account_value);
      setCopiedId(method.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // clipboard unavailable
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

  const handleContinueFromAmount = () => {
    setErrorMsg(null);
    if (!amountValid) {
      setErrorMsg(getAmountValidationMessage());
      return;
    }
    setStep('METHOD');
  };

  const handleContinueFromMethod = () => {
    setErrorMsg(null);
    if (!selectedMethod) {
      setErrorMsg('Select a payment method to continue.');
      return;
    }
    setStep('INSTRUCTIONS');
  };

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!userSession) {
      onRequireAuth();
      return;
    }
    if (userSession.user.permissions?.canDeposit === false) {
      setErrorMsg('Deposit requests have been disabled on this account by the Super Admin.');
      return;
    }
    if (!selectedMethod) {
      setErrorMsg('Please select a payment method.');
      return;
    }
    if (!compliance.realMoneyEnabled) {
      setErrorMsg(
        'Real-money deposits are currently disabled until legal approvals and verified commercial payment channels are active.'
      );
      return;
    }
    if (selectedMethod.verification_status !== 'VERIFIED' || selectedMethod.is_active !== 1) {
      setErrorMsg(
        `${selectedMethod.name} is awaiting Admin verification and activation before live deposits can be submitted.`
      );
      return;
    }
    if (!amountValid) {
      setErrorMsg(getAmountValidationMessage());
      return;
    }
    if (senderAccount.trim().length < 4) {
      setErrorMsg('Enter the sender account number or wallet ID used to transfer funds.');
      return;
    }
    if (transactionId.trim().length < 4) {
      setErrorMsg('Enter a valid Transaction ID (minimum 4 characters).');
      return;
    }
    if (compliance.requireDepositScreenshot && !screenshotDataUrl) {
      setErrorMsg('Payment proof screenshot upload is required by administrator settings.');
      return;
    }
    if (!confirmedTransfer) {
      setErrorMsg('Please check the confirmation box before submitting your deposit request.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.user.submitDeposit({
        walletType: 'REAL',
        paymentMethodId: selectedMethod.id,
        amount: parsedAmount,
        senderAccount: senderAccount.trim(),
        transactionId: transactionId.trim(),
        screenshotDataUrl,
      });
      setSubmittedSummary(res.deposit);
      setSenderAccount('');
      setTransactionId('');
      setScreenshotDataUrl(null);
      setScreenshotName('');
      setConfirmedTransfer(false);
      setStep('CONFIRMATION');
      await loadDeposits();
      onRefreshUser();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit deposit request.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetWizard = () => {
    setErrorMsg(null);
    setSubmittedSummary(null);
    setStep('AMOUNT');
  };

  const stepIndex =
    step === 'AMOUNT' ? 1 : step === 'METHOD' ? 2 : step === 'INSTRUCTIONS' ? 3 : 4;

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      {/* Header & Step Progress */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-100">
            Real Wallet Deposit (BDT)
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Deposits credit your Real Wallet only after Admin verification. Demo Wallet is separate and never accepts deposits.
          </p>
        </div>
        <div className="text-xs font-mono text-slate-400">
          Step {stepIndex} of 4
        </div>
      </div>

      {/* Stepper Indicator */}
      <div className="grid grid-cols-4 gap-2 text-xs">
        {[
          { idx: 1, label: 'Amount' },
          { idx: 2, label: 'Method' },
          { idx: 3, label: 'Payment' },
          { idx: 4, label: 'Submitted' },
        ].map((item) => (
          <div
            key={item.idx}
            className={`px-3 py-2 rounded-xl border text-center font-medium transition-colors ${
              stepIndex === item.idx
                ? 'bg-[#131C2E] border-blue-500 text-slate-100'
                : stepIndex > item.idx
                ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-300'
                : 'bg-[#111827] border-slate-800/80 text-slate-500'
            }`}
          >
            {item.idx}. {item.label}
          </div>
        ))}
      </div>

      {userSession?.user.permissions?.canDeposit === false && (
        <div className="p-4 rounded-2xl bg-rose-950/35 border border-rose-700/50 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="text-xs text-rose-200/90 space-y-1">
            <p className="font-semibold text-rose-200">Deposit Requests Disabled</p>
            <p>
              Deposit submissions are currently disabled for your account by the Super Admin.
            </p>
          </div>
        </div>
      )}

      {!compliance.realMoneyEnabled && (
        <div className="p-4 rounded-2xl bg-amber-950/30 border border-amber-700/50 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-200/90 space-y-1">
            <p className="font-semibold text-amber-200">
              Real-Money Payment Channels Pending Authorization
            </p>
            <p>
              Real-money deposits stay disabled until regulatory authorization and verified commercial receiving accounts are activated in the Admin Panel.
            </p>
          </div>
        </div>
      )}

      {/* STEP 2 IN USER BRIEF: AMOUNT SELECTION */}
      {step === 'AMOUNT' && (
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h2 className="text-base font-display font-semibold text-slate-100">
              Select Deposit Amount
            </h2>
            <span className="text-xs font-mono text-slate-400">
              {formatBDT(minDepositLimit)} – {formatBDT(maxDepositLimit)}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
            {PRESET_AMOUNTS.filter(
              (v) => v >= minDepositLimit && v <= maxDepositLimit
            ).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setAmountTouched(true);
                  setAmountInput(String(preset));
                  setErrorMsg(null);
                }}
                className={`py-3 px-3 min-h-[52px] rounded-xl border font-mono font-bold text-sm tabular-nums transition-colors ${
                  Number(amountInput) === preset
                    ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                    : 'bg-[#0A0E17] border-slate-800 text-slate-200 hover:border-slate-600'
                }`}
              >
                {formatBDT(preset)} BDT
              </button>
            ))}
          </div>

          <div>
            <label htmlFor="custom-deposit-amount" className="block text-xs text-slate-400 mb-1.5">
              Or Enter Custom Amount (BDT)
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-base text-slate-400">
                ৳
              </span>
              <input
                id="custom-deposit-amount"
                type="number"
                min={minDepositLimit}
                max={maxDepositLimit}
                step="50"
                value={amountInput}
                onChange={(e) => {
                  setAmountTouched(true);
                  setAmountInput(e.target.value);
                  setErrorMsg(null);
                }}
                className="w-full min-h-[48px] bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-xl pl-9 pr-4 py-2.5 text-base font-mono font-bold tabular-nums text-slate-100 outline-none"
              />
            </div>
            {!amountValid && amountInput !== '' && (
              <p className="mt-1.5 text-xs text-rose-400">
                {getAmountValidationMessage()}
              </p>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            onClick={handleContinueFromAmount}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display font-semibold text-sm transition-colors"
          >
            <span>Continue to Payment Method</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* STEP 3 IN USER BRIEF: PAYMENT METHOD SELECTION */}
      {step === 'METHOD' && (
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <h2 className="text-base font-display font-semibold text-slate-100">
                Select Payment Method
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Deposit Amount:{' '}
                <span className="font-mono font-bold text-slate-100">
                  {formatBDT(parsedAmount, true)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setStep('AMOUNT');
              }}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100 min-h-[36px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Change Amount</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  }}
                  className={`p-4 rounded-2xl border text-left transition-colors min-h-[84px] ${
                    isSelected
                      ? 'bg-[#131C2E] border-blue-500'
                      : 'bg-[#0A0E17] border-slate-800 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-base text-slate-100">
                      {method.name}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        isVerified ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {isVerified ? 'Verified Active' : 'Pending Admin Verification'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1.5">
                    {method.account_label} · {method.channel_type.replace(/_/g, ' ')}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {isVerified
                      ? 'Configured and active for verified deposits'
                      : 'Awaiting administrator verification & activation'}
                  </div>
                </button>
              );
            })}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep('AMOUNT')}
              className="px-5 py-3 min-h-[48px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium transition-colors"
            >
              Back
            </button>
            <button
              type="button"
              onClick={handleContinueFromMethod}
              className="inline-flex items-center gap-2 px-6 py-3 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display font-semibold text-sm transition-colors"
            >
              <span>View Payment Instructions</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 4 IN USER BRIEF: PAYMENT INSTRUCTION & SUBMISSION PAGE */}
      {step === 'INSTRUCTIONS' && selectedMethod && (
        <form
          onSubmit={handleSubmitDeposit}
          className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <h2 className="text-base font-display font-semibold text-slate-100">
                Complete Payment &amp; Submit Proof
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {selectedMethod.name} ·{' '}
                <span className="font-mono font-bold text-slate-100">
                  {formatBDT(parsedAmount, true)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setStep('METHOD');
              }}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100 min-h-[36px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Change Method</span>
            </button>
          </div>

          {(!compliance.realMoneyEnabled ||
            selectedMethod.verification_status !== 'VERIFIED' ||
            selectedMethod.is_active !== 1) && (
            <div className="p-3.5 rounded-xl bg-amber-950/35 border border-amber-700/50 text-xs text-amber-200">
              This channel is currently awaiting Admin verification and real-money activation. Submissions remain blocked until verified in the Admin Panel.
            </div>
          )}

          {/* Admin-Configured Receiving Details + QR */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-6 bg-[#0A0E17] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs text-slate-400">
                    Official Receiving {selectedMethod.account_label}
                  </div>
                  <div className="text-lg font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                    {selectedMethod.account_value}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(selectedMethod)}
                  className="px-3 py-2 min-h-[40px] rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 shrink-0"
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

              <div className="text-xs text-slate-400 leading-relaxed border-t border-slate-800/80 pt-3">
                <div className="font-medium text-slate-300 mb-1">Instructions</div>
                <p>{selectedMethod.instructions}</p>
              </div>

              {selectedMethod.qr_image_data_url && (
                <div className="pt-2 flex flex-col items-center">
                  <img
                    src={selectedMethod.qr_image_data_url}
                    alt={`${selectedMethod.name} payment QR`}
                    className="w-40 h-40 object-contain rounded-lg bg-white p-2"
                  />
                  <span className="text-[11px] text-slate-400 mt-1.5">
                    Scan {selectedMethod.name} QR Code
                  </span>
                </div>
              )}
            </div>

            {/* Transaction Inputs */}
            <div className="md:col-span-6 space-y-3.5">
              <div>
                <label htmlFor="sender-account" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Sender Account Number / Wallet ID
                </label>
                <input
                  id="sender-account"
                  type="text"
                  value={senderAccount}
                  onChange={(e) => setSenderAccount(e.target.value)}
                  placeholder={
                    selectedMethod.code === 'BINANCE'
                      ? 'Your Binance UID or email'
                      : 'e.g. 017XXXXXXXX'
                  }
                  required
                  className="w-full min-h-[44px] bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-xl px-3.5 py-2 text-sm font-mono text-slate-100 outline-none"
                />
              </div>

              <div>
                <label htmlFor="tx-id" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Transaction ID (TrxID / Order ID)
                </label>
                <input
                  id="tx-id"
                  type="text"
                  value={transactionId}
                  onChange={(e) => setTransactionId(e.target.value)}
                  placeholder="e.g. TXN8K29104BD"
                  required
                  className="w-full min-h-[44px] bg-[#0A0E17] border border-slate-700/80 focus:border-blue-500 rounded-xl px-3.5 py-2 text-sm font-mono text-slate-100 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Payment Screenshot ({compliance.requireDepositScreenshot ? 'Required' : 'Optional'})
                </label>
                <label className="flex items-center justify-between gap-3 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0A0E17] border border-dashed border-slate-700 hover:border-slate-500 cursor-pointer transition-colors">
                  <span className="text-xs text-slate-400 truncate">
                    {screenshotName || 'Upload PNG, JPEG, or WebP screenshot'}
                  </span>
                  <span className="flex items-center gap-1.5 text-xs text-blue-400 shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                {screenshotDataUrl && (
                  <div className="mt-2 flex items-center gap-3">
                    <img
                      src={screenshotDataUrl}
                      alt="Payment proof preview"
                      className="w-14 h-14 object-cover rounded-lg border border-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setScreenshotDataUrl(null);
                        setScreenshotName('');
                      }}
                      className="text-xs text-rose-400 hover:text-rose-300"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#0A0E17] border border-slate-800 cursor-pointer text-xs text-slate-300">
            <input
              type="checkbox"
              checked={confirmedTransfer}
              onChange={(e) => setConfirmedTransfer(e.target.checked)}
              className="mt-0.5 rounded border-slate-600"
            />
            <span>
              I confirm that I have sent{' '}
              <strong className="font-mono text-slate-100">{formatBDT(parsedAmount, true)}</strong>{' '}
              via <strong className="text-slate-100">{selectedMethod.name}</strong> to the receiving account above, and I understand my Real Wallet will only be credited after Admin verification.
            </span>
          </label>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep('METHOD')}
              className="px-5 py-3 min-h-[48px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium transition-colors"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 sm:flex-none px-6 py-3 min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-display font-bold text-sm transition-colors"
            >
              {submitting ? 'Submitting...' : 'SUBMIT DEPOSIT REQUEST'}
            </button>
          </div>
        </form>
      )}

      {/* STEP 5 IN USER BRIEF: SUBMITTED CONFIRMATION PAGE */}
      {step === 'CONFIRMATION' && submittedSummary && (
        <div className="bg-[#111827] border border-emerald-700/60 rounded-2xl p-6 sm:p-8 text-center space-y-5">
          <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-xl font-display font-bold text-slate-100">
              Deposit Request Submitted Successfully
            </h2>
            <p className="text-sm text-slate-300">
              Your payment is waiting for Admin Verification.
            </p>
          </div>

          <div className="max-w-md mx-auto bg-[#0A0E17] border border-slate-800 rounded-xl p-4 space-y-2.5 text-xs text-left">
            <div className="flex justify-between">
              <span className="text-slate-400">Deposit Request ID</span>
              <span className="font-mono font-bold text-slate-100">#{submittedSummary.id}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Amount</span>
              <span className="font-mono font-bold text-slate-100">
                {formatBDT(submittedSummary.amount, true)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Payment Method</span>
              <span className="font-semibold text-slate-200">
                {submittedSummary.paymentMethodName}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Sender Account</span>
              <span className="font-mono text-slate-200">{submittedSummary.senderAccount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Transaction ID</span>
              <span className="font-mono text-slate-200">{submittedSummary.transactionId}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-800">
              <span className="text-slate-400">Status</span>
              <span className="font-mono font-bold text-amber-400">{submittedSummary.status}</span>
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={resetWizard}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors"
            >
              New Deposit Request
            </button>
            <button
              type="button"
              onClick={onNavigateHome}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
            >
              Back to Trading Terminal
            </button>
          </div>
        </div>
      )}

      {/* User Real Deposit History */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-slate-100">
            Real Wallet Deposit History
          </h3>
          <span className="text-xs text-slate-500 font-mono">{deposits.length} requests</span>
        </div>
        <div className="overflow-x-auto">
          {!userSession ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Sign in to view your Real Wallet deposit history.
            </div>
          ) : deposits.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No Real Wallet deposit requests submitted yet.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">ID</th>
                  <th className="py-2.5 px-4 font-medium">Method</th>
                  <th className="py-2.5 px-4 font-medium">Sender</th>
                  <th className="py-2.5 px-4 font-medium">Transaction ID</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Admin Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {deposits.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-800/25">
                    <td className="py-2.5 px-4 font-mono text-slate-400">#{d.id}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-200">
                      {d.payment_method_name}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">
                      {d.sender_account || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">{d.transaction_id}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(d.amount, true)}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-semibold ${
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
                      {d.rejection_reason || d.info_request_note || d.admin_notes || '—'}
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
