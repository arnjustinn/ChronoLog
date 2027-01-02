import { lazy, Suspense, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, logOut } from './lib/firebase';
import { api, type ProfileBundle } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { SidebarLayout, type PageId } from './components/SidebarLayout';
import type { ProcessorTab } from './components/AttendanceProcessorView';

// Route-level code splitting for heavy modules (charts, Excel/PDF exports, Admin Console)
const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView })),
);
const AttendanceProcessorView = lazy(() =>
  import('./components/AttendanceProcessorView').then((m) => ({
    default: m.AttendanceProcessorView,
  })),
);
const AttendanceRecordsView = lazy(() =>
  import('./components/AttendanceRecordsView').then((m) => ({ default: m.AttendanceRecordsView })),
);
const CfsIntegrationView = lazy(() =>
  import('./components/CfsIntegrationView').then((m) => ({ default: m.CfsIntegrationView })),
);
const CutoffReportsView = lazy(() =>
  import('./components/CutoffReportsView').then((m) => ({ default: m.CutoffReportsView })),
);
const OtFormsView = lazy(() =>
  import('./components/OtFormsView').then((m) => ({ default: m.OtFormsView })),
);
const CalendarView = lazy(() =>
  import('./components/CalendarView').then((m) => ({ default: m.CalendarView })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView })),
);
const AccountView = lazy(() =>
  import('./components/AccountView').then((m) => ({ default: m.AccountView })),
);
const AdminPortalView = lazy(() =>
  import('./components/AdminPortalView').then((m) => ({ default: m.AdminPortalView })),
);
const AnomalyCenterView = lazy(() =>
  import('./components/AnomalyCenterView').then((m) => ({ default: m.AnomalyCenterView })),
);
const ExportHistoryView = lazy(() =>
  import('./components/ExportHistoryView').then((m) => ({ default: m.ExportHistoryView })),
);

const THEME_STORAGE_KEY = 'chronolog_theme';
const SIDEBAR_STORAGE_KEY = 'chronolog_sidebar_collapsed';

function WorkspaceModuleSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-live="polite" aria-label="Loading module">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-6 w-48 rounded-md bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <div className="h-4 w-72 max-w-[70vw] rounded-md bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
        </div>
        <div className="hidden sm:flex gap-2">
          <div className="h-9 w-28 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <div className="h-9 w-28 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
          />
        ))}
      </div>
      <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
      <span className="sr-only">Loading view...</span>
    </div>
  );
}

