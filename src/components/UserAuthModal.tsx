import React, { useState } from 'react';
import { X } from 'lucide-react';
import { api, setUserToken } from '../api';

interface UserAuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: () => Promise<void> | void;
  onForgotPassword?: () => void;
}

export const UserAuthModal: React.FC<UserAuthModalProps> = ({
  open,
  onClose,
  onAuthenticated,
  onForgotPassword,
}) => {
  const [tab, setTab] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleDemoSession = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.user.demoSession();
      setUserToken(res.token);
      await onAuthenticated();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.user.login({ identifier, password });
      setUserToken(res.token);
      await onAuthenticated();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.user.register({
        username,
        email,
        password,
        fullName,
        phone,
      });
      setUserToken(res.token);
      await onAuthenticated();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h2 className="text-base font-display font-bold text-slate-100">
            TRADERX BD Trader Account
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 p-1"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Demo Sandbox Launch */}
        <div className="p-3.5 rounded-lg bg-[#0A0E17] border border-slate-800 space-y-2">
          <div className="text-xs font-medium text-slate-200">
            Instant Demo Environment Access
          </div>
          <p className="text-xs text-slate-400">
            Open the pre-funded <span className="font-mono text-slate-200">trader123</span> virtual Demo Wallet to test trading, deposit requests, and balance history.
          </p>
          <button
            type="button"
            disabled={submitting}
            onClick={handleDemoSession}
            className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
          >
            Launch Demo Trader (trader123)
          </button>
        </div>

        {/* Login / Register Toggle */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setTab('LOGIN');
              setErrorMsg(null);
            }}
            className={`py-1.5 text-xs font-medium rounded ${
              tab === 'LOGIN' ? 'bg-slate-800 text-slate-100' : 'text-slate-400'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('REGISTER');
              setErrorMsg(null);
            }}
            className={`py-1.5 text-xs font-medium rounded ${
              tab === 'REGISTER' ? 'bg-slate-800 text-slate-100' : 'text-slate-400'
            }`}
          >
            Create Account
          </button>
        </div>

        {tab === 'LOGIN' ? (
          <form onSubmit={handleLogin} className="space-y-3">
            <input
              type="text"
              placeholder="Username or Email"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
            {onForgotPassword && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    onClose();
                    onForgotPassword();
                  }}
                  className="text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
                >
                  Forgot Password?
                </button>
              </div>
            )}
            {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRegister} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
              <input
                type="email"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Full Name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
              <input
                type="text"
                placeholder="Phone (017...)"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <input
              type="password"
              placeholder="Password (min 8 characters)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
            {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              {submitting ? 'Creating Account...' : 'Create Trader Account'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
