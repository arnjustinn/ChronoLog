import {
  dayOfWeekFromDateStr,
  formatHHmmDisplay,
  isoToEpochMinutes,
  parseTimeToMinutes,
  resolveScheduledTimesForDate,
  type WorkScheduleConfig,
} from './attendanceEngine.ts';

export interface OtFormSourceRecord {
  id: number;
  workDate: string;
  timeIn: string | null;
  timeOut: string | null;
  scheduledTimeIn?: string | null;
  scheduledTimeOut?: string | null;
  isOvernight: boolean;
  isRestDay: boolean;
  workingMinutes: number;
  validOvertimeMinutes: number;
  restDayMinutes: number;
  status: string;
  notes?: string | null;
}

export interface FixedOtSlot {
  qualified: boolean;
  startHHmm: string;
  endHHmm: string;
  startDisplay: string;
  endDisplay: string;
  minutes: number;
}

export interface EvaluatedOtFormRow {
  id: number;
  workDate: string;
  timeIn: string | null;
  timeOut: string | null;
  scheduledTimeIn: string | null;
  scheduledTimeOut: string | null;
  scheduledTimeInDisplay: string;
  scheduledTimeOutDisplay: string;
  isOvernight: boolean;
  isRestDay: boolean;
  isScheduledRestDay: boolean;
  uncertainRestDay: boolean;
  status: string;
  workingMinutes: number;
  morningOt: FixedOtSlot;
  eveningOt: FixedOtSlot;
  /** Regular weekday form OT minutes (morning + evening) */
  regularFormOtMinutes: number;
  /** Automatic purpose based on AM / PM OT period */
  autoOtPurpose: string;
  qualifiesForOtForm: boolean;
  /** Rest Day OT actual rendered minutes & credited (capped) minutes */
  restDayRenderedMinutes: number;
  restDayCreditedMinutes: number;
  qualifiesForRdotForm: boolean;
  warnings: string[];
}

export interface OtFormsEvaluationResult {
  rows: EvaluatedOtFormRow[];
  otFormCount: number;
  rdotFormCount: number;
  totalRegularFormOtMinutes: number;
  totalRdotRenderedMinutes: number;
  totalRdotCreditedMinutes: number;
  warningCount: number;
  duplicateDates: string[];
}

