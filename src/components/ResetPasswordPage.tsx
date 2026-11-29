import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api';

interface ResetPasswordPageProps {
  onBackToSignIn: () => void;
  onRequestNewLink: () => void;
}

function getTokenFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  return (params.get('token') || '').trim();
}

export const ResetPasswordPage: React.FC<ResetPasswordPageProps> = ({
  onBackToSignIn,
  onRequestNewLink,
}) => {
  const [token] = useState<string>(() => getTokenFromUrl());
  const [checkingToken, setCheckingToken] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resetDoneMessage, setResetDoneMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!token) {
        if (active) {
          setTokenValid(false);
          setTokenError(
            'No password reset token was found in this link. Please request a new reset link.'
          );
          setCheckingToken(false);
        }
        return;
      }

      try {
        const res = await api.user.validateResetToken(token);
        if (!active) return;
        if (res.valid) {
          setTokenValid(true);
          setTokenError(null);
        } else {
          setTokenValid(false);
          setTokenError(
            res.error ||
              'This password reset link is invalid or has expired. Please request a new reset link.'
          );
        }
      } catch (err: unknown) {
        if (!active) return;
        setTokenValid(false);
        setTokenError(
          err instanceof Error
            ? err.message
            : 'This password reset link is invalid or has expired. Please request a new reset link.'
        );
      } finally {
        if (active) setCheckingToken(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [token]);

  const checks = useMemo(
    () => ({
      minLen: newPassword.length >= 8,
      upper: /[A-Z]/.test(newPassword),
      lower: /[a-z]/.test(newPassword),
      digit: /[0-9]/.test(newPassword),
      matches: newPassword.length > 0 && newPassword === confirmPassword,
    }),
    [newPassword, confirmPassword]
  );

  const allRequirementsMet =
    checks.minLen && checks.upper && checks.lower && checks.digit && checks.matches;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!checks.minLen) {
      setSubmitError('Password must be at least 8 characters.');
      return;
    }
    if (!checks.upper || !checks.lower || !checks.digit) {
      setSubmitError(
        'Password must include at least one uppercase letter, one lowercase letter, and one number.'
      );
      return;
    }
    if (!checks.matches) {
      setSubmitError('New Password and Confirm New Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.user.resetPassword({
        token,
        newPassword,
        confirmPassword,
      });
      setResetDoneMessage(
        res.message ||
          'Your password has been successfully reset. You can now sign in with your new password.'
      );
    } catch (err: unknown) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to reset your password. Please request a new reset link.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center py-8 px-2">
      <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
        {/* Branding Header */}
        <div className="flex items-center gap-2.5 border-b border-slate-800/80 pb-4">
          <div className="w-9 h-9 rounded-xl bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-display font-bold tracking-tight text-slate-100">
              TRADERX BD
            </div>
            <div className="text-[11px] font-medium text-blue-400">
              Create New Password
            </div>
          </div>
        </div>

        {checkingToken ? (
          <div className="py-8 text-center space-y-2">
            <div className="text-sm font-medium text-slate-200">
              Verifying your reset link...
            </div>
            <p className="text-xs text-slate-400">
              Please wait while we validate your security token.
            </p>
          </div>
        ) : resetDoneMessage ? (
          <div className="space-y-5">
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-xs sm:text-sm text-emerald-200 leading-relaxed">
                {resetDoneMessage}
              </p>
            </div>

            <button
              type="button"
              onClick={onBackToSignIn}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              Back to Sign In
            </button>
          </div>
        ) : !tokenValid ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-xs sm:text-sm font-semibold text-rose-200">
                  Reset Link Invalid or Expired
                </div>
                <p className="text-xs text-rose-300/90 leading-relaxed">
                  {tokenError}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onRequestNewLink}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              Request New Reset Link
            </button>

            <div className="pt-2 border-t border-slate-800/80 flex justify-center">
              <button
                type="button"
                onClick={onBackToSignIn}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <h1 className="text-xl font-display font-bold text-slate-100">
                Set a New Password
              </h1>
              <p className="text-xs text-slate-400">
                Choose a strong password that you have not used previously on TRADERX BD.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="new-password"
                  className="block text-xs font-medium text-slate-300"
                >
                  New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    minLength={8}
                    required
                    placeholder="Enter new password"
                    className="w-full bg-[#0A0E17] border border-slate-700 rounded-xl pl-9 pr-10 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1"
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="confirm-password"
                  className="block text-xs font-medium text-slate-300"
                >
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    minLength={8}
                    required
                    placeholder="Confirm new password"
                    className="w-full bg-[#0A0E17] border border-slate-700 rounded-xl pl-9 pr-10 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={
                      showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                    }
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Password Strength Checklist */}
              <div className="p-3 rounded-xl bg-[#0A0E17] border border-slate-800 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-400">
                  Password Requirements
                </div>
                {(
                  [
                    { ok: checks.minLen, label: 'Minimum 8 characters' },
                    { ok: checks.upper, label: 'At least one uppercase letter (A-Z)' },
                    { ok: checks.lower, label: 'At least one lowercase letter (a-z)' },
                    { ok: checks.digit, label: 'At least one number (0-9)' },
                    { ok: checks.matches, label: 'Passwords match' },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.label}
                    className={`flex items-center gap-2 text-[11px] ${
                      item.ok ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                  {submitError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !allRequirementsMet}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold transition-colors"
              >
                {submitting ? 'Resetting Password...' : 'Reset Password'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
