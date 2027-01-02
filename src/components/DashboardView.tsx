import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LineChart,
  Line,
  Legend,
} from 'recharts';
import {
  Plus,
  Cpu,
  CloudDownload,
  CalendarRange,
  FileBarChart2,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { api, type DashboardPayload } from '../lib/api';
import {
  formatDateDisplay,
  formatMinutesShort,
  formatTimeDisplay,
} from '../shared/attendanceEngine';
import type { PageId } from './SidebarLayout';

interface DashboardViewProps {
  onNavigate: (page: PageId, subTab?: string) => void;
  refreshKey: number;
}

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

export function DashboardView({ onNavigate, refreshKey }: DashboardViewProps) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await api.getDashboard();
      setData(payload);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, refreshKey]);

  const consistencyMetrics = useMemo(() => {
    if (!data) {
      return {
        totalStatusEntries: 0,
        onTimePct: 0,
        onTimeWidth: 0,
        restDayWidth: 0,
        lateWidth: 0,
        issueWidth: 0,
      };
    }
    const { statusCounts } = data;
    const total =
      statusCounts.onTime +
      statusCounts.late +
      statusCounts.undertime +
      statusCounts.restDay +
      statusCounts.incomplete;
    if (total === 0) {
      return {
        totalStatusEntries: 0,
        onTimePct: 0,
        onTimeWidth: 0,
        restDayWidth: 0,
        lateWidth: 0,
        issueWidth: 0,
      };
    }
    return {
      totalStatusEntries: total,
      onTimePct: Math.round((statusCounts.onTime / total) * 100),
      onTimeWidth: (statusCounts.onTime / total) * 100,
      restDayWidth: (statusCounts.restDay / total) * 100,
      lateWidth: (statusCounts.late / total) * 100,
      issueWidth: ((statusCounts.undertime + statusCounts.incomplete) / total) * 100,
    };
  }, [data]);

  if (loading && !data) {
    return (
      <div className="space-y-6" role="status" aria-live="polite" aria-label="Loading dashboard">
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 sm:gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-7 h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          <div className="xl:col-span-5 h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        </div>
        <span className="sr-only">Loading dashboard analytics...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div
        role="alert"
        className="p-6 rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 space-y-3"
      >
        <p className="text-sm font-semibold text-red-700 dark:text-red-400">
          Could not load dashboard metrics
        </p>
        <p className="text-sm text-slate-600 dark:text-slate-400">{error}</p>
        <button
          type="button"
          onClick={loadDashboard}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const {
    summary,
    activeCutoff,
    usingLatestPopulatedCutoff,
    recentAttendance,
    chartRecords,
    monthlySummary,
    statusCounts,
  } = data;

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Quick Actions Bar */}
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 sm:pb-6 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Attendance Overview
            </h2>
            <button
              type="button"
              onClick={loadDashboard}
              disabled={loading}
              title="Refresh dashboard"
              aria-label="Refresh dashboard"
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {usingLatestPopulatedCutoff
              ? `Showing latest populated cutoff (${activeCutoff.label})`
              : `Active payroll cutoff: ${activeCutoff.label}`}
            {' · '}
            {data.allTimeTotalRecords} total logged shifts
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('processor', 'manual')}
            className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Add Attendance</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('processor', 'raw')}
            className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span>Process Logs</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('processor', 'cfs')}
            className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <CloudDownload className="w-3.5 h-3.5 shrink-0" />
            <span>CFS Retrieve</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="inline-flex items-center justify-center sm:justify-start gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <CalendarRange className="w-3.5 h-3.5 shrink-0" />
            <span>Current Cutoff</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileBarChart2 className="w-3.5 h-3.5 shrink-0" />
            <span>Generate Reports</span>
          </button>
        </div>
      </section>

      {/* 6 Summary Cards */}
      <section className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Days Present
          </p>
          <p className="font-mono text-xl sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {summary.daysPresent}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {summary.incompleteCount > 0
              ? `${summary.incompleteCount} incomplete`
              : `${summary.restDaysWorked} rest-day shifts`}
          </p>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Working Hours
          </p>
          <p className="font-mono text-xl sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {formatMinutesShort(summary.totalWorkingMinutes)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {(summary.totalWorkingMinutes / 60).toFixed(2)} hrs net
          </p>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Overtime
          </p>
          <p className="font-mono text-xl sm:text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatMinutesShort(summary.totalOvertimeMinutes)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Valid approved OT</p>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Undertime
          </p>
          <p className="font-mono text-xl sm:text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
            {formatMinutesShort(summary.totalUndertimeMinutes)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Short of required hrs</p>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Late Minutes
          </p>
          <p className="font-mono text-xl sm:text-2xl font-semibold tabular-nums text-red-700 dark:text-red-400">
            {summary.totalLateMinutes}m
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Across {summary.lateDaysCount} late shift{summary.lateDaysCount === 1 ? '' : 's'}
          </p>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Current Payroll Cutoff
          </p>
          <p className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug pt-0.5">
            {activeCutoff.label}
          </p>
          <p className="text-xs text-teal-700 dark:text-teal-400">
            {activeCutoff.half === 1 ? 'First Cutoff' : 'Second Cutoff'}
          </p>
        </div>
      </section>

      {/* Attendance Analytics Charts */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6">
        <div className="xl:col-span-7 min-w-0 p-4 sm:p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Working Hours &amp; Overtime / Undertime Trends
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Last {chartRecords.length} logged work dates (hours excluding unpaid lunch)
              </p>
            </div>
          </div>

          {chartRecords.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-6">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No attendance logs recorded yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                Import logs from CFS, upload an Excel/CSV report, paste raw timestamps, or add a
                manual shift to view live analytics.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('processor', 'raw')}
                className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium cursor-pointer"
              >
                <span>Open Attendance Processor</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="h-60 sm:h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartRecords} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="h" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #334155',
                      borderRadius: 8,
                      color: '#f8fafc',
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    dataKey="workingHours"
                    name="Working Hrs"
                    fill="#0f766e"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="overtimeHours"
                    name="Valid OT"
                    fill="#16a34a"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="undertimeHours"
                    name="Undertime"
                    fill="#d97706"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="xl:col-span-5 min-w-0 p-4 sm:p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Attendance Consistency &amp; Monthly Summary
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              On-time discipline and monthly hour totals from saved records
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                On-time consistency rate
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                {consistencyMetrics.onTimePct}%
              </span>
            </div>
            <div
              className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex"
              role="progressbar"
              aria-valuenow={consistencyMetrics.onTimePct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="On-time attendance consistency percentage"
            >
              {consistencyMetrics.totalStatusEntries > 0 && (
                <>
                  <div
                    style={{ width: `${consistencyMetrics.onTimeWidth}%` }}
                    className="bg-emerald-600 h-full"
                  />
                  <div
                    style={{ width: `${consistencyMetrics.restDayWidth}%` }}
                    className="bg-sky-500 h-full"
                  />
                  <div
                    style={{ width: `${consistencyMetrics.lateWidth}%` }}
                    className="bg-amber-500 h-full"
                  />
                  <div
                    style={{ width: `${consistencyMetrics.issueWidth}%` }}
                    className="bg-red-500 h-full"
                  />
                </>
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums pt-1">
              <span>On-Time: {statusCounts.onTime}</span>
              <span>Late: {statusCounts.late}</span>
              <span>Undertime: {statusCounts.undertime}</span>
              <span>Rest Day: {statusCounts.restDay}</span>
              <span>Incomplete: {statusCounts.incomplete}</span>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            {monthlySummary.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                Monthly trends will populate automatically as records are saved.
              </p>
            ) : (
              <div className="h-44 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={monthlySummary}
                    margin={{ top: 6, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="h" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid #334155',
                        borderRadius: 8,
                        color: '#f8fafc',
                        fontSize: 12,
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="workingHours"
                      name="Working Hrs"
                      stroke="#0f766e"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="overtimeHours"
                      name="Valid OT"
                      stroke="#16a34a"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Recent Attendance Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-4 sm:px-6 py-4 flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recent Attendance
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Latest processed and manually logged shifts
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('records')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            <span>View all records</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                <th className="py-3 px-4 sm:px-6">Date</th>
                <th className="py-3 px-3 sm:px-4">Time In</th>
                <th className="py-3 px-3 sm:px-4">Time Out</th>
                <th className="py-3 px-3 sm:px-4 text-right">Total Hours</th>
                <th className="py-3 px-3 sm:px-4 text-right">Overtime</th>
                <th className="py-3 px-3 sm:px-4 text-right">Undertime</th>
                <th className="py-3 px-4 sm:px-6 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {recentAttendance.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    No attendance records yet. Use the Attendance Processor to import or enter your
                    first shift.
                  </td>
                </tr>
              ) : (
                recentAttendance.map((rec) => (
                  <tr
                    key={rec.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="py-3 px-4 sm:px-6 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      <span>{formatDateDisplay(rec.workDate)}</span>
                      {rec.isOvernight && (
                        <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                          · Overnight
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 sm:px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatTimeDisplay(rec.timeIn)}
                    </td>
                    <td className="py-3 px-3 sm:px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatTimeDisplay(rec.timeOut)}
                    </td>
                    <td className="py-3 px-3 sm:px-4 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatMinutesShort(rec.workingMinutes)}
                    </td>
                    <td className="py-3 px-3 sm:px-4 text-right font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {rec.validOvertimeMinutes > 0
                        ? formatMinutesShort(rec.validOvertimeMinutes)
                        : '—'}
                    </td>
                    <td className="py-3 px-3 sm:px-4 text-right font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400 whitespace-nowrap">
                      {rec.undertimeMinutes > 0 ? formatMinutesShort(rec.undertimeMinutes) : '—'}
                    </td>
                    <td
                      className={`py-3 px-4 sm:px-6 text-right text-xs font-semibold whitespace-nowrap ${statusTextClass(
                        rec.status,
                      )}`}
                    >
                      {rec.status}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
