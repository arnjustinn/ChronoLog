import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Files,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  formatDateDisplay,
  formatHHmmDisplay,
  formatMinutesShort,
  formatTimeDisplay,
  getCutoffForDate,
  getTodayManilaDate,
  shiftCutoff,
  type CutoffDescriptor,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine';
import {
  buildOtFormFilename,
  getFilingDateAfterCutoff,
  type EvaluatedOtFormRow,
  type OtFormsEvaluationResult,
} from '../shared/otFormEngine';

interface OtFormsViewProps {
  firstCutoffEnd: number;
  defaultEmployeeName: string;
  defaultPosition?: string;
  defaultSupervisor?: string;
  schedule: WorkScheduleConfig;
  refreshKey: number;
}

type PreviewFilter = 'all' | 'ot' | 'rdot' | 'warnings';

interface StoredFormMeta {
  employeeName: string;
  position: string;
  supervisorName: string;
  otPurpose: string;
  rdotPurpose: string;
  actualJobDone: string;
}

const FIXED_SUPERVISOR_NAME = 'Gilbert Dioquino';
const META_STORAGE_KEY = 'chronolog_ot_form_meta_v2';

function loadStoredMeta(
  defaultEmployeeName: string,
  defaultPosition?: string,
  defaultSupervisor?: string,
): StoredFormMeta {
  const effectiveSupervisor = defaultSupervisor?.trim() || FIXED_SUPERVISOR_NAME;
  const defaults: StoredFormMeta = {
    employeeName: defaultEmployeeName,
    position: defaultPosition?.trim() || '',
    supervisorName: effectiveSupervisor,
    otPurpose: 'Need AM Support',
    rdotPurpose: 'Due to understaff',
    actualJobDone: '',
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredFormMeta>;
    return {
      employeeName:
        typeof parsed.employeeName === 'string' && parsed.employeeName.trim()
          ? parsed.employeeName
          : defaults.employeeName,
      position:
        typeof parsed.position === 'string' && parsed.position.trim()
          ? parsed.position
          : defaults.position,
      supervisorName: effectiveSupervisor,
      otPurpose: 'Need AM Support',
      rdotPurpose:
        typeof parsed.rdotPurpose === 'string' && parsed.rdotPurpose.trim()
          ? parsed.rdotPurpose
          : defaults.rdotPurpose,
      actualJobDone:
        typeof parsed.actualJobDone === 'string' ? parsed.actualJobDone : defaults.actualJobDone,
    };
  } catch {
    return defaults;
  }
}

function formatDecimalHours(minutes: number): string {
  if (minutes <= 0) return '0h';
  const hrs = minutes / 60;
  return Number.isInteger(hrs) ? `${hrs}h` : `${Number(hrs.toFixed(2))}h`;
}

