import { useCallback, useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  adminApi,
  type AdminUserSummary,
  type AnomalyItem,
  type AnomalySummary,
  type ExportHistoryItem,
} from '../lib/api';
import { ANOMALY_TYPE_LABELS } from '../shared/anomalyEngine';
import { formatMinutesShort, formatTimeDisplay } from '../shared/attendanceEngine';
import { useDebouncedValue } from '../lib/useDebouncedValue';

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

function severityColor(severity: 'high' | 'medium' | 'low'): string {
  if (severity === 'high') return 'text-red-700 dark:text-red-400';
  if (severity === 'medium') return 'text-amber-700 dark:text-amber-400';
  return 'text-slate-600 dark:text-slate-400';
}

function resolutionColor(status: 'open' | 'resolved' | 'dismissed'): string {
  if (status === 'open') return 'text-amber-700 dark:text-amber-400';
  if (status === 'resolved') return 'text-emerald-700 dark:text-emerald-400';
  return 'text-slate-500 dark:text-slate-400';
}

function exportTypeLabel(type: string): string {
  switch (type) {
    case 'cutoff_excel':
      return 'Cutoff Attendance Report';
    case 'ot_form':
      return 'Overtime Form (OT)';
    case 'rdot_form':
      return 'Rest Day OT Form (RDOT)';
    case 'audit_excel':
      return 'Admin Audit Log';
    default:
      return type;
  }
}

/* ============================================================================
 * 1. ADMIN ANOMALY MONITOR PANEL
 * ============================================================================ */

interface AdminAnomaliesPanelProps {
  users: AdminUserSummary[];
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
  refreshSignal: number;
}

