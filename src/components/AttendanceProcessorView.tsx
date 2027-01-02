import { useState, useRef, type ChangeEvent } from 'react';
import {
  Upload,
  FileSpreadsheet,
  ClipboardPaste,
  CloudDownload,
  PenLine,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Download,
  RotateCcw,
  Save,
  Eye,
  X,
} from 'lucide-react';
import { api, type CfsStatusData, type PreviewRow } from '../lib/api';
import {
  calculateAttendanceMetrics,
  formatDateDisplay,
  formatHHmmDisplay,
  formatMinutesShort,
  formatTimeDisplay,
  getTodayManilaDate,
  resolveScheduledTimesForDate,
  SHIFT_PRESETS,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine';

export type ProcessorTab = 'manual' | 'upload' | 'raw' | 'cfs';

interface AttendanceProcessorViewProps {
  initialTab?: ProcessorTab;
  schedule: WorkScheduleConfig;
  cfs: CfsStatusData;
  onRecordsSaved: () => void;
  onOpenCfsSettings: () => void;
}

const SAMPLE_OVERNIGHT_LOGS = `November 29, 2026, 10:20 AM
November 30, 2026, 3:02 AM
November 30, 2026, 8:02 AM
November 30, 2026, 9:02 PM
November 30, 2026, 9:05 PM`;

export function AttendanceProcessorView({
  initialTab = 'raw',
  schedule,
  cfs,
  onRecordsSaved,
  onOpenCfsSettings,
}: AttendanceProcessorViewProps) {
  const [activeTab, setActiveTab] = useState<ProcessorTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Manual entry state
  const today = getTodayManilaDate();
  const [manualDate, setManualDate] = useState(today);
  const [manualTimeIn, setManualTimeIn] = useState(schedule.regularTimeIn);
  const [manualTimeOutDate, setManualTimeOutDate] = useState(today);
  const [manualTimeOut, setManualTimeOut] = useState(schedule.regularTimeOut);
  const [manualRestDay, setManualRestDay] = useState<'auto' | 'yes' | 'no'>('auto');
  const [manualNotes, setManualNotes] = useState('');

  // Raw logs state
  const [rawText, setRawText] = useState('');

  // Upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);

  // CFS fetch state (Bio ID is entered manually each time)
  const [cfsBioId, setCfsBioId] = useState('');
  const [cfsStartDate, setCfsStartDate] = useState(() => `${today.slice(0, 8)}01`);
  const [cfsEndDate, setCfsEndDate] = useState(today);
  const [cfsProgress, setCfsProgress] = useState<string | null>(null);
  const [cfsTelemetry, setCfsTelemetry] = useState<{
    bioId: string;
    dateRange: string;
    downloadStatus: string;
    fileName?: string;
    importId?: number;
  } | null>(null);

  // Shared preview state (never saved until user confirms)
  const [previewSource, setPreviewSource] = useState<'manual' | 'excel' | 'raw_paste' | 'cfs'>(
    'raw_paste',
  );
  const [previewImportId, setPreviewImportId] = useState<number | null>(null);
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [extractedCount, setExtractedCount] = useState<number>(0);
  const [invalidLines, setInvalidLines] = useState<string[]>([]);
  const [overwriteDuplicates, setOverwriteDuplicates] = useState(false);
  const [inspectRowIdx, setInspectRowIdx] = useState<number | null>(null);

  const resetMessages = () => {
    setError(null);
    setSuccessMsg(null);
  };

  const handleClearAll = () => {
    resetMessages();
    setRawText('');
    setSelectedFileName(null);
    setPreviewRows([]);
    setPreviewImportId(null);
    setExtractedCount(0);
    setInvalidLines([]);
    setCfsProgress(null);
    setCfsTelemetry(null);
    setInspectRowIdx(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleProcessManual = async () => {
    resetMessages();
    if (!manualDate) {
      setError('Select a work date.');
      return;
    }
    const timeInIso = manualTimeIn ? `${manualDate}T${manualTimeIn}:00` : null;
    const outDate = manualTimeOutDate || manualDate;
    const timeOutIso = manualTimeOut ? `${outDate}T${manualTimeOut}:00` : null;

    setBusy(true);
    try {
      const calc = calculateAttendanceMetrics(
        {
          workDate: manualDate,
          timeIn: timeInIso,
          timeOut: timeOutIso,
          isRestDayOverride:
            manualRestDay === 'auto' ? undefined : manualRestDay === 'yes',
          rawTimestamps: [
            ...(timeInIso ? [{ raw: `Manual IN ${timeInIso}`, iso: timeInIso }] : []),
            ...(timeOutIso ? [{ raw: `Manual OUT ${timeOutIso}`, iso: timeOutIso }] : []),
          ],
        },
        schedule,
      );

      // Check server duplicate status accurately
      const { row } = await api.recalculatePreviewRow({
        workDate: calc.workDate,
        timeIn: calc.timeIn,
        timeOut: calc.timeOut,
        isRestDayOverride:
          manualRestDay === 'auto' ? undefined : manualRestDay === 'yes',
        rawTimestamps: calc.rawTimestamps,
      });

      setPreviewSource('manual');
      setPreviewImportId(null);
      setExtractedCount(row.rawTimestamps.length);
      setInvalidLines([]);
      setPreviewRows([{ ...row, selected: true, notes: manualNotes }]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to preview manual attendance.');
    } finally {
      setBusy(false);
    }
  };

  const handleProcessRaw = async () => {
    resetMessages();
    if (!rawText.trim()) {
      setError('Paste raw attendance timestamps before processing.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.previewRawLogs(rawText);
      setPreviewSource('raw_paste');
      setPreviewImportId(null);
      setExtractedCount(res.extractedTimestamps);
      setInvalidLines(res.invalidLines);
      setPreviewRows(res.preview.map((r) => ({ ...r, selected: true })));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to parse timestamps.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    resetMessages();
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    setBusy(true);
    try {
      const res = await api.previewExcelUpload(file);
      setPreviewSource('excel');
      setPreviewImportId(res.importId);
      setExtractedCount(res.extractedTimestamps);
      setInvalidLines(res.invalidLines);
      setPreviewRows(res.preview.map((r) => ({ ...r, selected: true })));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to parse uploaded spreadsheet.');
    } finally {
      setBusy(false);
    }
  };

  const handleFetchFromCfs = async () => {
    resetMessages();
    if (!cfs.connected) {
      setError('No CFS account connected yet. Configure your CFS credentials first.');
      return;
    }
    if (!cfsBioId.trim()) {
      setError('Enter your Bio ID to retrieve attendance from CFS.');
      return;
    }
    if (!cfsStartDate || !cfsEndDate || cfsStartDate > cfsEndDate) {
      setError('Select a valid start and end date range.');
      return;
    }

    setBusy(true);
    setCfsProgress('Authenticating with r2groupcfs.ph and retrieving attendance report...');
    setCfsTelemetry(null);

    try {
      const res = await api.fetchCfsAttendance({
        bioId: cfsBioId.trim(),
        startDate: cfsStartDate,
        endDate: cfsEndDate,
      });

      setCfsProgress(null);
      setCfsTelemetry({
        bioId: res.bioId,
        dateRange: `${res.dateRange.startDate} to ${res.dateRange.endDate}`,
        downloadStatus: res.message,
        fileName: res.fileName,
        importId: res.importId,
      });
      setPreviewSource('cfs');
      setPreviewImportId(res.importId);
      setExtractedCount(res.extractedTimestamps);
      setInvalidLines([]);
      setPreviewRows(res.preview.map((r) => ({ ...r, selected: true })));
    } catch (err: unknown) {
      setCfsProgress(null);
      setError(err instanceof Error ? err.message : 'Failed to fetch attendance from CFS.');
    } finally {
      setBusy(false);
    }
  };

  const handleEditPreviewField = async (
    idx: number,
    patch: {
      workDate?: string;
      timeIn?: string | null;
      timeOut?: string | null;
      scheduledTimeIn?: string | null;
      scheduledTimeOut?: string | null;
    },
  ) => {
    const target = previewRows[idx];
    if (!target) return;

    const nextWorkDate = patch.workDate ?? target.workDate;
    const nextTimeIn = patch.timeIn !== undefined ? patch.timeIn : target.timeIn;
    const nextTimeOut = patch.timeOut !== undefined ? patch.timeOut : target.timeOut;
    const nextScheduledTimeIn =
      patch.scheduledTimeIn !== undefined ? patch.scheduledTimeIn : target.scheduledTimeIn;
    const nextScheduledTimeOut =
      patch.scheduledTimeOut !== undefined ? patch.scheduledTimeOut : target.scheduledTimeOut;

    // Instant client-side preview recalculation using shared engine
    const localCalc = calculateAttendanceMetrics(
      {
        workDate: nextWorkDate,
        timeIn: nextTimeIn,
        timeOut: nextTimeOut,
        scheduledTimeIn: nextScheduledTimeIn,
        scheduledTimeOut: nextScheduledTimeOut,
        rawTimestamps: target.rawTimestamps,
      },
      schedule,
    );

    setPreviewRows((prev) =>
      prev.map((row, i) =>
        i === idx
          ? { ...localCalc, isDuplicate: row.isDuplicate, selected: row.selected, notes: row.notes }
          : row,
      ),
    );

    // Sync duplicate check with server when date changes
    if (patch.workDate && patch.workDate !== target.workDate) {
      try {
        const { row } = await api.recalculatePreviewRow({
          workDate: nextWorkDate,
          timeIn: nextTimeIn,
          timeOut: nextTimeOut,
          scheduledTimeIn: nextScheduledTimeIn,
          scheduledTimeOut: nextScheduledTimeOut,
          rawTimestamps: target.rawTimestamps,
        });
        setPreviewRows((prev) =>
          prev.map((r, i) => (i === idx ? { ...row, selected: r.selected, notes: r.notes } : r)),
        );
      } catch {
        // Keep local calculation
      }
    }
  };

  const handleCommitRecords = async () => {
    resetMessages();
    const chosen = previewRows.filter((r) => r.selected !== false);
    if (chosen.length === 0) {
      setError('Select at least one preview row to save.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.commitPreview({
        source: previewSource,
        overwriteDuplicates,
        importId: previewImportId,
        items: chosen.map((r) => ({
          workDate: r.workDate,
          timeIn: r.timeIn,
          timeOut: r.timeOut,
          scheduledTimeIn: r.scheduledTimeIn ?? null,
          scheduledTimeOut: r.scheduledTimeOut ?? null,
          isRestDayOverride: r.isRestDay,
          notes: r.notes,
          rawTimestamps: r.rawTimestamps,
        })),
      });

      setSuccessMsg(
        `Saved ${res.savedCount} attendance record${res.savedCount === 1 ? '' : 's'} to PostgreSQL${
          res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicate skipped)` : ''
        }.`,
      );
      setPreviewRows([]);
      setPreviewImportId(null);
      setInspectRowIdx(null);
      onRecordsSaved();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save attendance records.');
    } finally {
      setBusy(false);
    }
  };

  const duplicatesCount = previewRows.filter((r) => r.isDuplicate).length;
  const warningRows = previewRows.filter((r) => r.warnings.length > 0);
  const selectedCount = previewRows.filter((r) => r.selected !== false).length;

  return (
    <div className="space-y-6">
      {/* Header & Input Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Attendance Processor
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Parse timestamps, detect overnight shifts, inspect warnings, and confirm before saving.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: 'manual', label: 'Manual Entry', icon: PenLine },
              { id: 'upload', label: 'Upload Excel', icon: Upload },
              { id: 'raw', label: 'Paste Raw Logs', icon: ClipboardPaste },
              { id: 'cfs', label: 'Import from CFS', icon: CloudDownload },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  resetMessages();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Alerts */}
      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-start gap-3 text-sm text-red-700 dark:text-red-300"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">{error}</div>
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 flex items-start gap-3 text-sm text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">{successMsg}</div>
        </div>
      )}

      {/* Input Panels */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div key={activeTab} className="animate-module-enter">
        {activeTab === 'manual' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Manual Attendance Entry
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Enter a single shift (supports next-day overnight Time Out date).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Work Date
                </span>
                <input
                  type="date"
                  value={manualDate}
                  onChange={(e) => {
                    setManualDate(e.target.value);
                    setManualTimeOutDate(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Time In
                </span>
                <input
                  type="time"
                  value={manualTimeIn}
                  onChange={(e) => setManualTimeIn(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Time Out Date
                </span>
                <input
                  type="date"
                  value={manualTimeOutDate}
                  onChange={(e) => setManualTimeOutDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Time Out
                </span>
                <input
                  type="time"
                  value={manualTimeOut}
                  onChange={(e) => setManualTimeOut(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Day Classification
                </span>
                <select
                  value={manualRestDay}
                  onChange={(e) => setManualRestDay(e.target.value as 'auto' | 'yes' | 'no')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="auto">Auto (from schedule)</option>
                  <option value="no">Regular Workday</option>
                  <option value="yes">Rest Day</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Notes (optional)
              </span>
              <input
                type="text"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                placeholder="e.g., Approved early overtime or overnight deployment"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </label>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleProcessManual}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
              >
                <span>{busy ? 'Calculating...' : 'Process Attendance'}</span>
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Input</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'upload' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Upload Attendance Excel or CSV File
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Accepts .xlsx and .csv reports up to 5 MB. Original files are archived securely for reference.
                </p>
              </div>
              <button
                type="button"
                onClick={() => api.downloadSampleExcel()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Sample Excel (.xlsx)</span>
              </button>
            </div>

            <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/40 text-center space-y-3">
              <FileSpreadsheet className="w-8 h-8 mx-auto text-teal-700 dark:text-teal-400" />
              <div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {selectedFileName
                    ? `Selected: ${selectedFileName}`
                    : 'Choose an Excel (.xlsx) or CSV attendance export'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Automatically parses Date+Time columns, Excel dates, and chronological overnight shifts.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv"
                onChange={handleUploadFile}
                className="hidden"
              />
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>{busy ? 'Parsing file...' : 'Select File & Process'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Clear Input
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'raw' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Paste Raw Attendance Timestamps
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Paste biometric logs one per line. Supports standard date/time formats and overnight clock-outs past midnight.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_OVERNIGHT_LOGS)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                Load Overnight Sample
              </button>
            </div>

            <textarea
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`November 29, 2026, 10:20 AM\nNovember 30, 2026, 3:02 AM\nNovember 30, 2026, 8:02 AM\nNovember 30, 2026, 9:02 PM\nNovember 30, 2026, 9:05 PM`}
              className="w-full p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 text-sm font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-700/40"
            />

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleProcessRaw}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
              >
                <span>{busy ? 'Processing...' : 'Process Attendance'}</span>
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Input</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'cfs' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Import from CFS Attendance Portal
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Retrieves attendance directly from <span className="font-mono">r2groupcfs.ph/attendance/inout</span> using your encrypted CFS account.
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Connection:{' '}
                  <strong
                    className={
                      cfs.connected && cfs.connectionStatus === 'connected'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : cfs.connected
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-700 dark:text-slate-300'
                    }
                  >
                    {cfs.connected ? cfs.connectionStatus : 'Not configured'}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={onOpenCfsSettings}
                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline cursor-pointer"
                >
                  Configure CFS Account
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Bio ID
                </span>
                <input
                  type="text"
                  value={cfsBioId}
                  onChange={(e) => setCfsBioId(e.target.value)}
                  placeholder="Enter Bio ID"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Start Date
                </span>
                <input
                  type="date"
                  value={cfsStartDate}
                  onChange={(e) => setCfsStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  End Date
                </span>
                <input
                  type="date"
                  value={cfsEndDate}
                  onChange={(e) => setCfsEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </label>
            </div>

            {cfsProgress && (
              <p className="text-xs text-teal-700 dark:text-teal-400 font-medium">{cfsProgress}</p>
            )}

            {cfsTelemetry && (
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    {cfsTelemetry.downloadStatus}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    Bio ID: <span className="font-mono">{cfsTelemetry.bioId}</span> · Range:{' '}
                    <span className="font-mono">{cfsTelemetry.dateRange}</span>
                  </p>
                </div>
                {cfsTelemetry.importId && cfsTelemetry.fileName && (
                  <button
                    type="button"
                    onClick={() =>
                      api.downloadImportFile(cfsTelemetry.importId!, cfsTelemetry.fileName!)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Original Excel</span>
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleFetchFromCfs}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
              >
                <CloudDownload className="w-4 h-4" />
                <span>{busy ? 'Fetching from CFS...' : 'Fetch Attendance'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('upload')}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Manual Excel Fallback
              </button>
            </div>
          </div>
        )}
        </div>
      </section>

      {/* Preview & Confirmation Results */}
      {previewRows.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Preview Results — Confirm Before Saving
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {extractedCount} extracted timestamps · {previewRows.length} attendance shifts ·{' '}
                {duplicatesCount} duplicate{duplicatesCount === 1 ? '' : 's'} detected ·{' '}
                {warningRows.length} warning{warningRows.length === 1 ? '' : 's'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {duplicatesCount > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteDuplicates}
                    onChange={(e) => setOverwriteDuplicates(e.target.checked)}
                    className="rounded border-slate-300 accent-teal-700"
                  />
                  <span>Overwrite existing dates ({duplicatesCount})</span>
                </label>
              )}

              <button
                type="button"
                onClick={handleCommitRecords}
                disabled={busy || selectedCount === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>
                  {busy ? 'Saving...' : `Save ${selectedCount} Record${selectedCount === 1 ? '' : 's'}`}
                </span>
              </button>
            </div>
          </div>

          {/* Warnings Summary */}
          {(warningRows.length > 0 || invalidLines.length > 0) && (
            <div className="px-6 py-3 bg-amber-50/70 dark:bg-amber-950/20 border-b border-amber-200/70 dark:border-amber-900/50 space-y-1 text-xs text-amber-800 dark:text-amber-300">
              <p className="font-semibold">Processing Warnings</p>
              {warningRows.map((row) => (
                <p key={row.workDate}>
                  <span className="font-mono font-medium">{row.workDate}</span>:{' '}
                  {row.warnings.join(' ')}
                </p>
              ))}
              {invalidLines.length > 0 && (
                <p>
                  Skipped {invalidLines.length} unrecognized line
                  {invalidLines.length === 1 ? '' : 's'}: {invalidLines.slice(0, 3).join(' · ')}
                </p>
              )}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                  <th className="py-3 px-4 w-10">Save</th>
                  <th className="py-3 px-3">Work Date</th>
                  <th className="py-3 px-3">Time In (Editable)</th>
                  <th className="py-3 px-3">Time Out (Editable)</th>
                  <th className="py-3 px-3 text-right">Work Hrs</th>
                  <th className="py-3 px-3 text-right">Valid OT</th>
                  <th className="py-3 px-3 text-right">Undertime</th>
                  <th className="py-3 px-3 text-right">Late</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Logs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {previewRows.map((row, idx) => (
                  <tr
                    key={`${row.workDate}-${idx}`}
                    className={
                      row.isDuplicate
                        ? 'bg-amber-50/40 dark:bg-amber-950/10'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }
                  >
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={row.selected !== false}
                        onChange={(e) =>
                          setPreviewRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, selected: e.target.checked } : r,
                            ),
                          )
                        }
                        className="rounded border-slate-300 accent-teal-700"
                      />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <input
                        type="date"
                        value={row.workDate}
                        onChange={(e) =>
                          handleEditPreviewField(idx, { workDate: e.target.value })
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs tabular-nums"
                      />
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {formatDateDisplay(row.workDate)}
                        {row.isOvernight && ' · Overnight'}
                        {(row.scheduledTimeIn || row.scheduledTimeOut) && (
                          <span className="text-teal-700 dark:text-teal-400 font-medium">
                            {' '}
                            · Sched {formatHHmmDisplay(row.scheduledTimeIn ?? schedule.regularTimeIn)}–
                            {formatHHmmDisplay(row.scheduledTimeOut ?? schedule.regularTimeOut)}
                          </span>
                        )}
                        {row.isDuplicate && (
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            {' '}
                            · Exists in DB
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <input
                        type="datetime-local"
                        value={row.timeIn ? row.timeIn.slice(0, 16) : ''}
                        onChange={(e) =>
                          handleEditPreviewField(idx, {
                            timeIn: e.target.value ? `${e.target.value}:00` : null,
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs tabular-nums"
                      />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <input
                        type="datetime-local"
                        value={row.timeOut ? row.timeOut.slice(0, 16) : ''}
                        onChange={(e) =>
                          handleEditPreviewField(idx, {
                            timeOut: e.target.value ? `${e.target.value}:00` : null,
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs tabular-nums"
                      />
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {formatMinutesShort(row.workingMinutes)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {row.validOvertimeMinutes > 0
                        ? formatMinutesShort(row.validOvertimeMinutes)
                        : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {row.undertimeMinutes > 0 ? formatMinutesShort(row.undertimeMinutes) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                      {row.lateMinutes > 0 ? `${row.lateMinutes}m` : '—'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
                      {row.status}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setInspectRowIdx(idx)}
                          title="Inspect raw logs & edit supposed Time In / Time Out"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          title="Remove from preview"
                          className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Logs & Supposed Schedule Modal */}
      {inspectRowIdx !== null && previewRows[inspectRowIdx] && (() => {
        const row = previewRows[inspectRowIdx];
        const hasCustomSchedule = Boolean(row.scheduledTimeIn || row.scheduledTimeOut);
        const resolved = resolveScheduledTimesForDate(
          row.workDate,
          schedule,
          row.scheduledTimeIn,
          row.scheduledTimeOut,
        );
        const baseDaySched = resolveScheduledTimesForDate(row.workDate, schedule);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
            <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h4 className="font-display font-semibold text-slate-900 dark:text-white">
                  Shift Logs &amp; Schedule · {formatDateDisplay(row.workDate)}
                </h4>
                <button
                  type="button"
                  onClick={() => setInspectRowIdx(null)}
                  className="p-1 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs">
                {/* Per-Shift Supposed Schedule Override */}
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Supposed Schedule for This Shift
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {hasCustomSchedule
                          ? 'Using custom schedule override for this shift.'
                          : `${baseDaySched.source === 'weekday' ? 'Weekday schedule' : 'Default schedule'}: ${formatHHmmDisplay(baseDaySched.timeIn)} – ${formatHHmmDisplay(baseDaySched.timeOut)}`}
                      </p>
                    </div>
                    {hasCustomSchedule && (
                      <button
                        type="button"
                        onClick={() =>
                          handleEditPreviewField(inspectRowIdx, {
                            scheduledTimeIn: null,
                            scheduledTimeOut: null,
                          })
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset to Schedule</span>
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {SHIFT_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          handleEditPreviewField(inspectRowIdx, {
                            scheduledTimeIn: preset.timeIn,
                            scheduledTimeOut: preset.timeOut,
                          })
                        }
                        className={`px-2 py-1 rounded border text-[11px] font-mono cursor-pointer ${
                          resolved.timeIn === preset.timeIn && resolved.timeOut === preset.timeOut
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Supposed Time In
                      </span>
                      <input
                        type="time"
                        value={resolved.timeIn}
                        onChange={(e) =>
                          handleEditPreviewField(inspectRowIdx, {
                            scheduledTimeIn: e.target.value || null,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Supposed Time Out
                      </span>
                      <input
                        type="time"
                        value={resolved.timeOut}
                        onChange={(e) =>
                          handleEditPreviewField(inspectRowIdx, {
                            scheduledTimeOut: e.target.value || null,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Paired Time In</span>
                    <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                      {formatTimeDisplay(row.timeIn)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Paired Time Out</span>
                    <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                      {formatTimeDisplay(row.timeOut)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Status</span>
                    <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                      {row.status}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Before / After OT</span>
                    <p className="font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {formatMinutesShort(row.beforeScheduleOtMinutes)} /{' '}
                      {formatMinutesShort(row.afterScheduleOtMinutes)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Late</span>
                    <p className="font-mono text-red-700 dark:text-red-400 mt-0.5">
                      {row.lateMinutes > 0 ? `${row.lateMinutes}m` : '—'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Undertime</span>
                    <p className="font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                      {row.undertimeMinutes > 0 ? formatMinutesShort(row.undertimeMinutes) : '—'}
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-700 dark:text-slate-300">
                    Original Raw Timestamps Preserved
                  </p>
                  {row.rawTimestamps.length === 0 ? (
                    <p className="text-slate-500">No raw punches attached.</p>
                  ) : (
                    <ul className="space-y-1 font-mono bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 max-h-40 overflow-y-auto">
                      {row.rawTimestamps.map((rt, i) => (
                        <li key={i} className="text-slate-700 dark:text-slate-300">
                          {rt.raw} <span className="text-slate-400">→ {rt.iso}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
