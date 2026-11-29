import React, { useEffect, useState } from 'react';
import { AlertTriangle, Camera, Check, Copy, Lock, LogOut, ShieldCheck, Trash2 } from 'lucide-react';
import { api, formatBDT } from '../api';
import type {
  DeletionEligibilityResponse,
  DepositRequest,
  PlatformCompliance,
  UserSessionData,
  WithdrawalRequest,
} from '../types';

interface ProfilePageProps {
  userSession: UserSessionData | null;
  compliance: PlatformCompliance;
  onRequireAuth: () => void;
  onRefreshUser: () => void;
  onLogout: () => void;
  onNavigateHome?: () => void;
  onNavigateDeposit: () => void;
  onNavigateWithdraw: () => void;
  onNavigateAdmin: () => void;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  userSession,
  compliance: _compliance,
  onRequireAuth,
  onRefreshUser,
  onLogout,
  onNavigateHome,
  onNavigateDeposit,
  onNavigateWithdraw,
  onNavigateAdmin,
}) => {
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [txTab, setTxTab] = useState<'DEPOSITS' | 'WITHDRAWALS' | 'LEDGER' | 'ADJUSTMENTS'>('LEDGER');

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState('Bangladesh');
  const [nidNumber, setNidNumber] = useState('');
  const [address, setAddress] = useState('');
  const [avatarPreview, setAvatarPreview] = useState<string>('');
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [savingPw, setSavingPw] = useState(false);

  const [copiedUid, setCopiedUid] = useState(false);

  const [showDeletePanel, setShowDeletePanel] = useState(false);
  const [deleteEligibility, setDeleteEligibility] = useState<DeletionEligibilityResponse | null>(null);
  const [loadingEligibility, setLoadingEligibility] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteAck, setDeleteAck] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    if (userSession?.profile) {
      setFullName(userSession.profile.full_name || '');
      setPhone(userSession.profile.phone || '');
      setCountry(userSession.profile.country || 'Bangladesh');
      setNidNumber(userSession.profile.nid_number || '');
      setAddress(userSession.profile.address || '');
      setAvatarPreview(userSession.profile.avatar_data_url || '');
    }
  }, [userSession?.user.id, userSession?.profile?.updated_at]);

  useEffect(() => {
    if (!userSession) return;
    Promise.all([api.user.getDeposits(), api.user.getWithdrawals()])
      .then(([dRes, wRes]) => {
        setDeposits(dRes.deposits);
        setWithdrawals(wRes.withdrawals);
      })
      .catch(() => {
        // handled cleanly
      });
  }, [userSession?.user.id]);

  if (!userSession) {
    return (
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-6 sm:p-8 text-center space-y-4 max-w-xl mx-auto">
        <h1 className="text-xl font-display font-bold text-slate-100">Trader Profile & Wallets</h1>
        <p className="text-sm text-slate-400">
          Sign in or register an account to view your unique User ID, KYC verification status, and separated Demo &amp; Real wallets.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={onRequireAuth}
            className="px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
          >
            Sign In / Create Account
          </button>
          <button
            type="button"
            onClick={onNavigateAdmin}
            className="px-5 py-2.5 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium transition-colors"
          >
            Admin Console
          </button>
        </div>
      </div>
    );
  }

  const handleCopyUid = async () => {
    try {
      await navigator.clipboard.writeText(userSession.user.account_uid || String(userSession.user.id));
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setProfileErr(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setProfileErr('Please select a PNG, JPEG, or WebP profile photo.');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      setProfileErr('Profile photo must be smaller than 1.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (submitKyc: boolean) => {
    setProfileMsg(null);
    setProfileErr(null);
    setSavingProfile(true);
    try {
      await api.user.updateProfile({
        fullName,
        phone,
        country,
        nidNumber,
        address,
        avatarDataUrl: avatarPreview,
        submitKyc,
      });
      setProfileMsg(
        submitKyc
          ? 'Personal details saved and submitted for KYC verification.'
          : 'Profile information saved.'
      );
      onRefreshUser();
    } catch (err: unknown) {
      setProfileErr(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr(null);
    setPwMsg(null);
    if (newPw.length < 8) {
      setPwErr('New password must be at least 8 characters.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwErr('New password and confirmation do not match.');
      return;
    }
    setSavingPw(true);
    try {
      const res = await api.user.changePassword(currentPw, newPw);
      setPwMsg(res.message);
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
    } catch (err: unknown) {
      setPwErr(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSavingPw(false);
    }
  };

  const handleOpenDeletePanel = async () => {
    setDeleteErr(null);
    setDeletePassword('');
    setDeleteAck(false);
    setDeleteText('');
    setShowDeletePanel(true);
    setLoadingEligibility(true);
    try {
      const eligibility = await api.user.getDeletionEligibility();
      setDeleteEligibility(eligibility);
    } catch (err: unknown) {
      setDeleteErr(
        err instanceof Error ? err.message : 'Unable to check pending financial operations right now.'
      );
    } finally {
      setLoadingEligibility(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteErr(null);

    if (!deletePassword) {
      setDeleteErr('Please enter your current password.');
      return;
    }
    if (!deleteAck) {
      setDeleteErr('Please check the confirmation box acknowledging permanent account deletion.');
      return;
    }
    if (deleteText.trim() !== 'DELETE') {
      setDeleteErr('Please type DELETE in uppercase to confirm.');
      return;
    }

    setDeletingAccount(true);
    try {
      await api.user.deleteAccount({
        currentPassword: deletePassword,
        confirmationText: deleteText.trim(),
        acknowledged: deleteAck,
      });
      onLogout();
    } catch (err: unknown) {
      setDeleteErr(
        err instanceof Error ? err.message : 'Unable to delete account. Please verify your details.'
      );
      try {
        const refreshed = await api.user.getDeletionEligibility();
        setDeleteEligibility(refreshed);
      } catch {
        // ignore refresh error
      }
    } finally {
      setDeletingAccount(false);
    }
  };

  const rawKyc = userSession.user.kyc_status;
  const kycLabel =
    rawKyc === 'VERIFIED'
      ? 'Verified'
      : rawKyc === 'PENDING_KYC'
      ? 'Pending'
      : rawKyc === 'REJECTED'
      ? 'Rejected'
      : rawKyc === 'DEMO_SANDBOX'
      ? 'Demo Sandbox'
      : 'Unverified';
  const kycColor =
    rawKyc === 'VERIFIED'
      ? 'text-emerald-400'
      : rawKyc === 'REJECTED'
      ? 'text-rose-400'
      : rawKyc === 'PENDING_KYC'
      ? 'text-amber-400'
      : 'text-slate-300';

  const initials = (fullName || userSession.user.username || 'TR')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      {/* Top Identity Summary Card */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <label className="relative cursor-pointer group shrink-0">
            {avatarPreview ? (
              <img
                src={avatarPreview}
                alt={`${userSession.user.username} profile`}
                className="w-16 h-16 rounded-2xl object-cover border border-slate-700"
              />
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-[#0A0E17] border border-slate-700 flex items-center justify-center font-display font-bold text-lg text-blue-300">
                {initials}
              </div>
            )}
            <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300 group-hover:text-white">
              <Camera className="w-3.5 h-3.5" />
            </span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleAvatarChange}
              className="hidden"
            />
          </label>

          <div className="min-w-0 space-y-1">
            <h1 className="text-lg font-display font-bold text-slate-100 truncate">
              {fullName || userSession.user.username}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
              <span>{userSession.user.email}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{phone || 'No phone set'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
              <button
                type="button"
                onClick={handleCopyUid}
                className="inline-flex items-center gap-1.5 font-mono text-slate-200 hover:text-blue-300"
              >
                <span>ID: {userSession.user.account_uid || `TXBD-${100000 + userSession.user.id}`}</span>
                {copiedUid ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              </button>
              <span aria-hidden="true">·</span>
              <span>KYC: <span className={`font-semibold ${kycColor}`}>{kycLabel}</span></span>
              {userSession.user.created_at && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Joined {userSession.user.created_at.split(' ')[0]}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onNavigateAdmin}
            className="px-3.5 py-2 min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors"
          >
            Admin Panel
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-rose-950/50 border border-rose-800/60 hover:bg-rose-950 text-xs font-medium text-rose-200 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </div>

      {/* Strictly Separated Dual Wallets */}
      {(() => {
        const totalReal = Number(userSession.realWallet.balance || 0);
        const reservedReal = Number(userSession.realWallet.locked_balance || 0);
        const availableReal = Math.max(0, Number((totalReal - reservedReal).toFixed(2)));
        const isRealUnlocked = userSession.realWallet.is_unlocked === 1;
        const canWithdraw = userSession.user.permissions?.canWithdraw !== false;
        const canDeposit = userSession.user.permissions?.canDeposit !== false;

        return (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* REAL WALLET */}
            <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between border-b border-slate-800/80 pb-3">
                <div>
                  <div className="text-xs text-emerald-400 font-medium">REAL WALLET</div>
                  <div className="text-xs text-slate-400 mt-1">Available Withdrawal Balance</div>
                  <div className="text-2xl font-mono font-bold tabular-nums text-emerald-400 mt-0.5">
                    {formatBDT(availableReal, true)}
                  </div>
                </div>
                <div className="text-right text-xs">
                  <div className="text-slate-400">Wallet Status</div>
                  <div className="mt-0.5 flex items-center justify-end gap-1 font-medium">
                    {isRealUnlocked ? (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-400">Unlocked</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 text-amber-300" />
                        <span className="text-amber-300">Locked</span>
                      </>
                    )}
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-500 mt-1">
                    Withdraw: {canWithdraw ? 'ON' : 'OFF'} · Deposit: {canDeposit ? 'ON' : 'OFF'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-[#0A0E17] border border-slate-800/80">
                  <div className="text-slate-400">Total Real Balance</div>
                  <div className="font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                    {formatBDT(totalReal, true)}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#0A0E17] border border-slate-800/80">
                  <div className="text-slate-400">Reserved Withdrawal</div>
                  <div className="font-mono font-bold tabular-nums text-amber-300 mt-0.5">
                    {formatBDT(reservedReal, true)}
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">
                Available Real Balance reflects Admin Credits and verified deposits minus pending withdrawal reserves. Demo funds never transfer here.
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onNavigateDeposit}
                  className="py-2.5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                >
                  Deposit Request
                </button>
                <button
                  type="button"
                  onClick={onNavigateWithdraw}
                  className="py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                >
                  Withdrawal Request
                </button>
              </div>
            </div>

            {/* DEMO WALLET */}
            <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-start justify-between border-b border-slate-800/80 pb-3">
                  <div>
                    <div className="text-xs text-blue-400 font-medium">DEMO WALLET (Virtual)</div>
                    <div className="text-xs text-slate-400 mt-1">Demo Balance</div>
                    <div className="text-2xl font-mono font-bold tabular-nums text-slate-100 mt-0.5">
                      {formatBDT(userSession.demoAccount.balance, true)}
                    </div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-blue-300">DEMO</span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-[#0A0E17] border border-slate-800/80">
                    <div className="text-slate-400">Demo Profit / Loss</div>
                    <div
                      className={`font-mono font-bold tabular-nums mt-0.5 ${
                        userSession.demoAccount.total_pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {userSession.demoAccount.total_pnl >= 0 ? '+' : ''}
                      {formatBDT(userSession.demoAccount.total_pnl, true)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#0A0E17] border border-slate-800/80">
                    <div className="text-slate-400">Starting Allocation</div>
                    <div className="font-mono font-bold tabular-nums text-slate-200 mt-0.5">
                      {formatBDT(userSession.demoAccount.total_deposited, true)}
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  Virtual trading funds only. Demo funds cannot be withdrawn or transferred to Real Wallet and never affect Real balances.
                </p>
              </div>

              {onNavigateHome && (
                <button
                  type="button"
                  onClick={onNavigateHome}
                  className="w-full py-2.5 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors"
                >
                  Trading Access (Open Terminal)
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Personal Information / KYC + Change Password */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800/80 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h2 className="text-sm font-display font-semibold text-slate-100">
              Personal Information &amp; KYC Verification
            </h2>
            <span className={`text-xs font-semibold ${kycColor}`}>{kycLabel}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Full Legal Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Phone Number</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs font-mono text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">National ID / Passport (NID)</label>
              <input
                type="text"
                value={nidNumber}
                onChange={(e) => setNidNumber(e.target.value)}
                className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs font-mono text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Country</label>
              <input
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">Residential Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {profileErr && <p className="text-xs text-rose-400">{profileErr}</p>}
          {profileMsg && <p className="text-xs text-emerald-400">{profileMsg}</p>}

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={savingProfile}
              onClick={() => handleSaveProfile(false)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 transition-colors"
            >
              Save Profile
            </button>
            <button
              type="button"
              disabled={savingProfile}
              onClick={() => handleSaveProfile(true)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors"
            >
              Submit for KYC Verification
            </button>
          </div>
        </div>

        {/* Change Password */}
        <form
          onSubmit={handleChangePassword}
          className="lg:col-span-5 bg-[#111827] border border-slate-800/80 rounded-2xl p-5 space-y-3"
        >
          <h2 className="text-sm font-display font-semibold text-slate-100 border-b border-slate-800/80 pb-3">
            Change Password
          </h2>
          {userSession.user.is_demo_sandbox === 1 ? (
            <p className="text-xs text-slate-400 leading-relaxed">
              You are signed into the shared demo sandbox profile. Register or sign in with a personal trader account to set and rotate a private password.
            </p>
          ) : (
            <>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Current Password</label>
                <input
                  type="password"
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  required
                  className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">New Password (min 8 chars)</label>
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  minLength={8}
                  required
                  className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  minLength={8}
                  required
                  className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              {pwErr && <p className="text-xs text-rose-400">{pwErr}</p>}
              {pwMsg && <p className="text-xs text-emerald-400">{pwMsg}</p>}
              <button
                type="submit"
                disabled={savingPw}
                className="w-full py-2.5 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 transition-colors"
              >
                {savingPw ? 'Updating...' : 'Update Password'}
              </button>
            </>
          )}
        </form>
      </div>

      {/* Transaction History */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-display font-semibold text-slate-100">Transaction History</h2>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-xl">
            {(
              [
                {
                  key: 'LEDGER',
                  label: `Real Wallet Ledger (${userSession.realWalletLedger?.length || 0})`,
                },
                { key: 'WITHDRAWALS', label: `Withdrawals (${withdrawals.length})` },
                { key: 'DEPOSITS', label: `Deposits (${deposits.length})` },
                {
                  key: 'ADJUSTMENTS',
                  label: `Adjustments (${userSession.balanceAdjustments.length})`,
                },
              ] as const
            ).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTxTab(t.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  txTab === t.key ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {txTab === 'LEDGER' ? (
            !userSession.realWalletLedger || userSession.realWalletLedger.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No Real Wallet ledger entries recorded yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-4 font-medium text-right">Available After</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total After</th>
                    <th className="py-2.5 px-4 font-medium">Details</th>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {userSession.realWalletLedger.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2.5 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-mono font-semibold border ${
                            entry.entry_type === 'ADMIN_CREDIT'
                              ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                              : entry.entry_type === 'VERIFIED_DEPOSIT'
                              ? 'bg-blue-950/50 border-blue-700/60 text-blue-300'
                              : entry.entry_type === 'WITHDRAWAL_PAID' || entry.entry_type === 'ADMIN_DEBIT'
                              ? 'bg-rose-950/50 border-rose-700/60 text-rose-300'
                              : 'bg-amber-950/40 border-amber-700/60 text-amber-300'
                          }`}
                        >
                          {entry.entry_type === 'ADMIN_CREDIT' ? 'Admin Credit' : entry.entry_type}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100 font-semibold">
                        {formatBDT(entry.amount, true)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-400">
                        {formatBDT(entry.available_after, true)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                        {formatBDT(entry.total_after, true)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-300">{entry.description}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                        {entry.created_at}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : txTab === 'DEPOSITS' ? (
            deposits.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No deposits recorded yet.</div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">ID</th>
                    <th className="py-2.5 px-4 font-medium">Method</th>
                    <th className="py-2.5 px-4 font-medium">Sender / TxID</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {deposits.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2.5 px-4 font-mono text-slate-400">#{d.id}</td>
                      <td className="py-2.5 px-4 text-slate-200">{d.payment_method_name}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-300">
                        {d.sender_account ? `${d.sender_account} · ` : ''}
                        {d.transaction_id}
                      </td>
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
                      <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                        {d.created_at}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : txTab === 'WITHDRAWALS' ? (
            withdrawals.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No withdrawals recorded yet.</div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">ID</th>
                    <th className="py-2.5 px-4 font-medium">Method</th>
                    <th className="py-2.5 px-4 font-medium">Recipient</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Ref / Note</th>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {withdrawals.map((w) => (
                    <tr key={w.id}>
                      <td className="py-2.5 px-4 font-mono text-slate-400">#{w.id}</td>
                      <td className="py-2.5 px-4 text-slate-200">{w.payment_method_name}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-300">{w.destination_account}</td>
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
                      <td className="py-2.5 px-4 text-slate-400 font-mono">
                        {w.payment_reference || w.rejection_reason || w.user_note || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                        {w.created_at}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : userSession.balanceAdjustments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No manual balance adjustments recorded.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Wallet</th>
                  <th className="py-2.5 px-4 font-medium text-right">Previous</th>
                  <th className="py-2.5 px-4 font-medium text-right">Change</th>
                  <th className="py-2.5 px-4 font-medium text-right">New Balance</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {userSession.balanceAdjustments.map((adj) => (
                  <tr key={adj.id}>
                    <td className="py-2.5 px-4 text-slate-200">{adj.wallet_type}</td>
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
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {adj.created_at}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Danger Zone: Permanent Account Deletion */}
      <div className="bg-rose-950/15 border border-rose-900/60 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-rose-400 text-xs font-semibold uppercase tracking-wider">
              <AlertTriangle className="w-4 h-4" />
              <span>Danger Zone</span>
            </div>
            <h2 className="text-base font-display font-bold text-slate-100">Delete Account</h2>
            <p className="text-xs text-slate-400 max-w-2xl">
              Permanently deactivate your TRADERX BD account. Once deleted, all active sessions end immediately,
              your account cannot be restored, and your email address ({userSession.user.email}) is permanently
              blocked from future registration while historical financial records are retained for compliance.
            </p>
          </div>

          {userSession.user.is_demo_sandbox === 1 ? (
            <span className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-400 shrink-0">
              Unavailable for Demo Sandbox
            </span>
          ) : !showDeletePanel ? (
            <button
              type="button"
              onClick={handleOpenDeletePanel}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/50 text-rose-300 text-xs font-semibold transition-colors shrink-0 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Account</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setShowDeletePanel(false);
                setDeleteErr(null);
              }}
              className="px-4 py-2 min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors shrink-0 cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>

        {showDeletePanel && userSession.user.is_demo_sandbox !== 1 && (
          <form
            onSubmit={handleConfirmDeleteAccount}
            className="bg-[#0A0E17] border border-rose-900/70 rounded-xl p-4 sm:p-5 space-y-4"
          >
            <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-800/60 space-y-1.5 text-xs text-rose-200">
              <div className="font-semibold flex items-center gap-2 text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Serious Warning: Permanent &amp; Irreversible Action</span>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-rose-200/90">
                <li>Your TRADERX BD account will be permanently deleted and cannot be recovered.</li>
                <li>
                  Your email address (<span className="font-mono">{userSession.user.email}</span>) will be
                  permanently blocked from creating a new account or registering again.
                </li>
                <li>
                  Existing deposit, withdrawal, wallet ledger, and trade records are preserved in accordance with
                  financial audit retention rules.
                </li>
              </ul>
            </div>

            {loadingEligibility ? (
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-400">
                Checking pending deposits, withdrawals, open trades, and Real Wallet balance...
              </div>
            ) : deleteEligibility ? (
              deleteEligibility.eligible ? (
                <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-300">
                  Pre-deletion financial safety check passed: no pending deposits, pending withdrawals, open trades,
                  or remaining Real Wallet funds were found.
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-700/60 space-y-1.5 text-xs text-amber-200">
                  <div className="font-semibold text-amber-300">
                    Unresolved Financial Operations Must Be Completed First
                  </div>
                  <ul className="list-disc pl-5 space-y-1">
                    {deleteEligibility.blockers.map((blocker, idx) => (
                      <li key={idx}>{blocker}</li>
                    ))}
                  </ul>
                </div>
              )
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="delete-account-password"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Current Password
                </label>
                <input
                  id="delete-account-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter your current password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  required
                  className="w-full min-h-[42px] bg-[#111827] border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-rose-500"
                />
              </div>

              <div>
                <label
                  htmlFor="delete-account-confirm-text"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Type <span className="font-mono font-bold text-rose-400">DELETE</span> to Confirm
                </label>
                <input
                  id="delete-account-confirm-text"
                  type="text"
                  placeholder="Type DELETE"
                  value={deleteText}
                  onChange={(e) => setDeleteText(e.target.value)}
                  required
                  className="w-full min-h-[42px] bg-[#111827] border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-100 outline-none focus:border-rose-500"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteAck}
                onChange={(e) => setDeleteAck(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-[#111827] text-rose-600 focus:ring-rose-500"
              />
              <span>
                I understand that account deletion is permanent, my account cannot be recovered, and my email address
                will be permanently blocked from future registration.
              </span>
            </label>

            {deleteErr && (
              <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-800/70 text-xs text-rose-200">
                {deleteErr}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowDeletePanel(false);
                  setDeleteErr(null);
                }}
                className="px-4 py-2.5 min-h-[42px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
              >
                Keep Account
              </button>
              <button
                type="submit"
                disabled={
                  deletingAccount ||
                  loadingEligibility ||
                  Boolean(deleteEligibility && !deleteEligibility.eligible)
                }
                className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>{deletingAccount ? 'Deleting Account...' : 'Permanently Delete Account'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