function FullScreenBootSkeleton({ label }: { label: string }) {
  return (
    <div
      className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950"
      role="status"
      aria-live="polite"
    >
      <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-teal-700/15 dark:bg-teal-500/20 flex items-center justify-center">
            <div className="w-4 h-4 rounded-full border-2 border-teal-700 dark:border-teal-400 border-t-transparent animate-spin" />
          </div>
          <div className="space-y-1.5 flex-1">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              ChronoLog
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
          </div>
        </div>
        <div className="space-y-2">
          <div className="h-2.5 w-full rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <div className="h-2.5 w-3/4 rounded bg-slate-200/80 dark:bg-slate-800/80 animate-pulse" />
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [bundle, setBundle] = useState<ProfileBundle | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.location.pathname.startsWith('/admin');
    }
    return false;
  });
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [processorTab, setProcessorTab] = useState<ProcessorTab>('raw');
  const [refreshKey, setRefreshKey] = useState(0);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
    }
    return false;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    const syncRoute = () => {
      setIsAdminRoute(window.location.pathname.startsWith('/admin'));
    };
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  const navigateRoute = (path: '/' | '/admin') => {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setIsAdminRoute(path === '/admin');
  };

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setBundle(null);
      }
    });
  }, []);

  const loadProfile = async () => {
    setBootError(null);
    try {
      const data = await api.getMe();
      setBundle(data);
      if (data.settings.theme === 'dark' || data.settings.theme === 'light') {
        setTheme(data.settings.theme);
      }
      if (typeof data.settings.sidebarCollapsed === 'boolean') {
        setSidebarCollapsed(data.settings.sidebarCollapsed);
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(data.settings.sidebarCollapsed));
      }
    } catch (err: unknown) {
      setBootError(err instanceof Error ? err.message : 'Unable to load workspace.');
    }
  };

  useEffect(() => {
    if (firebaseUser) {
      loadProfile();
    }
  }, [firebaseUser]);

  const handleSetTheme = async (next: 'light' | 'dark') => {
    setTheme(next);
    if (bundle) {
      setBundle((prev) =>
        prev ? { ...prev, settings: { ...prev.settings, theme: next } } : prev,
      );
      try {
        await api.updateSettings({ theme: next });
      } catch {
        // Keep local preference applied
      }
    }
  };

  const handleToggleCollapse = async () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
    if (bundle) {
      try {
        await api.updateSettings({ sidebarCollapsed: next });
      } catch {
        // Keep local preference applied
      }
    }
  };

  const handleNavigate = (page: PageId, subTab?: string) => {
    if (page === 'processor' && subTab) {
      setProcessorTab(subTab as ProcessorTab);
    }
    setActivePage(page);
  };

  const handleLogout = async () => {
    await logOut();
    setBundle(null);
    setActivePage('dashboard');
  };

  const triggerDataRefresh = () => setRefreshKey((k) => k + 1);

  if (!authReady) {
    return <FullScreenBootSkeleton label="Initializing secure session..." />;
  }

  if (isAdminRoute) {
    if (bootError && firebaseUser) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-md w-full p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Unable to verify administrator session
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">{bootError}</p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={loadProfile}
                className="px-4 py-2 rounded-lg bg-teal-700 text-white text-sm font-medium cursor-pointer"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <Suspense fallback={<FullScreenBootSkeleton label="Loading administrator console..." />}>
        <AdminPortalView
          isSignedIn={Boolean(firebaseUser)}
          currentUser={bundle?.user ?? null}
          theme={theme}
          onToggleTheme={() => handleSetTheme(theme === 'dark' ? 'light' : 'dark')}
          onExitAdmin={() => navigateRoute('/')}
          onLogout={handleLogout}
        />
      </Suspense>
    );
  }

  if (!firebaseUser) {
    return <AuthGate onOpenAdminPortal={() => navigateRoute('/admin')} />;
  }

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
        <div className="max-w-md w-full p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Unable to load workspace
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">{bootError}</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={loadProfile}
              className="px-4 py-2 rounded-lg bg-teal-700 text-white text-sm font-medium cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!bundle) {
    return <FullScreenBootSkeleton label="Loading your attendance workspace..." />;
  }

  return (
    <SidebarLayout
      activePage={activePage}
      onNavigate={handleNavigate}
      collapsed={sidebarCollapsed}
      onToggleCollapse={handleToggleCollapse}
      theme={theme}
      onToggleTheme={() => handleSetTheme(theme === 'dark' ? 'light' : 'dark')}
      onLogout={handleLogout}
      username={bundle.user.displayName || bundle.user.username}
      email={bundle.user.email}
      isAdmin={bundle.user.role === 'admin'}
      onOpenAdmin={() => navigateRoute('/admin')}
      refreshKey={refreshKey}
    >
      <Suspense fallback={<WorkspaceModuleSkeleton />}>
        {activePage === 'dashboard' && (
          <DashboardView onNavigate={handleNavigate} refreshKey={refreshKey} />
        )}

        {activePage === 'records' && (
          <AttendanceRecordsView
            schedule={bundle.schedule}
            firstCutoffEnd={bundle.settings.firstCutoffEnd}
            refreshKey={refreshKey}
            onDataChanged={triggerDataRefresh}
          />
        )}

        {activePage === 'anomalies' && (
          <AnomalyCenterView
            refreshKey={refreshKey}
            onGoToRecords={() => setActivePage('records')}
            onDataChanged={triggerDataRefresh}
          />
        )}

        {activePage === 'processor' && (
          <AttendanceProcessorView
            key={processorTab}
            initialTab={processorTab}
            schedule={bundle.schedule}
            cfs={bundle.cfs}
            onRecordsSaved={triggerDataRefresh}
            onOpenCfsSettings={() => setActivePage('cfs')}
          />
        )}

        {activePage === 'cfs' && (
          <CfsIntegrationView
            cfs={bundle.cfs}
            cfsEncryptionConfigured={bundle.cfsEncryptionConfigured}
            onCfsUpdated={(cfs) => setBundle((prev) => (prev ? { ...prev, cfs } : prev))}
            onGoToCfsProcessor={() => handleNavigate('processor', 'cfs')}
          />
        )}

        {activePage === 'reports' && (
          <CutoffReportsView
            firstCutoffEnd={bundle.settings.firstCutoffEnd}
            username={bundle.user.displayName || bundle.user.username}
            refreshKey={refreshKey}
          />
        )}

        {activePage === 'exports' && (
          <ExportHistoryView
            refreshKey={refreshKey}
            onGoToReports={() => setActivePage('reports')}
            onGoToOtForms={() => setActivePage('ot-forms')}
          />
        )}

        {activePage === 'ot-forms' && (
          <OtFormsView
            firstCutoffEnd={bundle.settings.firstCutoffEnd}
            defaultEmployeeName={bundle.user.displayName || bundle.user.username}
            defaultPosition={bundle.user.position ?? undefined}
            defaultSupervisor={bundle.user.supervisorName ?? undefined}
            schedule={bundle.schedule}
            refreshKey={refreshKey}
          />
        )}

        {activePage === 'calendar' && (
          <CalendarView
            refreshKey={refreshKey}
            onAddAttendance={() => handleNavigate('processor', 'manual')}
          />
        )}

        {activePage === 'settings' && (
          <SettingsView
            theme={theme}
            onSetTheme={handleSetTheme}
            schedule={bundle.schedule}
            settings={bundle.settings}
            cfs={bundle.cfs}
            onScheduleUpdated={(schedule) => {
              setBundle((prev) => (prev ? { ...prev, schedule } : prev));
              triggerDataRefresh();
            }}
            onSettingsUpdated={(settings) => {
              setBundle((prev) => (prev ? { ...prev, settings } : prev));
              triggerDataRefresh();
            }}
            onOpenCfs={() => setActivePage('cfs')}
            onOpenAccount={() => setActivePage('account')}
            onLogout={handleLogout}
          />
        )}

        {activePage === 'account' && (
          <AccountView
            user={bundle.user}
            onUserUpdated={(user) => setBundle((prev) => (prev ? { ...prev, user } : prev))}
            onLogout={handleLogout}
          />
        )}
      </Suspense>
    </SidebarLayout>
  );
}
