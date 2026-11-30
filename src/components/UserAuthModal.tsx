import React, { useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  Mail,
  Phone,
  ShieldCheck,
  SquarePen,
  User,
  UserCheck,
} from 'lucide-react';
import { api, setUserToken } from '../api';

interface UserAuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: () => Promise<void> | void;
  onForgotPassword?: () => void;
}

const REMEMBERED_ID_KEY = 'traderx_remembered_identifier';

function getInitialRemembered(): { identifier: string; remember: boolean } {
  if (typeof window === 'undefined') return { identifier: '', remember: false };
  try {
    const saved = window.localStorage.getItem(REMEMBERED_ID_KEY);
    if (saved && saved.trim()) {
      return { identifier: saved.trim(), remember: true };
    }
  } catch {
    // Ignore storage access restrictions
  }
  return { identifier: '', remember: false };
}

const TraderXBrandMark: React.FC = () => (
  <svg
    viewBox="0 0 210 112"
    className="w-[172px] sm:w-[190px] h-auto mx-auto select-none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="txBullBlue" x1="0%" y1="100%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#0444D4" />
        <stop offset="55%" stopColor="#075BFF" />
        <stop offset="100%" stopColor="#2684FF" />
      </linearGradient>
      <linearGradient id="txBarBlue" x1="0%" y1="100%" x2="0%" y2="0%">
        <stop offset="0%" stopColor="#0234A6" />
        <stop offset="55%" stopColor="#075BFF" />
        <stop offset="100%" stopColor="#358FFF" />
      </linearGradient>
    </defs>

    {/* Four ascending vertical chart columns */}
    <rect x="86" y="79" width="16" height="27" rx="2.5" fill="url(#txBarBlue)" />
    <rect x="109" y="64" width="16" height="42" rx="2.5" fill="url(#txBarBlue)" />
    <rect x="132" y="48" width="16" height="58" rx="2.5" fill="url(#txBarBlue)" />
    <rect x="155" y="32" width="16" height="74" rx="2.5" fill="url(#txBarBlue)" />

    {/* Sweeping growth trend arrow cleanly curving above bull & bars */}
    <path
      d="M89 27 C114 27 136 21 159 8"
      fill="none"
      stroke="url(#txBullBlue)"
      strokeWidth="6"
      strokeLinecap="round"
    />
    <path d="M148 5 L167 4 L161 21 Z" fill="#1877FF" />

    {/* Muscular charging bull silhouette */}
    <path
      d="M27 105 L44 82 L31 87 L21 103 C19 96 24 85 33 78 L42 63 C35 66 29 73 25 81 C22 73 28 62 39 54 C46 49 54 45 64 42 C68 38 72 34 78 31 C76 26 75 21 77 16 C79 20 82 23 87 25 C90 22 94 18 98 16 C97 22 95 26 93 30 C98 32 103 35 107 39 C110 43 113 47 114 52 C110 54 105 55 100 54 C96 57 92 61 90 67 C86 70 82 73 78 76 L73 87 L79 99 L68 99 L63 85 C57 84 51 84 46 86 L37 105 Z"
      fill="url(#txBullBlue)"
    />
    <path d="M88 68 L100 78 L92 85 L80 74 Z" fill="#0547D8" />
  </svg>
);

const AscendingBarsIcon: React.FC = () => (
  <svg viewBox="0 0 20 20" className="w-4 h-4 text-[#075BFF] shrink-0" fill="none" aria-hidden="true">
    <rect x="2.5" y="11.5" width="3.5" height="6" rx="0.8" stroke="currentColor" strokeWidth="1.7" />
    <rect x="8.25" y="7.5" width="3.5" height="10" rx="0.8" stroke="currentColor" strokeWidth="1.7" />
    <rect x="14" y="3" width="3.5" height="14.5" rx="0.8" stroke="currentColor" strokeWidth="1.7" />
  </svg>
);

const GoogleLogoSvg: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29A11.98 11.98 0 0 0 0 12c0 1.93.46 3.76 1.29 5.38l3.98-3.09z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
    />
  </svg>
);

