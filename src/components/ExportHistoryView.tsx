import { useCallback, useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  Search,
  RefreshCw,
  Download,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { api, type ExportHistoryItem } from '../lib/api';
import { formatMinutesShort } from '../shared/attendanceEngine';
import { useDebouncedValue } from '../lib/useDebouncedValue';

interface ExportHistoryViewProps {
  refreshKey: number;
  onGoToReports: () => void;
  onGoToOtForms: () => void;
}

function formatDateTimeShort(iso: string): string {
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

export function ExportHistoryView({
  refreshKey,
  onGoToReports,
  onGoToOtForms,
}: ExportHistoryViewProps) {
  const [exportsList, setExportsList] = useState<ExportHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery, 240);
  const [redownloadingId, setRedownloadingId] = useState<number | null>(null);

  const loadExports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listExports({
        exportType: typeFilter,
        q: debouncedSearch.trim() || undefined,
      });
      setExportsList(data.exports);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load export history.');
    } finally {
      setLoading(false);
    }
  }, [typeFilter, debouncedSearch]);

  useEffect(() => {
    loadExports();
  }, [loadExports, refreshKey]);

  const handleRedownloadCutoff = async (item: ExportHistoryItem) => {
    if (!item.metadata) return;
    try {
      const meta = JSON.parse(item.metadata) as {
        year?: number;
        month?: number;
        half?: 1 | 2;
        key?: string;
      };
      if (!meta.year || !meta.month || !meta.half || !meta.key) return;
      setRedownloadingId(item.id);
      await api.downloadCutoffExcel({
        year: meta.year,
        month: meta.month,
        half: meta.half,
        key: meta.key,
      });
      await loadExports();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to regenerate cutoff Excel report.');
    } finally {
      setRedownloadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Export History
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Track every generated payroll cutoff report, Overtime Form, and Rest Day OT Form with
            date ranges and totals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onGoToReports}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <span>Cutoff Reports</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onGoToOtForms}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Generate OT Forms</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center gap-2 text-sm text-red-700 dark:text-red-300"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex flex-col sm:flex-row gap-3 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search filename or cutoff period..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by export type"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
          >
            <option value="all">All Export Types</option>
            <option value="cutoff_excel">Cutoff Attendance Reports</option>
            <option value="ot_form">Overtime Forms (OT)</option>
            <option value="rdot_form">Rest Day OT Forms (RDOT)</option>
          </select>
        </div>

        <button
          type="button"
          onClick={loadExports}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Generated</th>
                <th className="py-3 px-4 font-medium">Export Type</th>
                <th className="py-3 px-4 font-medium">File Name</th>
                <th className="py-3 px-4 font-medium">Cutoff / Date Range</th>
                <th className="py-3 px-4 font-medium text-right">Records · Hours</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {exportsList.map((item) => {
                const canRedownload = item.exportType === 'cutoff_excel' && Boolean(item.metadata);
                return (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTimeShort(item.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-teal-700 dark:text-teal-400 whitespace-nowrap">
                      {exportTypeLabel(item.exportType)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-900 dark:text-slate-100 max-w-xs truncate">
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
                        {item.recordCount} shift{item.recordCount === 1 ? '' : 's'}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {item.totalMinutes > 0 ? formatMinutesShort(item.totalMinutes) : '—'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canRedownload ? (
                        <button
                          type="button"
                          disabled={redownloadingId === item.id}
                          onClick={() => handleRedownloadCutoff(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{redownloadingId === item.id ? 'Generating...' : 'Re-export'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onGoToOtForms}
                          className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                        >
                          Open OT Forms
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!loading && exportsList.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-12 px-4 text-center text-sm text-slate-500">
                    No generated reports or OT forms recorded yet. Exports from Cutoff Reports and
                    OT Forms will appear here automatically.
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
