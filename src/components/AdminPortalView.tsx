import { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  LayoutDashboard,
  Users,
  ClipboardList,
  CloudDownload,
  History,
  ArrowLeft,
  LogOut,
  Sun,
  Moon,
  RefreshCw,
  Search,
  Lock,
  ArrowRight,
  Menu,
  X,
  Trash2,
  UserCheck,
  UserX,
  Save,
  RotateCcw,
  FileClock,
  DatabaseBackup,
  Download,
  Pencil,
  AlertTriangle,
  FileSpreadsheet,
} from 'lucide-react';
import { signInWithGoogle, signInWithGooglePopup } from '../lib/firebase';
import {
  adminApi,
  type AdminAttendanceRow,
  type AdminAuditLogItem,
  type AdminImportRow,
  type AdminOverviewPayload,
  type AdminUserDetailPayload,
  type AdminUserSummary,
  type UserAccount,
} from '../lib/api';
import {
  formatMinutesShort,
  formatTimeDisplay,
  SHIFT_PRESETS,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine';
import {
  AdminBackupsSecurityPanel,
  AdminCutoffsPanel,
  AdminRevisionsPanel,
} from './AdminPhase2Panels';
import { AdminAnomaliesPanel, AdminExportsPanel } from './AdminPhase3Panels';
import { useDebouncedValue } from '../lib/useDebouncedValue';

type AdminSection =
  | 'overview'
  | 'users'
  | 'attendance'
  | 'anomalies'
  | 'cutoffs'
  | 'revisions'
  | 'imports'
  | 'exports'
  | 'audit'
  | 'backups';

interface AdminPortalViewProps {
  isSignedIn: boolean;
  currentUser: UserAccount | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onExitAdmin: () => void;
  onLogout: () => void;
}

const WEEKDAY_ROWS: Array<{ idx: number; label: string }> = [
  { idx: 1, label: 'Mon' },
  { idx: 2, label: 'Tue' },
  { idx: 3, label: 'Wed' },
  { idx: 4, label: 'Thu' },
  { idx: 5, label: 'Fri' },
  { idx: 6, label: 'Sat' },
  { idx: 0, label: 'Sun' },
];

const NAV_ITEMS: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Users & Access', icon: Users },
  { id: 'attendance', label: 'Attendance Ledger', icon: ClipboardList },
  { id: 'anomalies', label: 'Anomaly Monitor', icon: AlertTriangle },
  { id: 'cutoffs', label: 'Payroll Cutoffs', icon: Lock },
  { id: 'revisions', label: 'Revision History', icon: FileClock },
  { id: 'imports', label: 'Imports & Sync', icon: CloudDownload },
  { id: 'exports', label: 'Export History', icon: FileSpreadsheet },
  { id: 'audit', label: 'Audit Log', icon: History },
  { id: 'backups', label: 'Backups & Security', icon: DatabaseBackup },
];

