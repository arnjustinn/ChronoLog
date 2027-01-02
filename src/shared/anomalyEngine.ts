import {
  dayOfWeekFromDateStr,
  resolveScheduledTimesForDate,
  type WorkScheduleConfig,
} from './attendanceEngine';

export type AnomalyCode =
  | 'missing_time_in'
  | 'missing_time_out'
  | 'duplicate_punches'
  | 'unusually_long_shift'
  | 'unexpected_overnight'
  | 'suspicious_ot'
  | 'invalid_time_range'
  | 'conflicting_schedule'
  | 'uncertain_rest_day';

export type AnomalySeverity = 'high' | 'medium' | 'low';
export type AnomalyResolutionStatus = 'open' | 'resolved' | 'dismissed';

export interface AnomalyDetectionInputRecord {
  id: number;
  userId: number;
  workDate: string;
  timeIn: string | null;
  timeOut: string | null;
  scheduledTimeIn: string | null;
  scheduledTimeOut: string | null;
  isOvernight: boolean;
  isRestDay: boolean;
  workingMinutes: number;
  regularMinutes: number;
  validOvertimeMinutes: number;
  invalidOvertimeMinutes: number;
  lateMinutes: number;
  undertimeMinutes: number;
  status: string;
  source: string;
  notes: string | null;
  warnings: string | null;
}

export interface AnomalyRawLogInput {
  id: number;
  attendanceRecordId: number | null;
  rawTimestamp: string;
  parsedIso: string;
  source: string;
}

export interface DetectedAnomaly {
  attendanceRecordId: number;
  userId: number;
  workDate: string;
  anomalyCode: AnomalyCode;
  label: string;
  severity: AnomalySeverity;
  description: string;
  details: string;
  rawPunchCount: number;
}

export const ANOMALY_TYPE_LABELS: Record<AnomalyCode, string> = {
  missing_time_in: 'Missing Time In',
  missing_time_out: 'Missing Time Out',
  duplicate_punches: 'Duplicate Punches',
  unusually_long_shift: 'Unusually Long Shift',
  unexpected_overnight: 'Unexpected Overnight',
  suspicious_ot: 'Suspicious Overtime',
  invalid_time_range: 'Invalid Time Range',
  conflicting_schedule: 'Conflicting Schedule',
  uncertain_rest_day: 'Uncertain Rest Day',
};

function parseWarnings(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((w): w is string => typeof w === 'string') : [];
  } catch {
    return [];
  }
}

function isoToEpochMinutes(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(iso);
  if (!m) return null;
  const dt = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Math.floor(dt / 60000);
}

function parseIsoMinutesOfDay(iso: string): number | null {
  const m = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})(?::\d{2})?/.exec(iso);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Centralized, deterministic attendance anomaly analyzer.
 * Consumes saved attendance records, preserved raw biometric logs, and the employee's work schedule.
 */
