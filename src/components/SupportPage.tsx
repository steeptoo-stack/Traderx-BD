import React, { useEffect, useState } from 'react';
import { HelpCircle, Send } from 'lucide-react';
import { api } from '../api';
import type { SupportTicket, UserSessionData } from '../types';

interface SupportPageProps {
  userSession: UserSessionData | null;
  onRequireAuth: () => void;
}

const FAQS = [
  {
    q: 'How do Real Wallet deposits work?',
    a: 'Select your BDT amount, choose a verified channel (bKash, Nagad, Rocket, or Binance), transfer funds, and submit your sender account number and Transaction ID. Real Wallet balances are credited only after administrator verification.',
  },
  {
    q: 'Why are Demo Wallet and Real Wallet separated?',
    a: 'Demo Wallet contains virtual practice funds for testing strategies and timers. Demo funds have no cash value, do not accept deposits, and cannot be transferred into the Real Wallet.',
  },
  {
    q: 'How long does KYC verification take?',
    a: 'Submit your full legal name, phone number, National ID (NID), and address in Profile. Compliance admins review requests sequentially before unlocking Real Wallet features.',
  },
  {
    q: 'What happens when I submit a withdrawal request?',
    a: 'Your requested amount is reserved safely in your Real Wallet to prevent duplicate requests until an administrator approves or rejects the withdrawal.',
  },
];

export const SupportPage: React.FC<SupportPageProps> = ({ userSession, onRequireAuth }) => {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [category, setCategory] = useState('DEPOSIT');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTickets = async () => {
    if (!userSession) return;
    try {
      const res = await api.user.getSupportTickets();
      setTickets(res.tickets);
    } catch {
      // handled cleanly
    }
  };

  useEffect(() => {
    loadTickets();
  }, [userSession?.user.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    if (!userSession) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.user.submitSupportTicket({ category, subject, message });
      setFeedback(`Support Ticket #${res.ticketId} submitted. Our team will reply in Messages.`);
      setSubject('');
      setMessage('');
      await loadTickets();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send support ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div>
        <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-100">
          Help &amp; Support
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Guides for deposits, KYC verification, withdrawals, and direct ticket support.
        </p>
      </div>

      {/* FAQ Section */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl divide-y divide-slate-800/70">
        {FAQS.map((item) => (
          <div key={item.q} className="p-4 sm:p-5 space-y-1.5">
            <div className="flex items-start gap-2.5 text-sm font-display font-semibold text-slate-100">
              <HelpCircle className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
              <span>{item.q}</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed pl-6">{item.a}</p>
          </div>
        ))}
      </div>

      {/* Contact Support Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#111827] border border-slate-800/80 rounded-2xl p-5 space-y-4"
      >
        <h2 className="text-sm font-display font-semibold text-slate-100">
          Submit a Support Request
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Topic</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none"
            >
              <option value="DEPOSIT">Deposit Verification</option>
              <option value="WITHDRAWAL">Withdrawal Request</option>
              <option value="KYC">KYC Verification</option>
              <option value="TRADING">Trading Terminal</option>
              <option value="GENERAL">General Account</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">Subject</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Brief summary of your question"
              required
              className="w-full min-h-[42px] bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Message</label>
          <textarea
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Include Deposit ID, Transaction ID, or account details if applicable..."
            required
            className="w-full bg-[#0A0E17] border border-slate-700/80 rounded-xl px-3 py-2.5 text-xs text-slate-100 outline-none focus:border-blue-500"
          />
        </div>

        {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
        {feedback && <p className="text-xs text-emerald-400">{feedback}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{submitting ? 'Sending...' : 'Send Support Request'}</span>
        </button>
      </form>

      {/* Submitted Tickets */}
      {userSession && (
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
            <h3 className="text-sm font-display font-semibold text-slate-100">Your Support Tickets</h3>
            <span className="text-xs font-mono text-slate-400">{tickets.length} tickets</span>
          </div>
          {tickets.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No support requests submitted yet.</div>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {tickets.map((t) => (
                <div key={t.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-100">
                      #{t.id} · {t.subject}
                    </span>
                    <span
                      className={`font-semibold ${
                        t.status === 'OPEN'
                          ? 'text-amber-400'
                          : t.status === 'REPLIED'
                          ? 'text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <p className="text-slate-300">{t.message}</p>
                  {t.admin_reply && (
                    <div className="pt-1.5 text-emerald-300">
                      Support Reply: {t.admin_reply}
                    </div>
                  )}
                  <div className="text-[11px] font-mono text-slate-500">
                    {t.category} · {t.created_at}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