const BackgroundDecorations: React.FC = () => (
  <div className="pointer-events-none fixed inset-0 overflow-hidden select-none" aria-hidden="true">
    {/* Soft white-to-ice-blue radial backdrop */}
    <div
      className="absolute inset-0"
      style={{
        background:
          'radial-gradient(circle at 12% 8%, rgba(214,232,255,0.55) 0%, rgba(255,255,255,0) 42%), radial-gradient(circle at 88% 92%, rgba(214,232,255,0.55) 0%, rgba(255,255,255,0) 42%), linear-gradient(180deg, #F6FAFF 0%, #FFFFFF 36%, #FFFFFF 70%, #F4F9FF 100%)',
      }}
    />

    {/* Subtle candlestick background motif (upper-left & upper-right) */}
    <svg
      viewBox="0 0 1200 320"
      preserveAspectRatio="xMidYMin slice"
      className="absolute top-0 left-0 right-0 w-full h-[270px] sm:h-[320px] opacity-40"
    >
      <g fill="#BBD5FA" stroke="#BBD5FA" strokeWidth="2">
        {/* Left candles */}
        <line x1="56" y1="210" x2="56" y2="292" />
        <rect x="48" y="230" width="16" height="40" rx="2" />
        <line x1="94" y1="186" x2="94" y2="274" />
        <rect x="86" y="206" width="16" height="44" rx="2" />
        <line x1="132" y1="168" x2="132" y2="255" />
        <rect x="124" y="185" width="16" height="48" rx="2" />
        <line x1="170" y1="196" x2="170" y2="268" />
        <rect x="162" y="212" width="16" height="36" rx="2" />
        <line x1="208" y1="158" x2="208" y2="242" />
        <rect x="200" y="176" width="16" height="42" rx="2" />
        <line x1="246" y1="142" x2="246" y2="224" />
        <rect x="238" y="160" width="16" height="40" rx="2" />
        <line x1="284" y1="162" x2="284" y2="220" />
        <rect x="276" y="175" width="16" height="28" rx="2" />
        {/* Right ascending candles */}
        <line x1="910" y1="152" x2="910" y2="232" />
        <rect x="902" y="170" width="16" height="40" rx="2" />
        <line x1="950" y1="120" x2="950" y2="205" />
        <rect x="942" y="138" width="16" height="48" rx="2" />
        <line x1="990" y1="102" x2="990" y2="188" />
        <rect x="982" y="120" width="16" height="45" rx="2" />
        <line x1="1030" y1="122" x2="1030" y2="195" />
        <rect x="1022" y="136" width="16" height="38" rx="2" />
        <line x1="1070" y1="88" x2="1070" y2="176" />
        <rect x="1062" y="106" width="16" height="48" rx="2" />
        <line x1="1110" y1="62" x2="1110" y2="150" />
        <rect x="1102" y="80" width="16" height="45" rx="2" />
        <line x1="1150" y1="36" x2="1150" y2="128" />
        <rect x="1142" y="54" width="16" height="50" rx="2" />
      </g>
    </svg>

    {/* Top-left curved layered blue waves */}
    <svg
      viewBox="0 0 420 260"
      className="absolute top-0 left-0 w-[230px] sm:w-[320px] md:w-[380px] h-auto"
    >
      <defs>
        <linearGradient id="waveTopMid" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#075BFF" />
          <stop offset="100%" stopColor="#2687FF" />
        </linearGradient>
        <linearGradient id="waveTopNavy" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#081A52" />
          <stop offset="100%" stopColor="#0B2E8A" />
        </linearGradient>
      </defs>
      <path d="M0 0 L390 0 C290 120 140 160 0 215 Z" fill="#DDEAFF" opacity="0.7" />
      <path d="M0 0 L285 0 C205 95 100 135 0 165 Z" fill="url(#waveTopMid)" />
      <path d="M0 0 L195 0 C140 62 72 95 0 112 Z" fill="url(#waveTopNavy)" />
    </svg>

    {/* Subtle dotted world-map motif in bottom-left */}
    <svg
      viewBox="0 0 360 190"
      className="absolute bottom-0 left-0 w-[240px] sm:w-[340px] md:w-[400px] h-auto opacity-45"
    >
      <g fill="#B3CEF8">
        {[
          [18, 52], [30, 52], [42, 52], [54, 52], [66, 52], [78, 52], [90, 52],
          [12, 64], [24, 64], [36, 64], [48, 64], [60, 64], [72, 64], [84, 64], [96, 64], [108, 64],
          [18, 76], [30, 76], [42, 76], [54, 76], [66, 76], [78, 76], [90, 76], [102, 76], [114, 76], [126, 76],
          [24, 88], [36, 88], [48, 88], [60, 88], [72, 88], [84, 88], [96, 88], [108, 88], [120, 88], [132, 88],
          [36, 100], [48, 100], [60, 100], [72, 100], [84, 100], [96, 100], [108, 100], [120, 100],
          [48, 112], [60, 112], [72, 112], [84, 112], [96, 112], [108, 112],
          [60, 124], [72, 124], [84, 124], [96, 124],
          [72, 136], [84, 136], [96, 136], [108, 136],
          [84, 148], [96, 148], [108, 148],
          [96, 160], [108, 160],
          // Eurasia / East cluster dots
          [156, 48], [168, 48], [180, 48], [192, 48],
          [150, 60], [162, 60], [174, 60], [186, 60], [198, 60], [210, 60],
          [144, 72], [156, 72], [168, 72], [180, 72], [192, 72], [204, 72], [216, 72], [228, 72],
          [156, 84], [168, 84], [180, 84], [192, 84], [204, 84], [216, 84], [228, 84], [240, 84],
          [168, 96], [180, 96], [192, 96], [204, 96], [216, 96], [228, 96],
          [180, 108], [192, 108], [204, 108], [216, 108],
          [192, 120], [204, 120],
        ].map(([cx, cy], idx) => (
          <circle key={idx} cx={cx} cy={cy} r="3.4" />
        ))}
      </g>
    </svg>

    {/* Bottom-right curved layered blue waves */}
    <svg
      viewBox="0 0 420 240"
      className="absolute bottom-0 right-0 w-[250px] sm:w-[340px] md:w-[410px] h-auto"
    >
      <defs>
        <linearGradient id="waveBotMid" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#075BFF" />
          <stop offset="100%" stopColor="#1D82FF" />
        </linearGradient>
        <linearGradient id="waveBotNavy" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#081A52" />
          <stop offset="100%" stopColor="#0A2B7E" />
        </linearGradient>
      </defs>
      <path d="M420 240 L40 240 C150 140 285 95 420 35 Z" fill="#DDEAFF" opacity="0.7" />
      <path d="M420 240 L125 240 C215 162 325 125 420 82 Z" fill="url(#waveBotMid)" />
      <path d="M420 240 L215 240 C285 182 355 152 420 128 Z" fill="url(#waveBotNavy)" />
    </svg>
  </div>
);

