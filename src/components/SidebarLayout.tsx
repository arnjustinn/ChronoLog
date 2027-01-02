import { useEffect, useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  ClipboardList,
  Cpu,
  CloudDownload,
  FileBarChart2,
  FileCheck2,
  CalendarDays,
  Settings,
  UserCircle,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  Menu,
  X,
  Clock,
  Plus,
  ShieldCheck,
  AlertTriangle,
  History,
} from 'lucide-react';
import { NotificationBell } from './NotificationBell';

export type PageId =
  | 'dashboard'
  | 'records'
  | 'anomalies'
  | 'processor'
  | 'cfs'
  | 'reports'
  | 'exports'
  | 'ot-forms'
  | 'calendar'
  | 'settings'
  | 'account';

interface SidebarLayoutProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onLogout: () => void;
  username: string;
  email: string;
  isAdmin?: boolean;
  onOpenAdmin?: () => void;
  refreshKey?: number;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'records', label: 'Attendance Records', icon: ClipboardList },
  { id: 'anomalies', label: 'Anomaly Center', icon: AlertTriangle },
  { id: 'processor', label: 'Attendance Processor', icon: Cpu },
  { id: 'cfs', label: 'CFS Integration', icon: CloudDownload },
  { id: 'reports', label: 'Cutoff Reports', icon: FileBarChart2 },
  { id: 'ot-forms', label: 'OT Forms', icon: FileCheck2 },
  { id: 'exports', label: 'Export History', icon: History },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'account', label: 'My Account', icon: UserCircle },
];

const PAGE_TITLES: Record<PageId, string> = {
  dashboard: 'Dashboard',
  records: 'Attendance Records',
  anomalies: 'Attendance Anomaly Center',
  processor: 'Attendance Processor',
  cfs: 'CFS Integration',
  reports: 'Cutoff Reports',
  'ot-forms': 'OT Forms',
  exports: 'Export History',
  calendar: 'Attendance Calendar',
  settings: 'Settings',
  account: 'My Account',
};

