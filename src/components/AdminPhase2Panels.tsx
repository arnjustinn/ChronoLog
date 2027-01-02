import { useCallback, useEffect, useState } from 'react';
import {
  Lock,
  Unlock,
  Plus,
  Search,
  DatabaseBackup,
  ShieldCheck,
  KeyRound,
  Download,
  CheckCircle2,
  RotateCcw,
  AlertTriangle,
  X,
  RefreshCw,
} from 'lucide-react';
import {
  adminApi,
  type AdminBackupRow,
  type AdminCutoffRow,
  type AdminRevisionRow,
  type AdminUserSummary,
  type EncryptionStatusInfo,
} from '../lib/api';
import { formatMinutesShort, formatTimeDisplay } from '../shared/attendanceEngine';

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

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface SnapshotData {
  workDate?: string | null;
  timeIn?: string | null;
  timeOut?: string | null;
  scheduledTimeIn?: string | null;
  scheduledTimeOut?: string | null;
  workingMinutes?: number;
  validOvertimeMinutes?: number;
  lateMinutes?: number;
  undertimeMinutes?: number;
  status?: string;
  isRestDay?: boolean;
  notes?: string | null;
  source?: string;
}

function parseSnapshot(raw: string | null | undefined): SnapshotData | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SnapshotData) : null;
  } catch {
    return null;
  }
}

function summarizeSnapshot(snap: SnapshotData | null): string {
  if (!snap) return '—';
  const inOut = `${formatTimeDisplay(snap.timeIn ?? null)} – ${formatTimeDisplay(snap.timeOut ?? null)}`;
  const worked = typeof snap.workingMinutes === 'number' ? formatMinutesShort(snap.workingMinutes) : '0m';
  const ot =
    typeof snap.validOvertimeMinutes === 'number' && snap.validOvertimeMinutes > 0
      ? ` · OT ${formatMinutesShort(snap.validOvertimeMinutes)}`
      : '';
  const status = snap.status ? ` · ${snap.status}` : '';
  return `${inOut} (${worked}${ot}${status})`;
}

function revisionActionLabel(action: string): string {
  switch (action) {
    case 'created':
      return 'Created';
    case 'updated':
      return 'Updated';
    case 'deleted':
      return 'Deleted';
    case 'recalculated':
      return 'Recalculated';
    case 'admin_updated':
      return 'Admin Edit';
    case 'admin_deleted':
      return 'Admin Delete';
    case 'restored':
      return 'Restored';
    default:
      return action;
  }
}

function revisionActionColor(action: string): string {
  switch (action) {
    case 'created':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'admin_updated':
    case 'updated':
      return 'text-teal-700 dark:text-teal-400';
    case 'recalculated':
      return 'text-amber-700 dark:text-amber-400';
    case 'deleted':
    case 'admin_deleted':
      return 'text-red-700 dark:text-red-400';
    default:
      return 'text-slate-700 dark:text-slate-300';
  }
}

/* ============================================================================
 * 1. PAYROLL CUTOFF LOCKING PANEL
 * ========================================================================== */

interface AdminCutoffsPanelProps {
  users: AdminUserSummary[];
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
  refreshSignal: number;
}

