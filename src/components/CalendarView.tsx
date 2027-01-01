import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { api, type AttendanceRecord } from '../lib/api';
import {
  formatDateDisplay,
  formatMinutesShort,
  formatTimeDisplay,
  getTodayManilaDate,
} from '../shared/attendanceEngine';

interface CalendarDay {
  workDate: string;
  day: number;
  weekday: number;
  isScheduledRestDay: boolean;
  indicator: 'present' | 'late' | 'incomplete' | 'rest_day' | 'absent' | 'upcoming';
  record: AttendanceRecord | null;
}

interface CalendarViewProps {
  refreshKey: number;
  onAddAttendance: () => void;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const INDICATOR_META: Record<
  CalendarDay['indicator'],
  { label: string; cellClass: string; textClass: string }
> = {
  present: {
    label: 'Present',
    cellClass: 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200/80 dark:border-emerald-900/50',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
  late: {
    label: 'Late',
    cellClass: 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200/80 dark:border-amber-900/50',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  incomplete: {
    label: 'Incomplete',
    cellClass: 'bg-red-50/80 dark:bg-red-950/30 border-red-200/80 dark:border-red-900/50',
    textClass: 'text-red-700 dark:text-red-400',
  },
  rest_day: {
    label: 'Rest Day',
    cellClass: 'bg-sky-50/60 dark:bg-sky-950/20 border-sky-200/60 dark:border-sky-900/40',
    textClass: 'text-sky-700 dark:text-sky-400',
  },
  absent: {
    label: 'Absent',
    cellClass: 'bg-slate-100/80 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800',
    textClass: 'text-slate-500 dark:text-slate-400',
  },
  upcoming: {
    label: 'Scheduled',
    cellClass: 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800',
    textClass: 'text-slate-400 dark:text-slate-500',
  },
};

export function CalendarView({ refreshKey, onAddAttendance }: CalendarViewProps) {
  const [todayY, todayM] = getTodayManilaDate().split('-').map(Number);
  const [year, setYear] = useState(todayY);
  const [month, setMonth] = useState(todayM);
  const [days, setDays] = useState<CalendarDay[]>([]);
  const [todayStr, setTodayStr] = useState(getTodayManilaDate());
  const [selectedDay, setSelectedDay] = useState<CalendarDay | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMonth = async (y: number, m: number) => {
    setLoading(true);
    try {
      const res = await api.getCalendar(y, m);
      setDays(res.days);
      setTodayStr(res.today);
      const matchToday = res.days.find((d) => d.workDate === res.today) ?? res.days[0] ?? null;
      setSelectedDay((prev) =>
        prev ? res.days.find((d) => d.workDate === prev.workDate) ?? matchToday : matchToday,
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMonth(year, month);
  }, [year, month, refreshKey]);

  const handleShiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(year, month - 1 + delta, 1));
    setYear(dt.getUTCFullYear());
    setMonth(dt.getUTCMonth() + 1);
  };

  const leadingBlanks = days.length > 0 ? days[0].weekday : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Attendance Calendar
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Click any date to inspect clock-in/out logs, overtime, undertime, and rest-day status.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleShiftMonth(-1)}
            aria-label="Previous month"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-semibold text-sm min-w-[140px] text-center">
            {MONTH_NAMES[month - 1]} {year}
          </span>
          <button
            type="button"
            onClick={() => handleShiftMonth(1)}
            aria-label="Next month"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
        {(['present', 'late', 'rest_day', 'incomplete', 'absent'] as const).map((key) => (
          <div key={key} className="inline-flex items-center gap-1.5">
            <span
              className={`w-3 h-3 rounded-xs border ${INDICATOR_META[key].cellClass}`}
              aria-hidden="true"
            />
            <span>{INDICATOR_META[key].label}</span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Calendar Grid */}
        <section className="xl:col-span-8 p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="grid grid-cols-7 gap-2 mb-2 text-center text-xs font-medium text-slate-500 dark:text-slate-400">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          {loading ? (
            <div className="h-80 flex items-center justify-center text-xs text-slate-500">
              Loading calendar...
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-2">
              {Array.from({ length: leadingBlanks }).map((_, i) => (
                <div key={`blank-${i}`} className="h-20 sm:h-24" />
              ))}

              {days.map((d) => {
                const meta = INDICATOR_META[d.indicator];
                const isSelected = selectedDay?.workDate === d.workDate;
                const isToday = d.workDate === todayStr;

                return (
                  <button
                    key={d.workDate}
                    type="button"
                    onClick={() => setSelectedDay(d)}
                    className={`h-20 sm:h-24 p-2 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                      meta.cellClass
                    } ${isSelected ? 'ring-2 ring-teal-700 dark:ring-teal-500' : ''}`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          isToday
                            ? 'text-teal-700 dark:text-teal-400 underline underline-offset-2'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {d.day}
                      </span>
                      {d.record?.validOvertimeMinutes ? (
                        <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400 tabular-nums">
                          +OT
                        </span>
                      ) : null}
                    </div>

                    <div className="space-y-0.5 min-w-0">
                      <p className={`text-[11px] font-semibold truncate ${meta.textClass}`}>
                        {d.record ? d.record.status : meta.label}
                      </p>
                      {d.record && (
                        <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {formatMinutesShort(d.record.workingMinutes)}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Selected Date Inspector */}
        <section className="xl:col-span-4 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5 self-start">
          {selectedDay ? (
            <>
              <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {WEEKDAYS[selectedDay.weekday]}
                  {selectedDay.isScheduledRestDay ? ' · Scheduled Rest Day' : ' · Regular Workday'}
                </p>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatDateDisplay(selectedDay.workDate)}
                </h3>
              </div>

              {selectedDay.record ? (
                <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  <div className="py-2.5 flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Status</dt>
                    <dd
                      className={`font-semibold ${INDICATOR_META[selectedDay.indicator].textClass}`}
                    >
                      {selectedDay.record.status}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Time In</dt>
                    <dd className="font-mono tabular-nums">
                      {formatTimeDisplay(selectedDay.record.timeIn)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Time Out</dt>
                    <dd className="font-mono tabular-nums">
                      {formatTimeDisplay(selectedDay.record.timeOut)}
                      {selectedDay.record.isOvernight ? ' (+1d)' : ''}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Total Working Hours</dt>
                    <dd className="font-mono tabular-nums font-semibold">
                      {formatMinutesShort(selectedDay.record.workingMinutes)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Valid Overtime</dt>
                    <dd className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {selectedDay.record.validOvertimeMinutes > 0
                        ? formatMinutesShort(selectedDay.record.validOvertimeMinutes)
                        : '—'}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Undertime</dt>
                    <dd className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {selectedDay.record.undertimeMinutes > 0
                        ? formatMinutesShort(selectedDay.record.undertimeMinutes)
                        : '—'}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Late Minutes</dt>
                    <dd className="font-mono tabular-nums text-red-700 dark:text-red-400">
                      {selectedDay.record.lateMinutes > 0
                        ? `${selectedDay.record.lateMinutes}m`
                        : '—'}
                    </dd>
                  </div>
                </dl>
              ) : (
                <div className="py-6 text-center space-y-3">
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    No attendance log recorded for {formatDateDisplay(selectedDay.workDate)}.
                  </p>
                  <button
                    type="button"
                    onClick={onAddAttendance}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Log Attendance</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-slate-500">Select a date on the calendar to inspect details.</p>
          )}
        </section>
      </div>
    </div>
  );
}
