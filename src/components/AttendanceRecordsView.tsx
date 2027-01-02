import { useEffect, useMemo, useState } from 'react';
import {
  Search,
  ArrowUpDown,
  Plus,
  Pencil,
  Trash2,
  Eye,
  X,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Lock,
  History,
} from 'lucide-react';
import {
  api,
  type AttendanceRecord,
  type AttendanceRevisionItem,
  type RawAttendanceLog,
} from '../lib/api';
import {
  formatDateDisplay,
  formatHHmmDisplay,
  formatMinutesShort,
  formatTimeDisplay,
  getCutoffForDate,
  getTodayManilaDate,
  resolveScheduledTimesForDate,
  SHIFT_PRESETS,
  shiftCutoff,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine';

interface AttendanceRecordsViewProps {
  schedule: WorkScheduleConfig;
  firstCutoffEnd: number;
  refreshKey: number;
  onDataChanged: () => void;
}

const SOURCE_LABELS: Record<string, string> = {
  cfs: 'CFS Import',
  excel: 'Excel / CSV',
  raw_paste: 'Raw Logs',
  manual: 'Manual',
};

function statusTextClass(status: string): string {
  switch (status) {
    case 'Present':
    case 'Overtime':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Late':
    case 'Undertime':
      return 'text-amber-700 dark:text-amber-400';
    case 'Incomplete':
    case 'Absent':
      return 'text-red-700 dark:text-red-400';
    case 'Rest Day':
      return 'text-sky-700 dark:text-sky-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

export function AttendanceRecordsView({
  schedule,
  firstCutoffEnd,
  refreshKey,
  onDataChanged,
}: AttendanceRecordsViewProps) {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [cutoffPreset, setCutoffPreset] = useState<'all' | 'current' | 'previous'>('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  // Modals
  const [detailData, setDetailData] = useState<{
    record: AttendanceRecord;
    rawLogs: RawAttendanceLog[];
    revisions: AttendanceRevisionItem[];
    isCutoffLocked: boolean;
    lockedCutoffLabel: string | null;
  } | null>(null);
  const [editTarget, setEditTarget] = useState<AttendanceRecord | 'new' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AttendanceRecord | null>(null);

  // Edit / Add form state
  const [formDate, setFormDate] = useState('');
  const [formTimeIn, setFormTimeIn] = useState('');
  const [formTimeOut, setFormTimeOut] = useState('');
  const [formSchedIn, setFormSchedIn] = useState('');
  const [formSchedOut, setFormSchedOut] = useState('');
  const [formRestDay, setFormRestDay] = useState<'auto' | 'yes' | 'no'>('auto');
  const [formNotes, setFormNotes] = useState('');
  const [formReason, setFormReason] = useState('');
  const [saving, setSaving] = useState(false);

  const loadRecords = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAttendance({
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        source: sourceFilter,
        status: statusFilter,
        sortDir,
      });
      setRecords(res.records);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load attendance records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRecords();
  }, [startDate, endDate, sourceFilter, statusFilter, sortDir, refreshKey]);

  const handleCutoffPreset = (preset: 'all' | 'current' | 'previous') => {
    setCutoffPreset(preset);
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
      return;
    }
    const today = getTodayManilaDate();
    const cur = getCutoffForDate(today, firstCutoffEnd);
    const chosen =
      preset === 'current'
        ? cur
        : shiftCutoff(cur.year, cur.month, cur.half, -1, firstCutoffEnd);
    setStartDate(chosen.startDate);
    setEndDate(chosen.endDate);
  };

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        r.workDate.toLowerCase().includes(q) ||
        formatDateDisplay(r.workDate).toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q) ||
        (SOURCE_LABELS[r.source] ?? r.source).toLowerCase().includes(q) ||
        (r.notes ?? '').toLowerCase().includes(q),
    );
  }, [records, search]);

  const openAddModal = () => {
    const today = getTodayManilaDate();
    setFormDate(today);
    setFormTimeIn(`${today}T${schedule.regularTimeIn}`);
    setFormTimeOut(`${today}T${schedule.regularTimeOut}`);
    setFormSchedIn('');
    setFormSchedOut('');
    setFormRestDay('auto');
    setFormNotes('');
    setFormReason('');
    setEditTarget('new');
  };

  const openEditModal = (rec: AttendanceRecord) => {
    if (rec.isCutoffLocked) {
      setError(
        `Payroll cutoff ${rec.lockedCutoffLabel ? `"${rec.lockedCutoffLabel}"` : ''} is finalized and locked. Ask an administrator to unlock it before editing.`,
      );
      return;
    }
    setFormDate(rec.workDate);
    setFormTimeIn(rec.timeIn ? rec.timeIn.slice(0, 16) : '');
    setFormTimeOut(rec.timeOut ? rec.timeOut.slice(0, 16) : '');
    setFormSchedIn(rec.scheduledTimeIn ?? '');
    setFormSchedOut(rec.scheduledTimeOut ?? '');
    setFormRestDay(rec.isRestDay ? 'yes' : 'no');
    setFormNotes(rec.notes ?? '');
    setFormReason('');
    setEditTarget(rec);
  };

  const openDetails = async (rec: AttendanceRecord) => {
    try {
      const detail = await api.getAttendanceDetail(rec.id);
      setDetailData(detail);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load record details.');
    }
  };

  const handleSaveForm = async () => {
    if (!formDate) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        workDate: formDate,
        timeIn: formTimeIn ? `${formTimeIn}:00` : null,
        timeOut: formTimeOut ? `${formTimeOut}:00` : null,
        scheduledTimeIn: formSchedIn || null,
        scheduledTimeOut: formSchedOut || null,
        isRestDayOverride: formRestDay === 'auto' ? undefined : formRestDay === 'yes',
        notes: formNotes,
        reason: formReason.trim() || undefined,
      };
      if (editTarget === 'new') {
        await api.createManualAttendance(payload);
        setNotice(`Added manual attendance record for ${formatDateDisplay(formDate)}.`);
      } else if (editTarget) {
        await api.updateAttendance(editTarget.id, payload);
        setNotice(`Updated and recalculated attendance for ${formatDateDisplay(formDate)}.`);
      }
      setEditTarget(null);
      await loadRecords();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save attendance record.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setError(null);
    try {
      await api.deleteAttendance(deleteTarget.id);
      setNotice(`Deleted attendance record for ${formatDateDisplay(deleteTarget.workDate)}.`);
      setDeleteTarget(null);
      await loadRecords();
      onDataChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to delete record.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Attendance Records
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Search, filter, inspect raw biometric punches, and edit records with automatic recalculation.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Add Attendance</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center gap-2.5 text-sm text-red-700 dark:text-red-300"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 flex items-center gap-2.5 text-sm text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Filter Bar */}
      <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-end gap-3">
        <label className="flex-1 min-w-[200px] space-y-1">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Search</span>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Date, status, source, notes..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </label>

        <div className="space-y-1">
          <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
            Cutoff Quick Filter
          </span>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'current', label: 'Current' },
                { id: 'previous', label: 'Previous' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleCutoffPreset(p.id)}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                  cutoffPreset === p.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">From</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setCutoffPreset('all');
              setStartDate(e.target.value);
            }}
            className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">To</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setCutoffPreset('all');
              setEndDate(e.target.value);
            }}
            className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
            Source
          </span>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          >
            <option value="all">All sources</option>
            <option value="cfs">CFS Import</option>
            <option value="excel">Excel / CSV</option>
            <option value="raw_paste">Raw Logs</option>
            <option value="manual">Manual</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
            Status
          </span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          >
            <option value="all">All statuses</option>
            <option value="Present">Present</option>
            <option value="Overtime">Overtime</option>
            <option value="Late">Late</option>
            <option value="Undertime">Undertime</option>
            <option value="Rest Day">Rest Day</option>
            <option value="Incomplete">Incomplete</option>
          </select>
        </label>

        <button
          type="button"
          onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
          <span>{sortDir === 'desc' ? 'Newest First' : 'Oldest First'}</span>
        </button>
      </section>

      {/* Records Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                <th className="py-3 px-5">Date</th>
                <th className="py-3 px-3">Time In</th>
                <th className="py-3 px-3">Time Out</th>
                <th className="py-3 px-3 text-right">Total Hours</th>
                <th className="py-3 px-3 text-right">Overtime</th>
                <th className="py-3 px-3 text-right">Undertime</th>
                <th className="py-3 px-3 text-right">Late</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Source</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-xs text-slate-500">
                    Loading attendance records...
                  </td>
                </tr>
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 px-6 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      No matching attendance records found
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Adjust your filters or add a new record to get started.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => (
                  <tr
                    key={rec.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {formatDateDisplay(rec.workDate)}
                        </span>
                        {rec.isOvernight && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · Overnight
                          </span>
                        )}
                        {rec.isCutoffLocked && (
                          <span
                            title={`Cutoff finalized (${rec.lockedCutoffLabel ?? 'Locked'})`}
                            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
                          >
                            <Lock className="w-3 h-3" />
                            <span>Locked</span>
                          </span>
                        )}
                      </div>
                      {(rec.scheduledTimeIn || rec.scheduledTimeOut) && (
                        <div className="text-[11px] font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                          Sched {formatHHmmDisplay(rec.scheduledTimeIn ?? schedule.regularTimeIn)}–
                          {formatHHmmDisplay(rec.scheduledTimeOut ?? schedule.regularTimeOut)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatTimeDisplay(rec.timeIn)}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatTimeDisplay(rec.timeOut)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {formatMinutesShort(rec.workingMinutes)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                      {rec.validOvertimeMinutes > 0
                        ? formatMinutesShort(rec.validOvertimeMinutes)
                        : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400">
                      {rec.undertimeMinutes > 0 ? formatMinutesShort(rec.undertimeMinutes) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-red-700 dark:text-red-400">
                      {rec.lateMinutes > 0 ? `${rec.lateMinutes}m` : '—'}
                    </td>
                    <td
                      className={`py-3 px-3 text-xs font-semibold whitespace-nowrap ${statusTextClass(
                        rec.status,
                      )}`}
                    >
                      {rec.status}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {SOURCE_LABELS[rec.source] ?? rec.source}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDetails(rec)}
                        title="View details, raw logs & change history"
                        className="p-1.5 rounded-md text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(rec)}
                        disabled={Boolean(rec.isCutoffLocked)}
                        title={
                          rec.isCutoffLocked
                            ? 'Cutoff is finalized and locked'
                            : 'Edit & recalculate'
                        }
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(rec)}
                        disabled={Boolean(rec.isCutoffLocked)}
                        title={
                          rec.isCutoffLocked
                            ? 'Cutoff is finalized and locked'
                            : 'Delete record'
                        }
                        className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-semibold text-slate-900 dark:text-white">
                {editTarget === 'new' ? 'Add Manual Attendance' : 'Edit & Recalculate Attendance'}
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Work Date
                  </span>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Day Classification
                  </span>
                  <select
                    value={formRestDay}
                    onChange={(e) => setFormRestDay(e.target.value as 'auto' | 'yes' | 'no')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    <option value="auto">Auto (from schedule)</option>
                    <option value="no">Regular Workday</option>
                    <option value="yes">Rest Day</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Time In (Date &amp; Time)
                  </span>
                  <input
                    type="datetime-local"
                    value={formTimeIn}
                    onChange={(e) => setFormTimeIn(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Time Out (Date &amp; Time)
                  </span>
                  <input
                    type="datetime-local"
                    value={formTimeOut}
                    onChange={(e) => setFormTimeOut(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </label>
              </div>

              {/* Per-Shift Supposed Schedule Override */}
              {(() => {
                const baseDaySched = resolveScheduledTimesForDate(formDate || getTodayManilaDate(), schedule);
                const activeIn = formSchedIn || baseDaySched.timeIn;
                const activeOut = formSchedOut || baseDaySched.timeOut;
                return (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Supposed Schedule (Optional Shift Override)
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formSchedIn || formSchedOut
                            ? 'Custom supposed schedule applied to this shift.'
                            : `${baseDaySched.source === 'weekday' ? 'Weekday schedule' : 'Default'}: ${formatHHmmDisplay(baseDaySched.timeIn)} – ${formatHHmmDisplay(baseDaySched.timeOut)}`}
                        </p>
                      </div>
                      {(formSchedIn || formSchedOut) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormSchedIn('');
                            setFormSchedOut('');
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Use Schedule</span>
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {SHIFT_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setFormSchedIn(preset.timeIn);
                            setFormSchedOut(preset.timeOut);
                          }}
                          className={`px-2 py-1 rounded border text-[11px] font-mono cursor-pointer ${
                            activeIn === preset.timeIn && activeOut === preset.timeOut
                              ? 'bg-teal-700 border-teal-700 text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                          Supposed Time In
                        </span>
                        <input
                          type="time"
                          value={activeIn}
                          onChange={(e) => setFormSchedIn(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                          Supposed Time Out
                        </span>
                        <input
                          type="time"
                          value={activeOut}
                          onChange={(e) => setFormSchedOut(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
                        />
                      </label>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Notes</span>
                  <input
                    type="text"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Optional remark"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Reason for Change (Revision Log)
                  </span>
                  <input
                    type="text"
                    value={formReason}
                    onChange={(e) => setFormReason(e.target.value)}
                    placeholder="e.g. Corrected missed biometric punch"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </label>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                Working hours, overtime, undertime, late minutes, and payroll cutoff assignment are automatically recalculated and logged in your attendance revision history.
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveForm}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save & Recalculate'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Details & Raw Logs Modal */}
      {detailData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-semibold text-slate-900 dark:text-white">
                Attendance Details · {formatDateDisplay(detailData.record.workDate)}
              </h3>
              <button
                type="button"
                onClick={() => setDetailData(null)}
                className="p-1 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <span className="text-slate-500">Time In</span>
                  <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatTimeDisplay(detailData.record.timeIn)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Time Out</span>
                  <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatTimeDisplay(detailData.record.timeOut)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Supposed Schedule</span>
                  {(() => {
                    const eff = resolveScheduledTimesForDate(
                      detailData.record.workDate,
                      schedule,
                      detailData.record.scheduledTimeIn,
                      detailData.record.scheduledTimeOut,
                    );
                    return (
                      <p className="font-mono font-medium text-slate-900 dark:text-white mt-0.5">
                        {formatHHmmDisplay(eff.timeIn)} – {formatHHmmDisplay(eff.timeOut)}
                        {eff.source !== 'default' && (
                          <span className="block font-sans text-[10px] text-teal-700 dark:text-teal-400">
                            {eff.source === 'record' ? 'Custom shift override' : 'Weekday schedule'}
                          </span>
                        )}
                      </p>
                    );
                  })()}
                </div>
                <div>
                  <span className="text-slate-500">Source</span>
                  <p className="font-medium text-slate-900 dark:text-white mt-0.5">
                    {SOURCE_LABELS[detailData.record.source] ?? detailData.record.source}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Net Working</span>
                  <p className="font-mono text-slate-900 dark:text-white mt-0.5">
                    {formatMinutesShort(detailData.record.workingMinutes)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Before / After OT</span>
                  <p className="font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {formatMinutesShort(detailData.record.beforeScheduleOtMinutes)} /{' '}
                    {formatMinutesShort(detailData.record.afterScheduleOtMinutes)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Rest Day Hours</span>
                  <p className="font-mono text-sky-700 dark:text-sky-400 mt-0.5">
                    {detailData.record.restDayMinutes > 0
                      ? formatMinutesShort(detailData.record.restDayMinutes)
                      : '—'}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Late / Early Out</span>
                  <p className="font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                    {detailData.record.lateMinutes}m / {detailData.record.earlyOutMinutes}m
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Undertime</span>
                  <p className="font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                    {formatMinutesShort(detailData.record.undertimeMinutes)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Unqualified OT</span>
                  <p className="font-mono text-slate-500 mt-0.5">
                    {detailData.record.invalidOvertimeMinutes > 0
                      ? formatMinutesShort(detailData.record.invalidOvertimeMinutes)
                      : '—'}
                  </p>
                </div>
              </div>

              {detailData.record.notes && (
                <div>
                  <span className="text-slate-500">Notes</span>
                  <p className="text-slate-800 dark:text-slate-200 mt-0.5">
                    {detailData.record.notes}
                  </p>
                </div>
              )}

              {detailData.isCutoffLocked && (
                <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 flex items-center gap-2 text-amber-800 dark:text-amber-300">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    Finalized under locked cutoff <strong>{detailData.lockedCutoffLabel}</strong>. Ask an
                    administrator to unlock the cutoff before making changes.
                  </span>
                </div>
              )}

              <div className="space-y-1.5">
                <p className="font-semibold text-slate-700 dark:text-slate-300">
                  Preserved Raw Attendance Logs ({detailData.rawLogs.length})
                </p>
                {detailData.rawLogs.length === 0 ? (
                  <p className="text-slate-500">No raw timestamps stored for this shift.</p>
                ) : (
                  <ul className="space-y-1 font-mono bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 max-h-32 overflow-y-auto">
                    {detailData.rawLogs.map((log) => (
                      <li key={log.id} className="text-slate-700 dark:text-slate-300">
                        {log.rawTimestamp} <span className="text-slate-400">({log.parsedIso})</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Immutable Attendance Revision History */}
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>Change History ({detailData.revisions.length})</span>
                </p>
                {detailData.revisions.length === 0 ? (
                  <p className="text-slate-500">No recorded modifications yet for this date.</p>
                ) : (
                  <ul className="space-y-2 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 max-h-44 overflow-y-auto">
                    {detailData.revisions.map((rev) => {
                      const prevSnap = rev.previousValues
                        ? (JSON.parse(rev.previousValues) as Record<string, unknown>)
                        : null;
                      const nextSnap = rev.newValues
                        ? (JSON.parse(rev.newValues) as Record<string, unknown>)
                        : null;
                      return (
                        <li
                          key={rev.id}
                          className="border-b last:border-b-0 border-slate-200 dark:border-slate-800 pb-2 last:pb-0 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold capitalize text-slate-800 dark:text-slate-200">
                              {rev.action.replace('_', ' ')} · {rev.actorEmail}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {new Date(rev.createdAt).toLocaleString()}
                            </span>
                          </div>
                          {rev.reason && (
                            <p className="text-slate-600 dark:text-slate-400">
                              Reason: {rev.reason}
                            </p>
                          )}
                          {(prevSnap || nextSnap) && (
                            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {prevSnap
                                ? `${formatTimeDisplay(String(prevSnap.timeIn ?? ''))}–${formatTimeDisplay(String(prevSnap.timeOut ?? ''))} (${formatMinutesShort(Number(prevSnap.workingMinutes ?? 0))})`
                                : 'None'}{' '}
                              →{' '}
                              {nextSnap
                                ? `${formatTimeDisplay(String(nextSnap.timeIn ?? ''))}–${formatTimeDisplay(String(nextSnap.timeOut ?? ''))} (${formatMinutesShort(Number(nextSnap.workingMinutes ?? 0))})`
                                : 'Deleted'}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={detailData.isCutoffLocked}
                  onClick={() => {
                    const rec = detailData.record;
                    setDetailData(null);
                    openEditModal(rec);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{detailData.isCutoffLocked ? 'Locked by Admin' : 'Edit Schedule / Log'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 className="font-display font-semibold text-slate-900 dark:text-white">
              Delete Attendance Record?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              This will permanently remove the attendance record for{' '}
              <strong className="text-slate-900 dark:text-white">
                {formatDateDisplay(deleteTarget.workDate)}
              </strong>{' '}
              and update your cutoff totals.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
              >
                {saving ? 'Deleting...' : 'Delete Record'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
