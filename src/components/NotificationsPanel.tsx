import React from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import type { AppNotification, SupportTicket } from '../types';

interface NotificationsPanelProps {
  notifications: AppNotification[];
  supportTickets?: SupportTicket[];
  onMarkAllRead: () => void;
  onMarkOneRead: (id: number) => void;
  onNavigateSupport?: () => void;
}

export const NotificationsPanel: React.FC<NotificationsPanelProps> = ({
  notifications,
  supportTickets = [],
  onMarkAllRead,
  onMarkOneRead,
  onNavigateSupport,
}) => {
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const repliedTickets = supportTickets.filter((t) => t.admin_reply);

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-blue-400" />
            <h1 className="text-sm sm:text-base font-display font-semibold text-slate-100">
              Messages &amp; Alerts
            </h1>
            <span className="text-xs text-slate-400 font-mono">{unreadCount} unread</span>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 min-h-[36px] px-2"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark all read</span>
            </button>
          )}
        </div>

        {notifications.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No messages yet. Deposit reviews, withdrawal updates, KYC decisions, and support replies appear here.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70 max-h-[540px] overflow-y-auto">
            {notifications.map((n) => (
              <div
                key={n.id}
                onClick={() => !n.is_read && onMarkOneRead(n.id)}
                className={`px-5 py-3.5 transition-colors ${
                  !n.is_read ? 'bg-blue-950/20 cursor-pointer hover:bg-blue-950/30' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs sm:text-sm font-display font-semibold text-slate-100">
                    {n.title}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0">
                    {n.created_at}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">{n.message}</p>
                <div className="text-[11px] text-slate-500 mt-1">
                  {n.category} · {n.is_read ? 'Read' : 'Unread'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {repliedTickets.length > 0 && (
        <div className="bg-[#111827] border border-slate-800/80 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
            <h2 className="text-sm font-display font-semibold text-slate-100">
              Support Replies ({repliedTickets.length})
            </h2>
            {onNavigateSupport && (
              <button
                type="button"
                onClick={onNavigateSupport}
                className="text-xs text-blue-400 hover:text-blue-300"
              >
                Open Help Center
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-800/70">
            {repliedTickets.map((t) => (
              <div key={t.id} className="px-5 py-3.5 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-slate-100">
                    #{t.id} · {t.subject}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{t.updated_at}</span>
                </div>
                <p className="text-emerald-300 leading-relaxed">{t.admin_reply}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
