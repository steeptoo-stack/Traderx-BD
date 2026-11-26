import React, { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { api, setAdminToken } from '../api';
import type { AdminUserRecord } from '../types';

interface AdminAuthGateProps {
  onAuthenticated: (admin: AdminUserRecord) => void;
}

export const AdminAuthGate: React.FC<AdminAuthGateProps> = ({ onAuthenticated }) => {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [envPasswordConfigured, setEnvPasswordConfigured] = useState(false);
  const [authMode, setAuthMode] = useState<'LOGIN' | 'SETUP'>('LOGIN');

  // Setup state
  const [setupUsername, setSetupUsername] = useState('superadmin');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpQr, setTotpQr] = useState('');
  const [setupTotpCode, setSetupTotpCode] = useState('');

  // Login state
  const [identifier, setIdentifier] = useState('superadmin');
  const [password, setPassword] = useState('');
  const [loginTotp, setLoginTotp] = useState('');
  const [needs2FA, setNeeds2FA] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const status = await api.admin.authStatus();
        setInitialized(status.initialized);
        setEnvPasswordConfigured(status.envPasswordConfigured);
        if (!status.initialized && !status.envPasswordConfigured) {
          setAuthMode('SETUP');
        } else {
          setAuthMode('LOGIN');
        }
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach admin service.');
      } finally {
        setLoadingStatus(false);
      }
    })();
  }, []);

  const handleGenerateBootstrapTotp = async () => {
    setErrorMsg(null);
    try {
      const res = await api.admin.bootstrapTotpPreview(setupUsername || 'superadmin');
      setTotpSecret(res.secret);
      setTotpQr(res.qrDataUrl);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not generate 2FA secret.');
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.admin.bootstrap({
        username: setupUsername,
        email: setupEmail,
        password: setupPassword,
        totpSecret: totpSecret || undefined,
        totpCode: totpSecret ? setupTotpCode : undefined,
      });
      setAdminToken(res.token);
      onAuthenticated(res.admin);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to initialize admin account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.admin.login({
        identifier,
        password,
        totpCode: loginTotp || undefined,
      });
      setAdminToken(res.token);
      onAuthenticated(res.admin);
    } catch (err: unknown) {
      const apiErr = err as Error & { requires2FA?: boolean };
      if (apiErr.requires2FA) setNeeds2FA(true);
      setErrorMsg(apiErr.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingStatus) {
    return (
      <div className="max-w-md mx-auto bg-[#111827] border border-slate-800/80 rounded-lg p-6 text-center text-sm text-slate-400">
        Checking administrator security configuration...
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto bg-[#111827] border border-slate-800/80 rounded-lg p-6 space-y-5">
      <div className="flex items-start gap-3 border-b border-slate-800/80 pb-4">
        {authMode === 'SETUP' ? (
          <ShieldCheck className="w-6 h-6 text-blue-400 shrink-0 mt-0.5" />
        ) : (
          <KeyRound className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
        )}
        <div className="flex-1">
          <h2 className="text-lg font-display font-bold text-slate-100">
            {authMode === 'SETUP' ? 'Super Admin Account Setup' : 'TRADERX BD Admin Login'}
          </h2>
          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
            {authMode === 'SETUP'
              ? 'Claim the initial Super Admin account with server-side scrypt password protection and optional 2FA authenticator enrollment.'
              : 'Server-verified authentication with attempt rate limiting, RBAC permissions, 2FA, and audit logging.'}
          </p>
        </div>
      </div>

      {!initialized && envPasswordConfigured && (
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setAuthMode('LOGIN');
              setErrorMsg(null);
            }}
            className={`py-1.5 text-xs font-medium rounded transition-colors ${
              authMode === 'LOGIN' ? 'bg-slate-800 text-slate-100' : 'text-slate-400'
            }`}
          >
            Sign In with Env Secret
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode('SETUP');
              setErrorMsg(null);
            }}
            className={`py-1.5 text-xs font-medium rounded transition-colors ${
              authMode === 'SETUP' ? 'bg-slate-800 text-slate-100' : 'text-slate-400'
            }`}
          >
            Custom Super Admin Setup
          </button>
        </div>
      )}

      {authMode === 'SETUP' && !initialized ? (
        <form onSubmit={handleBootstrapSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Admin Username
              </label>
              <input
                type="text"
                value={setupUsername}
                onChange={(e) => setSetupUsername(e.target.value)}
                required
                className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Admin Email
              </label>
              <input
                type="email"
                value={setupEmail}
                onChange={(e) => setSetupEmail(e.target.value)}
                placeholder="admin@traderxbd.com"
                required
                className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              {envPasswordConfigured
                ? 'Confirm Server ADMIN_INITIAL_PASSWORD'
                : 'Super Admin Password (minimum 10 characters)'}
            </label>
            <input
              type="password"
              value={setupPassword}
              onChange={(e) => setSetupPassword(e.target.value)}
              minLength={envPasswordConfigured ? 1 : 10}
              required
              className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none focus:border-blue-500"
            />
          </div>

          <div className="p-3.5 rounded-lg bg-[#0A0E17] border border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200">
                Two-Factor Authentication (TOTP)
              </span>
              {!totpSecret && (
                <button
                  type="button"
                  onClick={handleGenerateBootstrapTotp}
                  className="text-xs text-blue-400 hover:text-blue-300 font-medium"
                >
                  Configure 2FA Now
                </button>
              )}
            </div>

            {totpQr ? (
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <img
                  src={totpQr}
                  alt="Admin 2FA QR Code"
                  className="w-28 h-28 rounded bg-white p-1.5 shrink-0"
                />
                <div className="space-y-2 flex-1 w-full">
                  <div className="text-[11px] text-slate-400">
                    Scan with Google Authenticator / Authy, or enter secret:
                  </div>
                  <div className="font-mono text-xs text-slate-200 break-all bg-slate-900 px-2 py-1 rounded">
                    {totpSecret}
                  </div>
                  <input
                    type="text"
                    value={setupTotpCode}
                    onChange={(e) => setSetupTotpCode(e.target.value)}
                    placeholder="Enter 6-digit TOTP code"
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                You can enable 2FA right now or after signing in under Admin Security.
              </p>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-display font-semibold text-sm transition-colors"
          >
            {submitting ? 'Initializing Super Admin...' : 'Initialize Super Admin Account'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleLoginSubmit} className="space-y-4">
          {envPasswordConfigured && (
            <div className="p-3 rounded-lg bg-blue-950/30 border border-blue-800/50 text-xs text-blue-200">
              Server <code className="font-mono">ADMIN_INITIAL_PASSWORD</code> is active for Super Admin verification.
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Admin Username or Email
            </label>
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="superadmin or admin@traderxbd.com"
              required
              className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none focus:border-blue-500"
            />
          </div>

          {(needs2FA || loginTotp.length > 0) && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                6-Digit 2FA Code
              </label>
              <input
                type="text"
                value={loginTotp}
                onChange={(e) => setLoginTotp(e.target.value)}
                placeholder="000000"
                maxLength={6}
                className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-display font-semibold text-sm transition-colors"
          >
            {submitting ? 'Verifying...' : 'Sign In to Admin Console'}
          </button>
        </form>
      )}
    </div>
  );
};
