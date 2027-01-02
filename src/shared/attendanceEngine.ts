export interface DailyShiftWindow {
  timeIn: string; // HH:mm e.g. "08:00"
  timeOut: string; // HH:mm e.g. "18:30"
}

/** Optional per-weekday shift overrides keyed by JS weekday string "0" (Sun) .. "6" (Sat) */
export type DailyScheduleMap = Partial<Record<string, DailyShiftWindow>>;

export interface WorkScheduleConfig {
  regularTimeIn: string; // HH:mm e.g. "10:30"
  regularTimeOut: string; // HH:mm e.g. "21:00"
  lunchStart: string; // HH:mm e.g. "12:00"
  lunchEnd: string; // HH:mm e.g. "13:00"
  unpaidBreakMinutes: number; // default 60
  requiredWorkingMinutes: number; // default 480 (8h)
  minOvertimeMinutes: number; // default 120 (2h)
  enableBeforeScheduleOt: boolean;
  enableAfterScheduleOt: boolean;
  restDayMaxOtMinutes: number; // default 480 (8h)
  restDays: number[]; // JS weekday indices: 0=Sun..6=Sat
  dailySchedules?: DailyScheduleMap;
  overnightCutoffHour: number; // default 6 (6:00 AM)
}

export const SHIFT_PRESETS: Array<{ label: string; timeIn: string; timeOut: string }> = [
  { label: '8:00 AM – 6:30 PM', timeIn: '08:00', timeOut: '18:30' },
  { label: '10:30 AM – 9:00 PM', timeIn: '10:30', timeOut: '21:00' },
  { label: '9:00 AM – 6:00 PM', timeIn: '09:00', timeOut: '18:00' },
];

export const DEFAULT_WORK_SCHEDULE: WorkScheduleConfig = {
  regularTimeIn: '10:30',
  regularTimeOut: '21:00',
  lunchStart: '12:00',
  lunchEnd: '13:00',
  unpaidBreakMinutes: 60,
  requiredWorkingMinutes: 480,
  minOvertimeMinutes: 120,
  enableBeforeScheduleOt: true,
  enableAfterScheduleOt: true,
  restDayMaxOtMinutes: 480,
  restDays: [0, 6],
  dailySchedules: {},
  overnightCutoffHour: 6,
};

export interface ParsedTimestamp {
  raw: string;
  iso: string; // YYYY-MM-DDTHH:mm:ss (Asia/Manila wall clock)
  date: string; // YYYY-MM-DD
  minutesOfDay: number; // 0..1439
  epochMinutes: number; // absolute wall-clock minutes since 1970-01-01
}

export interface CalculatedAttendance {
  workDate: string; // YYYY-MM-DD
  timeIn: string | null; // YYYY-MM-DDTHH:mm:ss
  timeOut: string | null; // YYYY-MM-DDTHH:mm:ss
  scheduledTimeIn: string | null; // optional HH:mm override
  scheduledTimeOut: string | null; // optional HH:mm override
  isOvernight: boolean;
  isRestDay: boolean;
  workingMinutes: number;
  regularMinutes: number;
  validOvertimeMinutes: number;
  beforeScheduleOtMinutes: number;
  afterScheduleOtMinutes: number;
  restDayMinutes: number;
  invalidOvertimeMinutes: number;
  undertimeMinutes: number;
  earlyOutMinutes: number;
  lateMinutes: number;
  status: 'Present' | 'Late' | 'Undertime' | 'Overtime' | 'Rest Day' | 'Incomplete' | 'Absent';
  warnings: string[];
  rawTimestamps: { raw: string; iso: string }[];
}