export const UserAuthModal: React.FC<UserAuthModalProps> = ({
  open,
  onClose,
  onAuthenticated,
  onForgotPassword,
}) => {
  const initialRemember = getInitialRemembered();
  const [tab, setTab] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [identifier, setIdentifier] = useState(initialRemember.identifier);
  const [rememberMe, setRememberMe] = useState(initialRemember.remember);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  if (!open) return null;

  const syncRememberedIdentifier = (idValue: string, shouldRemember: boolean) => {
    if (typeof window === 'undefined') return;
    try {
      if (shouldRemember && idValue.trim()) {
        window.localStorage.setItem(REMEMBERED_ID_KEY, idValue.trim());
      } else {
        window.localStorage.removeItem(REMEMBERED_ID_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  };

  const handleDemoSession = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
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
    setInfoMsg(null);
    setSubmitting(true);
    try {
      const res = await api.user.login({ identifier, password });
      syncRememberedIdentifier(identifier, rememberMe);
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
    setInfoMsg(null);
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

  const handleGoogleContinue = () => {
    setErrorMsg(null);
    setInfoMsg(
      'Google Sign-In requires Google OAuth configuration on the backend. Please sign in with your Username/Email and Password, or use the Demo Account below.'
    );
  };

  const switchTab = (nextTab: 'LOGIN' | 'REGISTER') => {
    setTab(nextTab);
    setErrorMsg(null);
    setInfoMsg(null);
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-white text-[#101B3A] flex flex-col justify-center px-4 py-7 sm:py-10 sm:px-6">
      <BackgroundDecorations />

      <div className="relative z-10 w-full max-w-[408px] mx-auto flex flex-col items-center">
        {/* 1. Top Branding */}
        <div className="w-full text-center pt-1 pb-6 sm:pb-7">
          <TraderXBrandMark />
          <h1 className="mt-1.5 text-[30px] sm:text-[34px] font-display font-extrabold tracking-tight leading-none">
            <span className="text-[#101B3A]">TRADERX </span>
            <span className="text-[#075BFF]">BD</span>
          </h1>
          <div className="mt-2.5 flex items-center justify-center gap-3 px-2">
            <span className="h-[2px] w-9 sm:w-12 rounded-full bg-[#3B82F6]/85 shrink-0" />
            <p className="text-[13px] sm:text-[14px] font-medium text-[#1E2B4D] whitespace-nowrap">
              Trade Smarter, Grow Bigger
            </p>
            <span className="h-[2px] w-9 sm:w-12 rounded-full bg-[#3B82F6]/85 shrink-0" />
          </div>
        </div>

        {/* 2. Sign In & Register Tabs */}
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="w-full grid grid-cols-2 rounded-[14px] bg-white border border-[#E4ECF7] shadow-[0_8px_24px_-6px_rgba(7,91,255,0.18)] overflow-hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'LOGIN'}
            onClick={() => switchTab('LOGIN')}
            className={`min-h-[48px] px-3 py-2.5 flex items-center justify-center gap-2 text-[14px] font-semibold whitespace-nowrap transition-all cursor-pointer ${
              tab === 'LOGIN'
                ? 'rounded-[13px] bg-gradient-to-r from-[#0A64FF] via-[#075BFF] to-[#0046D6] text-white shadow-[0_4px_14px_-2px_rgba(7,91,255,0.45)]'
                : 'bg-white text-[#101B3A] hover:bg-[#F7FAFF]'
            }`}
          >
            <User className={`w-4 h-4 shrink-0 ${tab === 'LOGIN' ? 'text-white' : 'text-[#075BFF]'}`} />
            <span>Sign In</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'REGISTER'}
            onClick={() => switchTab('REGISTER')}
            className={`min-h-[48px] px-3 py-2.5 flex items-center justify-center gap-2 text-[14px] font-semibold whitespace-nowrap transition-all cursor-pointer ${
              tab === 'REGISTER'
                ? 'rounded-[13px] bg-gradient-to-r from-[#0A64FF] via-[#075BFF] to-[#0046D6] text-white shadow-[0_4px_14px_-2px_rgba(7,91,255,0.45)]'
                : 'bg-white text-[#101B3A] hover:bg-[#F7FAFF]'
            }`}
          >
            <SquarePen
              className={`w-4 h-4 shrink-0 ${tab === 'REGISTER' ? 'text-white' : 'text-[#075BFF]'}`}
            />
            <span>Register</span>
          </button>
        </div>

        {/* 3. Main Auth Form Card */}
        <div className="mt-4 w-full bg-white/95 backdrop-blur-sm rounded-[22px] border border-[#EAF0FA] shadow-[0_14px_40px_-10px_rgba(16,27,58,0.1)] p-4 sm:p-5">
          {tab === 'LOGIN' ? (
            <form onSubmit={handleLogin} className="space-y-3.5">
              {/* Username or Email Input */}
              <div className="relative flex items-center min-h-[48px] bg-white border border-[#DCE5F2] rounded-xl px-3.5 focus-within:border-[#075BFF] focus-within:ring-2 focus-within:ring-[#075BFF]/15 transition-all">
                <User className="w-[18px] h-[18px] text-[#075BFF] shrink-0 mr-3" />
                <input
                  id="login-identifier"
                  type="text"
                  autoComplete="username"
                  aria-label="Username or Email"
                  placeholder="Username or Email"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                  className="w-full bg-transparent text-[14px] text-[#101B3A] placeholder:text-[#78849E] outline-none"
                />
              </div>

              {/* Password Input */}
              <div className="relative flex items-center min-h-[48px] bg-white border border-[#DCE5F2] rounded-xl pl-3.5 pr-1.5 focus-within:border-[#075BFF] focus-within:ring-2 focus-within:ring-[#075BFF]/15 transition-all">
                <Lock className="w-[18px] h-[18px] text-[#075BFF] shrink-0 mr-3" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  aria-label="Password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full bg-transparent text-[14px] text-[#101B3A] placeholder:text-[#78849E] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#6B7894] hover:text-[#101B3A] transition-colors cursor-pointer shrink-0"
                >
                  {showPassword ? <Eye className="w-[18px] h-[18px]" /> : <EyeOff className="w-[18px] h-[18px]" />}
                </button>
              </div>

              {/* Remember Me & Forgot Password Row */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <label className="inline-flex items-center gap-2.5 min-h-[36px] cursor-pointer select-none">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={rememberMe}
                    onClick={() => setRememberMe((v) => !v)}
                    className={`w-[18px] h-[18px] rounded-[5px] flex items-center justify-center border transition-colors shrink-0 cursor-pointer ${
                      rememberMe
                        ? 'bg-[#075BFF] border-[#075BFF] text-white'
                        : 'bg-white border-[#CBD5E1] text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </button>
                  <span className="text-[13px] font-semibold text-[#101B3A]">Remember Me</span>
                </label>

                {onForgotPassword && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setInfoMsg(null);
                      onForgotPassword();
                    }}
                    className="text-[13px] font-medium text-[#075BFF] hover:text-[#0044CC] hover:underline whitespace-nowrap transition-colors cursor-pointer py-1"
                  >
                    Forgot Password?
                  </button>
                )}
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed"
                >
                  {errorMsg}
                </div>
              )}

              {infoMsg && (
                <div
                  role="status"
                  className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-[#101B3A] leading-relaxed"
                >
                  {infoMsg}
                </div>
              )}

              {/* Primary Blue Gradient Sign In CTA */}
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#0B66FF] via-[#075BFF] to-[#0044CC] hover:brightness-105 active:scale-[0.99] disabled:opacity-60 text-white text-[15px] font-semibold shadow-[0_10px_24px_-6px_rgba(7,91,255,0.48)] flex items-center justify-center gap-2.5 transition-all cursor-pointer"
              >
                <LogIn className="w-[18px] h-[18px] shrink-0" />
                <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
              </button>

              {/* OR Divider */}
              <div className="flex items-center gap-3 py-1">
                <div className="h-px flex-1 bg-[#E7EDF6]" />
                <span className="text-[12px] font-semibold text-[#7A869F] tracking-wide">OR</span>
                <div className="h-px flex-1 bg-[#E7EDF6]" />
              </div>

              {/* Continue with Google */}
              <button
                type="button"
                onClick={handleGoogleContinue}
                className="w-full min-h-[46px] py-2.5 px-4 rounded-xl bg-white hover:bg-[#F8FAFF] border border-[#DCE5F2] text-[#101B3A] text-[14px] font-semibold flex items-center justify-center gap-3 shadow-2xs transition-colors cursor-pointer"
              >
                <GoogleLogoSvg />
                <span>Continue with Google</span>
              </button>

              {/* Light Blue Create Account Panel */}
              <div className="w-full min-h-[46px] rounded-xl bg-[#EEF4FB] border border-[#E2EBF6] px-3 py-2 flex items-center justify-center gap-2 text-[13px]">
                <AscendingBarsIcon />
                <span className="text-[#263554]">Don&apos;t have an account?</span>
                <button
                  type="button"
                  onClick={() => switchTab('REGISTER')}
                  className="font-semibold text-[#075BFF] hover:text-[#0044CC] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Sign Up
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-3">
              {/* Username */}
              <div className="relative flex items-center min-h-[46px] bg-white border border-[#DCE5F2] rounded-xl px-3.5 focus-within:border-[#075BFF] focus-within:ring-2 focus-within:ring-[#075BFF]/15 transition-all">
                <User className="w-[18px] h-[18px] text-[#075BFF] shrink-0 mr-3" />
                <input
                  id="reg-username"
                  type="text"
                  autoComplete="username"
                  aria-label="Username"
                  placeholder="Username (letters, numbers, _)"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  className="w-full bg-transparent text-[14px] text-[#101B3A] placeholder:text-[#78849E] outline-none"
                />
              </div>

              {/* Email */}
              <div className="relative flex items-center min-h-[46px] bg-white border border-[#DCE5F2] rounded-xl px-3.5 focus-within:border-[#075BFF] focus-within:ring-2 focus-within:ring-[#075BFF]/15 transition-all">
                <Mail className="w-[18px] h-[18px] text-[#075BFF] shrink-0 mr-3" />
                <input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  aria-label="Email Address"
                  placeholder="Email Address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full bg-transparent text-[14px] text-[#101B3A] placeholder:text-[#78849E] outline-none"
                />
              </div>

              {/* Full Name */}
              <div className="relative flex items-center min-h-[46px] bg-white border border-[#DCE5F2] rounded-xl px-3.5 focus-within:border-[#075BFF] focus-within:ring-2 focus-within:ring-[#075BFF]/15 transition-all">
                <UserCheck className="w-[18px] h-[18px] text-[#075BFF] shrink-0 mr-3" />
                <input
                  id="reg-fullname"
                  type="text"
                  autoComplete="name"
                  aria-label="Full Name"
                  placeholder="Full Name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full bg-transparent text-[14px] text-[#101B3A] placeholder:text-[#78849E] outline-none"
                />
              </div>

              {/* Phone */}
              <div className="relative flex items-center min-h-[46px] bg-white border border-[#DCE5F2] rounded-xl px-3.5 focus-within:border-[#075BFF] focus-within:ring-2 focus-within:ring-[#075BFF]/15 transition-all">
                <Phone className="w-[18px] h-[18px] text-[#075BFF] shrink-0 mr-3" />
                <input
                  id="reg-phone"
                  type="tel"
                  autoComplete="tel"
                  aria-label="Phone Number"
                  placeholder="Phone Number (e.g. 017XXXXXXXX)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full bg-transparent text-[14px] font-mono text-[#101B3A] placeholder:font-sans placeholder:text-[#78849E] outline-none"
                />
              </div>

              {/* Password */}
              <div className="relative flex items-center min-h-[46px] bg-white border border-[#DCE5F2] rounded-xl pl-3.5 pr-1.5 focus-within:border-[#075BFF] focus-within:ring-2 focus-within:ring-[#075BFF]/15 transition-all">
                <Lock className="w-[18px] h-[18px] text-[#075BFF] shrink-0 mr-3" />
                <input
                  id="reg-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  aria-label="Password"
                  placeholder="Password (min 8 characters)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={8}
                  required
                  className="w-full bg-transparent text-[14px] text-[#101B3A] placeholder:text-[#78849E] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#6B7894] hover:text-[#101B3A] transition-colors cursor-pointer shrink-0"
                >
                  {showPassword ? <Eye className="w-[18px] h-[18px]" /> : <EyeOff className="w-[18px] h-[18px]" />}
                </button>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed"
                >
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#0B66FF] via-[#075BFF] to-[#0044CC] hover:brightness-105 active:scale-[0.99] disabled:opacity-60 text-white text-[15px] font-semibold shadow-[0_10px_24px_-6px_rgba(7,91,255,0.48)] flex items-center justify-center gap-2.5 transition-all cursor-pointer"
              >
                <SquarePen className="w-[18px] h-[18px] shrink-0" />
                <span>{submitting ? 'Creating Account...' : 'Create Account'}</span>
              </button>

              <div className="w-full min-h-[46px] rounded-xl bg-[#EEF4FB] border border-[#E2EBF6] px-3 py-2 flex items-center justify-center gap-2 text-[13px]">
                <AscendingBarsIcon />
                <span className="text-[#263554]">Already have an account?</span>
                <button
                  type="button"
                  onClick={() => switchTab('LOGIN')}
                  className="font-semibold text-[#075BFF] hover:text-[#0044CC] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Sign In
                </button>
              </div>
            </form>
          )}
        </div>

        {/* 6. Bottom Demo Account Section */}
        <div className="mt-5 w-full flex items-center gap-3 px-2">
          <div className="h-px flex-1 bg-[#DCE5F2]" />
          <button
            type="button"
            disabled={submitting}
            onClick={handleDemoSession}
            title="Launch instant Demo Account (trader123 · Virtual ৳10,000)"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3 py-2 rounded-xl hover:bg-blue-50/70 disabled:opacity-50 text-[13px] font-medium text-[#1E2B4D] hover:text-[#075BFF] whitespace-nowrap transition-colors cursor-pointer shrink-0"
          >
            <ShieldCheck className="w-[18px] h-[18px] text-[#075BFF] shrink-0" />
            <span>Demo Account Available</span>
          </button>
          <div className="h-px flex-1 bg-[#DCE5F2]" />
        </div>
      </div>
    </div>
  );
};