export function AdminAnomaliesPanel({
  users,
  onNotify,
  onError,
  refreshSignal,
}: AdminAnomaliesPanelProps) {
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [summary, setSummary] = useState<AnomalySummary>({
    total: 0,
    open: 0,
    resolved: 0,
    dismissed: 0,
    highSeverityOpen: 0,
  });
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery, 240);
  const [userFilter, setUserFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'open' | 'all' | 'resolved' | 'dismissed'>('open');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Resolution modal
  const [resolveTarget, setResolveTarget] = useState<{
    item: AnomalyItem;
    nextStatus: 'open' | 'resolved' | 'dismissed';
  } | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [saving, setSaving] = useState(false);

  const loadAnomalies = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.listAnomalies({
        userId: userFilter !== 'all' ? Number(userFilter) : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        anomalyCode: typeFilter,
        status: statusFilter,
        q: debouncedSearch.trim() || undefined,
      });
      setAnomalies(data.anomalies);
      setSummary(data.summary);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to load organization anomalies.');
    } finally {
      setLoading(false);
    }
  }, [userFilter, startDate, endDate, typeFilter, statusFilter, debouncedSearch, onError]);

  useEffect(() => {
    loadAnomalies();
  }, [loadAnomalies, refreshSignal]);

  const handleConfirmResolution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    setSaving(true);
    try {
      await adminApi.resolveAnomaly(resolveTarget.item.attendanceRecordId, {
        targetUserId: resolveTarget.item.userId,
        anomalyCode: resolveTarget.item.anomalyCode,
        status: resolveTarget.nextStatus,
        resolutionNote: resolutionNote.trim() || undefined,
      });
      onNotify(
        `Updated "${resolveTarget.item.label}" for ${resolveTarget.item.userEmail || `User #${resolveTarget.item.userId}`} (${resolveTarget.item.workDate}) to ${resolveTarget.nextStatus}.`,
      );
      setResolveTarget(null);
      setResolutionNote('');
      await loadAnomalies();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to update anomaly resolution.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Monitor missing punches, duplicate logs, overnight edge cases, suspicious overtime, and
          schedule overrides across all employee accounts. Original biometric punches are always
          preserved.
        </p>
        <button
          type="button"
          onClick={loadAnomalies}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Rescan Organization</span>
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Open Anomalies</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {summary.open}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {summary.total} total detected
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            High Priority Open
          </p>
          <p
            className={`font-mono tabular-nums text-2xl font-bold ${
              summary.highSeverityOpen > 0
                ? 'text-red-700 dark:text-red-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {summary.highSeverityOpen}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Missing punches or invalid spans
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Resolved</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {summary.resolved}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Audited &amp; verified</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Dismissed</p>
          <p className="font-mono tabular-nums text-2xl font-bold text-slate-700 dark:text-slate-300">
            {summary.dismissed}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Approved exceptions</p>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search employee, issue..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
          />
        </div>

        <select
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
          aria-label="Filter anomalies by employee"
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
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter anomalies by type"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
        >
          <option value="all">All Anomaly Types</option>
          {Object.entries(ANOMALY_TYPE_LABELS).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'open' | 'all' | 'resolved' | 'dismissed')
          }
          aria-label="Filter anomalies by resolution status"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
        >
          <option value="open">Open Only</option>
          <option value="all">All Statuses</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
        </select>

        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          aria-label="Anomaly start date"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
        />

        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          aria-label="Anomaly end date"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
        />
      </div>

      {/* Anomalies Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Employee</th>
                <th className="py-3 px-4 font-medium">Work Date · Shift</th>
                <th className="py-3 px-4 font-medium">Anomaly · Severity</th>
                <th className="py-3 px-4 font-medium">Finding</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {anomalies.map((item) => (
                <tr
                  key={item.key}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-3 px-4">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[175px]">
                      {item.userName || item.username || `User #${item.userId}`}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[175px]">
                      {item.userEmail || '—'}
                    </p>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <div className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>{item.workDate}</span>
                      {item.isCutoffLocked && (
                        <span title={`Locked cutoff: ${item.lockedCutoffLabel}`}>
                          <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        </span>
                      )}
                    </div>
                    <div className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                      {formatTimeDisplay(item.timeIn)} – {formatTimeDisplay(item.timeOut)} ·{' '}
                      {formatMinutesShort(item.workingMinutes)}
                    </div>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.label}
                    </div>
                    <div className={`text-xs font-medium capitalize ${severityColor(item.severity)}`}>
                      {item.severity} severity
                      {item.rawPunchCount > 0 ? ` · ${item.rawPunchCount} punches` : ''}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs max-w-sm">
                    <p className="text-slate-800 dark:text-slate-200">{item.description}</p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">{item.details}</p>
                  </td>
                  <td className="py-3 px-4 text-xs whitespace-nowrap">
                    <span className={`font-semibold capitalize ${resolutionColor(item.resolutionStatus)}`}>
                      {item.resolutionStatus}
                    </span>
                    {item.resolvedByEmail && (
                      <p className="text-slate-500 dark:text-slate-400 max-w-[165px] truncate mt-0.5">
                        By {item.resolvedByEmail}
                      </p>
                    )}
                    {item.resolutionNote && (
                      <p className="text-slate-500 dark:text-slate-400 max-w-[165px] truncate">
                        {item.resolutionNote}
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {item.resolutionStatus === 'open' ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setResolveTarget({ item, nextStatus: 'resolved' });
                            setResolutionNote('');
                          }}
                          className="px-2.5 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium cursor-pointer"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResolveTarget({ item, nextStatus: 'dismissed' });
                            setResolutionNote('');
                          }}
                          className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setResolveTarget({ item, nextStatus: 'open' });
                          setResolutionNote('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reopen</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && anomalies.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-12 px-4 text-center text-sm text-slate-500">
                    {statusFilter === 'open'
                      ? 'No open anomalies detected across employee attendance records.'
                      : 'No anomalies match the active filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Resolution Modal */}
      {resolveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]">
          <form
            onSubmit={handleConfirmResolution}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white capitalize">
                {resolveTarget.nextStatus === 'open'
                  ? 'Reopen Anomaly'
                  : `Mark as ${resolveTarget.nextStatus}`}
              </h3>
              <button
                type="button"
                onClick={() => setResolveTarget(null)}
                aria-label="Close anomaly modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {resolveTarget.item.label}
                </span>{' '}
                for{' '}
                <span className="font-medium text-slate-900 dark:text-white">
                  {resolveTarget.item.userName || resolveTarget.item.userEmail}
                </span>{' '}
                on <span className="font-mono">{resolveTarget.item.workDate}</span>. This action is
                recorded in the Admin Audit Log and preserves all raw biometric punches.
              </p>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Resolution Note (optional)
                </span>
                <textarea
                  rows={3}
                  maxLength={400}
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="e.g., Verified against signed OT authorization form..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolveTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 2. ADMIN EXPORT HISTORY PANEL
 * ============================================================================ */

interface AdminExportsPanelProps {
  users: AdminUserSummary[];
  onError: (msg: string) => void;
  refreshSignal: number;
}

export function AdminExportsPanel({
  users,
  onError,
  refreshSignal,
}: AdminExportsPanelProps) {
  const [exportsList, setExportsList] = useState<ExportHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery, 240);
  const [userFilter, setUserFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');

  const loadExports = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.listExports({
        userId: userFilter !== 'all' ? Number(userFilter) : undefined,
        exportType: typeFilter,
        q: debouncedSearch.trim() || undefined,
      });
      setExportsList(data.exports);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Unable to load organization export history.');
    } finally {
      setLoading(false);
    }
  }, [userFilter, typeFilter, debouncedSearch, onError]);

  useEffect(() => {
    loadExports();
  }, [loadExports, refreshSignal]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Complete audit trail of generated Cutoff Attendance Excel workbooks, Overtime Forms, Rest
          Day OT Forms, and Admin Audit Log exports.
        </p>
        <div className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
          <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
          <span>{exportsList.length} logged export{exportsList.length === 1 ? '' : 's'}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search filename, cutoff, actor..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
          />
        </div>

        <select
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
          aria-label="Filter exports by employee"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
        >
          <option value="all">All Accounts</option>
          {users.map((u) => (
            <option key={u.id} value={String(u.id)}>
              {u.displayName || u.username} ({u.email})
            </option>
          ))}
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter exports by type"
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
        >
          <option value="all">All Export Types</option>
          <option value="cutoff_excel">Cutoff Attendance Reports</option>
          <option value="ot_form">Overtime Forms (OT)</option>
          <option value="rdot_form">Rest Day OT Forms (RDOT)</option>
          <option value="audit_excel">Admin Audit Log Exports</option>
        </select>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Timestamp</th>
                <th className="py-3 px-4 font-medium">Account</th>
                <th className="py-3 px-4 font-medium">Export Type</th>
                <th className="py-3 px-4 font-medium">File Name</th>
                <th className="py-3 px-4 font-medium">Cutoff / Date Range</th>
                <th className="py-3 px-4 font-medium text-right">Records · Hours</th>
                <th className="py-3 px-4 font-medium">Generated By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {exportsList.map((item) => (
                <tr
                  key={item.id}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {formatDateTimeShort(item.createdAt)}
                  </td>
                  <td className="py-3 px-4">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[165px]">
                      {item.userName || item.username || `User #${item.userId}`}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[165px]">
                      {item.userEmail || '—'}
                    </p>
                  </td>
                  <td className="py-3 px-4 text-xs font-medium text-teal-700 dark:text-teal-400 whitespace-nowrap">
                    {exportTypeLabel(item.exportType)}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-800 dark:text-slate-200 max-w-xs truncate">
                    {item.fileName}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="text-slate-800 dark:text-slate-200">
                      {item.cutoffLabel || '—'}
                    </div>
                    {item.dateRangeStart && item.dateRangeEnd && (
                      <div className="font-mono text-slate-500 dark:text-slate-400">
                        {item.dateRangeStart} to {item.dateRangeEnd}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-right whitespace-nowrap">
                    <div className="text-slate-900 dark:text-slate-100">
                      {item.recordCount} row{item.recordCount === 1 ? '' : 's'}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {item.totalMinutes > 0 ? formatMinutesShort(item.totalMinutes) : '—'}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {item.generatedByEmail}
                  </td>
                </tr>
              ))}
              {!loading && exportsList.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center text-sm text-slate-500">
                    No exports match the active filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