export function detectAnomaliesForRecords(
  records: AnomalyDetectionInputRecord[],
  rawLogs: AnomalyRawLogInput[],
  schedule: WorkScheduleConfig,
): DetectedAnomaly[] {
  const logsByRecordId = new Map<number, AnomalyRawLogInput[]>();
  for (const log of rawLogs) {
    if (log.attendanceRecordId == null) continue;
    const list = logsByRecordId.get(log.attendanceRecordId) ?? [];
    list.push(log);
    logsByRecordId.set(log.attendanceRecordId, list);
  }

  const results: DetectedAnomaly[] = [];

  for (const rec of records) {
    const warnings = parseWarnings(rec.warnings);
    const warningsLower = warnings.map((w) => w.toLowerCase());
    const recRawLogs = logsByRecordId.get(rec.id) ?? [];
    const rawPunchCount = recRawLogs.length;

    const push = (
      anomalyCode: AnomalyCode,
      severity: AnomalySeverity,
      description: string,
      details: string,
    ) => {
      results.push({
        attendanceRecordId: rec.id,
        userId: rec.userId,
        workDate: rec.workDate,
        anomalyCode,
        label: ANOMALY_TYPE_LABELS[anomalyCode],
        severity,
        description,
        details,
        rawPunchCount,
      });
    };

    // 1. Missing Time In / Missing Time Out
    if (!rec.timeIn && rec.timeOut) {
      push(
        'missing_time_in',
        'high',
        'Clock-out recorded without a matching Time In.',
        `Time Out: ${rec.timeOut}. Inspect raw biometric punches or enter the verified Time In.`,
      );
    }
    if (rec.timeIn && !rec.timeOut) {
      push(
        'missing_time_out',
        'high',
        'Clock-in recorded without a matching Time Out.',
        `Time In: ${rec.timeIn}. Shift is marked Incomplete until a clock-out is confirmed.`,
      );
    }
    if (!rec.timeIn && !rec.timeOut && rec.status === 'Incomplete') {
      push(
        'missing_time_out',
        'high',
        'Incomplete shift with missing clock-in and clock-out timestamps.',
        'Record requires valid punches or removal if created in error.',
      );
    }

    // 2. Duplicate / rapid repeated punches in preserved raw logs
    if (recRawLogs.length >= 2) {
      const sorted = [...recRawLogs].sort((a, b) => a.parsedIso.localeCompare(b.parsedIso));
      let duplicatePairs = 0;
      for (let i = 1; i < sorted.length; i++) {
        const prevMin = isoToEpochMinutes(sorted[i - 1].parsedIso);
        const currMin = isoToEpochMinutes(sorted[i].parsedIso);
        if (prevMin !== null && currMin !== null && Math.abs(currMin - prevMin) <= 2) {
          duplicatePairs += 1;
        }
      }
      if (
        duplicatePairs > 0 ||
        warningsLower.some((w) => w.includes('duplicate') || w.includes('multiple punch'))
      ) {
        push(
          'duplicate_punches',
          'low',
          duplicatePairs > 0
            ? `${duplicatePairs} duplicate or rapid-repeat biometric punch${duplicatePairs > 1 ? 'es' : ''} detected within 2 minutes.`
            : 'Multiple punches flagged during processing.',
          `Preserved ${recRawLogs.length} raw punch${recRawLogs.length === 1 ? '' : 'es'} for auditability.`,
        );
      }
    } else if (warningsLower.some((w) => w.includes('duplicate'))) {
      push(
        'duplicate_punches',
        'low',
        'Duplicate biometric timestamp was flagged during import.',
        warnings.find((w) => w.toLowerCase().includes('duplicate')) ?? 'Verify original punch log.',
      );
    }

    // 3. Invalid Time Range
    if (rec.timeIn && rec.timeOut) {
      const inEpoch = isoToEpochMinutes(rec.timeIn);
      const outEpoch = isoToEpochMinutes(rec.timeOut);
      if (inEpoch !== null && outEpoch !== null) {
        const spanMinutes = outEpoch - inEpoch;
        if (spanMinutes <= 0) {
          push(
            'invalid_time_range',
            'high',
            'Time Out is earlier than or equal to Time In.',
            `Time In ${rec.timeIn} to Time Out ${rec.timeOut} produces a non-positive shift span.`,
          );
        } else if (spanMinutes > 16 * 60 || rec.workingMinutes > 14 * 60) {
          // 4. Unusually Long Shift
          const hrs = (spanMinutes / 60).toFixed(1);
          push(
            'unusually_long_shift',
            'high',
            `Unusually long shift span detected (${hrs} hours total).`,
            'Check whether a missed clock-out caused two consecutive shifts to merge.',
          );
        }
      }
    }

    // 5. Unexpected Overnight / Ambiguous Post-Midnight Pairing
    const hasOvernightWarning = warningsLower.some(
      (w) => w.includes('overnight') || w.includes('ambiguous') || w.includes('midnight'),
    );
    if (rec.isOvernight || hasOvernightWarning) {
      const outMins = rec.timeOut ? parseIsoMinutesOfDay(rec.timeOut) : null;
      const isLateMorningOut = outMins !== null && outMins >= 5 * 60;
      push(
        'unexpected_overnight',
        isLateMorningOut || hasOvernightWarning ? 'medium' : 'low',
        hasOvernightWarning
          ? 'Overnight or ambiguous post-midnight punch requires confirmation.'
          : 'Shift crossed midnight into the next calendar day.',
        warnings.find((w) => w.toLowerCase().includes('overnight') || w.toLowerCase().includes('ambiguous')) ??
          `Time In ${rec.timeIn ?? '—'} → Time Out ${rec.timeOut ?? '—'}.`,
      );
    }

    // 6. Suspicious OT (very high regular OT or uncredited/short OT warning)
    if (!rec.isRestDay && rec.validOvertimeMinutes >= 360) {
      push(
        'suspicious_ot',
        'medium',
        `High regular-day overtime logged (${(rec.validOvertimeMinutes / 60).toFixed(1)}h).`,
        'Verify overtime approval and confirm clock-in/clock-out punches belong to the same shift.',
      );
    } else if (
      !rec.isRestDay &&
      rec.invalidOvertimeMinutes >= 60 &&
      rec.validOvertimeMinutes === 0
    ) {
      push(
        'suspicious_ot',
        'low',
        `${rec.invalidOvertimeMinutes}m worked outside regular schedule did not meet the minimum OT threshold.`,
        'Review whether a per-day schedule override or approved OT form adjustment applies.',
      );
    }

    // 7. Conflicting Schedule (per-record override differs from configured weekday schedule)
    const resolvedDefault = resolveScheduledTimesForDate(rec.workDate, schedule);
    if (
      (rec.scheduledTimeIn && rec.scheduledTimeIn !== resolvedDefault.timeIn) ||
      (rec.scheduledTimeOut && rec.scheduledTimeOut !== resolvedDefault.timeOut)
    ) {
      push(
        'conflicting_schedule',
        'low',
        'Record uses a custom shift override that differs from the weekly schedule.',
        `Record schedule: ${rec.scheduledTimeIn ?? resolvedDefault.timeIn}–${rec.scheduledTimeOut ?? resolvedDefault.timeOut} vs weekly default ${resolvedDefault.timeIn}–${resolvedDefault.timeOut}.`,
      );
    }

    // 8. Uncertain Rest-Day Classification
    const weekday = dayOfWeekFromDateStr(rec.workDate);
    const isConfiguredRestDay = schedule.restDays.includes(weekday);
    if (rec.isRestDay !== isConfiguredRestDay) {
      push(
        'uncertain_rest_day',
        'medium',
        rec.isRestDay
          ? 'Marked as Rest Day even though this weekday is a configured workday.'
          : 'Marked as regular Workday even though this weekday is a configured rest day.',
        'Confirm whether a rest-day swap or RDOT override was authorized for this date.',
      );
    } else if (rec.isRestDay && (rec.timeIn || rec.timeOut)) {
      push(
        'uncertain_rest_day',
        'low',
        'Attendance logged on a configured rest day (RDOT).',
        `Verify rest-day work authorization (${(rec.workingMinutes / 60).toFixed(1)}h worked).`,
      );
    }
  }

  return results;
}
