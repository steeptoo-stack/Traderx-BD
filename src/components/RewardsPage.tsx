import React, { useEffect, useState } from 'react';
import { Award, Check, Copy } from 'lucide-react';
import { api, formatBDT } from '../api';
import type { RewardsStats, UserSessionData } from '../types';

interface RewardsPageProps {
  userSession: UserSessionData | null;
  onRequireAuth: () => void;
}

export const RewardsPage: React.FC<RewardsPageProps> = ({ userSession, onRequireAuth }) => {
  const [stats, setStats] = useState<RewardsStats | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  useEffect(() => {
    if (!userSession) return;
    api.user
      .getRewards()
      .then(setStats)
      .catch(() => {
        // handled cleanly
      });
  }, [userSession?.user.id]);

  if (!userSession) {
    return (
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-6 sm:p-8 text-center space-y-4 max-w-xl mx-auto">
        <h1 className="text-xl font-display font-bold text-slate-100">Milestones &amp; Rewards</h1>
        <p className="text-sm text-slate-400">
          Sign in to track your trading activity milestones and referral ID.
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

  const uid = stats?.accountUid || userSession.user.account_uid || `TXBD-${100000 + userSession.user.id}`;
  const totalTrades = stats?.totalTrades ?? 0;
  const wonTrades = stats?.wonTrades ?? 0;
  const totalVolume = stats?.totalVolume ?? 0;
  const winRate = totalTrades > 0 ? Math.round((wonTrades / totalTrades) * 100) : 0;

  const milestones = [
    {
      title: 'First Practice Order',
      desc: 'Execute 1 trade on the Demo Terminal',
      progress: `${Math.min(totalTrades, 1)} / 1 trades`,
      done: totalTrades >= 1,
    },
    {
      title: 'Active Chart Analyst',
      desc: 'Complete 10 trades using synchronized expiry timers',
      progress: `${Math.min(totalTrades, 10)} / 10 trades`,
      done: totalTrades >= 10,
    },
    {
      title: 'Volume Milestone',
      desc: 'Reach ৳5,000 in Demo trading volume',
      progress: `${formatBDT(Math.min(totalVolume, 5000))} / ৳5,000`,
      done: totalVolume >= 5000,
    },
    {
      title: 'Verified Trader Profile',
      desc: 'Complete personal identity verification (KYC)',
      progress: userSession.user.kyc_status === 'VERIFIED' ? 'Verified' : userSession.user.kyc_status,
      done: userSession.user.kyc_status === 'VERIFIED',
    },
  ];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div>
        <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-100">
          Rewards &amp; Trading Milestones
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Track verified account milestones and share your unique referral ID. Demo milestones never modify Real Wallet balances.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Total Trades</div>
          <div className="text-xl font-mono font-bold tabular-nums text-slate-100 mt-1">
            {totalTrades}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Winning Trades</div>
          <div className="text-xl font-mono font-bold tabular-nums text-emerald-400 mt-1">
            {wonTrades}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Win Rate</div>
          <div className="text-xl font-mono font-bold tabular-nums text-slate-100 mt-1">
            {winRate}%
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-4">
          <div className="text-xs text-slate-400">Demo Volume</div>
          <div className="text-xl font-mono font-bold tabular-nums text-slate-100 mt-1">
            {formatBDT(totalVolume)}
          </div>
        </div>
      </div>

      {/* Referral ID Card */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs text-slate-400">Your Unique Referral &amp; Verification ID</div>
          <div className="text-lg font-mono font-bold text-slate-100 mt-0.5">{uid}</div>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 transition-colors"
        >
          {copiedRef ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
          <span>{copiedRef ? 'Copied ID' : 'Copy Referral ID'}</span>
        </button>
      </div>

      {/* Milestones List */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl divide-y divide-slate-800/70">
        {milestones.map((m) => (
          <div key={m.title} className="p-4 sm:p-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Award
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  m.done ? 'text-emerald-400' : 'text-slate-500'
                }`}
              />
              <div>
                <div className="text-sm font-display font-semibold text-slate-100">{m.title}</div>
                <div className="text-xs text-slate-400 mt-0.5">{m.desc}</div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div
                className={`text-xs font-mono font-semibold ${
                  m.done ? 'text-emerald-400' : 'text-slate-300'
                }`}
              >
                {m.done ? 'Completed' : m.progress}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
