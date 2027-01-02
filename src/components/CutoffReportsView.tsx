import { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Printer,
  Calendar,
  CheckCircle2,
  X,
  Lock,
} from 'lucide-react';
import {
  api,
  type AttendanceRecord,
  type CutoffLockStatus,
  type CutoffSummaryMetrics,
} from '../lib/api';
import {
  formatDateDisplay,
  formatMinutesShort,
  formatTimeDisplay,
  getCutoffForDate,
  getTodayManilaDate,
  shiftCutoff,
  type CutoffDescriptor,
} from '../shared/attendanceEngine';

interface CutoffReportsViewProps {
  firstCutoffEnd: number;
  username: string;
  refreshKey: number;
}

type BreakdownTab = 'daily' | 'overtime' | 'undertime';

export function CutoffReportsView({
  firstCutoffEnd,
  username,
  refreshKey,
}: CutoffReportsViewProps) {
  const initialCutoff = getCutoffForDate(getTodayManilaDate(), firstCutoffEnd);
  const [selectedCutoff, setSelectedCutoff] = useState<CutoffDescriptor>(initialCutoff);
  const [lockStatus, setLockStatus] = useState<CutoffLockStatus | null>(null);
  const [summary, setSummary] = useState<CutoffSummaryMetrics | null>(null);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [compareCutoff, setCompareCutoff] = useState<CutoffDescriptor | null>(null);
  const [compareSummary, setCompareSummary] = useState<CutoffSummaryMetrics | null>(null);
  const [activeTab, setActiveTab] = useState<BreakdownTab>('daily');
  const [loading, setLoading] = useState(true);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCutoff = async (target: CutoffDescriptor) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.getCutoffSummary({
        year: target.year,
        month: target.month,
        half: target.half,
      });
      setSelectedCutoff(res.cutoff);
      setLockStatus(res.lockStatus);
      setSummary(res.summary);
      setRecords(res.records);
      setCompareCutoff(res.compareCutoff);
      setCompareSummary(res.compareSummary);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load cutoff report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCutoff(selectedCutoff);
  }, [refreshKey, firstCutoffEnd]);

  const navigateDelta = (delta: number) => {
    const next = shiftCutoff(
      selectedCutoff.year,
      selectedCutoff.month,
      selectedCutoff.half,
      delta,
      firstCutoffEnd,
    );
    loadCutoff(next);
  };

  const handleMonthJump = (ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return;
    const target = getCutoffForDate(`${y}-${String(m).padStart(2, '0')}-01`, firstCutoffEnd);
    loadCutoff(target);
  };

  const handleExportExcel = async () => {
    if (!summary || exportingExcel) return;
    setExportingExcel(true);
    setError(null);
    setNotice(null);
    try {
      await api.downloadCutoffExcel({
        year: selectedCutoff.year,
        month: selectedCutoff.month,
        half: selectedCutoff.half,
        key: selectedCutoff.key,
      });
      setNotice(`Downloaded Attendance_Cutoff_${selectedCutoff.key}.xlsx`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to export Excel report.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handlePrintReport = () => {
    if (!summary) return;
    setError(null);
    setNotice(null);

    let printTriggered = false;
    const onBeforePrint = () => {
      printTriggered = true;
    };
    window.addEventListener('beforeprint', onBeforePrint, { once: true });

    try {
      window.print();
    } catch {
      // Sandboxed iframe or mobile WebView blocked window.print()
    }

    window.setTimeout(() => {
      window.removeEventListener('beforeprint', onBeforePrint);
      if (!printTriggered) {
        setShowPrintPreview(true);
      }
    }, 250);
  };

  const handleExportPdf = () => {
    if (!summary) return;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(16);
    doc.text('ChronoLog Payroll Cutoff Report', 40, 42);
    doc.setFontSize(10);
    doc.setTextColor(90);
    doc.text(
      `Period: ${selectedCutoff.label} (${selectedCutoff.startDate} to ${selectedCutoff.endDate})  |  Account: ${username}`,
      40,
      60,
    );

    autoTable(doc, {
      startY: 74,
      head: [
        [
          'Days Present',
          'Working Hours',
          'Valid Overtime',
          'Undertime',
          'Late Minutes',
          'Rest-Day Work',
          'Incomplete',
        ],
      ],
      body: [
        [
          String(summary.daysPresent),
          formatMinutesShort(summary.totalWorkingMinutes),
          formatMinutesShort(summary.totalOvertimeMinutes),
          formatMinutesShort(summary.totalUndertimeMinutes),
          `${summary.totalLateMinutes}m`,
          formatMinutesShort(summary.totalRestDayMinutes),
          String(summary.incompleteCount),
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [15, 118, 110] },
      styles: { fontSize: 9 },
    });

    const nextY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 140;

    autoTable(doc, {
      startY: nextY + 18,
      head: [
        [
          'Work Date',
          'Time In',
          'Time Out',
          'Total Hrs',
          'Valid OT',
          'Rest-Day',
          'Undertime',
          'Late',
          'Status',
        ],
      ],
      body: records.map((r) => [
        `${r.workDate}${r.isOvernight ? ' (ON)' : ''}`,
        formatTimeDisplay(r.timeIn),
        formatTimeDisplay(r.timeOut),
        formatMinutesShort(r.workingMinutes),
        r.validOvertimeMinutes > 0 ? formatMinutesShort(r.validOvertimeMinutes) : '—',
        r.restDayMinutes > 0 ? formatMinutesShort(r.restDayMinutes) : '—',
        r.undertimeMinutes > 0 ? formatMinutesShort(r.undertimeMinutes) : '—',
        r.lateMinutes > 0 ? `${r.lateMinutes}m` : '—',
        r.status,
      ]),
      theme: 'striped',
      headStyles: { fillColor: [30, 41, 59] },
      styles: { fontSize: 8.5 },
    });

    doc.save(`Attendance_Cutoff_${selectedCutoff.key}.pdf`);
  };

  const overtimeRows = records.filter(
    (r) => r.validOvertimeMinutes > 0 || r.restDayMinutes > 0 || r.invalidOvertimeMinutes > 0,
  );
  const undertimeRows = records.filter(
    (r) => r.undertimeMinutes > 0 || r.lateMinutes > 0 || r.earlyOutMinutes > 0,
  );

  const deltaFormat = (curr: number, prev: number, unit: 'min' | 'days') => {
    const diff = curr - prev;
    if (diff === 0) return 'No change';
    const sign = diff > 0 ? '+' : '-';
    if (unit === 'days') return `${sign}${Math.abs(diff)}d`;
    return `${sign}${formatMinutesShort(Math.abs(diff))}`;
  };

  return (
    <div className="space-y-6">
      {/* Header & Exports */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Payroll Cutoff Reports
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Automatic 1st–{firstCutoffEnd}th and {firstCutoffEnd + 1}th–end payroll cutoff summaries with comparison and exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!summary || exportingExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>{exportingExcel ? 'Exporting...' : 'Export Excel'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!summary}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            onClick={handlePrintReport}
            disabled={!summary}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Report</span>
          </button>
        </div>
      </div>

      {/* Cutoff Navigator */}
      <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigateDelta(-1)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Previous Cutoff"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="px-2">
            <div className="flex items-center gap-2">
              <p className="font-display text-base font-bold text-slate-900 dark:text-white">
                {selectedCutoff.label}
              </p>
              {lockStatus?.isLocked && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Finalized &amp; Locked</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedCutoff.half === 1
                ? `First Cutoff (1st–${firstCutoffEnd}th)`
                : `Second Cutoff (${firstCutoffEnd + 1}th–End)`}
              {' · '}
              <span className="font-mono">{selectedCutoff.startDate}</span> to{' '}
              <span className="font-mono">{selectedCutoff.endDate}</span>
              {lockStatus?.isLocked && lockStatus.lockReason ? ` · ${lockStatus.lockReason}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigateDelta(1)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Next Cutoff"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => loadCutoff(getCutoffForDate(getTodayManilaDate(), firstCutoffEnd))}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Current Cutoff
          </button>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="month"
              value={`${selectedCutoff.year}-${String(selectedCutoff.month).padStart(2, '0')}`}
              onChange={(e) => handleMonthJump(e.target.value)}
              className="bg-transparent font-mono text-xs focus:outline-none"
            />
          </label>
        </div>
      </section>

      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300 no-print">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 flex items-center gap-2.5 text-sm text-emerald-800 dark:text-emerald-300 no-print">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* 7 Cutoff Summary Metrics */}
      {summary && (
        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            {
              label: 'Days Present',
              value: String(summary.daysPresent),
              delta: compareSummary
                ? deltaFormat(summary.daysPresent, compareSummary.daysPresent, 'days')
                : '',
            },
            {
              label: 'Working Hours',
              value: formatMinutesShort(summary.totalWorkingMinutes),
              delta: compareSummary
                ? deltaFormat(
                    summary.totalWorkingMinutes,
                    compareSummary.totalWorkingMinutes,
                    'min',
                  )
                : '',
            },
            {
              label: 'Valid Overtime',
              value: formatMinutesShort(summary.totalOvertimeMinutes),
              delta: compareSummary
                ? deltaFormat(
                    summary.totalOvertimeMinutes,
                    compareSummary.totalOvertimeMinutes,
                    'min',
                  )
                : '',
            },
            {
              label: 'Undertime',
              value: formatMinutesShort(summary.totalUndertimeMinutes),
              delta: compareSummary
                ? deltaFormat(
                    summary.totalUndertimeMinutes,
                    compareSummary.totalUndertimeMinutes,
                    'min',
                  )
                : '',
            },
            {
              label: 'Late Minutes',
              value: `${summary.totalLateMinutes}m`,
              delta: compareSummary
                ? deltaFormat(summary.totalLateMinutes, compareSummary.totalLateMinutes, 'min')
                : '',
            },
            {
              label: 'Rest-Day Work',
              value: formatMinutesShort(summary.totalRestDayMinutes),
              delta: `${summary.restDaysWorked} shift${summary.restDaysWorked === 1 ? '' : 's'}`,
            },
            {
              label: 'Incomplete',
              value: String(summary.incompleteCount),
              delta: summary.incompleteCount > 0 ? 'Needs review' : 'All complete',
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1"
            >
              <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
              <p className="font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {kpi.value}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {kpi.delta}
              </p>
            </div>
          ))}
        </section>
      )}

      {/* Period Comparison Strip */}
      {summary && compareSummary && compareCutoff && (
        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
            Cutoff Period Comparison · {selectedCutoff.label} vs {compareCutoff.label}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4">Metric</th>
                  <th className="py-2 px-4 text-right">{selectedCutoff.label}</th>
                  <th className="py-2 px-4 text-right">{compareCutoff.label}</th>
                  <th className="py-2 pl-4 text-right">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                <tr>
                  <td className="py-2 pr-4 font-sans text-slate-700 dark:text-slate-300">
                    Total Working Hours
                  </td>
                  <td className="py-2 px-4 text-right">
                    {formatMinutesShort(summary.totalWorkingMinutes)}
                  </td>
                  <td className="py-2 px-4 text-right text-slate-500">
                    {formatMinutesShort(compareSummary.totalWorkingMinutes)}
                  </td>
                  <td className="py-2 pl-4 text-right font-semibold">
                    {deltaFormat(
                      summary.totalWorkingMinutes,
                      compareSummary.totalWorkingMinutes,
                      'min',
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-slate-700 dark:text-slate-300">
                    Valid Overtime
                  </td>
                  <td className="py-2 px-4 text-right text-emerald-700 dark:text-emerald-400">
                    {formatMinutesShort(summary.totalOvertimeMinutes)}
                  </td>
                  <td className="py-2 px-4 text-right text-slate-500">
                    {formatMinutesShort(compareSummary.totalOvertimeMinutes)}
                  </td>
                  <td className="py-2 pl-4 text-right font-semibold">
                    {deltaFormat(
                      summary.totalOvertimeMinutes,
                      compareSummary.totalOvertimeMinutes,
                      'min',
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-slate-700 dark:text-slate-300">
                    Undertime / Late Minutes
                  </td>
                  <td className="py-2 px-4 text-right text-amber-700 dark:text-amber-400">
                    {formatMinutesShort(summary.totalUndertimeMinutes)} / {summary.totalLateMinutes}m
                  </td>
                  <td className="py-2 px-4 text-right text-slate-500">
                    {formatMinutesShort(compareSummary.totalUndertimeMinutes)} /{' '}
                    {compareSummary.totalLateMinutes}m
                  </td>
                  <td className="py-2 pl-4 text-right font-semibold">
                    {deltaFormat(
                      summary.totalUndertimeMinutes,
                      compareSummary.totalUndertimeMinutes,
                      'min',
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Breakdown Tabs */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Cutoff Breakdown ({records.length} records)
          </h3>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 no-print">
            {(
              [
                { id: 'daily', label: 'Daily Attendance' },
                { id: 'overtime', label: `Overtime (${overtimeRows.length})` },
                { id: 'undertime', label: `Undertime & Late (${undertimeRows.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">Loading cutoff breakdown...</div>
          ) : activeTab === 'daily' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                  <th className="py-3 px-6">Work Date</th>
                  <th className="py-3 px-4">Time In</th>
                  <th className="py-3 px-4">Time Out</th>
                  <th className="py-3 px-4 text-right">Working Hrs</th>
                  <th className="py-3 px-4 text-right">Valid OT</th>
                  <th className="py-3 px-4 text-right">Undertime</th>
                  <th className="py-3 px-4 text-right">Late</th>
                  <th className="py-3 px-6 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {records.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      No attendance logs found in {selectedCutoff.label}.
                    </td>
                  </tr>
                ) : (
                  records.map((r) => (
                    <tr key={r.id}>
                      <td className="py-3 px-6 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatDateDisplay(r.workDate)}
                        {r.isOvernight && <span className="text-slate-500"> · Overnight</span>}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums">{formatTimeDisplay(r.timeIn)}</td>
                      <td className="py-3 px-4 font-mono tabular-nums">{formatTimeDisplay(r.timeOut)}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                        {formatMinutesShort(r.workingMinutes)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {r.validOvertimeMinutes > 0 ? formatMinutesShort(r.validOvertimeMinutes) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {r.undertimeMinutes > 0 ? formatMinutesShort(r.undertimeMinutes) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                        {r.lateMinutes > 0 ? `${r.lateMinutes}m` : '—'}
                      </td>
                      <td className="py-3 px-6 text-right font-semibold">{r.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : activeTab === 'overtime' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                  <th className="py-3 px-6">Work Date</th>
                  <th className="py-3 px-4 text-right">Before Schedule OT</th>
                  <th className="py-3 px-4 text-right">After Schedule OT</th>
                  <th className="py-3 px-4 text-right">Rest-Day Actual</th>
                  <th className="py-3 px-4 text-right">Approved Valid OT</th>
                  <th className="py-3 px-6 text-right">Unqualified (&lt; min / over cap)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono tabular-nums">
                {overtimeRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center font-sans text-slate-500">
                      No overtime or rest-day work rendered during this cutoff.
                    </td>
                  </tr>
                ) : (
                  overtimeRows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-3 px-6 font-sans font-medium text-slate-900 dark:text-slate-100">
                        {formatDateDisplay(r.workDate)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {r.beforeScheduleOtMinutes > 0
                          ? formatMinutesShort(r.beforeScheduleOtMinutes)
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {r.afterScheduleOtMinutes > 0
                          ? formatMinutesShort(r.afterScheduleOtMinutes)
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-right text-sky-700 dark:text-sky-400">
                        {r.restDayMinutes > 0 ? formatMinutesShort(r.restDayMinutes) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatMinutesShort(r.validOvertimeMinutes)}
                      </td>
                      <td className="py-3 px-6 text-right text-slate-500">
                        {r.invalidOvertimeMinutes > 0
                          ? formatMinutesShort(r.invalidOvertimeMinutes)
                          : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                  <th className="py-3 px-6">Work Date</th>
                  <th className="py-3 px-4">Time In</th>
                  <th className="py-3 px-4">Time Out</th>
                  <th className="py-3 px-4 text-right">Late Minutes</th>
                  <th className="py-3 px-4 text-right">Early Time-Out</th>
                  <th className="py-3 px-6 text-right">Total Undertime</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono tabular-nums">
                {undertimeRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center font-sans text-slate-500">
                      Zero late arrivals or undertime recorded in this cutoff.
                    </td>
                  </tr>
                ) : (
                  undertimeRows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-3 px-6 font-sans font-medium text-slate-900 dark:text-slate-100">
                        {formatDateDisplay(r.workDate)}
                      </td>
                      <td className="py-3 px-4">{formatTimeDisplay(r.timeIn)}</td>
                      <td className="py-3 px-4">{formatTimeDisplay(r.timeOut)}</td>
                      <td className="py-3 px-4 text-right text-red-700 dark:text-red-400">
                        {r.lateMinutes > 0 ? `${r.lateMinutes}m` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right text-amber-700 dark:text-amber-400">
                        {r.earlyOutMinutes > 0 ? formatMinutesShort(r.earlyOutMinutes) : '—'}
                      </td>
                      <td className="py-3 px-6 text-right font-semibold text-amber-700 dark:text-amber-400">
                        {r.undertimeMinutes > 0 ? formatMinutesShort(r.undertimeMinutes) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Print Preview Modal (automatic fallback when embedded preview or mobile WebView blocks window.print) */}
      {showPrintPreview && summary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 no-print">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="font-display font-semibold text-slate-900 dark:text-white">
                  Printable Cutoff Report
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Direct browser printing is restricted inside embedded previews. Download the print-ready PDF below or open the app in a new tab to print directly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintPreview(false)}
                aria-label="Close print preview"
                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 bg-slate-100 dark:bg-slate-950">
              <div className="bg-white text-slate-900 p-6 rounded-lg border border-slate-200 space-y-5 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <h4 className="font-display text-lg font-bold text-slate-900">
                      ChronoLog Payroll Cutoff Report
                    </h4>
                    <p className="text-slate-600 mt-0.5">
                      {selectedCutoff.label} ({selectedCutoff.startDate} to {selectedCutoff.endDate})
                    </p>
                  </div>
                  <p className="text-slate-500">Account: {username}</p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500">Days Present</span>
                    <p className="font-mono text-sm font-semibold mt-0.5">{summary.daysPresent}</p>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500">Working Hours</span>
                    <p className="font-mono text-sm font-semibold mt-0.5">
                      {formatMinutesShort(summary.totalWorkingMinutes)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500">Valid Overtime</span>
                    <p className="font-mono text-sm font-semibold mt-0.5">
                      {formatMinutesShort(summary.totalOvertimeMinutes)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200">
                    <span className="text-slate-500">Undertime / Late</span>
                    <p className="font-mono text-sm font-semibold mt-0.5">
                      {formatMinutesShort(summary.totalUndertimeMinutes)} / {summary.totalLateMinutes}m
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-300 text-[11px] text-slate-600">
                        <th className="py-2 pr-3">Work Date</th>
                        <th className="py-2 px-2">Time In</th>
                        <th className="py-2 px-2">Time Out</th>
                        <th className="py-2 px-2 text-right">Work Hrs</th>
                        <th className="py-2 px-2 text-right">Valid OT</th>
                        <th className="py-2 px-2 text-right">Undertime</th>
                        <th className="py-2 px-2 text-right">Late</th>
                        <th className="py-2 pl-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                      {records.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-6 text-center font-sans text-slate-500">
                            No attendance records in this cutoff period.
                          </td>
                        </tr>
                      ) : (
                        records.map((r) => (
                          <tr key={r.id}>
                            <td className="py-1.5 pr-3 font-sans font-medium whitespace-nowrap">
                              {r.workDate}
                              {r.isOvernight ? ' (ON)' : ''}
                            </td>
                            <td className="py-1.5 px-2 whitespace-nowrap">
                              {formatTimeDisplay(r.timeIn)}
                            </td>
                            <td className="py-1.5 px-2 whitespace-nowrap">
                              {formatTimeDisplay(r.timeOut)}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {formatMinutesShort(r.workingMinutes)}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {r.validOvertimeMinutes > 0
                                ? formatMinutesShort(r.validOvertimeMinutes)
                                : '—'}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {r.undertimeMinutes > 0
                                ? formatMinutesShort(r.undertimeMinutes)
                                : '—'}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {r.lateMinutes > 0 ? `${r.lateMinutes}m` : '—'}
                            </td>
                            <td className="py-1.5 pl-2 text-right font-sans font-semibold">
                              {r.status}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2.5 shrink-0 bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setShowPrintPreview(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Browser Print</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleExportPdf();
                  setNotice(`Downloaded print-ready Attendance_Cutoff_${selectedCutoff.key}.pdf`);
                  setShowPrintPreview(false);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Download Print-Ready PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
