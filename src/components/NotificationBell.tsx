import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCheck,
  AlertTriangle,
  Info,
  ShieldAlert,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { api, type NotificationItem } from '../lib/api';
import type { PageId } from './SidebarLayout';

interface NotificationBellProps {
  refreshKey: number;
  onNavigate: (page: PageId) => void;
}

function formatTimeAgo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

const VALID_PAGE_TARGETS: Set<string> = new Set([
  'dashboard',
  'records',
  'anomalies',
  'processor',
  'cfs',
  'reports',
  'exports',
  'ot-forms',
  'calendar',
  'settings',
  'account',
]);

export function NotificationBell({ refreshKey, onNavigate }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filterUnread, setFilterUnread] = useState(false);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listNotifications(filterUnread);
      setItems(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      // Keep quiet on background polling failures
    } finally {
      setLoading(false);
    }
  }, [filterUnread]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications, refreshKey]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const handleOpenItem = async (item: NotificationItem) => {
    if (!item.isRead) {
      try {
        await api.markNotificationRead(item.id);
        setItems((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)),
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // Ignore read error and still navigate
      }
    }
    if (item.actionTarget && VALID_PAGE_TARGETS.has(item.actionTarget)) {
      onNavigate(item.actionTarget as PageId);
      setOpen(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
      if (filterUnread) setItems([]);
    } catch {
      // Ignore
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) loadNotifications();
        }}
        title="Notifications"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification Center"
          className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-full sm:mt-2 z-50 w-[calc(100vw-24px)] sm:w-96 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Notification Center
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {unreadCount} unread alert{unreadCount === 1 ? '' : 's'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterUnread((v) => !v)}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  filterUnread
                    ? 'bg-teal-700 text-white'
                    : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {filterUnread ? 'Unread' : 'All'}
              </button>
              <button
                type="button"
                onClick={loadNotifications}
                title="Refresh notifications"
                className="p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  title="Mark all as read"
                  className="p-1.5 rounded text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
                >
                  <CheckCheck className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((item) => {
              const Icon =
                item.severity === 'critical'
                  ? ShieldAlert
                  : item.severity === 'warning'
                    ? AlertTriangle
                    : Info;
              const iconColor =
                item.severity === 'critical'
                  ? 'text-red-600 dark:text-red-400'
                  : item.severity === 'warning'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-teal-700 dark:text-teal-400';

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleOpenItem(item)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer flex items-start gap-3 ${
                    item.isRead ? 'opacity-75' : 'bg-teal-50/30 dark:bg-teal-950/15'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </p>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        {formatTimeAgo(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {item.message}
                    </p>
                    {item.actionTarget && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 pt-0.5">
                        <span>Open module</span>
                        <ArrowRight className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  {!item.isRead && (
                    <span
                      className="w-2 h-2 rounded-full bg-teal-600 shrink-0 mt-1.5"
                      aria-label="Unread"
                    />
                  )}
                </button>
              );
            })}
            {!loading && items.length === 0 && (
              <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                {filterUnread ? 'You have no unread notifications.' : 'No notifications yet.'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