const FULL_MONTHS = [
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

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function minutesToHHmm(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function formatLongDate(dateStr: string): string {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr;
  const monthName = FULL_MONTHS[Number(m[2]) - 1] ?? m[2];
  return `${monthName} ${Number(m[3])}, ${m[1]}`;
}

export function formatShortSheetName(dateStr: string): string {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr.slice(0, 31);
  const monthName = (FULL_MONTHS[Number(m[2]) - 1] ?? m[2]).slice(0, 3);
  return `${monthName} ${m[3]}`;
}

export function buildOtFormFilename(
  kind: 'ot' | 'rdot',
  startDate: string,
  endDate: string,
): string {
  const prefix = kind === 'ot' ? 'OT_Form' : 'Rest_Day_OT_Form';
  const sm = startDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const em = endDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (sm && em && sm[1] === em[1] && sm[2] === em[2]) {
    const monthName = FULL_MONTHS[Number(sm[2]) - 1] ?? sm[2];
    return `${prefix}_${monthName}_${sm[3]}-${em[3]}_${sm[1]}.xlsx`;
  }
  return `${prefix}_${startDate}_to_${endDate}.xlsx`;
}

// Fixed Philippine Regular & Special Non-Working Holidays (MM-DD)
const FIXED_PH_HOLIDAYS = new Set([
  '01-01', // New Year's Day
  '04-09', // Araw ng Kagitingan
  '05-01', // Labor Day
  '06-12', // Independence Day
  '08-21', // Ninoy Aquino Day
  '11-01', // All Saints' Day
  '11-02', // All Souls' Day
  '11-30', // Bonifacio Day
  '12-08', // Feast of the Immaculate Conception
  '12-24', // Christmas Eve
  '12-25', // Christmas Day
  '12-30', // Rizal Day
  '12-31', // Last Day of the Year
]);

function getEasterSundayUtc(year: number): Date {
  // Anonymous Gregorian algorithm (Meeus/Jones/Butcher)
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = March, 4 = April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function formatUtcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function isPhilippineHoliday(date: Date): boolean {
  const year = date.getUTCFullYear();
  const mmdd = `${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
  if (FIXED_PH_HOLIDAYS.has(mmdd)) return true;

  // Movable: Maundy Thursday (-3 days) and Good Friday (-2 days) before Easter Sunday
  const easter = getEasterSundayUtc(year);
  const maundyThursday = new Date(easter.getTime() - 3 * 86_400_000);
  const goodFriday = new Date(easter.getTime() - 2 * 86_400_000);
  const currentIso = formatUtcDate(date);
  if (currentIso === formatUtcDate(maundyThursday) || currentIso === formatUtcDate(goodFriday)) {
    return true;
  }

  // Movable: National Heroes Day (last Monday of August)
  if (date.getUTCMonth() === 7 && date.getUTCDay() === 1 && date.getUTCDate() >= 25) {
    return true;
  }

  return false;
}

/**
 * Returns the first working weekday (Monday–Friday, excluding Philippine public holidays)
 * strictly after the given cutoff endDate (YYYY-MM-DD).
 * Example: endDate = 2026-12-31 (Thu) -> skips Jan 1 (Fri holiday), Jan 2 (Sat), Jan 3 (Sun) -> 2027-01-04 (Mon).
 */
export function getFilingDateAfterCutoff(endDate: string): string {
  const m = endDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return endDate;
  const cursor = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));

  for (let guard = 0; guard < 14; guard++) {
    const dow = cursor.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dow !== 0 && dow !== 6 && !isPhilippineHoliday(cursor)) {
      return formatUtcDate(cursor);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return formatUtcDate(cursor);
}

/**
 * Evaluates attendance records for Overtime Form and Rest Day OT Form export
 * according to the fixed schedule rules:
 * - Default schedule: 10:30 AM – 9:00 PM (respects per-shift overrides when present).
 * - Morning OT (regular workday): Time In <= 2h before schedule start (8:30 AM for 10:30 AM)
 *   -> Fixed OT period 8:30 AM to 10:00 AM (1.5 hours / 90 min). Never extended earlier; 10:00–10:30 excluded.
 * - Evening OT (regular workday): Final Time Out >= 2h after schedule end (11:00 PM for 9:00 PM)
 *   -> Fixed OT period 9:00 PM to 11:00 PM (2.0 hours / 120 min). Never extended past 11:00 PM.
 * - Combined: A single regular workday can qualify for both Morning OT (1.5h) and Evening OT (2h) = 3.5h.
 * - Rest Day OT: Only records classified as Rest Day with valid Time In & Time Out (even if < 8 hours).
 */
export function evaluateOtFormRows(
  records: OtFormSourceRecord[],
  schedule: WorkScheduleConfig,
): OtFormsEvaluationResult {
  const dateCounts = new Map<string, number>();
  for (const r of records) {
    dateCounts.set(r.workDate, (dateCounts.get(r.workDate) ?? 0) + 1);
  }
  const duplicateDates = Array.from(dateCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([date]) => date);

  const rows: EvaluatedOtFormRow[] = records.map((rec) => {
    const warnings: string[] = [];
    if ((dateCounts.get(rec.workDate) ?? 0) > 1) {
      warnings.push('Duplicate attendance record found for this date.');
    }

    const weekday = dayOfWeekFromDateStr(rec.workDate);
    const isScheduledRestDay = schedule.restDays.includes(weekday);
    const uncertainRestDay = rec.isRestDay !== isScheduledRestDay;
    if (uncertainRestDay) {
      warnings.push(
        rec.isRestDay
          ? 'Marked as Rest Day even though this weekday is a regular workday in your schedule.'
          : 'Marked as Regular Workday even though this weekday is a configured rest day.',
      );
    }

    const missingIn = !rec.timeIn;
    const missingOut = !rec.timeOut;
    if (missingIn) warnings.push('Missing Time In.');
    if (missingOut) warnings.push('Missing Time Out.');

    const baseMidnight = isoToEpochMinutes(`${rec.workDate}T00:00:00`);
    const inEpoch = rec.timeIn ? isoToEpochMinutes(rec.timeIn) : null;
    const outEpoch = rec.timeOut ? isoToEpochMinutes(rec.timeOut) : null;
    const hasValidPair =
      !missingIn &&
      !missingOut &&
      baseMidnight !== null &&
      inEpoch !== null &&
      outEpoch !== null &&
      outEpoch > inEpoch;

    if (!hasValidPair || rec.status === 'Incomplete') {
      if (!missingIn && !missingOut) {
        warnings.push('Incomplete or invalid Time In / Time Out pair.');
      }
    }

    const resolvedSched = resolveScheduledTimesForDate(
      rec.workDate,
      schedule,
      rec.scheduledTimeIn,
      rec.scheduledTimeOut,
      rec.isRestDay,
    );
    const effectiveRegInStr = resolvedSched.timeIn;
    const effectiveRegOutStr = resolvedSched.timeOut;
    const regIn = parseTimeToMinutes(effectiveRegInStr);
    let regOut = parseTimeToMinutes(effectiveRegOutStr);
    if (regOut <= regIn) regOut += 1440;

    // Derive qualification thresholds from configured minOvertimeMinutes (default 120m = 2h).
    // For default 10:30 AM – 9:00 PM with minOvertimeMinutes = 120:
    // - Morning OT: In <= 8:30 AM -> fixed 8:30 AM – 10:00 AM (90 min / 1.5h, 30m pre-shift buffer excluded)
    // - Evening OT: Out >= 11:00 PM -> fixed 9:00 PM – 11:00 PM (120 min / 2.0h)
    const minOtThreshold = Math.max(60, schedule.minOvertimeMinutes || 120);
    const morningBuffer = minOtThreshold >= 90 ? 30 : 0;
    const morningThreshold = regIn - minOtThreshold;
    const morningEnd = regIn - morningBuffer;
    const morningFixedMinutes = Math.max(0, morningEnd - morningThreshold);

    const eveningStart = regOut;
    const eveningEnd = regOut + minOtThreshold;
    const eveningFixedMinutes = minOtThreshold;

    const morningStartHHmm = minutesToHHmm(morningThreshold);
    const morningEndHHmm = minutesToHHmm(morningEnd);
    const eveningStartHHmm = minutesToHHmm(eveningStart);
    const eveningEndHHmm = minutesToHHmm(eveningEnd);

    let morningQualified = false;
    let eveningQualified = false;

    if (hasValidPair && !rec.isRestDay && rec.status !== 'Incomplete') {
      const inRel = inEpoch! - baseMidnight!;
      const outRel = outEpoch! - baseMidnight!;

      if (schedule.enableBeforeScheduleOt && morningFixedMinutes > 0 && inRel <= morningThreshold) {
        if (outRel >= morningEnd) {
          morningQualified = true;
          if (outRel < regIn) {
            warnings.push(
              'Employee clocked out before the regular shift start; verify Morning OT completion.',
            );
          }
        } else {
          warnings.push(
            'Clocked in early enough for Morning OT, but clocked out before the Morning OT window ended.',
          );
        }
      }

      // Ensure evening OT never overlaps morning OT window and covers the full evening OT window
      if (
        schedule.enableAfterScheduleOt &&
        eveningStart >= morningEnd &&
        outRel >= eveningEnd
      ) {
        if (inRel <= eveningStart) {
          eveningQualified = true;
        } else {
          warnings.push(
            'Clocked in after regular shift end; verify Evening OT eligibility.',
          );
        }
      }
    }

    const morningOt: FixedOtSlot = {
      qualified: morningQualified,
      startHHmm: morningStartHHmm,
      endHHmm: morningEndHHmm,
      startDisplay: formatHHmmDisplay(morningStartHHmm),
      endDisplay: formatHHmmDisplay(morningEndHHmm),
      minutes: morningQualified ? morningFixedMinutes : 0,
    };

    const eveningOt: FixedOtSlot = {
      qualified: eveningQualified,
      startHHmm: eveningStartHHmm,
      endHHmm: eveningEndHHmm,
      startDisplay: formatHHmmDisplay(eveningStartHHmm),
      endDisplay: formatHHmmDisplay(eveningEndHHmm),
      minutes: eveningQualified ? eveningFixedMinutes : 0,
    };

    const regularFormOtMinutes = morningOt.minutes + eveningOt.minutes;
    const qualifiesForOtForm = !rec.isRestDay && hasValidPair && regularFormOtMinutes > 0;
    const autoOtPurpose =
      morningOt.qualified && eveningOt.qualified
        ? 'Need AM & PM Support'
        : morningOt.qualified
          ? 'Need AM Support'
          : eveningOt.qualified
            ? 'Need PM Support'
            : '';

    const restDayRenderedMinutes = rec.isRestDay && hasValidPair ? Math.max(0, rec.workingMinutes) : 0;
    const restDayCreditedMinutes =
      rec.isRestDay && hasValidPair
        ? Math.max(0, Math.min(rec.workingMinutes, schedule.restDayMaxOtMinutes))
        : 0;
    // Section 18.7: Do NOT exclude rest-day attendance just because rendered hours are below 8 hours
    const qualifiesForRdotForm = rec.isRestDay && hasValidPair && rec.workingMinutes > 0;

    return {
      id: rec.id,
      workDate: rec.workDate,
      timeIn: rec.timeIn,
      timeOut: rec.timeOut,
      scheduledTimeIn: rec.scheduledTimeIn ?? null,
      scheduledTimeOut: rec.scheduledTimeOut ?? null,
      scheduledTimeInDisplay: formatHHmmDisplay(effectiveRegInStr),
      scheduledTimeOutDisplay: formatHHmmDisplay(effectiveRegOutStr),
      isOvernight: rec.isOvernight,
      isRestDay: rec.isRestDay,
      isScheduledRestDay,
      uncertainRestDay,
      status: rec.status,
      workingMinutes: rec.workingMinutes,
      morningOt,
      eveningOt,
      regularFormOtMinutes,
      autoOtPurpose,
      qualifiesForOtForm,
      restDayRenderedMinutes,
      restDayCreditedMinutes,
      qualifiesForRdotForm,
      warnings,
    };
  });

  const otRows = rows.filter((r) => r.qualifiesForOtForm);
  const rdotRows = rows.filter((r) => r.qualifiesForRdotForm);

  return {
    rows,
    otFormCount: otRows.length,
    rdotFormCount: rdotRows.length,
    totalRegularFormOtMinutes: otRows.reduce((acc, r) => acc + r.regularFormOtMinutes, 0),
    totalRdotRenderedMinutes: rdotRows.reduce((acc, r) => acc + r.restDayRenderedMinutes, 0),
    totalRdotCreditedMinutes: rdotRows.reduce((acc, r) => acc + r.restDayCreditedMinutes, 0),
    warningCount: rows.filter((r) => r.warnings.length > 0).length,
    duplicateDates,
  };
}