export interface CutoffDescriptor {
  year: number;
  month: number; // 1..12
  half: 1 | 2;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  label: string;
  key: string; // YYYY-MM-H1 or YYYY-MM-H2
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

export function parseTimeToMinutes(hhmm: string): number {
  const parts = hhmm.trim().split(':');
  const h = Number(parts[0] ?? 0);
  const m = Number(parts[1] ?? 0);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function parseRestDaysString(csv: string | number[]): number[] {
  if (Array.isArray(csv)) return csv.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return csv
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
}

const HHMM_RE = /^\d{2}:\d{2}$/;

export function parseDailySchedules(input: unknown): DailyScheduleMap {
  if (!input) return {};
  let obj: unknown = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const result: DailyScheduleMap = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    const dow = Number(key);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) continue;
    if (!val || typeof val !== 'object') continue;
    const tIn = typeof (val as { timeIn?: unknown }).timeIn === 'string'
      ? (val as { timeIn: string }).timeIn.trim()
      : '';
    const tOut = typeof (val as { timeOut?: unknown }).timeOut === 'string'
      ? (val as { timeOut: string }).timeOut.trim()
      : '';
    if (HHMM_RE.test(tIn) && HHMM_RE.test(tOut)) {
      result[String(dow)] = { timeIn: tIn, timeOut: tOut };
    }
  }
  return result;
}

/**
 * Resolves the effective scheduled Time In & Time Out for a specific workDate.
 * Precedence:
 * 1. Explicit per-record shift override (overrideIn / overrideOut)
 * 2. Configured per-weekday shift (schedule.dailySchedules[weekday]) — regular workdays only
 * 3. Default global schedule (schedule.regularTimeIn / schedule.regularTimeOut)
 *
 * Confirmed business rule: Rest Day OT (isRestDay = true) automatically uses the employee's
 * default schedule unless a per-record override is explicitly set.
 */
