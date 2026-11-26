import React from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import type { AppNotification } from '../types';

interface NotificationsPanelProps {
  notifications: AppNotification[];
  onMarkAllRead: () => void;
  onMarkOneRead: (id: number) => void;
}

export const NotificationsPanel: React.FC<NotificationsPanelProps> = ({
  notifications,
  onMarkAllRead,
  onMarkOneRead,
}) => {
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Bell className="w-4 h-4 text-blue-400" />
          <h2 className="text-sm font-display font-semibold text-slate-100">
            Account Notifications
          </h2>
          <span className="text-xs text-slate-400 font-mono">{unreadCount} unread</span>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">
          No notifications yet. Deposit updates, balance adjustments, and trade executions will appear here.
        </div>
      ) : (
        <div className="divide-y divide-slate-800/70 max-h-[540px] overflow-y-auto">
          {notifications.map((n) => (
            <div
              key={n.id}
              onClick={() => !n.is_read && onMarkOneRead(n.id)}
              className={`px-5 py-3.5 transition-colors ${
                !n.is_read ? 'bg-blue-950/15 cursor-pointer hover:bg-blue-950/25' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-display font-semibold text-slate-100">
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
  );
};
