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
  overnightCutoffHour: number; // default 6 (6:00 AM)
}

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

  const effectiveRegInStr = scheduledTimeIn ?? schedule.regularTimeIn;
  const effectiveRegOutStr = scheduledTimeOut ?? schedule.regularTimeOut;
  const regIn = parseTimeToMinutes(effectiveRegInStr);
  let regOut = parseTimeToMinutes(effectiveRegOutStr);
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

  // Undertime: when a custom shift schedule is set, compare against that shift's expected net duration;
  // otherwise use the global requiredWorkingMinutes setting.
  const hasCustomSchedule = Boolean(scheduledTimeIn || scheduledTimeOut);
  const fullSchedLunchOverlap = Math.max(
    0,
    Math.min(regOut, lunchEnd) - Math.max(regIn, lunchStart),
  );
  const fullSchedBreak = Math.min(fullSchedLunchOverlap, schedule.unpaidBreakMinutes);
  const effectiveRequiredMinutes = hasCustomSchedule
    ? Math.max(0, regOut - regIn - fullSchedBreak)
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
    workingMinutes,
    regularMinutes,
    validOvertimeMinutes,
    beforeScheduleOtMinutes,
    afterScheduleOtMinutes,
    restDayMinutes: 0,
    invalidOvertimeMinutes,
    undertimeMinutes,
    earlyOutMinutes,
    lateMinutes,
    status,
    warnings,
    rawTimestamps,
  };
}

/**
 * Groups chronologically sorted raw attendance timestamps into work shifts
 * with intelligent overnight shift detection.
 */
export function processRawTimestamps(
  timestamps: ParsedTimestamp[],
  schedule: WorkScheduleConfig = DEFAULT_WORK_SCHEDULE,
): CalculatedAttendance[] {
  if (timestamps.length === 0) return [];

  // Sort strictly chronologically
  const sorted = [...timestamps].sort((a, b) => a.epochMinutes - b.epochMinutes);

  const regIn = parseTimeToMinutes(schedule.regularTimeIn);
  const regOut = parseTimeToMinutes(schedule.regularTimeOut);
  const overnightCutoffMin = Math.min(
    Math.max(schedule.overnightCutoffHour, 1) * 60,
    Math.max(240, regIn - 120),
  );

  interface ShiftBucket {
    workDate: string;
    punches: ParsedTimestamp[];
    hasOvernightPunch: boolean;
  }

  const buckets: ShiftBucket[] = [];

  for (const ts of sorted) {
    const current = buckets[buckets.length - 1];
    if (!current) {
      buckets.push({ workDate: ts.date, punches: [ts], hasOvernightPunch: false });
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
      const plausibleShiftLength = gapFromStartMin <= 20 * 60;

      // If we already recorded a post-midnight punch, only keep tiny follow-up bounces (<= 30m)
      if (current.hasOvernightPunch) {
        if (withinOvernightWindow && gapFromPrevMin <= 30 && plausibleShiftLength) {
          current.punches.push(ts);
          continue;
        }
        buckets.push({ workDate: ts.date, punches: [ts], hasOvernightPunch: false });
        continue;
      }

      // If the previous punch was already a full evening clock-out (>= regOut - 60) AND
      // there's a >= 4-hour rest gap before an early-morning punch, treat as next day's early OT in.
      const prevAlreadyEveningOut =
        current.punches.length >= 2 &&
        prev.minutesOfDay >= regOut - 60 &&
        gapFromPrevMin >= 240;

      if (withinOvernightWindow && plausibleShiftLength && !prevAlreadyEveningOut) {
        current.punches.push(ts);
        current.hasOvernightPunch = true;
        continue;
      }
    }

    buckets.push({ workDate: ts.date, punches: [ts], hasOvernightPunch: false });
  }

  return buckets.map((bucket) => {
    const rawTimestamps = bucket.punches.map((p) => ({ raw: p.raw, iso: p.iso }));
    const extraWarnings: string[] = [];

    if (bucket.punches.length === 1) {
      const only = bucket.punches[0];
      const distToIn = Math.abs(only.minutesOfDay - regIn);
      const distToOut = Math.abs(only.minutesOfDay - regOut);
      const treatAsTimeIn = distToIn <= distToOut;
      return calculateAttendanceMetrics(
        {
          workDate: bucket.workDate,
          timeIn: treatAsTimeIn ? only.iso : null,
          timeOut: treatAsTimeIn ? null : only.iso,
          rawTimestamps,
          extraWarnings: ['Only one punch found for this shift — verify missing clock-in/out.'],
        },
        schedule,
      );
    }

    if (bucket.punches.length > 2) {
      extraWarnings.push(
        `${bucket.punches.length} timestamps grouped; earliest used as Time In and latest as Time Out.`,
      );
    }

    if (bucket.hasOvernightPunch) {
      extraWarnings.push('Overnight clock-out detected past midnight and paired with prior shift.');
    }

    const first = bucket.punches[0];
    const last = bucket.punches[bucket.punches.length - 1];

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