export function SidebarLayout({
  activePage,
  onNavigate,
  collapsed,
  onToggleCollapse,
  theme,
  onToggleTheme,
  onLogout,
  username,
  email,
  isAdmin = false,
  onOpenAdmin,
  refreshKey = 0,
  children,
}: SidebarLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen]);

  const handleSelectPage = (page: PageId) => {
    onNavigate(page);
    setMobileOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col sticky top-0 h-dvh shrink-0 overflow-hidden border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          collapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        {/* Brand Header */}
        <div
          className={`h-16 shrink-0 flex items-center border-b border-slate-200 dark:border-slate-800 transition-[padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => handleSelectPage('dashboard')}
            title="ChronoLog — Dashboard"
            className={`flex items-center min-w-0 cursor-pointer group ${
              collapsed ? 'gap-0' : 'gap-2.5'
            }`}
          >
            <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
              <Clock className="w-4 h-4" />
            </div>
            <span
              className={`font-display font-bold text-base tracking-tight text-slate-900 dark:text-white whitespace-nowrap overflow-hidden transition-all duration-200 ease-out ${
                collapsed
                  ? 'max-w-0 opacity-0 -translate-x-2 pointer-events-none'
                  : 'max-w-[140px] opacity-100 translate-x-0'
              }`}
            >
              ChronoLog
            </span>
          </button>

          {!collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Animated Expand Button Row when Collapsed */}
        <div
          aria-hidden={!collapsed}
          className={`grid shrink-0 transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            collapsed
              ? 'grid-rows-[1fr] opacity-100 border-b border-slate-200/70 dark:border-slate-800/70'
              : 'grid-rows-[0fr] opacity-0 pointer-events-none'
          }`}
        >
          <div className="overflow-hidden">
            <div className="px-3 pt-3 pb-2">
              <button
                type="button"
                tabIndex={collapsed ? 0 : -1}
                onClick={onToggleCollapse}
                title="Expand sidebar"
                aria-label="Expand sidebar"
                className="w-full h-9 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 min-h-0 p-3 space-y-1 overflow-y-auto" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleSelectPage(item.id)}
                title={collapsed ? item.label : undefined}
                className={`group w-full flex items-center py-2.5 rounded-lg text-sm font-medium cursor-pointer whitespace-nowrap overflow-hidden transition-[background-color,color,padding,gap,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  active
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                } ${collapsed ? 'justify-center px-0 gap-0' : 'px-3 gap-3'}`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                    active ? 'scale-105' : 'group-hover:scale-110'
                  }`}
                />
                <span
                  className={`truncate overflow-hidden transition-all duration-200 ease-out ${
                    collapsed
                      ? 'max-w-0 opacity-0 -translate-x-2 pointer-events-none'
                      : 'max-w-[180px] opacity-100 translate-x-0'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Pinned Footer & Logout */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0 bg-white dark:bg-slate-900">
          <div
            aria-hidden={collapsed}
            className={`grid transition-[grid-template-rows,opacity,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              collapsed ? 'grid-rows-[0fr] opacity-0 mb-0' : 'grid-rows-[1fr] opacity-100 mb-2'
            }`}
          >
            <div className="overflow-hidden">
              <div className="px-3 py-1.5 min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {username}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{email}</p>
              </div>
            </div>
          </div>

          {isAdmin && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              title="Admin Console"
              className={`group w-full mb-1 flex items-center py-2 rounded-lg text-sm font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 cursor-pointer whitespace-nowrap overflow-hidden transition-[background-color,color,padding,gap,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                collapsed ? 'justify-center px-0 gap-0' : 'px-3 gap-3'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span
                className={`overflow-hidden transition-all duration-200 ease-out ${
                  collapsed
                    ? 'max-w-0 opacity-0 -translate-x-2 pointer-events-none'
                    : 'max-w-[140px] opacity-100 translate-x-0'
                }`}
              >
                Admin Console
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onLogout}
            title="Logout"
            className={`group w-full flex items-center py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-300 cursor-pointer whitespace-nowrap overflow-hidden transition-[background-color,color,padding,gap,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              collapsed ? 'justify-center px-0 gap-0' : 'px-3 gap-3'
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
            <span
              className={`overflow-hidden transition-all duration-200 ease-out ${
                collapsed
                  ? 'max-w-0 opacity-0 -translate-x-2 pointer-events-none'
                  : 'max-w-[120px] opacity-100 translate-x-0'
              }`}
            >
              Logout
            </span>
          </button>
        </div>
      </aside>

      {/* Animated Mobile Drawer */}
      <div
        aria-hidden={!mobileOpen}
        className={`fixed inset-0 z-50 lg:hidden flex transition-[visibility] duration-300 ${
          mobileOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
        }`}
      >
        <div
          className={`fixed inset-0 bg-slate-950/50 backdrop-blur-[1px] transition-opacity duration-300 ease-out ${
            mobileOpen ? 'opacity-100' : 'opacity-0'
          }`}
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
        <aside
          role="dialog"
          aria-modal={mobileOpen}
          aria-label="Mobile navigation menu"
          className={`relative z-10 w-72 max-w-[85vw] h-dvh flex flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="h-16 px-4 shrink-0 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </div>
              <span className="font-display font-bold text-base">ChronoLog</span>
            </div>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="p-2 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <nav className="flex-1 min-h-0 p-3 space-y-1 overflow-y-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handleSelectPage(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 min-h-[42px] rounded-lg text-sm font-medium cursor-pointer ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0 bg-white dark:bg-slate-900">
            <div className="px-3 py-1 min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {username}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{email}</p>
            </div>
            {isAdmin && onOpenAdmin && (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onOpenAdmin();
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Admin Console</span>
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Logout</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden md:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">
                ChronoLog
              </span>
              <span className="hidden md:inline text-slate-300 dark:text-slate-700">/</span>
              <h1
                key={activePage}
                className="animate-title-enter font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate"
              >
                {PAGE_TITLES[activePage]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <NotificationBell refreshKey={refreshKey} onNavigate={handleSelectPage} />

            <button
              type="button"
              onClick={onToggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="group p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 transition-transform duration-300 group-hover:rotate-45" />
              ) : (
                <Moon className="w-4 h-4 transition-transform duration-300 group-hover:-rotate-12" />
              )}
            </button>

            {activePage !== 'processor' && (
              <button
                type="button"
                onClick={() => handleSelectPage('processor')}
                title="Process Attendance"
                aria-label="Process Attendance"
                className="group inline-flex items-center justify-center sm:gap-1.5 p-2 sm:px-3.5 sm:py-2 rounded-lg bg-teal-700 hover:bg-teal-800 hover:shadow-xs text-white text-sm font-medium cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 transition-transform duration-200 group-hover:rotate-90" />
                <span className="hidden sm:inline">Process Attendance</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <div key={activePage} className="animate-module-enter">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
