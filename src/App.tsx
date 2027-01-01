import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, logOut } from './lib/firebase';
import { api, type ProfileBundle } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { SidebarLayout, type PageId } from './components/SidebarLayout';
import { DashboardView } from './components/DashboardView';
import {
  AttendanceProcessorView,
  type ProcessorTab,
} from './components/AttendanceProcessorView';
import { AttendanceRecordsView } from './components/AttendanceRecordsView';
import { CfsIntegrationView } from './components/CfsIntegrationView';
import { CutoffReportsView } from './components/CutoffReportsView';
import { OtFormsView } from './components/OtFormsView';
import { CalendarView } from './components/CalendarView';
import { SettingsView } from './components/SettingsView';
import { AccountView } from './components/AccountView';

const THEME_STORAGE_KEY = 'chronolog_theme';
const SIDEBAR_STORAGE_KEY = 'chronolog_sidebar_collapsed';

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [bundle, setBundle] = useState<ProfileBundle | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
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
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Initializing session...
      </div>
    );
  }

  if (!firebaseUser) {
    return <AuthGate />;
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
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Loading your attendance workspace...
      </div>
    );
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
    >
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

      {activePage === 'ot-forms' && (
        <OtFormsView
          firstCutoffEnd={bundle.settings.firstCutoffEnd}
          defaultEmployeeName={bundle.user.displayName || bundle.user.username}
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
    </SidebarLayout>
  );
}