const SECTION_TITLES: Record<AdminSection, string> = {
  overview: 'System Overview',
  users: 'Users & Access Control',
  attendance: 'Organization Attendance Ledger',
  anomalies: 'Organization Anomaly Monitor',
  cutoffs: 'Payroll Cutoff Locking',
  revisions: 'Attendance Revision History',
  imports: 'Imports & CFS Sync History',
  exports: 'Organization Export History',
  audit: 'Security Audit Log',
  backups: 'Encrypted Backups & Key Security',
};

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function statusTextColor(status: string): string {
  switch (status) {
    case 'Present':
    case 'Overtime':
    case 'saved':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Late':
    case 'Undertime':
    case 'previewed':
      return 'text-amber-700 dark:text-amber-400';
    case 'Incomplete':
    case 'Absent':
    case 'failed':
      return 'text-red-700 dark:text-red-400';
    case 'Rest Day':
      return 'text-teal-700 dark:text-teal-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

function AdminSignInScreen({ onExitAdmin }: { onExitAdmin: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSignIn = async (mode: 'direct' | 'firebase-popup') => {
    setLoading(true);
    setError(null);
    try {
      if (mode === 'direct') {
        await signInWithGoogle();
      } else {
        await signInWithGooglePopup();
      }
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : '';
      if (rawMsg.includes('popup-closed-by-user')) {
        setError('Sign-in window was closed before completion. Please try again.');
      } else if (rawMsg.includes('popup-blocked')) {
        setError('Your browser blocked the sign-in popup. Please allow popups and try again.');
      } else {
        setError(rawMsg || 'Unable to complete administrator sign-in.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-8 space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-slate-900 dark:bg-teal-700 text-white flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display text-base font-bold tracking-tight">ChronoLog Admin</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Restricted Control Portal</p>
            </div>
          </div>
          <Lock className="w-4 h-4 text-slate-400" />
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
            Administrator Sign-In
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Sign in with your authorized Google Administrator account. Role permissions are verified
            on the server before granting console access.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => runSignIn('direct')}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <span>{loading ? 'Verifying account...' : 'Sign in with Google'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => runSignIn('firebase-popup')}
            disabled={loading}
            className="w-full text-center text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2 cursor-pointer disabled:opacity-60"
          >
            Having trouble? Try standard Firebase popup sign-in
          </button>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={onExitAdmin}
            className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Employee Workspace</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function AdminAccessDeniedScreen({
  email,
  onExitAdmin,
  onLogout,
}: {
  email: string;
  onExitAdmin: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-8 space-y-5">
        <div className="w-10 h-10 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400 flex items-center justify-center">
          <Lock className="w-5 h-5" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Administrator Access Required
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Your signed-in account (<span className="font-mono text-slate-900 dark:text-slate-200">{email}</span>) does
            not have administrator privileges. Ask an existing administrator to grant access, or sign
            in with an authorized admin account.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onExitAdmin}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Workspace</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>Switch Account</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function AdminPortalView({
  isSignedIn,
  currentUser,
  theme,
  onToggleTheme,
  onExitAdmin,
  onLogout,
}: AdminPortalViewProps) {
  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileOpen, setMobileOpen] = useState(false);

  // Data states
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [usersList, setUsersList] = useState<AdminUserSummary[]>([]);
  const [attendanceRows, setAttendanceRows] = useState<AdminAttendanceRow[]>([]);
  const [importRows, setImportRows] = useState<AdminImportRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const debouncedUserSearch = useDebouncedValue(userSearch, 240);
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'admin' | 'user'>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');

  const [attUserFilter, setAttUserFilter] = useState<string>('all');
  const [attStatusFilter, setAttStatusFilter] = useState<string>('all');
  const [attStartDate, setAttStartDate] = useState('');
  const [attEndDate, setAttEndDate] = useState('');
  const [attSearch, setAttSearch] = useState('');
  const debouncedAttSearch = useDebouncedValue(attSearch, 240);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [editRecord, setEditRecord] = useState<AdminAttendanceRow | null>(null);
  const [editTimeIn, setEditTimeIn] = useState('');
  const [editTimeOut, setEditTimeOut] = useState('');
  const [editSchedIn, setEditSchedIn] = useState('');
  const [editSchedOut, setEditSchedOut] = useState('');
  const [editRestDay, setEditRestDay] = useState(false);
  const [editNotes, setEditNotes] = useState('');
  const [editReason, setEditReason] = useState('');

  const [auditFilter, setAuditFilter] = useState<string>('all');
  const [auditTargetFilter, setAuditTargetFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState<string>('');
  const debouncedAuditSearch = useDebouncedValue(auditSearch, 240);
  const [auditStartDate, setAuditStartDate] = useState<string>('');
  const [auditEndDate, setAuditEndDate] = useState<string>('');
  const [exportingAudit, setExportingAudit] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // User Inspector Modal
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [userDetail, setUserDetail] = useState<AdminUserDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [savingAction, setSavingAction] = useState(false);
  const [editSchedule, setEditSchedule] = useState<WorkScheduleConfig | null>(null);
  const [recalcOnSave, setRecalcOnSave] = useState(true);
  const [editProfile, setEditProfile] = useState({
    displayName: '',
    employeeCode: '',
    department: '',
    position: '',
    supervisorName: '',
    employmentStatus: 'active',
    hireDate: '',
  });

  const isAuthorizedAdmin = Boolean(isSignedIn && currentUser?.role === 'admin' && !currentUser.isSuspended);

  const loadSectionData = useCallback(async (targetSection: AdminSection) => {
    if (!isAuthorizedAdmin) return;
    setLoading(true);
    setError(null);
    try {
      if (targetSection === 'overview') {
        const data = await adminApi.getOverview();
        setOverview(data);
      } else if (targetSection === 'users') {
        const data = await adminApi.listUsers({
          q: debouncedUserSearch,
          role: userRoleFilter,
          status: userStatusFilter,
        });
        setUsersList(data.users);
      } else if (targetSection === 'attendance') {
        const [attData, usersData] = await Promise.all([
          adminApi.listAttendance({
            userId: attUserFilter !== 'all' ? Number(attUserFilter) : undefined,
            status: attStatusFilter,
            startDate: attStartDate || undefined,
            endDate: attEndDate || undefined,
            q: debouncedAttSearch || undefined,
          }),
          usersList.length === 0 ? adminApi.listUsers() : Promise.resolve(null),
        ]);
        setAttendanceRows(attData.records);
        if (usersData) setUsersList(usersData.users);
      } else if (
        targetSection === 'cutoffs' ||
        targetSection === 'revisions' ||
        targetSection === 'anomalies' ||
        targetSection === 'exports'
      ) {
        if (usersList.length === 0) {
          const usersData = await adminApi.listUsers();
          setUsersList(usersData.users);
        }
      } else if (targetSection === 'imports') {
        const data = await adminApi.listImports();
        setImportRows(data.imports);
      } else if (targetSection === 'audit') {
        const data = await adminApi.listAuditLogs({
          action: auditFilter,
          targetType: auditTargetFilter,
          q: debouncedAuditSearch.trim() || undefined,
          startDate: auditStartDate || undefined,
          endDate: auditEndDate || undefined,
        });
        setAuditLogs(data.logs);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load admin data.');
    } finally {
      setLoading(false);
    }
  }, [
    isAuthorizedAdmin,
    debouncedUserSearch,
    userRoleFilter,
    userStatusFilter,
    attUserFilter,
    attStatusFilter,
    attStartDate,
    attEndDate,
    debouncedAttSearch,
    auditFilter,
    auditTargetFilter,
    debouncedAuditSearch,
    auditStartDate,
    auditEndDate,
    usersList.length,
  ]);

  useEffect(() => {
    if (isAuthorizedAdmin) {
      loadSectionData(section);
    }
  }, [isAuthorizedAdmin, section, loadSectionData]);

  const openUserInspector = async (userId: number) => {
    setSelectedUserId(userId);
    setDetailLoading(true);
    setUserDetail(null);
    setEditSchedule(null);
    setNotice(null);
    try {
      const detail = await adminApi.getUserDetail(userId);
      setUserDetail(detail);
      setEditSchedule(detail.schedule);
      setEditProfile({
        displayName: detail.user.displayName || '',
        employeeCode: detail.user.employeeCode || '',
        department: detail.user.department || '',
        position: detail.user.position || '',
        supervisorName: detail.user.supervisorName || '',
        employmentStatus: detail.user.employmentStatus || 'active',
        hireDate: detail.user.hireDate || '',
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load user details.');
      setSelectedUserId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSaveEmployeeProfile = async () => {
    if (!userDetail) return;
    setSavingAction(true);
    setError(null);
    try {
      const res = await adminApi.updateUserProfile(userDetail.user.id, {
        displayName: editProfile.displayName.trim(),
        employeeCode: editProfile.employeeCode.trim() || null,
        department: editProfile.department.trim() || null,
        position: editProfile.position.trim() || null,
        supervisorName: editProfile.supervisorName.trim() || null,
        employmentStatus: editProfile.employmentStatus,
        hireDate: editProfile.hireDate.trim() || null,
      });
      setUserDetail((prev) => (prev ? { ...prev, user: res.user } : prev));
      setNotice(`Updated employee profile for ${res.user.email}.`);
      await loadSectionData(section);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save employee profile.');
    } finally {
      setSavingAction(false);
    }
  };

  const handleToggleRole = async (user: UserAccount) => {
    const nextRole = user.role === 'admin' ? 'user' : 'admin';
    setSavingAction(true);
    setError(null);
    try {
      const res = await adminApi.updateUserRole(user.id, nextRole);
      setUserDetail((prev) => (prev ? { ...prev, user: res.user } : prev));
      setNotice(`Updated ${res.user.email} to ${nextRole === 'admin' ? 'Administrator' : 'Standard User'}.`);
      await loadSectionData(section);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update role.');
    } finally {
      setSavingAction(false);
    }
  };

  const handleToggleSuspend = async (user: UserAccount) => {
    const nextSuspended = !user.isSuspended;
    setSavingAction(true);
    setError(null);
    try {
      const res = await adminApi.updateUserStatus(user.id, nextSuspended);
      setUserDetail((prev) => (prev ? { ...prev, user: res.user } : prev));
      setNotice(nextSuspended ? `Suspended ${res.user.email}.` : `Reactivated ${res.user.email}.`);
      await loadSectionData(section);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update account status.');
    } finally {
      setSavingAction(false);
    }
  };

  const handleSaveUserSchedule = async () => {
    if (!userDetail || !editSchedule) return;
    setSavingAction(true);
    setError(null);
    try {
      const res = await adminApi.updateUserSchedule(userDetail.user.id, {
        ...editSchedule,
        recalculateExisting: recalcOnSave,
      });
      setUserDetail((prev) => (prev ? { ...prev, schedule: res.schedule } : prev));
      setEditSchedule(res.schedule);
      setNotice(
        `Saved work schedule for ${userDetail.user.email}${res.recalculated > 0 ? ` and recalculated ${res.recalculated} records` : ''}${res.skippedLocked && res.skippedLocked > 0 ? ` (${res.skippedLocked} locked cutoff record${res.skippedLocked === 1 ? '' : 's'} preserved)` : ''}.`,
      );
      await loadSectionData(section);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update user schedule.');
    } finally {
      setSavingAction(false);
    }
  };

  const openEditAttendance = (row: AdminAttendanceRow) => {
    setEditRecord(row);
    setEditTimeIn(row.timeIn ? row.timeIn.slice(0, 5) : '');
    setEditTimeOut(row.timeOut ? row.timeOut.slice(0, 5) : '');
    setEditSchedIn(row.scheduledTimeIn ? row.scheduledTimeIn.slice(0, 5) : '');
    setEditSchedOut(row.scheduledTimeOut ? row.scheduledTimeOut.slice(0, 5) : '');
    setEditRestDay(Boolean(row.isRestDay));
    setEditNotes(row.notes || '');
    setEditReason('');
  };

  const handleSaveAdminAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRecord) return;
    if (editReason.trim().length < 5) {
      setError('Please enter a reason for this admin edit (at least 5 characters).');
      return;
    }
    setSavingAction(true);
    setError(null);
    try {
      await adminApi.updateAttendance(editRecord.id, {
        timeIn: editTimeIn.trim() || null,
        timeOut: editTimeOut.trim() || null,
        scheduledTimeIn: editSchedIn.trim() || null,
        scheduledTimeOut: editSchedOut.trim() || null,
        isRestDayOverride: editRestDay,
        notes: editNotes.trim(),
        reason: editReason.trim(),
      });
      setEditRecord(null);
      setNotice(
        `Updated attendance record #${editRecord.id} (${editRecord.workDate}) and logged the change in Revision History and Audit Log.`,
      );
      await loadSectionData('attendance');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update attendance record.');
    } finally {
      setSavingAction(false);
    }
  };

  const handleDeleteAttendance = async (recordId: number) => {
    setSavingAction(true);
    setError(null);
    try {
      await adminApi.deleteAttendance(recordId, deleteReason.trim() || undefined);
      setConfirmDeleteId(null);
      setDeleteReason('');
      setAttendanceRows((prev) => prev.filter((r) => r.id !== recordId));
      setNotice(
        `Removed attendance record #${recordId} and recorded entry in Revision History and Audit Log.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to delete record.');
    } finally {
      setSavingAction(false);
    }
  };

  const handleExportAuditLogs = async () => {
    setExportingAudit(true);
    setError(null);
    try {
      await adminApi.downloadAuditLogsExcel({
        action: auditFilter,
        targetType: auditTargetFilter,
      });
      setNotice('Exported filtered Audit Log workbook (.xlsx).');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to export audit logs.');
    } finally {
      setExportingAudit(false);
    }
  };

  if (!isSignedIn) {
    return <AdminSignInScreen onExitAdmin={onExitAdmin} />;
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Verifying administrator permissions...
      </div>
    );
  }

  if (currentUser.role !== 'admin' || currentUser.isSuspended) {
    return (
      <AdminAccessDeniedScreen
        email={currentUser.email}
        onExitAdmin={onExitAdmin}
        onLogout={onLogout}
      />
    );
  }

  const renderSidebarNav = (isMobile: boolean) => (
    <>
      <nav className="flex-1 min-h-0 p-3 space-y-1 overflow-y-auto" aria-label="Admin navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setNotice(null);
                if (isMobile) setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer whitespace-nowrap transition-colors ${
                active
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 shrink-0 bg-white dark:bg-slate-900">
        <div className="px-3 py-1.5 min-w-0">
          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {currentUser.displayName || currentUser.username}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            Admin · {currentUser.email}
          </p>
        </div>
        <button
          type="button"
          onClick={onExitAdmin}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Return to Workspace</span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Logout</span>
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col sticky top-0 h-dvh w-[256px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="h-16 px-4 shrink-0 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-teal-700 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-base tracking-tight whitespace-nowrap">
            ChronoLog Admin
          </span>
        </div>
        {renderSidebarNav(false)}
      </aside>

      {/* Mobile Drawer */}
      <div
        aria-hidden={!mobileOpen}
        className={`fixed inset-0 z-50 lg:hidden flex transition-[visibility] duration-300 ${
          mobileOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
        }`}
      >
        <div
          className={`fixed inset-0 bg-slate-950/50 transition-opacity duration-300 ${
            mobileOpen ? 'opacity-100' : 'opacity-0'
          }`}
          onClick={() => setMobileOpen(false)}
        />
        <aside
          className={`relative z-10 w-72 max-w-[85vw] h-dvh flex flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-transform duration-300 ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="h-16 px-4 shrink-0 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-teal-700 text-white flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <span className="font-display font-bold text-base">ChronoLog Admin</span>
            </div>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close admin menu"
              className="p-2 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          {renderSidebarNav(true)}
        </aside>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open admin menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden md:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">
                Admin Console
              </span>
              <span className="hidden md:inline text-slate-300 dark:text-slate-700">/</span>
              <h1 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
                {SECTION_TITLES[section]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setRefreshSignal((s) => s + 1);
                loadSectionData(section);
              }}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-4"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-xs underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {notice && (
            <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-4">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-xs underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* OVERVIEW SECTION */}
          {section === 'overview' && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Registered Accounts
                  </p>
                  <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                    {overview?.metrics.totalUsers ?? '—'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {overview
                      ? `${overview.metrics.adminCount} admin · ${overview.metrics.suspendedCount} suspended`
                      : 'Loading...'}
                  </p>
                </div>

                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Attendance Records
                  </p>
                  <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                    {overview?.metrics.totalRecords ?? '—'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {overview
                      ? `${overview.metrics.totalRawLogs} raw punches · ${overview.metrics.restDayShifts} rest-day shifts`
                      : 'Loading...'}
                  </p>
                </div>

                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Total Overtime Logged
                  </p>
                  <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                    {overview ? formatMinutesShort(overview.metrics.totalOvertimeMinutes) : '—'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {overview
                      ? `${overview.metrics.lateCount} late · ${overview.metrics.incompleteCount} incomplete`
                      : 'Loading...'}
                  </p>
                </div>

                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Data Protection &amp; Backups
                  </p>
                  <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                    {overview
                      ? `${overview.metrics.lockedCutoffs ?? 0} locked`
                      : '—'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {overview
                      ? `${overview.metrics.totalRevisions ?? 0} revisions · ${overview.metrics.totalBackups ?? 0} backups · ${overview.metrics.totalExports ?? 0} exports`
                      : 'Loading...'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                    <div>
                      <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                        Recent Attendance Activity
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Latest shifts recorded across all accounts
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('attendance')}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      View full ledger
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-4 font-medium">User</th>
                          <th className="py-2.5 px-4 font-medium">Date</th>
                          <th className="py-2.5 px-4 font-medium">In / Out</th>
                          <th className="py-2.5 px-4 font-medium text-right">Worked</th>
                          <th className="py-2.5 px-4 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {overview?.recentAttendance.map((row) => (
                          <tr
                            key={row.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-2.5 px-4">
                              <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[170px]">
                                {row.userName || row.username}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[170px]">
                                {row.userEmail}
                              </p>
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {row.workDate}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {formatTimeDisplay(row.timeIn)} – {formatTimeDisplay(row.timeOut)}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              {formatMinutesShort(row.workingMinutes)}
                            </td>
                            <td className={`py-2.5 px-4 text-xs font-medium whitespace-nowrap ${statusTextColor(row.status)}`}>
                              {row.status}
                            </td>
                          </tr>
                        ))}
                        {overview && overview.recentAttendance.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-8 px-4 text-center text-sm text-slate-500">
                              No attendance records logged yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                    <div>
                      <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                        Recent Security Audit
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Role, suspension, schedule, and deletion events
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('audit')}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      View all
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {overview?.recentAudit.map((item) => (
                      <div key={item.id} className="px-5 py-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono text-teal-700 dark:text-teal-400">
                            {item.action}
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatDateTimeShort(item.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm text-slate-800 dark:text-slate-200">{item.summary}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          By {item.actorEmail}
                        </p>
                      </div>
                    ))}
                    {overview && overview.recentAudit.length === 0 && (
                      <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                        No administrative changes recorded yet. Role updates, suspensions, and
                        schedule edits are automatically audited here.
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* USERS & ACCESS SECTION */}
          {section === 'users' && (
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, email, employee ID, department, position, or Bio ID..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                    {(['all', 'admin', 'user'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setUserRoleFilter(r)}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                          userRoleFilter === r
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {r === 'all' ? 'All Roles' : r === 'admin' ? 'Admins' : 'Users'}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                    {(['all', 'active', 'suspended'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setUserStatusFilter(s)}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                          userStatusFilter === s
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {s === 'all' ? 'All Status' : s === 'active' ? 'Active' : 'Suspended'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-3 px-4 font-medium">Account</th>
                        <th className="py-3 px-4 font-medium">Role &amp; Access</th>
                        <th className="py-3 px-4 font-medium">Schedule</th>
                        <th className="py-3 px-4 font-medium text-right">Records</th>
                        <th className="py-3 px-4 font-medium">CFS Portal</th>
                        <th className="py-3 px-4 font-medium">Last Login</th>
                        <th className="py-3 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {usersList.map((u) => (
                        <tr
                          key={u.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900 dark:text-white">
                              {u.displayName || u.username}
                              {u.employeeCode && (
                                <span className="ml-1.5 font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                                  #{u.employeeCode}
                                </span>
                              )}
                              {u.id === currentUser.id && (
                                <span className="ml-1.5 text-xs font-normal text-slate-400">
                                  (You)
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">{u.email}</p>
                            {(u.department || u.position) && (
                              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                {[u.position, u.department].filter(Boolean).join(' · ')}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            <div>
                              <span
                                className={
                                  u.role === 'admin'
                                    ? 'font-semibold text-teal-700 dark:text-teal-400'
                                    : 'text-slate-700 dark:text-slate-300'
                                }
                              >
                                {u.role === 'admin' ? 'Administrator' : 'User'}
                              </span>
                              <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                              <span
                                className={
                                  u.isSuspended
                                    ? 'font-semibold text-red-700 dark:text-red-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {u.isSuspended ? 'Suspended' : 'Active'}
                              </span>
                            </div>
                            {u.employmentStatus && u.employmentStatus !== 'active' && (
                              <div className="text-slate-500 dark:text-slate-400 capitalize mt-0.5">
                                {u.employmentStatus.replace('_', ' ')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            <span className="font-mono tabular-nums">
                              {u.schedule.regularTimeIn} – {u.schedule.regularTimeOut}
                            </span>
                            {u.schedule.customDayCount > 0 && (
                              <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                                · +{u.schedule.customDayCount} custom day
                                {u.schedule.customDayCount > 1 ? 's' : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {u.stats.recordCount} shifts
                            <div className="text-slate-400">{u.stats.rawLogCount} logs</div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {u.cfs.connected ? (
                              <span>
                                {u.cfs.cfsUsernameHint || 'Connected'}
                                {u.cfs.bioId ? ` · Bio ${u.cfs.bioId}` : ''}
                              </span>
                            ) : (
                              <span>Not linked</span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatDateTimeShort(u.lastLoginAt || u.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openUserInspector(u.id)}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Manage
                            </button>
                          </td>
                        </tr>
                      ))}
                      {!loading && usersList.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-10 px-4 text-center text-sm text-slate-500">
                            No accounts match the active filters.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ATTENDANCE LEDGER SECTION */}
          {section === 'attendance' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={attSearch}
                    onChange={(e) => setAttSearch(e.target.value)}
                    placeholder="Search user, date, note..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>

                <select
                  value={attUserFilter}
                  onChange={(e) => setAttUserFilter(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                >
                  <option value="all">All Accounts</option>
                  {usersList.map((u) => (
                    <option key={u.id} value={String(u.id)}>
                      {u.displayName || u.username} ({u.email})
                    </option>
                  ))}
                </select>

                <select
                  value={attStatusFilter}
                  onChange={(e) => setAttStatusFilter(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                >
                  <option value="all">All Statuses</option>
                  <option value="Present">Present</option>
                  <option value="Overtime">Overtime</option>
                  <option value="Late">Late</option>
                  <option value="Undertime">Undertime</option>
                  <option value="Rest Day">Rest Day</option>
                  <option value="Incomplete">Incomplete</option>
                </select>

                <input
                  type="date"
                  value={attStartDate}
                  onChange={(e) => setAttStartDate(e.target.value)}
                  aria-label="Start date"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                />

                <input
                  type="date"
                  value={attEndDate}
                  onChange={(e) => setAttEndDate(e.target.value)}
                  aria-label="End date"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                />
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-3 px-4 font-medium">User</th>
                        <th className="py-3 px-4 font-medium">Work Date</th>
                        <th className="py-3 px-4 font-medium">Time In / Out</th>
                        <th className="py-3 px-4 font-medium text-right">Worked</th>
                        <th className="py-3 px-4 font-medium text-right">Valid OT</th>
                        <th className="py-3 px-4 font-medium text-right">Late</th>
                        <th className="py-3 px-4 font-medium">Status · Source</th>
                        <th className="py-3 px-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {attendanceRows.map((row) => (
                        <tr
                          key={row.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[180px]">
                              {row.userName || row.username}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                              {row.userEmail}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs whitespace-nowrap">
                            {row.workDate}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs whitespace-nowrap">
                            {formatTimeDisplay(row.timeIn)} – {formatTimeDisplay(row.timeOut)}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-right whitespace-nowrap">
                            {formatMinutesShort(row.workingMinutes)}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-right whitespace-nowrap">
                            {row.validOvertimeMinutes > 0
                              ? formatMinutesShort(row.validOvertimeMinutes)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-right whitespace-nowrap">
                            {row.lateMinutes > 0 ? `${row.lateMinutes}m` : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                            <span className={`font-medium ${statusTextColor(row.status)}`}>
                              {row.status}
                            </span>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                            <span className="text-slate-500 dark:text-slate-400">{row.source}</span>
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {confirmDeleteId === row.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={deleteReason}
                                  onChange={(e) => setDeleteReason(e.target.value)}
                                  placeholder="Reason (optional)"
                                  className="w-32 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={savingAction}
                                  onClick={() => handleDeleteAttendance(row.id)}
                                  className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-medium cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    setDeleteReason('');
                                  }}
                                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditAttendance(row)}
                                  title="Edit record"
                                  aria-label={`Edit record ${row.workDate}`}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(row.id);
                                    setDeleteReason('');
                                  }}
                                  title="Delete record"
                                  aria-label={`Delete record ${row.workDate}`}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                      {!loading && attendanceRows.length === 0 && (
                        <tr>
                          <td colSpan={8} className="py-10 px-4 text-center text-sm text-slate-500">
                            No attendance records found for the current filters.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* IMPORTS & SYNC SECTION */}
          {section === 'imports' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-medium">Timestamp</th>
                      <th className="py-3 px-4 font-medium">User</th>
                      <th className="py-3 px-4 font-medium">Source &amp; Reference</th>
                      <th className="py-3 px-4 font-medium text-right">Extracted</th>
                      <th className="py-3 px-4 font-medium text-right">Saved</th>
                      <th className="py-3 px-4 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {importRows.map((imp) => (
                      <tr
                        key={imp.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatDateTimeShort(imp.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {imp.userName || imp.username}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {imp.userEmail}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                          <span className="font-medium uppercase">{imp.source}</span>
                          {imp.fileName && <span className="ml-1.5 text-slate-500">· {imp.fileName}</span>}
                          {imp.bioId && <span className="ml-1.5 text-slate-500">· Bio {imp.bioId}</span>}
                          {imp.dateRangeStart && imp.dateRangeEnd && (
                            <div className="font-mono text-slate-400 mt-0.5">
                              {imp.dateRangeStart} to {imp.dateRangeEnd}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-right">
                          {imp.extractedTimestamps}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-right">
                          {imp.savedRecords} / {imp.processedRecords}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <span className={`font-medium ${statusTextColor(imp.status)}`}>
                            {imp.status}
                          </span>
                          {imp.errorMessage && (
                            <p className="text-red-600 dark:text-red-400 mt-0.5 max-w-xs truncate">
                              {imp.errorMessage}
                            </p>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!loading && importRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 px-4 text-center text-sm text-slate-500">
                          No import batches recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ANOMALY MONITOR SECTION */}
          {section === 'anomalies' && (
            <AdminAnomaliesPanel
              users={usersList}
              onNotify={(msg) => {
                setError(null);
                setNotice(msg);
              }}
              onError={(msg) => setError(msg)}
              refreshSignal={refreshSignal}
            />
          )}

          {/* ORGANIZATION EXPORT HISTORY SECTION */}
          {section === 'exports' && (
            <AdminExportsPanel
              users={usersList}
              onError={(msg) => setError(msg)}
              refreshSignal={refreshSignal}
            />
          )}

          {/* PAYROLL CUTOFFS SECTION */}
          {section === 'cutoffs' && (
            <AdminCutoffsPanel
              users={usersList}
              onNotify={(msg) => {
                setError(null);
                setNotice(msg);
              }}
              onError={(msg) => setError(msg)}
              refreshSignal={refreshSignal}
            />
          )}

          {/* ATTENDANCE REVISION HISTORY SECTION */}
          {section === 'revisions' && (
            <AdminRevisionsPanel
              users={usersList}
              onError={(msg) => setError(msg)}
              refreshSignal={refreshSignal}
            />
          )}

          {/* BACKUPS & KEY SECURITY SECTION */}
          {section === 'backups' && (
            <AdminBackupsSecurityPanel
              onNotify={(msg) => {
                setError(null);
                setNotice(msg);
              }}
              onError={(msg) => setError(msg)}
              refreshSignal={refreshSignal}
            />
          )}

          {/* AUDIT LOG SECTION */}
          {section === 'audit' && (
            <div className="space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Every privileged admin action is logged immutably with actor identity, target, and
                  timestamp.
                </p>
                <button
                  type="button"
                  disabled={exportingAudit}
                  onClick={handleExportAuditLogs}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start lg:self-auto"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportingAudit ? 'Exporting...' : 'Export Excel (.xlsx)'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Search actor, summary, IP..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>

                <select
                  value={auditFilter}
                  onChange={(e) => setAuditFilter(e.target.value)}
                  aria-label="Filter audit logs by action"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                >
                  <option value="all">All Actions</option>
                  <option value="cutoff.locked">Cutoff Locked</option>
                  <option value="cutoff.unlocked">Cutoff Unlocked</option>
                  <option value="attendance.updated">Attendance Edited</option>
                  <option value="attendance.deleted">Attendance Deleted</option>
                  <option value="user.role_updated">Role Changes</option>
                  <option value="user.profile_updated">Employee Profile Updates</option>
                  <option value="user.suspended">Account Suspensions</option>
                  <option value="user.reactivated">Account Reactivations</option>
                  <option value="user.schedule_updated">Schedule Updates</option>
                  <option value="anomaly.updated">Anomaly Status Changes</option>
                  <option value="backup.created">Backup Created</option>
                  <option value="backup.verified">Backup Verified</option>
                  <option value="backup.downloaded">Backup Downloaded</option>
                  <option value="backup.restored">Backup Restored</option>
                  <option value="security.cfs_keys_rotated">CFS Keys Rotated</option>
                  <option value="audit.exported">Audit Log Exported</option>
                </select>

                <select
                  value={auditTargetFilter}
                  onChange={(e) => setAuditTargetFilter(e.target.value)}
                  aria-label="Filter audit logs by category"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                >
                  <option value="all">All Categories</option>
                  <option value="cutoff">Cutoff Periods</option>
                  <option value="attendance">Attendance</option>
                  <option value="anomaly">Anomalies</option>
                  <option value="user">Users</option>
                  <option value="schedule">Schedules</option>
                  <option value="backup">Backups</option>
                  <option value="security">Security</option>
                  <option value="system">System</option>
                </select>

                <input
                  type="date"
                  value={auditStartDate}
                  onChange={(e) => setAuditStartDate(e.target.value)}
                  aria-label="Audit start date"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                />

                <input
                  type="date"
                  value={auditEndDate}
                  onChange={(e) => setAuditEndDate(e.target.value)}
                  aria-label="Audit end date"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                />
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-3 px-4 font-medium">Timestamp</th>
                        <th className="py-3 px-4 font-medium">Admin Actor</th>
                        <th className="py-3 px-4 font-medium">Action · Category</th>
                        <th className="py-3 px-4 font-medium">Summary</th>
                        <th className="py-3 px-4 font-medium">IP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {auditLogs.map((log) => (
                        <tr
                          key={log.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatDateTimeShort(log.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {log.actorEmail}
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            <span className="font-mono text-teal-700 dark:text-teal-400">
                              {log.action}
                            </span>
                            <span className="ml-1.5 text-slate-400">· {log.targetType}</span>
                          </td>
                          <td className="py-3 px-4 text-sm text-slate-700 dark:text-slate-200">
                            {log.summary}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {log.ipAddress || '—'}
                          </td>
                        </tr>
                      ))}
                      {!loading && auditLogs.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-10 px-4 text-center text-sm text-slate-500">
                            No audit log entries match the active filters.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ADMIN ATTENDANCE EDIT MODAL */}
      {editRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]">
          <form
            onSubmit={handleSaveAdminAttendance}
            className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Edit Attendance Record #{editRecord.id}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {editRecord.userEmail} · Work Date {editRecord.workDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditRecord(null)}
                aria-label="Close edit modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Time In</span>
                  <input
                    type="time"
                    value={editTimeIn}
                    onChange={(e) => setEditTimeIn(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Time Out</span>
                  <input
                    type="time"
                    value={editTimeOut}
                    onChange={(e) => setEditTimeOut(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Schedule In Override (optional)
                  </span>
                  <input
                    type="time"
                    value={editSchedIn}
                    onChange={(e) => setEditSchedIn(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Schedule Out Override (optional)
                  </span>
                  <input
                    type="time"
                    value={editSchedOut}
                    onChange={(e) => setEditSchedOut(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editRestDay}
                  onChange={(e) => setEditRestDay(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Treat this shift as a Rest Day (RDOT)</span>
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-slate-600 dark:text-slate-400">Notes</span>
                <input
                  type="text"
                  maxLength={500}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Audit Reason (required, min 5 characters)
                </span>
                <textarea
                  required
                  minLength={5}
                  maxLength={300}
                  rows={2}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="Document why this attendance entry was adjusted by an administrator..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditRecord(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAction || editReason.trim().length < 5}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingAction ? 'Saving...' : 'Save Adjustment'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* USER INSPECTOR & ACCESS CONTROL MODAL */}
      {selectedUserId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  {userDetail ? userDetail.user.displayName || userDetail.user.username : 'Loading account...'}
                </h2>
                {userDetail && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {userDetail.user.email} · ID #{userDetail.user.id} ·{' '}
                    {userDetail.user.role === 'admin' ? 'Administrator' : 'Standard User'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                aria-label="Close user inspector"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {detailLoading || !userDetail || !editSchedule ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  Loading user profile and schedule...
                </div>
              ) : (
                <>
                  {/* Role & Suspension Controls */}
                  <div className="pb-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Access &amp; Role Controls
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {userDetail.user.id === currentUser.id
                          ? 'Self-lockout protection prevents demoting or suspending your own admin account.'
                          : 'Changes take effect immediately and are recorded in the Audit Log.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={savingAction || userDetail.user.id === currentUser.id}
                        onClick={() => handleToggleRole(userDetail.user)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>
                          {userDetail.user.role === 'admin' ? 'Revoke Admin' : 'Make Admin'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={savingAction || userDetail.user.id === currentUser.id}
                        onClick={() => handleToggleSuspend(userDetail.user)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium disabled:opacity-45 cursor-pointer whitespace-nowrap ${
                          userDetail.user.isSuspended
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            : 'bg-red-600 hover:bg-red-700 text-white'
                        }`}
                      >
                        {userDetail.user.isSuspended ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Reactivate Account</span>
                          </>
                        ) : (
                          <>
                            <UserX className="w-3.5 h-3.5" />
                            <span>Suspend Account</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Employee Profile & Metadata Editor */}
                  <div className="pb-5 border-b border-slate-200 dark:border-slate-800 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Employee Profile &amp; Directory Metadata
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Manage HR profile fields used in employee directory filters and OT/RDOT
                          forms.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={savingAction}
                        onClick={handleSaveEmployeeProfile}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{savingAction ? 'Saving...' : 'Save Employee Profile'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Display Name</span>
                        <input
                          type="text"
                          maxLength={120}
                          value={editProfile.displayName}
                          onChange={(e) =>
                            setEditProfile((p) => ({ ...p, displayName: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Employee ID</span>
                        <input
                          type="text"
                          maxLength={40}
                          value={editProfile.employeeCode}
                          onChange={(e) =>
                            setEditProfile((p) => ({ ...p, employeeCode: e.target.value }))
                          }
                          placeholder="e.g., EMP-1042"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">
                          Employment Status
                        </span>
                        <select
                          value={editProfile.employmentStatus}
                          onChange={(e) =>
                            setEditProfile((p) => ({ ...p, employmentStatus: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                        >
                          <option value="active">Active</option>
                          <option value="probationary">Probationary</option>
                          <option value="contract">Contract</option>
                          <option value="on_leave">On Leave</option>
                          <option value="inactive">Inactive</option>
                        </select>
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Department</span>
                        <input
                          type="text"
                          maxLength={80}
                          value={editProfile.department}
                          onChange={(e) =>
                            setEditProfile((p) => ({ ...p, department: e.target.value }))
                          }
                          placeholder="e.g., Operations"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Position / Role</span>
                        <input
                          type="text"
                          maxLength={100}
                          value={editProfile.position}
                          onChange={(e) =>
                            setEditProfile((p) => ({ ...p, position: e.target.value }))
                          }
                          placeholder="e.g., Software Engineer"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">
                          Supervisor / Approver
                        </span>
                        <input
                          type="text"
                          maxLength={100}
                          value={editProfile.supervisorName}
                          onChange={(e) =>
                            setEditProfile((p) => ({ ...p, supervisorName: e.target.value }))
                          }
                          placeholder="e.g., Maria Santos"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Hire Date</span>
                        <input
                          type="date"
                          value={editProfile.hireDate}
                          onChange={(e) =>
                            setEditProfile((p) => ({ ...p, hireDate: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Flexible Weekly Schedule Editor */}
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Work Schedule &amp; Flexible Daily Shifts
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Configure default shift hours and per-weekday overrides for this account.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {SHIFT_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setEditSchedule((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      regularTimeIn: preset.timeIn,
                                      regularTimeOut: preset.timeOut,
                                    }
                                  : prev,
                              )
                            }
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Default Time In</span>
                        <input
                          type="time"
                          value={editSchedule.regularTimeIn}
                          onChange={(e) =>
                            setEditSchedule({ ...editSchedule, regularTimeIn: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Default Time Out</span>
                        <input
                          type="time"
                          value={editSchedule.regularTimeOut}
                          onChange={(e) =>
                            setEditSchedule({ ...editSchedule, regularTimeOut: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Lunch Start</span>
                        <input
                          type="time"
                          value={editSchedule.lunchStart}
                          onChange={(e) =>
                            setEditSchedule({ ...editSchedule, lunchStart: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                        />
                      </label>
                      <label className="space-y-1 text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Lunch End</span>
                        <input
                          type="time"
                          value={editSchedule.lunchEnd}
                          onChange={(e) =>
                            setEditSchedule({ ...editSchedule, lunchEnd: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                        />
                      </label>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                            <th className="py-2 px-3 font-medium">Day</th>
                            <th className="py-2 px-3 font-medium">Type</th>
                            <th className="py-2 px-3 font-medium">Time In</th>
                            <th className="py-2 px-3 font-medium">Time Out</th>
                            <th className="py-2 px-3 font-medium text-right">Quick</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {WEEKDAY_ROWS.map((day) => {
                            const key = String(day.idx);
                            const isRest = editSchedule.restDays.includes(day.idx);
                            const custom = editSchedule.dailySchedules?.[key];
                            const effectiveIn = custom?.timeIn ?? editSchedule.regularTimeIn;
                            const effectiveOut = custom?.timeOut ?? editSchedule.regularTimeOut;

                            const setDayWindow = (timeIn: string, timeOut: string) => {
                              const nextMap = { ...(editSchedule.dailySchedules ?? {}) };
                              if (
                                timeIn === editSchedule.regularTimeIn &&
                                timeOut === editSchedule.regularTimeOut
                              ) {
                                delete nextMap[key];
                              } else {
                                nextMap[key] = { timeIn, timeOut };
                              }
                              setEditSchedule({ ...editSchedule, dailySchedules: nextMap });
                            };

                            return (
                              <tr key={day.idx}>
                                <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                                  {day.label}
                                </td>
                                <td className="py-2 px-3">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextRest = isRest
                                        ? editSchedule.restDays.filter((d) => d !== day.idx)
                                        : [...editSchedule.restDays, day.idx];
                                      setEditSchedule({ ...editSchedule, restDays: nextRest });
                                    }}
                                    className={`px-2 py-1 rounded text-xs font-medium cursor-pointer ${
                                      isRest
                                        ? 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                        : 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                                    }`}
                                  >
                                    {isRest ? 'Rest Day' : 'Workday'}
                                  </button>
                                </td>
                                <td className="py-2 px-3">
                                  <input
                                    type="time"
                                    disabled={isRest}
                                    value={effectiveIn}
                                    onChange={(e) => setDayWindow(e.target.value, effectiveOut)}
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono disabled:opacity-40"
                                  />
                                </td>
                                <td className="py-2 px-3">
                                  <input
                                    type="time"
                                    disabled={isRest}
                                    value={effectiveOut}
                                    onChange={(e) => setDayWindow(effectiveIn, e.target.value)}
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono disabled:opacity-40"
                                  />
                                </td>
                                <td className="py-2 px-3 text-right whitespace-nowrap space-x-1">
                                  {!isRest && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => setDayWindow('08:00', '18:30')}
                                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                      >
                                        8:00–6:30
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setDayWindow('10:30', '21:00')}
                                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                      >
                                        10:30–9:00
                                      </button>
                                      {custom && (
                                        <button
                                          type="button"
                                          title="Reset to default"
                                          onClick={() =>
                                            setDayWindow(
                                              editSchedule.regularTimeIn,
                                              editSchedule.regularTimeOut,
                                            )
                                          }
                                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer align-middle"
                                        >
                                          <RotateCcw className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={recalcOnSave}
                          onChange={(e) => setRecalcOnSave(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                        />
                        <span>Recalculate existing attendance records with this schedule</span>
                      </label>

                      <button
                        type="button"
                        disabled={savingAction}
                        onClick={handleSaveUserSchedule}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{savingAction ? 'Saving...' : 'Save User Schedule'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Recent Records Preview */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Recent Attendance ({userDetail.recentRecords.length})
                    </h3>
                    {userDetail.recentRecords.length === 0 ? (
                      <p className="text-xs text-slate-500">No attendance records yet.</p>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                              <th className="py-2 px-3 font-medium">Date</th>
                              <th className="py-2 px-3 font-medium">Time In / Out</th>
                              <th className="py-2 px-3 font-medium text-right">Worked</th>
                              <th className="py-2 px-3 font-medium text-right">OT</th>
                              <th className="py-2 px-3 font-medium">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {userDetail.recentRecords.slice(0, 10).map((rec) => (
                              <tr key={rec.id}>
                                <td className="py-2 px-3 font-mono tabular-nums">{rec.workDate}</td>
                                <td className="py-2 px-3 font-mono tabular-nums">
                                  {formatTimeDisplay(rec.timeIn)} – {formatTimeDisplay(rec.timeOut)}
                                </td>
                                <td className="py-2 px-3 font-mono tabular-nums text-right">
                                  {formatMinutesShort(rec.workingMinutes)}
                                </td>
                                <td className="py-2 px-3 font-mono tabular-nums text-right">
                                  {rec.validOvertimeMinutes > 0
                                    ? formatMinutesShort(rec.validOvertimeMinutes)
                                    : '—'}
                                </td>
                                <td className={`py-2 px-3 font-medium ${statusTextColor(rec.status)}`}>
                                  {rec.status}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
