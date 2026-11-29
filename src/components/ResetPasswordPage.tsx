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
    <div className="min-h-screen w-full bg-[#FFFFFF] text-slate-900 flex flex-col justify-center px-4 py-8 sm:px-6">
      <div className="w-full max-w-[400px] mx-auto space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div className="text-xl font-display font-bold tracking-tight text-slate-900">
            TRADERX BD
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          {checkingToken ? (
            <div className="py-6 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900">
                Verifying your reset link...
              </div>
              <p className="text-xs text-slate-500">
                Please wait while we validate your security token.
              </p>
            </div>
          ) : resetDoneMessage ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm text-emerald-900 leading-relaxed">
                  {resetDoneMessage}
                </p>
              </div>

              <button
                type="button"
                onClick={onBackToSignIn}
                className="w-full min-h-[46px] py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Back to Sign In
              </button>
            </div>
          ) : !tokenValid ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs sm:text-sm font-semibold text-rose-900">
                    Reset Link Invalid or Expired
                  </div>
                  <p className="text-xs text-rose-700 leading-relaxed">
                    {tokenError}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onRequestNewLink}
                className="w-full min-h-[46px] py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Request New Reset Link
              </button>

              <div className="pt-2 border-t border-slate-100 flex justify-center">
                <button
                  type="button"
                  onClick={onBackToSignIn}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Sign In</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <h1 className="text-lg font-display font-bold text-slate-900">
                  Create New Password
                </h1>
                <p className="text-xs text-slate-500">
                  Enter a strong new password for your TRADERX BD account.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-password"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="new-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      minLength={8}
                      required
                      placeholder="Enter new password"
                      className="w-full min-h-[44px] bg-white border border-slate-300 rounded-xl pl-10 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1.5"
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
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      minLength={8}
                      required
                      placeholder="Confirm new password"
                      className="w-full min-h-[44px] bg-white border border-slate-300 rounded-xl pl-10 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label={
                        showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1.5"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-600">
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
                        item.ok ? 'text-emerald-700 font-medium' : 'text-slate-500'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.label}</span>
                    </div>
                  ))}
                </div>

                {submitError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                    {submitError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || !allRequirementsMet}
                  className="w-full min-h-[46px] py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {submitting ? 'Resetting Password...' : 'Reset Password'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