export function resolveScheduledTimesForDate(
  workDate: string,
  schedule: WorkScheduleConfig,
  overrideIn?: string | null,
  overrideOut?: string | null,
  isRestDay = false,
): {
  timeIn: string;
  timeOut: string;
  source: 'record' | 'weekday' | 'default';
} {
  const weekday = dayOfWeekFromDateStr(workDate);
  const daySched = isRestDay ? undefined : schedule.dailySchedules?.[String(weekday)];
  const cleanIn = overrideIn?.trim() || null;
  const cleanOut = overrideOut?.trim() || null;

  const baseIn = daySched?.timeIn ?? schedule.regularTimeIn;
  const baseOut = daySched?.timeOut ?? schedule.regularTimeOut;

  return {
    timeIn: cleanIn ?? baseIn,
    timeOut: cleanOut ?? baseOut,
    source: cleanIn || cleanOut ? 'record' : daySched ? 'weekday' : 'default',
  };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function dayOfWeekFromDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDaysToDateStr(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function wallClockToEpochMinutes(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  return Math.floor(Date.UTC(year, month - 1, day, hour, minute, 0) / 60000);
}

export function isoToEpochMinutes(iso: string): number | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return wallClockToEpochMinutes(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

export function getTodayManilaDate(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date());
}

export function getCutoffForDate(
  dateStr: string,
  firstCutoffEnd = 15,
): CutoffDescriptor {
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const lastDay = daysInMonth(year, month);
  const clampedEnd = Math.min(Math.max(firstCutoffEnd, 1), lastDay - 1);
  const half: 1 | 2 = day <= clampedEnd ? 1 : 2;
  const startDay = half === 1 ? 1 : clampedEnd + 1;
  const endDay = half === 1 ? clampedEnd : lastDay;
  const startDate = `${year}-${pad2(month)}-${pad2(startDay)}`;
  const endDate = `${year}-${pad2(month)}-${pad2(endDay)}`;
  const mon = SHORT_MONTHS[month - 1] ?? 'Jan';
  return {
    year,
    month,
    half,
    startDate,
    endDate,
    label: `${mon} ${startDay} – ${mon} ${endDay}, ${year}`,
    key: `${year}-${pad2(month)}-H${half}`,
  };
}

export function shiftCutoff(
  year: number,
  month: number,
  half: 1 | 2,
  delta: number,
  firstCutoffEnd = 15,
): CutoffDescriptor {
  let idx = (year * 12 + (month - 1)) * 2 + (half - 1) + delta;
  const newHalf: 1 | 2 = idx % 2 === 0 ? 1 : 2;
  const monthIdx = Math.floor(idx / 2);
  const newYear = Math.floor(monthIdx / 12);
  const newMonth = (monthIdx % 12) + 1;
  const sampleDay = newHalf === 1 ? 1 : Math.min(firstCutoffEnd + 1, daysInMonth(newYear, newMonth));
  return getCutoffForDate(`${newYear}-${pad2(newMonth)}-${pad2(sampleDay)}`, firstCutoffEnd);
}

function buildParsedTimestamp(
  raw: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): ParsedTimestamp | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  const maxDay = daysInMonth(year, month);
  if (day > maxDay) return null;
  const date = `${year}-${pad2(month)}-${pad2(day)}`;
  const iso = `${date}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
  return {
    raw: raw.trim(),
    iso,
    date,
    minutesOfDay: hour * 60 + minute,
    epochMinutes: wallClockToEpochMinutes(year, month, day, hour, minute),
  };
}

function applyAmPm(hour: number, ampm?: string): number {
  if (!ampm) return hour;
  const upper = ampm.toUpperCase();
  if (upper === 'AM') return hour === 12 ? 0 : hour;
  if (upper === 'PM') return hour === 12 ? 12 : hour + 12;
  return hour;
}

/**
 * Parses a wide variety of real-world attendance timestamp strings:
 * - "November 29, 2026, 10:20 AM"
 * - "Nov 30, 2026 3:02:15 AM"
 * - "2026-11-29 10:20:00" or "2026-11-29T10:20"
 * - "11/29/2026 10:20 AM" or "29/11/2026 21:05"
 * - "2026/11/30 08:02 AM"
 */
export function parseFlexibleTimestamp(input: string): ParsedTimestamp | null {
  const cleaned = input
    .replace(/^[-•*\d.)\s]+(?=(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}))/i, '')
    .replace(/\.$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  // 1. ISO-like: YYYY-MM-DD[ T]HH:mm(:ss)? (AM/PM)?
  let m = cleaned.match(
    /(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i,
  );
  if (m) {
    const hour = applyAmPm(Number(m[4]), m[7]);
    return buildParsedTimestamp(
      cleaned,
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
      hour,
      Number(m[5]),
      Number(m[6] ?? 0),
    );
  }

  // 2. Month name: "November 29, 2026, 10:20 AM" or "29 Nov 2026 10:20 AM"
  m = cleaned.match(
    /([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i,
  );
  if (m) {
    const mon = MONTH_MAP[m[1].toLowerCase()];
    if (mon) {
      const hour = applyAmPm(Number(m[4]), m[7]);
      return buildParsedTimestamp(
        cleaned,
        Number(m[3]),
        mon,
        Number(m[2]),
        hour,
        Number(m[5]),
        Number(m[6] ?? 0),
      );
    }
  }

  m = cleaned.match(
    /(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i,
  );
  if (m) {
    const mon = MONTH_MAP[m[2].toLowerCase()];
    if (mon) {
      const hour = applyAmPm(Number(m[4]), m[7]);
      return buildParsedTimestamp(
        cleaned,
        Number(m[3]),
        mon,
        Number(m[1]),
        hour,
        Number(m[5]),
        Number(m[6] ?? 0),
      );
    }
  }

  // 3. Slash/Dash numeric: MM/DD/YYYY HH:mm(:ss)? (AM/PM)? (fallback DD/MM/YYYY if first > 12)
  m = cleaned.match(
    /(\d{1,2})[-/](\d{1,2})[-/](\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i,
  );
  if (m) {
    let p1 = Number(m[1]);
    let p2 = Number(m[2]);
    let month = p1;
    let day = p2;
    if (p1 > 12 && p2 <= 12) {
      day = p1;
      month = p2;
    }
    const hour = applyAmPm(Number(m[4]), m[7]);
    return buildParsedTimestamp(
      cleaned,
      Number(m[3]),
      month,
      day,
      hour,
      Number(m[5]),
      Number(m[6] ?? 0),
    );
  }

  return null;
}

export function extractTimestampsFromRawText(text: string): {
  parsed: ParsedTimestamp[];
  invalidLines: string[];
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: ParsedTimestamp[] = [];
  const invalidLines: string[] = [];

  for (const line of lines) {
    // Support tab/comma separated "Date, Time" rows in pasted spreadsheet text
    const direct = parseFlexibleTimestamp(line);
    if (direct) {
      parsed.push(direct);
      continue;
    }
    const cells = line
      .split(/[\t,|;]+/)
      .map((c) => c.trim())
      .filter(Boolean);
    let matchedInRow = false;
    for (let i = 0; i < cells.length; i++) {
      const single = parseFlexibleTimestamp(cells[i]);
      if (single) {
        parsed.push(single);
        matchedInRow = true;
      } else if (i + 1 < cells.length) {
        const joined = parseFlexibleTimestamp(`${cells[i]} ${cells[i + 1]}`);
        if (joined) {
          parsed.push(joined);
          matchedInRow = true;
          i++;
        }
      }
    }
    if (!matchedInRow) {
      // Ignore obvious header lines like "Date, Time" or "Bio ID, Timestamp"
      if (!/^(date|time|timestamp|bio\s*id|employee|name|in\/out|log)/i.test(line)) {
        invalidLines.push(line);
      }
    }
  }

  return { parsed, invalidLines };
}

/**
 * Centralized calculation engine for a single work date's Time In & Time Out.
 * Used identically across Attendance Processor, Records edit, Dashboard, Cutoff Reports, and Exports.
 */
export function calculateAttendanceMetrics(
  params: {
    workDate: string;
    timeIn: string | null;
    timeOut: string | null;
    scheduledTimeIn?: string | null;
    scheduledTimeOut?: string | null;
    isRestDayOverride?: boolean;
    rawTimestamps?: { raw: string; iso: string }[];
    extraWarnings?: string[];
  },
  schedule: WorkScheduleConfig = DEFAULT_WORK_SCHEDULE,
): CalculatedAttendance {
  const { workDate, timeIn, timeOut } = params;
  const scheduledTimeIn = params.scheduledTimeIn?.trim() || null;
  const scheduledTimeOut = params.scheduledTimeOut?.trim() || null;
  const warnings: string[] = [...(params.extraWarnings ?? [])];
  const rawTimestamps = params.rawTimestamps ?? [];

  const weekday = dayOfWeekFromDateStr(workDate);
  const isRestDay =
    typeof params.isRestDayOverride === 'boolean'
      ? params.isRestDayOverride
      : schedule.restDays.includes(weekday);

  if (!timeIn || !timeOut) {
    if (!timeIn && !timeOut) {
      return {
        workDate,
        timeIn: null,
        timeOut: null,
        scheduledTimeIn,
        scheduledTimeOut,
        isOvernight: false,
        isRestDay,
        workingMinutes: 0,
        regularMinutes: 0,
        validOvertimeMinutes: 0,
        beforeScheduleOtMinutes: 0,
        afterScheduleOtMinutes: 0,
        restDayMinutes: 0,
        invalidOvertimeMinutes: 0,
        undertimeMinutes: isRestDay ? 0 : schedule.requiredWorkingMinutes,
        earlyOutMinutes: 0,
        lateMinutes: 0,
        status: isRestDay ? 'Rest Day' : 'Absent',
        warnings,
        rawTimestamps,
      };
    }

    warnings.push(
      !timeOut
        ? 'Missing Time Out log — complete manually before payroll cutoff.'
        : 'Missing Time In log — complete manually before payroll cutoff.',
    );

    return {
      workDate,
      timeIn,
      timeOut,
      scheduledTimeIn,
      scheduledTimeOut,
      isOvernight: false,
      isRestDay,
      workingMinutes: 0,
      regularMinutes: 0,
      validOvertimeMinutes: 0,
      beforeScheduleOtMinutes: 0,
      afterScheduleOtMinutes: 0,
      restDayMinutes: 0,
      invalidOvertimeMinutes: 0,
      undertimeMinutes: 0,
      earlyOutMinutes: 0,
      lateMinutes: 0,
      status: 'Incomplete',
      warnings,
      rawTimestamps,
    };
  }

  const baseMidnight = isoToEpochMinutes(`${workDate}T00:00:00`);
  const inEpoch = isoToEpochMinutes(timeIn);
  const outEpoch = isoToEpochMinutes(timeOut);

  if (baseMidnight === null || inEpoch === null || outEpoch === null || outEpoch <= inEpoch) {
    warnings.push('Time Out must be later than Time In. Please verify timestamps.');
    return {
      workDate,
      timeIn,
      timeOut,
      scheduledTimeIn,
      scheduledTimeOut,
      isOvernight: false,
      isRestDay,
      workingMinutes: 0,
      regularMinutes: 0,
      validOvertimeMinutes: 0,
      beforeScheduleOtMinutes: 0,
      afterScheduleOtMinutes: 0,
      restDayMinutes: 0,
      invalidOvertimeMinutes: 0,
      undertimeMinutes: 0,
      earlyOutMinutes: 0,
      lateMinutes: 0,
      status: 'Incomplete',
      warnings,
      rawTimestamps,
    };
  }

  const inRel = inEpoch - baseMidnight; // minutes from workDate 00:00
  const outRel = outEpoch - baseMidnight; // > 1440 if overnight
  const isOvernight = timeOut.slice(0, 10) !== workDate;

  const resolvedSched = resolveScheduledTimesForDate(
    workDate,
    schedule,
    scheduledTimeIn,
    scheduledTimeOut,
    isRestDay,
  );
  const regIn = parseTimeToMinutes(resolvedSched.timeIn);
  let regOut = parseTimeToMinutes(resolvedSched.timeOut);
  if (regOut <= regIn) regOut += 1440; // support overnight regular schedules too

  const lunchStart = parseTimeToMinutes(schedule.lunchStart);
  let lunchEnd = parseTimeToMinutes(schedule.lunchEnd);
  if (lunchEnd <= lunchStart) lunchEnd += 1440;

  const totalSpan = outRel - inRel;
  const lunchOverlap = Math.max(0, Math.min(outRel, lunchEnd) - Math.max(inRel, lunchStart));
  const deductedBreak = Math.min(lunchOverlap, schedule.unpaidBreakMinutes);
  const workingMinutes = Math.max(0, totalSpan - deductedBreak);

  if (totalSpan > 18 * 60) {
    warnings.push('Shift duration exceeds 18 hours — verify overnight clock-out pairing.');
  } else if (totalSpan < 30) {
    warnings.push('Shift duration is under 30 minutes — possible duplicate biometric punch.');
  }

  if (isRestDay) {
    const restDayMinutes = workingMinutes;
    const validOvertimeMinutes = Math.min(restDayMinutes, schedule.restDayMaxOtMinutes);
    const invalidOvertimeMinutes = Math.max(0, restDayMinutes - schedule.restDayMaxOtMinutes);
    if (invalidOvertimeMinutes > 0) {
      warnings.push(
        `Rest-day overtime capped at ${formatMinutesShort(schedule.restDayMaxOtMinutes)} (${formatMinutesShort(restDayMinutes)} actual rendered).`,
      );
    }
    return {
      workDate,
      timeIn,
      timeOut,
      scheduledTimeIn,
      scheduledTimeOut,
      isOvernight,
      isRestDay: true,
      workingMinutes,
      regularMinutes: 0,
      validOvertimeMinutes,
      beforeScheduleOtMinutes: 0,
      afterScheduleOtMinutes: 0,
      restDayMinutes,
      invalidOvertimeMinutes,
      undertimeMinutes: 0,
      earlyOutMinutes: 0,
      lateMinutes: 0,
      status: 'Rest Day',
      warnings,
      rawTimestamps,
    };
  }

  // Regular workday rules
  const lateMinutes = Math.max(0, inRel - regIn);
  const earlyOutMinutes = Math.max(0, regOut - outRel);

  // Overtime before regular schedule
  const rawBeforeOt = Math.max(0, regIn - inRel);
  const beforeScheduleOtMinutes =
    schedule.enableBeforeScheduleOt && rawBeforeOt >= schedule.minOvertimeMinutes ? rawBeforeOt : 0;
  const invalidBeforeOt = rawBeforeOt - beforeScheduleOtMinutes;

  // Overtime after regular schedule
  const rawAfterOt = Math.max(0, outRel - regOut);
  const afterScheduleOtMinutes =
    schedule.enableAfterScheduleOt && rawAfterOt >= schedule.minOvertimeMinutes ? rawAfterOt : 0;
  const invalidAfterOt = rawAfterOt - afterScheduleOtMinutes;

  const validOvertimeMinutes = beforeScheduleOtMinutes + afterScheduleOtMinutes;
  const invalidOvertimeMinutes = invalidBeforeOt + invalidAfterOt;

  // Scheduled regular window worked (excluding unpaid break — zero double-counting with OT)
  const schedWindowStart = Math.max(inRel, regIn);
  const schedWindowEnd = Math.min(outRel, regOut);
  const schedSpan = Math.max(0, schedWindowEnd - schedWindowStart);
  const schedLunchOverlap = Math.max(
    0,
    Math.min(schedWindowEnd, lunchEnd) - Math.max(schedWindowStart, lunchStart),
  );
  const schedDeductedBreak = Math.min(schedLunchOverlap, schedule.unpaidBreakMinutes);
  const regularMinutes = Math.max(0, schedSpan - schedDeductedBreak);

  // Undertime: when a custom shift or per-weekday schedule is active, compare against that shift's
  // expected net duration (or global requiredWorkingMinutes if lower/default).
  const hasCustomSchedule = resolvedSched.source !== 'default';
  const fullSchedLunchOverlap = Math.max(
    0,
    Math.min(regOut, lunchEnd) - Math.max(regIn, lunchStart),
  );
  const fullSchedBreak = Math.min(fullSchedLunchOverlap, schedule.unpaidBreakMinutes);
  const fullSchedNetMinutes = Math.max(0, regOut - regIn - fullSchedBreak);
  const effectiveRequiredMinutes = hasCustomSchedule
    ? Math.min(schedule.requiredWorkingMinutes, fullSchedNetMinutes)
    : schedule.requiredWorkingMinutes;
  const undertimeMinutes = Math.max(0, effectiveRequiredMinutes - regularMinutes);

  let status: CalculatedAttendance['status'] = 'Present';
  if (lateMinutes > 0) {
    status = 'Late';
  } else if (undertimeMinutes > 0) {
    status = 'Undertime';
  } else if (validOvertimeMinutes > 0) {
    status = 'Overtime';
  }

  return {
    workDate,
    timeIn,
    timeOut,
    scheduledTimeIn,
    scheduledTimeOut,
    isOvernight,
    isRestDay: false,
    workingMinutes: Math.max(0, Math.round(workingMinutes)),
    regularMinutes: Math.max(0, Math.round(regularMinutes)),
    validOvertimeMinutes: Math.max(0, Math.round(validOvertimeMinutes)),
    beforeScheduleOtMinutes: Math.max(0, Math.round(beforeScheduleOtMinutes)),
    afterScheduleOtMinutes: Math.max(0, Math.round(afterScheduleOtMinutes)),
    restDayMinutes: 0,
    invalidOvertimeMinutes: Math.max(0, Math.round(invalidOvertimeMinutes)),
    undertimeMinutes: Math.max(0, Math.round(undertimeMinutes)),
    earlyOutMinutes: Math.max(0, Math.round(earlyOutMinutes)),
    lateMinutes: Math.max(0, Math.round(lateMinutes)),
    status,
    warnings,
    rawTimestamps,
  };
}

/**
 * Groups chronologically sorted raw attendance timestamps into work shifts
 * with lookahead overnight shift detection, exact duplicate classification,
 * and ambiguity flagging (never assigning one punch to two records).
 */
export function processRawTimestamps(
  timestamps: ParsedTimestamp[],
  schedule: WorkScheduleConfig = DEFAULT_WORK_SCHEDULE,
): CalculatedAttendance[] {
  if (timestamps.length === 0) return [];

  // Sort strictly chronologically
  const sorted = [...timestamps].sort((a, b) => a.epochMinutes - b.epochMinutes);

  // Consider the earliest scheduled Time In across the week when guarding the overnight cutoff window
  const allScheduledIns = [
    parseTimeToMinutes(schedule.regularTimeIn),
    ...Object.values(schedule.dailySchedules ?? {})
      .filter((d): d is DailyShiftWindow => Boolean(d?.timeIn))
      .map((d) => parseTimeToMinutes(d.timeIn)),
  ];
  const earliestRegIn = Math.min(...allScheduledIns);
  const overnightCutoffMin = Math.min(
    Math.max(schedule.overnightCutoffHour, 1) * 60,
    Math.max(240, earliestRegIn - 120),
  );

  interface ShiftBucket {
    workDate: string;
    punches: ParsedTimestamp[];
    hasOvernightPunch: boolean;
    ambiguousWarnings: string[];
  }

  const buckets: ShiftBucket[] = [];

  for (let idx = 0; idx < sorted.length; idx++) {
    const ts = sorted[idx];
    const current = buckets[buckets.length - 1];
    if (!current) {
      buckets.push({
        workDate: ts.date,
        punches: [ts],
        hasOvernightPunch: false,
        ambiguousWarnings: [],
      });
      continue;
    }

    const first = current.punches[0];
    const prev = current.punches[current.punches.length - 1];
    const gapFromPrevMin = ts.epochMinutes - prev.epochMinutes;
    const gapFromStartMin = ts.epochMinutes - first.epochMinutes;
    const nextCalendarDay = addDaysToDateStr(current.workDate, 1);

    if (ts.date === current.workDate) {
      current.punches.push(ts);
      continue;
    }

    if (ts.date === nextCalendarDay) {
      const withinOvernightWindow = ts.minutesOfDay <= overnightCutoffMin;
      const plausibleShiftLength = gapFromStartMin <= 18 * 60;

      // If we already recorded a post-midnight punch, only keep tiny follow-up bounces (<= 30m)
      if (current.hasOvernightPunch) {
        if (withinOvernightWindow && gapFromPrevMin <= 30 && gapFromStartMin <= 20 * 60) {
          current.punches.push(ts);
          continue;
        }
        buckets.push({
          workDate: ts.date,
          punches: [ts],
          hasOvernightPunch: false,
          ambiguousWarnings: [],
        });
        continue;
      }

      const currentSched = resolveScheduledTimesForDate(
        current.workDate,
        schedule,
        null,
        null,
        schedule.restDays.includes(dayOfWeekFromDateStr(current.workDate)),
      );
      const currentRegOut = parseTimeToMinutes(currentSched.timeOut);
      const distinctPrevCount = new Set(current.punches.map((p) => p.epochMinutes)).size;

      // If the previous punch was already a full evening clock-out (>= that day's regOut - 60) AND
      // there's a >= 4-hour rest gap before an early-morning punch, treat as next day's early OT in.
      const prevAlreadyEveningOut =
        distinctPrevCount >= 2 &&
        prev.minutesOfDay >= currentRegOut - 60 &&
        gapFromPrevMin >= 240;

      // Look ahead on ts.date to detect whether ts is actually a valid early-morning clock-in for ts.date
      const nextDaySched = resolveScheduledTimesForDate(
        ts.date,
        schedule,
        null,
        null,
        schedule.restDays.includes(dayOfWeekFromDateStr(ts.date)),
      );
      const nextDayRegIn = parseTimeToMinutes(nextDaySched.timeIn);
      const sameDayFollowing = [];
      for (let j = idx + 1; j < sorted.length && sorted[j].date === ts.date; j++) {
        sameDayFollowing.push(sorted[j]);
      }
      const hasMorningInAfterThis = sameDayFollowing.some(
        (p) => p.minutesOfDay > ts.minutesOfDay + 60 && p.minutesOfDay <= nextDayRegIn + 120,
      );
      const hasLaterShiftOutOnNextDay = sameDayFollowing.some(
        (p) => p.minutesOfDay >= nextDayRegIn + 180,
      );

      // If ts is close to Day 2's shift start (within 2.5h before nextDayRegIn) AND Day 2 has a later
      // clock-out with no separate morning clock-in after ts, it's likely Day 2's early OT Time In
      // (while Day 1 missed its Time Out). Flag both shifts for manual review instead of silently pairing!
      const looksLikeNextDayEarlyIn =
        ts.minutesOfDay >= Math.max(0, nextDayRegIn - 150) &&
        hasLaterShiftOutOnNextDay &&
        !hasMorningInAfterThis;

      if (withinOvernightWindow && !prevAlreadyEveningOut && looksLikeNextDayEarlyIn && gapFromStartMin <= 20 * 60) {
        current.ambiguousWarnings.push(
          `Ambiguous overnight boundary: ${formatTimeDisplay(ts.iso)} on ${ts.date} was treated as the next day's early Time In rather than a late overnight Time Out. Please verify.`,
        );
        buckets.push({
          workDate: ts.date,
          punches: [ts],
          hasOvernightPunch: false,
          ambiguousWarnings: [
            `Ambiguous early-morning punch (${formatTimeDisplay(ts.iso)}) following an unclosed shift on ${current.workDate} — verify shift pairing.`,
          ],
        });
        continue;
      }

      if (withinOvernightWindow && plausibleShiftLength && !prevAlreadyEveningOut) {
        current.punches.push(ts);
        current.hasOvernightPunch = true;
        if (gapFromStartMin > 16 * 60) {
          current.ambiguousWarnings.push(
            `Long overnight pairing (${formatMinutesShort(gapFromStartMin)}) with ${formatTimeDisplay(ts.iso)} on ${ts.date} — verify this was not the next day's Time In.`,
          );
        }
        continue;
      }
    }

    buckets.push({
      workDate: ts.date,
      punches: [ts],
      hasOvernightPunch: false,
      ambiguousWarnings: [],
    });
  }

  return buckets.map((bucket) => {
    const rawTimestamps = bucket.punches.map((p) => ({ raw: p.raw, iso: p.iso }));
    const extraWarnings: string[] = [...bucket.ambiguousWarnings];

    // Separate exact/near-instant duplicate punches (same ISO minute) while preserving all raw logs
    const uniquePunches: ParsedTimestamp[] = [];
    let exactDuplicateCount = 0;
    for (const punch of bucket.punches) {
      const prevUnique = uniquePunches[uniquePunches.length - 1];
      if (prevUnique && punch.epochMinutes === prevUnique.epochMinutes) {
        exactDuplicateCount++;
        continue;
      }
      uniquePunches.push(punch);
    }

    if (exactDuplicateCount > 0) {
      extraWarnings.push(
        `${exactDuplicateCount} exact duplicate biometric timestamp${exactDuplicateCount > 1 ? 's' : ''} detected; original logs preserved.`,
      );
    }

    if (uniquePunches.length === 1) {
      const only = uniquePunches[0];
      const isRest = schedule.restDays.includes(dayOfWeekFromDateStr(bucket.workDate));
      const daySched = resolveScheduledTimesForDate(bucket.workDate, schedule, null, null, isRest);
      const dayRegIn = parseTimeToMinutes(daySched.timeIn);
      const dayRegOut = parseTimeToMinutes(daySched.timeOut);
      const distToIn = Math.abs(only.minutesOfDay - dayRegIn);
      const distToOut = Math.abs(only.minutesOfDay - dayRegOut);
      const treatAsTimeIn = distToIn <= distToOut;
      extraWarnings.push('Only one distinct punch found for this shift — verify missing clock-in/out.');
      return calculateAttendanceMetrics(
        {
          workDate: bucket.workDate,
          timeIn: treatAsTimeIn ? only.iso : null,
          timeOut: treatAsTimeIn ? null : only.iso,
          rawTimestamps,
          extraWarnings,
        },
        schedule,
      );
    }

    if (uniquePunches.length > 2) {
      extraWarnings.push(
        `${uniquePunches.length} distinct timestamps grouped; earliest used as Time In and latest as final Time Out.`,
      );
    }

    if (bucket.hasOvernightPunch) {
      extraWarnings.push('Overnight clock-out detected past midnight and paired with prior shift.');
    }

    const first = uniquePunches[0];
    const last = uniquePunches[uniquePunches.length - 1];

    return calculateAttendanceMetrics(
      {
        workDate: bucket.workDate,
        timeIn: first.iso,
        timeOut: last.iso,
        rawTimestamps,
        extraWarnings,
      },
      schedule,
    );
  });
}

export function formatMinutesShort(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatMinutesDecimal(minutes: number): string {
  return (Math.max(0, minutes) / 60).toFixed(2);
}

export function formatTimeDisplay(iso: string | null): string {
  if (!iso) return '—';
  const m = iso.match(/T(\d{2}):(\d{2})/);
  if (!m) return iso;
  let hour = Number(m[1]);
  const minute = m[2];
  const suffix = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${suffix}`;
}

export function formatHHmmDisplay(hhmm: string | null | undefined): string {
  if (!hhmm) return '—';
  const m = hhmm.match(/^(\d{2}):(\d{2})/);
  if (!m) return hhmm;
  let hour = Number(m[1]);
  const minute = m[2];
  const suffix = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${suffix}`;
}

export function formatDateDisplay(workDate: string): string {
  const parts = workDate.split('-').map(Number);
  if (parts.length !== 3) return workDate;
  const [y, m, d] = parts;
  const mon = SHORT_MONTHS[m - 1] ?? 'Jan';
  return `${mon} ${d}, ${y}`;
}
