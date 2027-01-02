import { useState } from 'react';
import {
  Sun,
  Moon,
  Save,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  LogOut,
  RotateCcw,
} from 'lucide-react';
import { api, type CfsStatusData, type UserSettingsData } from '../lib/api';
import {
  formatHHmmDisplay,
  SHIFT_PRESETS,
  type DailyScheduleMap,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine';

interface SettingsViewProps {
  theme: 'light' | 'dark';
  onSetTheme: (theme: 'light' | 'dark') => void;
  schedule: WorkScheduleConfig;
  settings: UserSettingsData;
  cfs: CfsStatusData;
  onScheduleUpdated: (schedule: WorkScheduleConfig) => void;
  onSettingsUpdated: (settings: UserSettingsData) => void;
  onOpenCfs: () => void;
  onOpenAccount: () => void;
  onLogout: () => void;
}

const WEEKDAYS = [
  { idx: 1, short: 'Mon', label: 'Monday' },
  { idx: 2, short: 'Tue', label: 'Tuesday' },
  { idx: 3, short: 'Wed', label: 'Wednesday' },
  { idx: 4, short: 'Thu', label: 'Thursday' },
  { idx: 5, short: 'Fri', label: 'Friday' },
  { idx: 6, short: 'Sat', label: 'Saturday' },
  { idx: 0, short: 'Sun', label: 'Sunday' },
];

export function SettingsView({
  theme,
  onSetTheme,
  schedule,
  settings,
  cfs,
  onScheduleUpdated,
  onSettingsUpdated,
  onOpenCfs,
  onOpenAccount,
  onLogout,
}: SettingsViewProps) {
  const [form, setForm] = useState<WorkScheduleConfig>({
    ...schedule,
    dailySchedules: { ...(schedule.dailySchedules ?? {}) },
  });
  const [recalcExisting, setRecalcExisting] = useState(true);
  const [firstCutoffEnd, setFirstCutoffEnd] = useState(settings.firstCutoffEnd);
  const [autoAssignCutoff, setAutoAssignCutoff] = useState(settings.autoAssignCutoff);

  const [savingSchedule, setSavingSchedule] = useState(false);
  const [savingCutoff, setSavingCutoff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toggleRestDay = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      restDays: prev.restDays.includes(idx)
        ? prev.restDays.filter((d) => d !== idx)
        : [...prev.restDays, idx].sort(),
    }));
  };

  const setWeekdayShift = (idx: number, timeIn: string, timeOut: string) => {
    setForm((prev) => {
      const nextMap: DailyScheduleMap = { ...(prev.dailySchedules ?? {}) };
      if (timeIn === prev.regularTimeIn && timeOut === prev.regularTimeOut) {
        delete nextMap[String(idx)];
      } else {
        nextMap[String(idx)] = { timeIn, timeOut };
      }
      return {
        ...prev,
        restDays: prev.restDays.filter((d) => d !== idx),
        dailySchedules: nextMap,
      };
    });
  };

  const clearWeekdayShift = (idx: number) => {
    setForm((prev) => {
      const nextMap: DailyScheduleMap = { ...(prev.dailySchedules ?? {}) };
      delete nextMap[String(idx)];
      return { ...prev, dailySchedules: nextMap };
    });
  };

  const customDayCount = Object.keys(form.dailySchedules ?? {}).length;

  const handleSaveSchedule = async () => {
    setError(null);
    setNotice(null);
    setSavingSchedule(true);
    try {
      const res = await api.updateSchedule({
        ...form,
        recalculateExisting: recalcExisting,
      });
      onScheduleUpdated(res.schedule);
      setNotice(
        `Work schedule and overtime rules saved${
          recalcExisting ? ` (${res.recalculated} existing records recalculated)` : ''
        }.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save work schedule.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSaveCutoffSettings = async () => {
    setError(null);
    setNotice(null);
    setSavingCutoff(true);
    try {
      const res = await api.updateSettings({
        firstCutoffEnd,
        autoAssignCutoff,
        recalculateCutoffs: true,
      });
      onSettingsUpdated(res.settings);
      setNotice('Payroll cutoff settings updated and attendance assignments synchronized.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save cutoff settings.');
    } finally {
      setSavingCutoff(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Configure appearance, work schedule, overtime qualification rules, payroll cutoffs, and integrations.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center gap-2.5 text-sm text-red-700 dark:text-red-300"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 flex items-center gap-2.5 text-sm text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Appearance */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Appearance
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Switch between Light Mode and Dark Mode. Your theme preference is saved automatically.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onSetTheme('light')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              theme === 'light'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            <span>Light Mode</span>
          </button>
          <button
            type="button"
            onClick={() => onSetTheme('dark')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              theme === 'dark'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            <span>Dark Mode</span>
          </button>
        </div>
      </section>

      {/* Work Schedule & Overtime Rules */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Work Schedule &amp; Overtime Rules
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Set your default shift and customize individual weekdays when your schedule varies across the week (e.g. 8:00 AM – 6:30 PM and 10:30 AM – 9:00 PM).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SHIFT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    regularTimeIn: preset.timeIn,
                    regularTimeOut: preset.timeOut,
                  }))
                }
                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                  form.regularTimeIn === preset.timeIn && form.regularTimeOut === preset.timeOut
                    ? 'bg-teal-700 border-teal-700 text-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Default Time In
            </span>
            <input
              type="time"
              value={form.regularTimeIn}
              onChange={(e) => setForm((p) => ({ ...p, regularTimeIn: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Default Time Out
            </span>
            <input
              type="time"
              value={form.regularTimeOut}
              onChange={(e) => setForm((p) => ({ ...p, regularTimeOut: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Required Working Hours
            </span>
            <input
              type="number"
              min={1}
              max={16}
              step={0.5}
              value={form.requiredWorkingMinutes / 60}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  requiredWorkingMinutes: Math.round(Number(e.target.value || 8) * 60),
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Lunch Break Start
            </span>
            <input
              type="time"
              value={form.lunchStart}
              onChange={(e) => setForm((p) => ({ ...p, lunchStart: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Lunch Break End
            </span>
            <input
              type="time"
              value={form.lunchEnd}
              onChange={(e) => setForm((p) => ({ ...p, lunchEnd: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Unpaid Break (minutes)
            </span>
            <input
              type="number"
              min={0}
              max={180}
              value={form.unpaidBreakMinutes}
              onChange={(e) =>
                setForm((p) => ({ ...p, unpaidBreakMinutes: Number(e.target.value || 0) }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </label>
        </div>

        {/* Flexible Weekly Schedule (Per-Day Time In / Time Out & Rest Days) */}
        <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Flexible Weekly Schedule (Per-Day Shifts &amp; Rest Days)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Days without a custom shift follow your default ({formatHHmmDisplay(form.regularTimeIn)} – {formatHHmmDisplay(form.regularTimeOut)}). You can still override individual dates in Logs.
              </p>
            </div>
            {customDayCount > 0 && (
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, dailySchedules: {} }))}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset all days to default</span>
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-3 font-medium">Day</th>
                  <th className="py-2.5 px-3 font-medium">Type</th>
                  <th className="py-2.5 px-3 font-medium">Time In</th>
                  <th className="py-2.5 px-3 font-medium">Time Out</th>
                  <th className="py-2.5 px-3 font-medium text-right">Quick Presets</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {WEEKDAYS.map((d) => {
                  const isRest = form.restDays.includes(d.idx);
                  const custom = form.dailySchedules?.[String(d.idx)];
                  const effIn = custom?.timeIn ?? form.regularTimeIn;
                  const effOut = custom?.timeOut ?? form.regularTimeOut;

                  return (
                    <tr
                      key={d.idx}
                      className={isRest ? 'bg-slate-50/60 dark:bg-slate-950/35' : ''}
                    >
                      <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {d.label}
                        {custom && !isRest && (
                          <span className="ml-2 text-[11px] font-normal text-teal-700 dark:text-teal-400">
                            Custom
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleRestDay(d.idx)}
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                            isRest
                              ? 'bg-sky-700 border-sky-700 text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isRest ? 'Rest Day' : 'Workday'}
                        </button>
                      </td>
                      <td className="py-2 px-3">
                        {isRest ? (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        ) : (
                          <input
                            type="time"
                            value={effIn}
                            onChange={(e) => setWeekdayShift(d.idx, e.target.value, effOut)}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs tabular-nums"
                          />
                        )}
                      </td>
                      <td className="py-2 px-3">
                        {isRest ? (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        ) : (
                          <input
                            type="time"
                            value={effOut}
                            onChange={(e) => setWeekdayShift(d.idx, effIn, e.target.value)}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs tabular-nums"
                          />
                        )}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {isRest ? (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            Off-day (RDOT if worked)
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setWeekdayShift(d.idx, '08:00', '18:30')}
                              className={`px-2 py-1 rounded border text-[11px] font-mono cursor-pointer ${
                                effIn === '08:00' && effOut === '18:30'
                                  ? 'bg-teal-700 border-teal-700 text-white'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              8:00–6:30
                            </button>
                            <button
                              type="button"
                              onClick={() => setWeekdayShift(d.idx, '10:30', '21:00')}
                              className={`px-2 py-1 rounded border text-[11px] font-mono cursor-pointer ${
                                effIn === '10:30' && effOut === '21:00'
                                  ? 'bg-teal-700 border-teal-700 text-white'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              10:30–9:00
                            </button>
                            {custom && (
                              <button
                                type="button"
                                onClick={() => clearWeekdayShift(d.idx)}
                                title="Reset to default shift"
                                className="p-1 rounded text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Overtime Rules */}
        <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
          <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Overtime Qualification Rules
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Minimum Qualifying OT (hours)
              </span>
              <input
                type="number"
                min={0}
                max={8}
                step={0.5}
                value={form.minOvertimeMinutes / 60}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    minOvertimeMinutes: Math.round(Number(e.target.value || 0) * 60),
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Rest-Day Max OT (hours)
              </span>
              <input
                type="number"
                min={1}
                max={16}
                step={0.5}
                value={form.restDayMaxOtMinutes / 60}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    restDayMaxOtMinutes: Math.round(Number(e.target.value || 8) * 60),
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Overnight Cutoff Hour (AM)
              </span>
              <input
                type="number"
                min={1}
                max={9}
                value={form.overnightCutoffHour}
                onChange={(e) =>
                  setForm((p) => ({ ...p, overnightCutoffHour: Number(e.target.value || 6) }))
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-6 text-xs text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.enableBeforeScheduleOt}
                onChange={(e) =>
                  setForm((p) => ({ ...p, enableBeforeScheduleOt: e.target.checked }))
                }
                className="rounded accent-teal-700"
              />
              <span>Enable before-schedule overtime</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.enableAfterScheduleOt}
                onChange={(e) =>
                  setForm((p) => ({ ...p, enableAfterScheduleOt: e.target.checked }))
                }
                className="rounded accent-teal-700"
              />
              <span>Enable after-schedule overtime</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={recalcExisting}
                onChange={(e) => setRecalcExisting(e.target.checked)}
                className="rounded accent-teal-700"
              />
              <span>Recalculate saved records when saving</span>
            </label>
          </div>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={handleSaveSchedule}
            disabled={savingSchedule}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{savingSchedule ? 'Saving...' : 'Save Schedule & Overtime Rules'}</span>
          </button>
        </div>
      </section>

      {/* Cutoff Settings */}
      <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Payroll Cutoff Settings
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            First cutoff runs 1st–{firstCutoffEnd}th; second cutoff runs {firstCutoffEnd + 1}th to the last day of the month.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-6">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              First Cutoff End Day
            </span>
            <input
              type="number"
              min={5}
              max={25}
              value={firstCutoffEnd}
              onChange={(e) => setFirstCutoffEnd(Number(e.target.value || 15))}
              className="w-32 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pb-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoAssignCutoff}
              onChange={(e) => setAutoAssignCutoff(e.target.checked)}
              className="rounded accent-teal-700"
            />
            <span>Automatically assign records to cutoff period by work date</span>
          </label>
        </div>

        <button
          type="button"
          onClick={handleSaveCutoffSettings}
          disabled={savingCutoff}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <span>{savingCutoff ? 'Saving...' : 'Save Cutoff Settings'}</span>
        </button>
      </section>

      {/* Shortcuts to CFS & Account */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              CFS Integration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Status: {cfs.connected ? cfs.connectionStatus : 'Disconnected'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCfs}
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            <span>Manage CFS</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>

        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Account Settings
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Update username or sign out of ChronoLog.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenAccount}
              className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              My Account
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