export function AdminCutoffsPanel({
  users,
  onNotify,
  onError,
  refreshSignal,
}: AdminCutoffsPanelProps) {
  const [cutoffs, setCutoffs] = useState<AdminCutoffRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [userFilter, setUserFilter] = useState<string>('all');
  const [lockFilter, setLockFilter] = useState<'all' | 'locked' | 'unlocked'>('all');

  // Ensure/Initialize cutoff form
  const now = new Date();
  const [showEnsureForm, setShowEnsureForm] = useState(false);
  const [ensureUserId, setEnsureUserId] = useState<string>('');
  const [ensureYear, setEnsureYear] = useState<number>(now.getFullYear());
  const [ensureMonth, setEnsureMonth] = useState<number>(now.getMonth() + 1);
  const [ensureHalf, setEnsureHalf] = useState<1 | 2>(now.getDate() <= 15 ? 1 : 2);
  const [saving, setSaving] = useState(false);

  // Lock / Unlock modal state
  const [lockTarget, setLockTarget] = useState<AdminCutoffRow | null>(null);
  const [lockReason, setLockReason] = useState('');
  const [unlockTarget, setUnlockTarget] = useState<AdminCutoffRow | null>(null);
  const [unlockReason, setUnlockReason] = useState('');

  const loadCutoffs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.listCutoffs({
        userId: userFilter !== 'all' ? Number(userFilter) : undefined,
        locked: lockFilter,
      });
      setCutoffs(data.cutoffs);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to load payroll cutoffs.');
    } finally {
      setLoading(false);
    }
  }, [userFilter, lockFilter, onError]);

  useEffect(() => {
    loadCutoffs();
  }, [loadCutoffs, refreshSignal]);

  useEffect(() => {
    if (!ensureUserId && users.length > 0) {
      setEnsureUserId(String(users[0].id));
    }
  }, [users, ensureUserId]);

  const handleEnsureCutoff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureUserId) return;
    setSaving(true);
    try {
      const res = await adminApi.ensureCutoff({
        userId: Number(ensureUserId),
        year: ensureYear,
        month: ensureMonth,
        half: ensureHalf,
      });
      onNotify(`Cutoff "${res.cutoff.label}" is ready for management.`);
      setShowEnsureForm(false);
      await loadCutoffs();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to initialize cutoff period.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lockTarget) return;
    setSaving(true);
    try {
      await adminApi.lockCutoff(lockTarget.id, lockReason.trim() || undefined);
      onNotify(
        `Locked cutoff "${lockTarget.label}" for ${lockTarget.userEmail}. All attendance edits inside this period are now blocked.`,
      );
      setLockTarget(null);
      setLockReason('');
      await loadCutoffs();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to lock cutoff period.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockTarget) return;
    const trimmed = unlockReason.trim();
    if (trimmed.length < 8) {
      onError('Please provide a clear unlock reason (at least 8 characters).');
      return;
    }
    setSaving(true);
    try {
      const res = await adminApi.unlockCutoff(unlockTarget.id, trimmed);
      onNotify(
        `Unlocked "${unlockTarget.label}" for ${unlockTarget.userEmail}. ${res.reminder}`,
      );
      setUnlockTarget(null);
      setUnlockReason('');
      await loadCutoffs();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to unlock cutoff period.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Lock finalized payroll cutoffs to freeze attendance logs and protect historical totals.
          Unlocking requires an audited reason and must be manually re-locked after edits.
        </p>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            aria-label="Filter cutoffs by account"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
          >
            <option value="all">All Accounts</option>
            {users.map((u) => (
              <option key={u.id} value={String(u.id)}>
                {u.displayName || u.username} ({u.email})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
            {(['all', 'locked', 'unlocked'] as const).map((state) => (
              <button
                key={state}
                type="button"
                onClick={() => setLockFilter(state)}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                  lockFilter === state
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {state === 'all' ? 'All' : state === 'locked' ? 'Locked' : 'Unlocked'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowEnsureForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Initialize Cutoff</span>
          </button>
        </div>
      </div>

      {showEnsureForm && (
        <form
          onSubmit={handleEnsureCutoff}
          className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <label className="space-y-1 text-xs">
            <span className="text-slate-600 dark:text-slate-400">Employee Account</span>
            <select
              required
              value={ensureUserId}
              onChange={(e) => setEnsureUserId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              {users.map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.displayName || u.username} ({u.email})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-600 dark:text-slate-400">Year</span>
            <input
              type="number"
              min={2020}
              max={2100}
              value={ensureYear}
              onChange={(e) => setEnsureYear(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-600 dark:text-slate-400">Month</span>
            <select
              value={ensureMonth}
              onChange={(e) => setEnsureMonth(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              {Array.from({ length: 12 }, (_, idx) => (
                <option key={idx + 1} value={idx + 1}>
                  {new Date(2026, idx, 1).toLocaleString('en-US', { month: 'long' })}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-600 dark:text-slate-400">Cutoff Half</span>
            <select
              value={ensureHalf}
              onChange={(e) => setEnsureHalf(Number(e.target.value) === 2 ? 2 : 1)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              <option value={1}>1st Half (1–15)</option>
              <option value={2}>2nd Half (16–End)</option>
            </select>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={saving || !ensureUserId}
              className="flex-1 px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {saving ? 'Creating...' : 'Create / Load'}
            </button>
            <button
              type="button"
              onClick={() => setShowEnsureForm(false)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Employee</th>
                <th className="py-3 px-4 font-medium">Cutoff Period</th>
                <th className="py-3 px-4 font-medium text-right">Records · Hours</th>
                <th className="py-3 px-4 font-medium">Lock Status &amp; Trail</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {cutoffs.map((c) => (
                <tr
                  key={c.id}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-3 px-4">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[190px]">
                      {c.userName || c.username}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[190px]">
                      {c.userEmail}
                    </p>
                  </td>
                  <td className="py-3 px-4">
                    <p className="font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {c.label}
                    </p>
                    <p className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {c.startDate} to {c.endDate}
                    </p>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-right whitespace-nowrap">
                    <div className="text-slate-900 dark:text-slate-100">
                      {c.recordCount} shifts · {formatMinutesShort(c.totalWorkingMinutes)}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      OT {formatMinutesShort(c.totalOvertimeMinutes)}
                      {c.incompleteCount > 0 ? ` · ${c.incompleteCount} incomplete` : ''}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {c.isLocked ? (
                      <div className="space-y-0.5">
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                          <Lock className="w-3.5 h-3.5" />
                          <span>Locked</span>
                        </span>
                        <p className="text-slate-500 dark:text-slate-400">
                          {formatDateTimeShort(c.lockedAt)}
                          {c.lockedByEmail ? ` · ${c.lockedByEmail}` : ''}
                        </p>
                        {c.lockReason && (
                          <p className="text-slate-600 dark:text-slate-300 max-w-xs truncate">
                            Note: {c.lockReason}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Open / Unlocked</span>
                        </span>
                        {c.unlockedAt && (
                          <p className="text-amber-700 dark:text-amber-400 max-w-xs">
                            Re-opened {formatDateTimeShort(c.unlockedAt)}
                            {c.unlockReason ? ` — "${c.unlockReason}"` : ''} (re-lock manually)
                          </p>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {c.isLocked ? (
                      <button
                        type="button"
                        onClick={() => {
                          setUnlockTarget(c);
                          setUnlockReason('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Unlock</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setLockTarget(c);
                          setLockReason('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-teal-700 hover:bg-slate-800 dark:hover:bg-teal-800 text-white text-xs font-medium cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Lock Cutoff</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && cutoffs.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 px-4 text-center text-sm text-slate-500">
                    No cutoff periods found for the current filters. Use &ldquo;Initialize Cutoff&rdquo;
                    to create one.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* LOCK CUTOFF MODAL */}
      {lockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]">
          <form
            onSubmit={handleConfirmLock}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Finalize &amp; Lock Cutoff
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLockTarget(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Locking <span className="font-semibold text-slate-900 dark:text-white">{lockTarget.label}</span>{' '}
                for <span className="font-mono text-xs">{lockTarget.userEmail}</span> freezes all
                attendance records from <span className="font-mono">{lockTarget.startDate}</span> to{' '}
                <span className="font-mono">{lockTarget.endDate}</span>. Neither employees nor
                admins can edit or overwrite records until explicitly unlocked.
              </p>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Lock Note (optional)
                </span>
                <input
                  type="text"
                  maxLength={240}
                  value={lockReason}
                  onChange={(e) => setLockReason(e.target.value)}
                  placeholder="e.g., Finalized and submitted to payroll"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLockTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{saving ? 'Locking...' : 'Confirm Lock'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* UNLOCK CUTOFF MODAL (Business Rule #3 Safeguards) */}
      {unlockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]">
          <form
            onSubmit={handleConfirmUnlock}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Unlock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Unlock Finalized Cutoff
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setUnlockTarget(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <p className="font-semibold">Audited Override Policy</p>
                <p>
                  Unlocking <span className="font-semibold">{unlockTarget.label}</span> (
                  {unlockTarget.userEmail}) is permanently logged in the Audit Log, every edit made
                  will be captured in Revision History, and you must manually re-lock this cutoff
                  once corrections are complete.
                </p>
              </div>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Reason for Unlocking (required, min 8 characters)
                </span>
                <textarea
                  required
                  minLength={8}
                  maxLength={300}
                  rows={3}
                  value={unlockReason}
                  onChange={(e) => setUnlockReason(e.target.value)}
                  placeholder="Explain the approved payroll correction or missed biometric punch..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnlockTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || unlockReason.trim().length < 8}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{saving ? 'Unlocking...' : 'Unlock Cutoff'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 2. ATTENDANCE REVISION HISTORY PANEL
 * ========================================================================== */

interface AdminRevisionsPanelProps {
  users: AdminUserSummary[];
  onError: (msg: string) => void;
  refreshSignal: number;
}

export function AdminRevisionsPanel({
  users,
  onError,
  refreshSignal,
}: AdminRevisionsPanelProps) {
  const [revisions, setRevisions] = useState<AdminRevisionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [userFilter, setUserFilter] = useState<string>('all');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [inspectRow, setInspectRow] = useState<AdminRevisionRow | null>(null);

  const loadRevisions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.listRevisions({
        userId: userFilter !== 'all' ? Number(userFilter) : undefined,
        action: actionFilter,
        workDate: dateFilter || undefined,
        q: searchQuery.trim() || undefined,
      });
      setRevisions(data.revisions);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to load attendance revisions.');
    } finally {
      setLoading(false);
    }
  }, [userFilter, actionFilter, dateFilter, searchQuery, onError]);

  useEffect(() => {
    loadRevisions();
  }, [loadRevisions, refreshSignal]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search actor, employee, reason..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
          />
        </div>

        <select
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
          aria-label="Filter revisions by employee"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
        >
          <option value="all">All Employees</option>
          {users.map((u) => (
            <option key={u.id} value={String(u.id)}>
              {u.displayName || u.username} ({u.email})
            </option>
          ))}
        </select>

        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          aria-label="Filter revisions by action"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
        >
          <option value="all">All Revision Types</option>
          <option value="created">Created</option>
          <option value="updated">Updated</option>
          <option value="admin_updated">Admin Edit</option>
          <option value="recalculated">Recalculated</option>
          <option value="deleted">Deleted</option>
          <option value="admin_deleted">Admin Delete</option>
          <option value="restored">Restored</option>
        </select>

        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          aria-label="Filter by work date"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
        />
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Timestamp</th>
                <th className="py-3 px-4 font-medium">Employee · Work Date</th>
                <th className="py-3 px-4 font-medium">Action · Actor</th>
                <th className="py-3 px-4 font-medium">Before → After</th>
                <th className="py-3 px-4 font-medium">Reason</th>
                <th className="py-3 px-4 font-medium text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {revisions.map((rev) => {
                const prevSnap = parseSnapshot(rev.previousValues);
                const nextSnap = parseSnapshot(rev.newValues);
                return (
                  <tr
                    key={rev.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTimeShort(rev.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[180px]">
                        {rev.targetName || rev.targetEmail}
                      </p>
                      <p className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        {rev.workDate}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span className={`font-semibold ${revisionActionColor(rev.action)}`}>
                        {revisionActionLabel(rev.action)}
                      </span>
                      <div className="text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                        {rev.actorEmail} ({rev.actorRole})
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums">
                      {prevSnap && (
                        <div className="text-slate-500 dark:text-slate-400 line-through decoration-slate-400/60">
                          {summarizeSnapshot(prevSnap)}
                        </div>
                      )}
                      {nextSnap ? (
                        <div className="text-slate-900 dark:text-slate-100">
                          {summarizeSnapshot(nextSnap)}
                        </div>
                      ) : (
                        <div className="text-red-600 dark:text-red-400">Record removed</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-[220px]">
                      {rev.reason || '—'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setInspectRow(rev)}
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Diff
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!loading && revisions.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-sm text-slate-500">
                    No attendance revision history matches the active filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {inspectRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]">
          <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Revision #{inspectRow.id} · {revisionActionLabel(inspectRow.action)}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {inspectRow.targetEmail} · {inspectRow.workDate} · By {inspectRow.actorEmail} on{' '}
                  {formatDateTimeShort(inspectRow.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRow(null)}
                aria-label="Close diff modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {inspectRow.reason && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Reason: </span>
                  <span className="text-slate-600 dark:text-slate-400">{inspectRow.reason}</span>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Previous Values
                  </p>
                  <pre className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto whitespace-pre-wrap">
                    {inspectRow.previousValues
                      ? JSON.stringify(parseSnapshot(inspectRow.previousValues), null, 2)
                      : 'None (initial record)'}
                  </pre>
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    New Values
                  </p>
                  <pre className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto whitespace-pre-wrap">
                    {inspectRow.newValues
                      ? JSON.stringify(parseSnapshot(inspectRow.newValues), null, 2)
                      : 'Deleted'}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 3. ENCRYPTED BACKUPS & KEY ROTATION PANEL
 * ========================================================================== */

interface AdminBackupsSecurityPanelProps {
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
  refreshSignal: number;
}

export function AdminBackupsSecurityPanel({
  onNotify,
  onError,
  refreshSignal,
}: AdminBackupsSecurityPanelProps) {
  const [backups, setBackups] = useState<AdminBackupRow[]>([]);
  const [encryptionStatus, setEncryptionStatus] = useState<EncryptionStatusInfo | null>(null);
  const [keyVersions, setKeyVersions] = useState<Array<{ keyVersion: string; count: number }>>([]);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [backupNotes, setBackupNotes] = useState('');

  // Controlled Restore modal
  const [restoreTarget, setRestoreTarget] = useState<AdminBackupRow | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [restoreReason, setRestoreReason] = useState('');

  const loadBackups = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.listBackups();
      setBackups(data.backups);
      setEncryptionStatus(data.encryptionStatus);
      setKeyVersions(data.cfsKeyVersions);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to load backups and encryption status.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    loadBackups();
  }, [loadBackups, refreshSignal]);

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('create');
    try {
      const res = await adminApi.createBackup(backupNotes.trim() || undefined);
      setBackupNotes('');
      onNotify(
        `Created encrypted backup ${res.backup.fileName} (${formatBytes(res.backup.sizeBytes)}).`,
      );
      await loadBackups();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Failed to create encrypted backup.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyBackup = async (backup: AdminBackupRow) => {
    setBusyAction(`verify-${backup.id}`);
    try {
      const res = await adminApi.verifyBackup(backup.id);
      onNotify(
        `Verified ${backup.fileName}: SHA-256 checksum & AES-256-GCM integrity passed (${res.counts.attendanceRecords ?? 0} attendance records).`,
      );
      await loadBackups();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Backup integrity verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadBackup = async (backup: AdminBackupRow) => {
    setBusyAction(`download-${backup.id}`);
    try {
      await adminApi.downloadBackup(backup.id, backup.fileName);
      onNotify(`Downloaded encrypted backup archive ${backup.fileName}.`);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Failed to download backup archive.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreTarget) return;
    if (restoreConfirm.trim().toUpperCase() !== 'RESTORE') {
      onError('Type RESTORE in uppercase to confirm database restoration.');
      return;
    }
    if (restoreReason.trim().length < 8) {
      onError('Please enter a detailed restoration reason (at least 8 characters).');
      return;
    }
    setBusyAction('restore');
    try {
      const res = await adminApi.restoreBackup(
        restoreTarget.id,
        restoreConfirm.trim().toUpperCase(),
        restoreReason.trim(),
      );
      onNotify(
        `Restored backup #${res.restoredBackupId} (${res.restoredCounts.restoredRecords} records, ${res.restoredCounts.restoredCutoffs} cutoffs). Safety snapshot #${res.safetyBackupId} was created first.`,
      );
      setRestoreTarget(null);
      setRestoreConfirm('');
      setRestoreReason('');
      await loadBackups();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Failed to restore database backup.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRotateKeys = async () => {
    setBusyAction('rotate');
    try {
      const res = await adminApi.rotateCfsKeys();
      onNotify(
        `CFS key rotation finished (active ${res.activeKeyVersion}): ${res.rotatedCount} re-encrypted, ${res.alreadyCurrentCount} already current${res.failedCount > 0 ? `, ${res.failedCount} failed` : ''}.`,
      );
      await loadBackups();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to rotate CFS encryption keys.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Create Backup Card */}
        <section className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <DatabaseBackup className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>Encrypted Database Backups</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                Snapshots are AES-256-GCM encrypted, verified with SHA-256 checksums, and stored
                outside public web directories. An automatic daily backup also runs on the server.
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateBackup} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              maxLength={240}
              value={backupNotes}
              onChange={(e) => setBackupNotes(e.target.value)}
              placeholder="Optional backup label (e.g., Before March 2nd cutoff payroll)"
              className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
            <button
              type="submit"
              disabled={busyAction === 'create'}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <DatabaseBackup className="w-3.5 h-3.5" />
              <span>{busyAction === 'create' ? 'Creating...' : 'Create Backup Now'}</span>
            </button>
          </form>
        </section>

        {/* CFS Key Rotation & Encryption Status Card */}
        <section className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>Encryption &amp; Key Rotation</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Zero-downtime rotation for stored CFS credentials and backup archives.
              </p>
            </div>
          </div>

          <div className="text-xs space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Active Key Version</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                {encryptionStatus?.activeKeyVersion ?? '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Persistent Key Configured</span>
              <span
                className={
                  encryptionStatus?.persistentKeyConfigured
                    ? 'font-medium text-emerald-700 dark:text-emerald-400'
                    : 'font-medium text-amber-700 dark:text-amber-400'
                }
              >
                {encryptionStatus
                  ? encryptionStatus.persistentKeyConfigured
                    ? 'Yes (Env Configured)'
                    : 'Ephemeral Fallback'
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Previous Keys Available</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {encryptionStatus?.previousKeyCount ?? 0}
              </span>
            </div>
            {keyVersions.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">CFS Credential Versions</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {keyVersions.map((k) => `${k.keyVersion} (${k.count})`).join(', ')}
                </span>
              </div>
            )}
          </div>

          <div className="pt-1">
            <button
              type="button"
              disabled={busyAction === 'rotate'}
              onClick={handleRotateKeys}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'rotate' ? 'animate-spin' : ''}`} />
              <span>
                {busyAction === 'rotate'
                  ? 'Re-encrypting CFS Credentials...'
                  : 'Re-Encrypt CFS Credentials with Active Key'}
              </span>
            </button>
          </div>
        </section>
      </div>

      {/* Backups Archive Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Backup Archive History ({backups.length})
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Stored encrypted in server-private storage
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Created</th>
                <th className="py-3 px-4 font-medium">Archive &amp; Trigger</th>
                <th className="py-3 px-4 font-medium text-right">Size · Records</th>
                <th className="py-3 px-4 font-medium">Integrity</th>
                <th className="py-3 px-4 font-medium">Notes &amp; Actor</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {backups.map((b) => {
                let parsedCounts: Record<string, number> | null = null;
                try {
                  parsedCounts = b.tableCounts ? JSON.parse(b.tableCounts) : null;
                } catch {
                  parsedCounts = null;
                }
                return (
                  <tr
                    key={b.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTimeShort(b.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                        {b.fileName}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 uppercase tracking-wide text-[11px]">
                        {b.triggerType.replace('_', ' ')} · {b.status}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-right whitespace-nowrap">
                      <div className="text-slate-900 dark:text-slate-100">
                        {formatBytes(b.sizeBytes)}
                      </div>
                      {parsedCounts && (
                        <div className="text-slate-500 dark:text-slate-400">
                          {parsedCounts.attendanceRecords ?? 0} shifts ·{' '}
                          {parsedCounts.cutoffPeriods ?? 0} cutoffs
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-mono text-slate-600 dark:text-slate-400">
                        SHA256: {b.sha256Checksum.slice(0, 12)}…
                      </div>
                      {b.verifiedAt ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Verified {formatDateTimeShort(b.verifiedAt)}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">Not verified yet</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <p className="text-slate-700 dark:text-slate-300 max-w-[200px] truncate">
                        {b.notes || '—'}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">{b.createdByEmail}</p>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleVerifyBackup(b)}
                          title="Verify SHA-256 checksum & decryption"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Verify</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleDownloadBackup(b)}
                          title="Download encrypted archive"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => {
                            setRestoreTarget(b);
                            setRestoreConfirm('');
                            setRestoreReason('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && backups.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-sm text-slate-500">
                    No encrypted backups recorded yet. Click &ldquo;Create Backup Now&rdquo; to
                    generate your first verified snapshot.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CONTROLLED RESTORE MODAL */}
      {restoreTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]">
          <form
            onSubmit={handleConfirmRestore}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Controlled Database Restore
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 space-y-1">
                <p className="font-semibold">Archive: {restoreTarget.fileName}</p>
                <p>
                  This replaces attendance records, raw punches, work schedules, and cutoff locks
                  with the selected snapshot. Admin accounts and audit logs remain intact, and an
                  automatic <span className="font-mono">pre_restore</span> safety backup is saved
                  before any data changes.
                </p>
              </div>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Reason for Restore (required, min 8 characters)
                </span>
                <textarea
                  required
                  minLength={8}
                  maxLength={300}
                  rows={2}
                  value={restoreReason}
                  onChange={(e) => setRestoreReason(e.target.value)}
                  placeholder="Describe why this snapshot is being restored..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </label>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Type <span className="font-mono font-bold text-red-600">RESTORE</span> to confirm
                </span>
                <input
                  type="text"
                  required
                  value={restoreConfirm}
                  onChange={(e) => setRestoreConfirm(e.target.value)}
                  placeholder="RESTORE"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                />
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  busyAction === 'restore' ||
                  restoreConfirm.trim().toUpperCase() !== 'RESTORE' ||
                  restoreReason.trim().length < 8
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{busyAction === 'restore' ? 'Restoring...' : 'Execute Restore'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