export function OtFormsView({
  firstCutoffEnd,
  defaultEmployeeName,
  defaultPosition,
  defaultSupervisor,
  schedule,
  refreshKey,
}: OtFormsViewProps) {
  const today = getTodayManilaDate();
  const initialCutoff = getCutoffForDate(today, firstCutoffEnd);

  const [selectedCutoff, setSelectedCutoff] = useState<CutoffDescriptor>(initialCutoff);
  const [startDate, setStartDate] = useState<string>(initialCutoff.startDate);
  const [endDate, setEndDate] = useState<string>(initialCutoff.endDate);
  const [isCustomRange, setIsCustomRange] = useState<boolean>(false);

  const [meta, setMeta] = useState<StoredFormMeta>(() =>
    loadStoredMeta(defaultEmployeeName, defaultPosition, defaultSupervisor),
  );
  const [dateFiled, setDateFiled] = useState<string>(() =>
    getFilingDateAfterCutoff(initialCutoff.endDate),
  );
  const [detailsOpen, setDetailsOpen] = useState<boolean>(true);

  const [evaluation, setEvaluation] = useState<OtFormsEvaluationResult | null>(null);
  const [selectedOtIds, setSelectedOtIds] = useState<Set<number>>(new Set());
  const [selectedRdotIds, setSelectedRdotIds] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<PreviewFilter>('all');

  const [loading, setLoading] = useState<boolean>(true);
  const [exportingKind, setExportingKind] = useState<'ot' | 'rdot' | 'both' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Automatically recalculate Date Filed as the first working weekday after the cutoff endDate (skipping weekends & holidays)
  useEffect(() => {
    if (endDate) {
      setDateFiled(getFilingDateAfterCutoff(endDate));
    }
  }, [endDate]);

  // Persist reusable form metadata locally
  useEffect(() => {
    try {
      window.localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
    } catch {
      // Ignore storage quota errors
    }
  }, [meta]);

  const loadPreview = async (start: string, end: string) => {
    if (!start || !end) return;
    if (start > end) {
      setError('Start date must be on or before End date.');
      setEvaluation(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.getOtFormsPreview({ startDate: start, endDate: end });
      setEvaluation(res.evaluation);
      setSelectedOtIds(
        new Set(res.evaluation.rows.filter((r) => r.qualifiesForOtForm).map((r) => r.id)),
      );
      setSelectedRdotIds(
        new Set(res.evaluation.rows.filter((r) => r.qualifiesForRdotForm).map((r) => r.id)),
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load OT Forms preview.');
      setEvaluation(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPreview(startDate, endDate);
  }, [startDate, endDate, refreshKey]);

  const applyCutoff = (cutoff: CutoffDescriptor) => {
    setSelectedCutoff(cutoff);
    setStartDate(cutoff.startDate);
    setEndDate(cutoff.endDate);
    setIsCustomRange(false);
    setNotice(null);
  };

  const navigateDelta = (delta: number) => {
    const next = shiftCutoff(
      selectedCutoff.year,
      selectedCutoff.month,
      selectedCutoff.half,
      delta,
      firstCutoffEnd,
    );
    applyCutoff(next);
  };

  const handleMonthJump = (ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return;
    const target = getCutoffForDate(`${y}-${String(m).padStart(2, '0')}-01`, firstCutoffEnd);
    applyCutoff(target);
  };

  const handleStartDateChange = (val: string) => {
    setStartDate(val);
    setIsCustomRange(true);
    setNotice(null);
  };

  const handleEndDateChange = (val: string) => {
    setEndDate(val);
    setIsCustomRange(true);
    setNotice(null);
  };

  const rows = evaluation?.rows ?? [];

  const qualifyingOtRows = useMemo(
    () => rows.filter((r) => r.qualifiesForOtForm),
    [rows],
  );
  const qualifyingRdotRows = useMemo(
    () => rows.filter((r) => r.qualifiesForRdotForm),
    [rows],
  );
  const warningRows = useMemo(
    () => rows.filter((r) => r.warnings.length > 0),
    [rows],
  );

  const selectedOtRows = useMemo(
    () => qualifyingOtRows.filter((r) => selectedOtIds.has(r.id)),
    [qualifyingOtRows, selectedOtIds],
  );
  const selectedRdotRows = useMemo(
    () => qualifyingRdotRows.filter((r) => selectedRdotIds.has(r.id)),
    [qualifyingRdotRows, selectedRdotIds],
  );

  const selectedOtTotalMinutes = useMemo(
    () => selectedOtRows.reduce((sum, r) => sum + r.regularFormOtMinutes, 0),
    [selectedOtRows],
  );
  const selectedRdotRenderedMinutes = useMemo(
    () => selectedRdotRows.reduce((sum, r) => sum + r.restDayRenderedMinutes, 0),
    [selectedRdotRows],
  );
  const selectedRdotCreditedMinutes = useMemo(
    () => selectedRdotRows.reduce((sum, r) => sum + r.restDayCreditedMinutes, 0),
    [selectedRdotRows],
  );

  const visibleRows = useMemo(() => {
    if (filter === 'ot') return qualifyingOtRows;
    if (filter === 'rdot') return qualifyingRdotRows;
    if (filter === 'warnings') return warningRows;
    return rows;
  }, [filter, rows, qualifyingOtRows, qualifyingRdotRows, warningRows]);

  const toggleRowSelection = (row: EvaluatedOtFormRow) => {
    if (row.qualifiesForOtForm) {
      setSelectedOtIds((prev) => {
        const next = new Set(prev);
        if (next.has(row.id)) next.delete(row.id);
        else next.add(row.id);
        return next;
      });
    } else if (row.qualifiesForRdotForm) {
      setSelectedRdotIds((prev) => {
        const next = new Set(prev);
        if (next.has(row.id)) next.delete(row.id);
        else next.add(row.id);
        return next;
      });
    }
  };

  const toggleAllVisibleQualifying = () => {
    const visibleOt = visibleRows.filter((r) => r.qualifiesForOtForm);
    const visibleRdot = visibleRows.filter((r) => r.qualifiesForRdotForm);
    const allSelected =
      visibleOt.every((r) => selectedOtIds.has(r.id)) &&
      visibleRdot.every((r) => selectedRdotIds.has(r.id));

    if (visibleOt.length > 0) {
      setSelectedOtIds((prev) => {
        const next = new Set(prev);
        for (const r of visibleOt) {
          if (allSelected) next.delete(r.id);
          else next.add(r.id);
        }
        return next;
      });
    }
    if (visibleRdot.length > 0) {
      setSelectedRdotIds((prev) => {
        const next = new Set(prev);
        for (const r of visibleRdot) {
          if (allSelected) next.delete(r.id);
          else next.add(r.id);
        }
        return next;
      });
    }
  };

  const buildPayloadMetadata = () => ({
    employeeName: meta.employeeName.trim() || defaultEmployeeName,
    position: meta.position.trim(),
    dateFiled,
    supervisorName: FIXED_SUPERVISOR_NAME,
    otPurpose: 'Need AM Support',
    rdotPurpose: meta.rdotPurpose.trim() || 'Due to understaff',
    actualJobDone: meta.actualJobDone.trim(),
  });

  const activeCutoffLabel = isCustomRange
    ? `${startDate} to ${endDate}`
    : selectedCutoff.label;

  const handleExportSingle = async (kind: 'ot' | 'rdot') => {
    if (exportingKind) return;
    const ids = kind === 'ot' ? Array.from(selectedOtIds) : Array.from(selectedRdotIds);
    if (ids.length === 0) {
      setError(
        kind === 'ot'
          ? 'No qualifying regular Overtime records selected in this date range.'
          : 'No qualifying Rest Day OT records selected in this date range.',
      );
      return;
    }

    setExportingKind(kind);
    setError(null);
    setNotice(null);
    try {
      const filename = await api.exportOtFormExcel({
        kind,
        startDate,
        endDate,
        cutoffLabel: activeCutoffLabel,
        selectedRecordIds: ids,
        metadata: buildPayloadMetadata(),
      });
      setNotice(`Exported ${filename} (${ids.length} shift${ids.length === 1 ? '' : 's'}).`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to export Excel form.');
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportBoth = async () => {
    if (exportingKind) return;
    const otIds = Array.from(selectedOtIds);
    const rdotIds = Array.from(selectedRdotIds);

    if (otIds.length === 0 && rdotIds.length === 0) {
      setError('No qualifying Overtime or Rest Day OT records selected in this date range.');
      return;
    }

    setExportingKind('both');
    setError(null);
    setNotice(null);
    const exportedFiles: string[] = [];

    try {
      const metadata = buildPayloadMetadata();
      if (otIds.length > 0) {
        const name = await api.exportOtFormExcel({
          kind: 'ot',
          startDate,
          endDate,
          cutoffLabel: activeCutoffLabel,
          selectedRecordIds: otIds,
          metadata,
        });
        exportedFiles.push(name);
      }

      if (otIds.length > 0 && rdotIds.length > 0) {
        // Brief gap prevents browsers from suppressing consecutive programmatic downloads
        await new Promise((resolve) => window.setTimeout(resolve, 350));
      }

      if (rdotIds.length > 0) {
        const name = await api.exportOtFormExcel({
          kind: 'rdot',
          startDate,
          endDate,
          cutoffLabel: activeCutoffLabel,
          selectedRecordIds: rdotIds,
          metadata,
        });
        exportedFiles.push(name);
      }

      const skippedNote =
        otIds.length === 0
          ? ' (Regular OT Form skipped: 0 qualifying shifts)'
          : rdotIds.length === 0
            ? ' (Rest Day OT Form skipped: 0 qualifying shifts)'
            : '';

      setNotice(`Exported ${exportedFiles.join(' and ')}${skippedNote}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to export OT forms.');
    } finally {
      setExportingKind(null);
    }
  };

  const otFilenamePreview = buildOtFormFilename('ot', startDate, endDate);
  const rdotFilenamePreview = buildOtFormFilename('rdot', startDate, endDate);

  const visibleQualifyingCount = visibleRows.filter(
    (r) => r.qualifiesForOtForm || r.qualifiesForRdotForm,
  ).length;
  const allVisibleQualifyingSelected =
    visibleQualifyingCount > 0 &&
    visibleRows.every((r) => {
      if (r.qualifiesForOtForm) return selectedOtIds.has(r.id);
      if (r.qualifiesForRdotForm) return selectedRdotIds.has(r.id);
      return true;
    });

  return (
    <div className="space-y-6">
      {/* Header & Export Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            OT Forms &amp; Rest Day OT Export
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Automatically detects qualifying regular overtime and rest-day shifts from your saved
            attendance logs and exports ready-to-file Schedule Request Forms in Excel.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleExportSingle('ot')}
            disabled={loading || Boolean(exportingKind) || selectedOtIds.size === 0}
            title={otFilenamePreview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>
              {exportingKind === 'ot'
                ? 'Exporting...'
                : `Export Overtime Form (${selectedOtIds.size})`}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleExportSingle('rdot')}
            disabled={loading || Boolean(exportingKind) || selectedRdotIds.size === 0}
            title={rdotFilenamePreview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
            <span>
              {exportingKind === 'rdot'
                ? 'Exporting...'
                : `Export Rest Day OT Form (${selectedRdotIds.size})`}
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportBoth}
            disabled={
              loading ||
              Boolean(exportingKind) ||
              (selectedOtIds.size === 0 && selectedRdotIds.size === 0)
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Files className="w-3.5 h-3.5" />
            <span>{exportingKind === 'both' ? 'Exporting Both...' : 'Export Both Forms'}</span>
          </button>
        </div>
      </div>

      {/* Cutoff Selector & Date Range Picker */}
      <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateDelta(-1)}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Previous Cutoff"
              aria-label="Previous Cutoff"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="px-2">
              <p className="font-display text-base font-bold text-slate-900 dark:text-white">
                {isCustomRange ? 'Custom Date Range' : selectedCutoff.label}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isCustomRange
                  ? 'Manually selected range'
                  : selectedCutoff.half === 1
                    ? `First Cutoff (1st–${firstCutoffEnd}th)`
                    : `Second Cutoff (${firstCutoffEnd + 1}th–End)`}
                {' · '}
                <span className="font-mono tabular-nums">{startDate}</span> to{' '}
                <span className="font-mono tabular-nums">{endDate}</span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigateDelta(1)}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Next Cutoff"
              aria-label="Next Cutoff"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyCutoff(getCutoffForDate(getTodayManilaDate(), firstCutoffEnd))}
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
            <button
              type="button"
              onClick={() => loadPreview(startDate, endDate)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Direct Date Range Inputs + Detection Rule Summary */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Start Date
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                End Date
              </span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => handleEndDateChange(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
              />
            </label>
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Default Shift:{' '}
              <strong className="font-mono text-slate-700 dark:text-slate-200">
                {formatHHmmDisplay(schedule.regularTimeIn)} –{' '}
                {formatHHmmDisplay(schedule.regularTimeOut)}
              </strong>
              {Object.keys(schedule.dailySchedules ?? {}).length > 0 && (
                <span className="ml-1.5 text-teal-700 dark:text-teal-400 font-medium">
                  (+{Object.keys(schedule.dailySchedules ?? {}).length} custom weekday shift
                  {Object.keys(schedule.dailySchedules ?? {}).length === 1 ? '' : 's'})
                </span>
              )}
            </span>
            <span>
              Morning OT:{' '}
              <strong className="font-mono text-slate-700 dark:text-slate-200">
                In &le; Shift &minus; 2h &rarr; 1.5h
              </strong>
            </span>
            <span>
              Evening OT:{' '}
              <strong className="font-mono text-slate-700 dark:text-slate-200">
                Out &ge; Shift + 2h &rarr; 2h
              </strong>
            </span>
          </div>
        </div>
      </section>

      {/* Form Header Details (Mapped to SCHEDULE REQUEST FORM) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <button
          type="button"
          onClick={() => setDetailsOpen((o) => !o)}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Schedule Request Form Details
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {meta.employeeName || defaultEmployeeName}
                {meta.position ? ` · ${meta.position}` : ''}
                {` · Approved by: ${FIXED_SUPERVISOR_NAME} · 2 forms per sheet`}
              </p>
            </div>
          </div>
          {detailsOpen ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {detailsOpen && (
          <div className="px-5 pb-5 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Employee Name
                </span>
                <input
                  type="text"
                  value={meta.employeeName}
                  onChange={(e) => setMeta((prev) => ({ ...prev, employeeName: e.target.value }))}
                  placeholder={defaultEmployeeName}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                />
              </label>

              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Position
                </span>
                <input
                  type="text"
                  value={meta.position}
                  onChange={(e) => setMeta((prev) => ({ ...prev, position: e.target.value }))}
                  placeholder="e.g. IT Associate"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                />
              </label>

              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Date Filed (Next working weekday)
                </span>
                <input
                  type="date"
                  value={dateFiled}
                  onChange={(e) => setDateFiled(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                />
              </label>

              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Immediate Supervisor (Fixed)
                </span>
                <input
                  type="text"
                  value={FIXED_SUPERVISOR_NAME}
                  readOnly
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-300 cursor-default"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <div className="space-y-1">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Regular OT Purpose (Automatic)
                </span>
                <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-300">
                  Need AM Support (AM) · Need PM Support (PM)
                </div>
              </div>

              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Rest Day OT Purpose
                </span>
                <input
                  type="text"
                  value={meta.rdotPurpose}
                  onChange={(e) => setMeta((prev) => ({ ...prev, rdotPurpose: e.target.value }))}
                  placeholder="Due to understaff"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                />
              </label>

              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Actual Job Done (optional)
                </span>
                <input
                  type="text"
                  value={meta.actualJobDone}
                  onChange={(e) => setMeta((prev) => ({ ...prev, actualJobDone: e.target.value }))}
                  placeholder="Leave blank to fill manually on form"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                />
              </label>
            </div>
          </div>
        )}
      </section>

      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 flex items-center gap-2.5 text-sm text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Overtime Form</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatDecimalHours(selectedOtTotalMinutes)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {selectedOtRows.length} of {qualifyingOtRows.length} qualifying shift
            {qualifyingOtRows.length === 1 ? '' : 's'} selected
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Rest Day OT Form</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-sky-700 dark:text-sky-400">
            {formatMinutesShort(selectedRdotRenderedMinutes)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {selectedRdotRows.length} shift{selectedRdotRows.length === 1 ? '' : 's'} · Credited{' '}
            {formatMinutesShort(selectedRdotCreditedMinutes)}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Attendance Logs in Range</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {rows.length}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono">
            {otFilenamePreview}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Validation Warnings</p>
          <p
            className={`font-mono text-xl font-semibold tabular-nums ${
              warningRows.length > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {warningRows.length}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {warningRows.length > 0 ? 'Review flagged rows before export' : 'All records validated'}
          </p>
        </div>
      </section>

      {/* Validation Warnings Banner */}
      {warningRows.length > 0 && (
        <section className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <h3 className="text-xs font-semibold">
              Validation Warnings ({warningRows.length} record
              {warningRows.length === 1 ? '' : 's'} require review)
            </h3>
          </div>
          <ul className="space-y-1 text-xs text-amber-900/90 dark:text-amber-200/90">
            {warningRows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono font-semibold whitespace-nowrap">{row.workDate}:</span>
                <span>{row.warnings.join(' · ')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Attendance & Overtime Detection Preview Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Overtime Detection Preview
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Uncheck any qualifying row to omit it from the generated Excel workbook. Non-qualifying
              and incomplete shifts are automatically excluded from export.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'all', label: `All (${rows.length})` },
                { id: 'ot', label: `Overtime Form (${qualifyingOtRows.length})` },
                { id: 'rdot', label: `Rest Day OT (${qualifyingRdotRows.length})` },
                { id: 'warnings', label: `Warnings (${warningRows.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Evaluating attendance records for overtime qualification...
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                  <th className="py-3 pl-5 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={allVisibleQualifyingSelected}
                      disabled={visibleQualifyingCount === 0}
                      onChange={toggleAllVisibleQualifying}
                      aria-label="Toggle all qualifying rows"
                      className="rounded border-slate-300 dark:border-slate-700 text-teal-700 focus:ring-teal-600 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Actual Time In</th>
                  <th className="py-3 px-3">Actual Time Out</th>
                  <th className="py-3 px-3">Morning OT</th>
                  <th className="py-3 px-3">Evening OT</th>
                  <th className="py-3 px-3 text-right">Total OT / RDOT</th>
                  <th className="py-3 px-3">Day Type</th>
                  <th className="py-3 pl-3 pr-5 text-right">Form Classification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-500">
                      {rows.length === 0
                        ? `No attendance records found between ${startDate} and ${endDate}.`
                        : 'No records match the selected filter.'}
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row) => {
                    const isSelectable = row.qualifiesForOtForm || row.qualifiesForRdotForm;
                    const isChecked = row.qualifiesForOtForm
                      ? selectedOtIds.has(row.id)
                      : row.qualifiesForRdotForm
                        ? selectedRdotIds.has(row.id)
                        : false;

                    return (
                      <tr
                        key={row.id}
                        className={`${
                          row.warnings.length > 0
                            ? 'bg-amber-50/40 dark:bg-amber-950/15'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <td className="py-3 pl-5 pr-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={!isSelectable}
                            onChange={() => toggleRowSelection(row)}
                            aria-label={`Include ${row.workDate} in export`}
                            className="rounded border-slate-300 dark:border-slate-700 text-teal-700 focus:ring-teal-600 disabled:opacity-35 cursor-pointer"
                          />
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {formatDateDisplay(row.workDate)}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {row.workDate}
                            {row.isOvernight ? ' · Overnight' : ''}
                          </p>
                        </td>

                        <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                          {row.timeIn ? formatTimeDisplay(row.timeIn) : '—'}
                        </td>

                        <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                          {row.timeOut ? formatTimeDisplay(row.timeOut) : '—'}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          {row.isRestDay ? (
                            <span className="text-slate-400 dark:text-slate-600">N/A (RDOT)</span>
                          ) : row.morningOt.qualified ? (
                            <div>
                              <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                                {row.morningOt.startDisplay} – {row.morningOt.endDisplay}
                              </span>
                              <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {formatDecimalHours(row.morningOt.minutes)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">No OT</span>
                          )}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          {row.isRestDay ? (
                            <span className="text-slate-400 dark:text-slate-600">N/A (RDOT)</span>
                          ) : row.eveningOt.qualified ? (
                            <div>
                              <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                                {row.eveningOt.startDisplay} – {row.eveningOt.endDisplay}
                              </span>
                              <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {formatDecimalHours(row.eveningOt.minutes)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">No OT</span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {row.qualifiesForOtForm ? (
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {formatDecimalHours(row.regularFormOtMinutes)}
                            </span>
                          ) : row.qualifiesForRdotForm ? (
                            <div>
                              <span className="font-semibold text-sky-700 dark:text-sky-400">
                                {formatMinutesShort(row.restDayRenderedMinutes)}
                              </span>
                              {row.restDayCreditedMinutes !== row.restDayRenderedMinutes && (
                                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                                  Credited {formatMinutesShort(row.restDayCreditedMinutes)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">—</span>
                          )}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`font-medium ${
                              row.isRestDay
                                ? 'text-sky-700 dark:text-sky-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {row.isRestDay ? 'Rest Day' : 'Regular Workday'}
                          </span>
                          {row.uncertainRestDay && (
                            <span className="block text-[11px] text-amber-700 dark:text-amber-400">
                              Differs from schedule
                            </span>
                          )}
                        </td>

                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          {row.qualifiesForOtForm ? (
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {row.morningOt.qualified && row.eveningOt.qualified
                                ? 'Overtime Form (AM + PM)'
                                : row.morningOt.qualified
                                  ? 'Overtime Form (AM)'
                                  : 'Overtime Form (PM)'}
                            </span>
                          ) : row.qualifiesForRdotForm ? (
                            <span className="font-semibold text-sky-700 dark:text-sky-400">
                              Rest Day OT Form
                            </span>
                          ) : row.warnings.length > 0 ? (
                            <span className="font-semibold text-amber-700 dark:text-amber-400">
                              Warning · Excluded
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">Not Qualifying</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
