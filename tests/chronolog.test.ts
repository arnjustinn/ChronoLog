import 'dotenv/config';
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { eq } from 'drizzle-orm';
import {
  calculateAttendanceMetrics,
  DEFAULT_WORK_SCHEDULE,
  daysInMonth,
  extractTimestampsFromRawText,
  getCutoffForDate,
  processRawTimestamps,
  resolveScheduledTimesForDate,
  shiftCutoff,
  type WorkScheduleConfig,
} from '../src/shared/attendanceEngine.ts';
import { evaluateOtFormRows } from '../src/shared/otFormEngine.ts';
import { detectAnomaliesForRecords } from '../src/shared/anomalyEngine.ts';
import {
  buildSampleAttendanceWorkbook,
  buildWorkbookFromRows,
  parseSpreadsheetBuffer,
  sanitizeExcelCell,
} from '../src/server/excelParser.ts';
import { buildOtFormWorkbook } from '../src/server/otFormExcel.ts';
import { requireAdmin, requireAuth, type AuthRequest } from '../src/middleware/auth.ts';
import { CutoffLockedError, recalculateAllUserRecords } from '../src/db/queries.ts';
import { db, createPool } from '../src/db/index.ts';
import {
  attendanceRecords,
  attendanceRevisions,
  cutoffPeriods,
  users,
  workSchedules,
} from '../src/db/schema.ts';

process.env.TZ = 'Asia/Manila';

function createMockRes() {
  const res: {
    statusCode: number;
    body: unknown;
    headers: Record<string, string>;
    status: (code: number) => typeof res;
    json: (payload: unknown) => typeof res;
    setHeader: (k: string, v: string) => void;
  } = {
    statusCode: 200,
    body: null,
    headers: {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
  };
  return res;
}

describe('ChronoLog 20-Scenario Automated Verification Suite (Asia/Manila)', () => {
  // 1. Attendance calculations
  it('1. Attendance calculations: standard 10:30 AM – 9:00 PM shift, late, and undertime', () => {
    const onTime = calculateAttendanceMetrics(
      {
        workDate: '2026-04-06', // Monday
        timeIn: '2026-04-06T10:30:00',
        timeOut: '2026-04-06T21:00:00',
      },
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(onTime.status, 'Present');
    assert.equal(onTime.lateMinutes, 0);
    assert.equal(onTime.undertimeMinutes, 0);
    assert.equal(onTime.workingMinutes, 570); // 10.5h span - 1h lunch = 9.5h (570m)

    const lateAndEarlyOut = calculateAttendanceMetrics(
      {
        workDate: '2026-04-07', // Tuesday
        timeIn: '2026-04-07T11:00:00',
        timeOut: '2026-04-07T18:00:00',
      },
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(lateAndEarlyOut.lateMinutes, 30);
    assert.equal(lateAndEarlyOut.workingMinutes, 360); // 7h - 1h lunch = 6h
    assert.equal(lateAndEarlyOut.undertimeMinutes, 120); // 8h required - 6h = 2h
    assert.ok(lateAndEarlyOut.earlyOutMinutes > 0);
    assert.ok(lateAndEarlyOut.workingMinutes >= 0);
    assert.ok(lateAndEarlyOut.validOvertimeMinutes >= 0);
  });

  // 2. Lunch deductions
  it('2. Lunch deductions: only deducted when shift overlaps configured lunch break', () => {
    // Shift ending before 12:00 PM lunch -> NO lunch deduction
    const preLunch = calculateAttendanceMetrics(
      {
        workDate: '2026-04-08',
        timeIn: '2026-04-08T08:00:00',
        timeOut: '2026-04-08T11:30:00',
      },
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(preLunch.workingMinutes, 210); // Exact 3.5h, zero lunch deducted

    // Shift starting after 1:00 PM lunch -> NO lunch deduction
    const postLunch = calculateAttendanceMetrics(
      {
        workDate: '2026-04-08',
        timeIn: '2026-04-08T13:30:00',
        timeOut: '2026-04-08T18:30:00',
      },
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(postLunch.workingMinutes, 300); // Exact 5h, zero lunch deducted

    // Shift partially overlapping 12:00-13:00 (12:30-16:30) -> deducts only overlapping 30m
    const partialOverlap = calculateAttendanceMetrics(
      {
        workDate: '2026-04-08',
        timeIn: '2026-04-08T12:30:00',
        timeOut: '2026-04-08T16:30:00',
      },
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(partialOverlap.workingMinutes, 210); // 240m - 30m overlap
  });

  // 3. Morning OT
  it('3. Morning OT: Time In <= 8:30 AM qualifies for 8:30 AM – 10:00 AM fixed window (Need AM Support)', () => {
    const evalRes = evaluateOtFormRows(
      [
        {
          id: 101,
          workDate: '2026-04-06',
          timeIn: '2026-04-06T08:25:00',
          timeOut: '2026-04-06T21:05:00',
          isOvernight: false,
          isRestDay: false,
          workingMinutes: 700,
          validOvertimeMinutes: 125,
          restDayMinutes: 0,
          status: 'Overtime',
        },
      ],
      DEFAULT_WORK_SCHEDULE,
    );
    const row = evalRes.rows[0];
    assert.equal(row.qualifiesForOtForm, true);
    assert.equal(row.morningOt.qualified, true);
    assert.equal(row.morningOt.startHHmm, '08:30');
    assert.equal(row.morningOt.endHHmm, '10:00');
    assert.equal(row.morningOt.minutes, 90); // Confirmed Business Rule #1 (1.5h fixed coverage)
    assert.equal(row.eveningOt.qualified, false);
    assert.equal(row.autoOtPurpose, 'Need AM Support');
  });

  // 4. Evening OT
  it('4. Evening OT: Time Out >= 11:00 PM qualifies for 9:00 PM – 11:00 PM fixed window (Need PM Support)', () => {
    const evalRes = evaluateOtFormRows(
      [
        {
          id: 102,
          workDate: '2026-04-07',
          timeIn: '2026-04-07T10:25:00',
          timeOut: '2026-04-07T23:10:00',
          isOvernight: false,
          isRestDay: false,
          workingMinutes: 705,
          validOvertimeMinutes: 130,
          restDayMinutes: 0,
          status: 'Overtime',
        },
      ],
      DEFAULT_WORK_SCHEDULE,
    );
    const row = evalRes.rows[0];
    assert.equal(row.qualifiesForOtForm, true);
    assert.equal(row.morningOt.qualified, false);
    assert.equal(row.eveningOt.qualified, true);
    assert.equal(row.eveningOt.startHHmm, '21:00');
    assert.equal(row.eveningOt.endHHmm, '23:00');
    assert.equal(row.eveningOt.minutes, 120);
    assert.equal(row.autoOtPurpose, 'Need PM Support');
  });

  // 5. Combined OT
  it('5. Combined OT: both AM and PM qualify with Need AM & PM Support and no double counting', () => {
    const evalRes = evaluateOtFormRows(
      [
        {
          id: 103,
          workDate: '2026-04-08',
          timeIn: '2026-04-08T08:15:00',
          timeOut: '2026-04-08T23:30:00',
          isOvernight: false,
          isRestDay: false,
          workingMinutes: 855,
          validOvertimeMinutes: 285,
          restDayMinutes: 0,
          status: 'Overtime',
        },
      ],
      DEFAULT_WORK_SCHEDULE,
    );
    const row = evalRes.rows[0];
    assert.equal(row.morningOt.qualified, true);
    assert.equal(row.eveningOt.qualified, true);
    assert.equal(row.regularFormOtMinutes, 210); // 90m AM + 120m PM, non-overlapping
    assert.equal(row.autoOtPurpose, 'Need AM & PM Support');
    assert.equal(row.qualifiesForRdotForm, false);
  });

  // 6. Rest-day attendance
  it('6. Rest-day attendance: RDOT uses default 10:30–21:00 schedule unless overridden and caps at 8h', () => {
    // Saturday 2026-04-11
    const calc = calculateAttendanceMetrics(
      {
        workDate: '2026-04-11',
        timeIn: '2026-04-11T10:30:00',
        timeOut: '2026-04-11T21:00:00',
      },
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(calc.isRestDay, true);
    assert.equal(calc.status, 'Rest Day');
    assert.equal(calc.restDayMinutes, 570); // Actual rendered rest-day hours (10.5h - 1h lunch)
    assert.equal(calc.validOvertimeMinutes, 480); // Capped at 8h (480m)
    assert.equal(calc.invalidOvertimeMinutes, 90); // Excess above 8h cap
    assert.equal(calc.beforeScheduleOtMinutes, 0);
    assert.equal(calc.afterScheduleOtMinutes, 0);

    const evalRes = evaluateOtFormRows(
      [
        {
          id: 104,
          workDate: '2026-04-11',
          timeIn: calc.timeIn,
          timeOut: calc.timeOut,
          isOvernight: false,
          isRestDay: true,
          workingMinutes: calc.workingMinutes,
          validOvertimeMinutes: calc.validOvertimeMinutes,
          restDayMinutes: calc.restDayMinutes,
          status: calc.status,
        },
      ],
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(evalRes.rows[0].qualifiesForRdotForm, true);
    assert.equal(evalRes.rows[0].qualifiesForOtForm, false); // Separate from regular OT
    assert.equal(evalRes.rows[0].scheduledTimeInDisplay, '10:30 AM'); // Confirmed Business Rule #2
    assert.equal(evalRes.rows[0].scheduledTimeOutDisplay, '9:00 PM');
    assert.equal(evalRes.rows[0].restDayCreditedMinutes, 480);

    // Even if Saturday has a custom daily schedule, RDOT defaults to 10:30–21:00 unless per-record override is set
    const rdotResolved = resolveScheduledTimesForDate(
      '2026-04-11',
      { ...DEFAULT_WORK_SCHEDULE, dailySchedules: { '6': { timeIn: '08:00', timeOut: '18:30' } } },
      null,
      null,
      true,
    );
    assert.equal(rdotResolved.timeIn, '10:30');
    assert.equal(rdotResolved.timeOut, '21:00');
    assert.equal(rdotResolved.source, 'default');
  });

  // 7. Overnight shifts
  it('7. Overnight shifts: Nov 29 10:20 AM pairs with Nov 30 3:02 AM, while Nov 30 8:02 AM starts a new shift', () => {
    const rawText = [
      '2026-11-29 10:20:00',
      '2026-11-30 03:02:00',
      '2026-11-30 08:02:00',
      '2026-11-30 21:02:00',
      '2026-11-30 21:05:00',
    ].join('\n');

    const { parsed } = extractTimestampsFromRawText(rawText);
    const records = processRawTimestamps(parsed, DEFAULT_WORK_SCHEDULE);
    assert.equal(records.length, 2);

    const nov29 = records.find((r) => r.workDate === '2026-11-29')!;
    const nov30 = records.find((r) => r.workDate === '2026-11-30')!;
    assert.ok(nov29 && nov30);
    assert.equal(nov29.timeIn, '2026-11-29T10:20:00');
    assert.equal(nov29.timeOut, '2026-11-30T03:02:00');
    assert.equal(nov29.isOvernight, true);

    assert.equal(nov30.timeIn, '2026-11-30T08:02:00');
    assert.equal(nov30.timeOut, '2026-11-30T21:05:00');
    assert.equal(nov30.isOvernight, false);
  });

  // 8. Early-morning OT
  it('8. Early-morning OT: 8:00 AM time-in is never misassigned to previous closed shift', () => {
    const rawText = [
      '2026-04-06 10:28:00',
      '2026-04-06 21:03:00',
      '2026-04-07 07:45:00',
      '2026-04-07 21:05:00',
    ].join('\n');

    const { parsed } = extractTimestampsFromRawText(rawText);
    const records = processRawTimestamps(parsed, DEFAULT_WORK_SCHEDULE);
    assert.equal(records.length, 2);
    assert.equal(records[0].workDate, '2026-04-06');
    assert.equal(records[0].timeOut, '2026-04-06T21:03:00');
    assert.equal(records[1].workDate, '2026-04-07');
    assert.equal(records[1].timeIn, '2026-04-07T07:45:00');
    assert.equal(records[1].isOvernight, false);
    assert.ok(records[1].beforeScheduleOtMinutes >= 120);
  });

  // 9. Duplicate punches
  it('9. Duplicate punches: rapid repeat biometric taps are preserved and flagged by anomaly engine', () => {
    const rawText = [
      '2026-04-08 10:28:00',
      '2026-04-08 10:29:00',
      '2026-04-08 21:01:00',
    ].join('\n');
    const { parsed } = extractTimestampsFromRawText(rawText);
    const processed = processRawTimestamps(parsed, DEFAULT_WORK_SCHEDULE);
    assert.equal(processed.length, 1);
    assert.equal(processed[0].rawTimestamps.length, 3); // Original logs preserved

    const anomalies = detectAnomaliesForRecords(
      [
        {
          id: 501,
          userId: 1,
          workDate: processed[0].workDate,
          timeIn: processed[0].timeIn,
          timeOut: processed[0].timeOut,
          scheduledTimeIn: null,
          scheduledTimeOut: null,
          isOvernight: false,
          isRestDay: false,
          workingMinutes: processed[0].workingMinutes,
          regularMinutes: processed[0].regularMinutes,
          validOvertimeMinutes: processed[0].validOvertimeMinutes,
          invalidOvertimeMinutes: processed[0].invalidOvertimeMinutes,
          lateMinutes: processed[0].lateMinutes,
          undertimeMinutes: processed[0].undertimeMinutes,
          status: processed[0].status,
          source: 'cfs',
          notes: null,
          warnings: JSON.stringify(processed[0].warnings),
        },
      ],
      processed[0].rawTimestamps.map((rt, idx) => ({
        id: idx + 1,
        attendanceRecordId: 501,
        rawTimestamp: rt.raw,
        parsedIso: rt.iso,
        source: 'cfs',
      })),
      DEFAULT_WORK_SCHEDULE,
    );
    assert.ok(anomalies.some((a) => a.anomalyCode === 'duplicate_punches'));
  });

  // 10. Missing punches
  it('10. Missing punches: single punch marks shift Incomplete and creates high-severity anomaly', () => {
    const missingOut = calculateAttendanceMetrics(
      {
        workDate: '2026-04-09',
        timeIn: '2026-04-09T10:25:00',
        timeOut: null,
      },
      DEFAULT_WORK_SCHEDULE,
    );
    assert.equal(missingOut.status, 'Incomplete');
    assert.equal(missingOut.workingMinutes, 0);

    const anomalies = detectAnomaliesForRecords(
      [
        {
          id: 502,
          userId: 1,
          workDate: '2026-04-09',
          timeIn: '2026-04-09T10:25:00',
          timeOut: null,
          scheduledTimeIn: null,
          scheduledTimeOut: null,
          isOvernight: false,
          isRestDay: false,
          workingMinutes: 0,
          regularMinutes: 0,
          validOvertimeMinutes: 0,
          invalidOvertimeMinutes: 0,
          lateMinutes: 0,
          undertimeMinutes: 0,
          status: 'Incomplete',
          source: 'manual',
          notes: null,
          warnings: null,
        },
      ],
      [],
      DEFAULT_WORK_SCHEDULE,
    );
    assert.ok(anomalies.some((a) => a.anomalyCode === 'missing_time_out' && a.severity === 'high'));
  });

  // 11. Cutoff boundaries
  it('11. Cutoff boundaries: Jan 31 -> Feb 1, Dec 31 -> Jan 1, and configurable split days', () => {
    const jan31 = getCutoffForDate('2026-01-31', 15);
    assert.equal(jan31.half, 2);
    assert.equal(jan31.startDate, '2026-01-16');
    assert.equal(jan31.endDate, '2026-01-31');

    const nextAfterJan = shiftCutoff(jan31.year, jan31.month, jan31.half, 1, 15);
    assert.equal(nextAfterJan.startDate, '2026-02-01');
    assert.equal(nextAfterJan.endDate, '2026-02-15');

    const dec31 = getCutoffForDate('2026-12-31', 15);
    assert.equal(dec31.key, '2026-12-H2');
    const jan1NextYear = shiftCutoff(dec31.year, dec31.month, dec31.half, 1, 15);
    assert.equal(jan1NextYear.year, 2027);
    assert.equal(jan1NextYear.month, 1);
    assert.equal(jan1NextYear.startDate, '2027-01-01');

    // Custom split day (1st-10th and 11th-end)
    const customSplit = getCutoffForDate('2026-04-11', 10);
    assert.equal(customSplit.half, 2);
    assert.equal(customSplit.startDate, '2026-04-11');
    assert.equal(customSplit.endDate, '2026-04-30');
  });

  // 12. Leap years
  it('12. Leap years: Feb 29 2024 vs Feb 28 2025 cutoff end dates', () => {
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(daysInMonth(2025, 2), 28);

    const leapCutoff = getCutoffForDate('2024-02-29', 15);
    assert.equal(leapCutoff.half, 2);
    assert.equal(leapCutoff.startDate, '2024-02-16');
    assert.equal(leapCutoff.endDate, '2024-02-29');

    const nonLeapCutoff = getCutoffForDate('2025-02-20', 15);
    assert.equal(nonLeapCutoff.endDate, '2025-02-28');
  });

  // 13. Schedule overrides
  it('13. Schedule overrides: mixed 8:00–18:30 & 10:30–21:00 in same week + per-record override', () => {
    const flexibleSchedule: WorkScheduleConfig = {
      ...DEFAULT_WORK_SCHEDULE,
      dailySchedules: {
        '1': { timeIn: '08:00', timeOut: '18:30' }, // Monday 8:00 AM – 6:30 PM
        '2': { timeIn: '10:30', timeOut: '21:00' }, // Tuesday 10:30 AM – 9:00 PM
      },
    };

    const monSched = resolveScheduledTimesForDate('2026-04-06', flexibleSchedule);
    assert.equal(monSched.timeIn, '08:00');
    assert.equal(monSched.timeOut, '18:30');

    const tueSched = resolveScheduledTimesForDate('2026-04-07', flexibleSchedule);
    assert.equal(tueSched.timeIn, '10:30');
    assert.equal(tueSched.timeOut, '21:00');

    // Per-record override beats weekday default
    const monWithOverride = calculateAttendanceMetrics(
      {
        workDate: '2026-04-06',
        timeIn: '2026-04-06T09:00:00',
        timeOut: '2026-04-06T18:00:00',
        scheduledTimeIn: '09:00',
        scheduledTimeOut: '18:00',
      },
      flexibleSchedule,
    );
    assert.equal(monWithOverride.lateMinutes, 0);
    assert.equal(monWithOverride.status, 'Present');
  });

  // 14. Historical recalculation (respecting locked payroll cutoffs in PostgreSQL)
  it('14. Historical recalculation: locked cutoff records remain untouched while unlocked records update', async () => {
    const testUid = `test_recalc_${Date.now()}`;
    const [testUser] = await db
      .insert(users)
      .values({
        uid: testUid,
        email: `${testUid}@test.local`,
        username: testUid.slice(0, 40),
        displayName: 'Recalc Test User',
        role: 'user',
        isSuspended: false,
      })
      .returning();

    try {
      await db.insert(workSchedules).values({ userId: testUser.id });

      const [lockedCutoff] = await db
        .insert(cutoffPeriods)
        .values({
          userId: testUser.id,
          year: 2026,
          month: 3,
          half: 1,
          startDate: '2026-03-01',
          endDate: '2026-03-15',
          label: 'Mar 1–15, 2026',
          isLocked: true,
          lockedAt: new Date(),
          lockReason: 'Finalized payroll',
        })
        .returning();

      await db.insert(attendanceRecords).values([
        {
          userId: testUser.id,
          cutoffPeriodId: lockedCutoff.id,
          workDate: '2026-03-10',
          timeIn: '2026-03-10T09:00:00',
          timeOut: '2026-03-10T18:30:00',
          workingMinutes: 510,
          regularMinutes: 510,
          lateMinutes: 0,
          status: 'Present',
          source: 'manual',
        },
        {
          userId: testUser.id,
          cutoffPeriodId: null,
          workDate: '2026-04-06',
          timeIn: '2026-04-06T09:00:00',
          timeOut: '2026-04-06T18:30:00',
          workingMinutes: 510,
          regularMinutes: 510,
          lateMinutes: 0,
          status: 'Present',
          source: 'manual',
        },
      ]);

      // Change default schedule to 08:00–18:30 -> 09:00 becomes 60m late on unlocked record, locked stays 0m
      await db
        .update(workSchedules)
        .set({ regularTimeIn: '08:00', regularTimeOut: '18:30' })
        .where(eq(workSchedules.userId, testUser.id));

      const res = await recalculateAllUserRecords(testUser.id, {
        actor: { id: testUser.id, email: testUser.email, role: 'user' },
        reason: 'Schedule update test',
      });
      assert.equal(res.recalculated, 1);
      assert.equal(res.skippedLocked, 1);

      const rows = await db
        .select()
        .from(attendanceRecords)
        .where(eq(attendanceRecords.userId, testUser.id));
      const lockedRow = rows.find((r) => r.workDate === '2026-03-10')!;
      const unlockedRow = rows.find((r) => r.workDate === '2026-04-06')!;
      assert.equal(lockedRow.lateMinutes, 0);
      assert.equal(unlockedRow.lateMinutes, 60);

      const revRows = await db
        .select()
        .from(attendanceRevisions)
        .where(eq(attendanceRevisions.targetUserId, testUser.id));
      assert.equal(revRows.length, 1);
      assert.equal(revRows[0].action, 'recalculated');
    } finally {
      await db.delete(users).where(eq(users.id, testUser.id));
    }
  });

  // 15. Excel imports
  it('15. Excel imports: parses valid XLSX & CSV and rejects forged binary payloads', async () => {
    const sampleBuf = await buildSampleAttendanceWorkbook();
    const xlsxParsed = await parseSpreadsheetBuffer(sampleBuf, 'sample.xlsx');
    assert.ok(xlsxParsed.parsed.length >= 13);

    const csvBuf = Buffer.from(
      'Date,Time\n2026-04-06,10:25 AM\n2026-04-06,09:05 PM\n',
      'utf8',
    );
    const csvParsed = await parseSpreadsheetBuffer(csvBuf, 'logs.csv');
    assert.equal(csvParsed.parsed.length, 2);

    // Forged non-ZIP file with .xlsx extension must fail magic-byte validation
    await assert.rejects(
      () => parseSpreadsheetBuffer(Buffer.from('NOT_A_ZIP_FILE', 'utf8'), 'forged.xlsx'),
      /signature/i,
    );

    // Binary payload masquerading as CSV must fail
    await assert.rejects(
      () => parseSpreadsheetBuffer(Buffer.from([0x00, 0x01, 0x02, 0x03]), 'bad.csv'),
      /binary/i,
    );
  });

  // 16. Excel exports
  it('16. Excel exports: neutralizes formula injection and stacks 2 OT dates per sheet with spacer row', async () => {
    assert.equal(sanitizeExcelCell('=CMD|\' /C calc\'!A0'), "'=CMD|' /C calc'!A0");
    assert.equal(sanitizeExcelCell('+1+1'), "'+1+1");
    assert.equal(sanitizeExcelCell(42), 42);

    const cutoffBuf = await buildWorkbookFromRows('Summary', [
      ['Employee', 'Notes'],
      ['=HYPERLINK("http://evil")', 'Safe text'],
    ]);
    const wbCutoff = new ExcelJS.Workbook();
    await wbCutoff.xlsx.load(cutoffBuf as unknown as ArrayBuffer);
    const cellVal = wbCutoff.getWorksheet('Summary')!.getCell('A2').value;
    assert.equal(cellVal, '\'=HYPERLINK("http://evil")');

    // OT Form 2-dates-per-sheet vertical stacking with spacer row 37
    const evaluated = evaluateOtFormRows(
      [
        {
          id: 201,
          workDate: '2026-04-06',
          timeIn: '2026-04-06T08:15:00',
          timeOut: '2026-04-06T21:05:00',
          isOvernight: false,
          isRestDay: false,
          workingMinutes: 710,
          validOvertimeMinutes: 135,
          restDayMinutes: 0,
          status: 'Overtime',
        },
        {
          id: 202,
          workDate: '2026-04-07',
          timeIn: '2026-04-07T10:25:00',
          timeOut: '2026-04-07T23:15:00',
          isOvernight: false,
          isRestDay: false,
          workingMinutes: 710,
          validOvertimeMinutes: 135,
          restDayMinutes: 0,
          status: 'Overtime',
        },
      ],
      DEFAULT_WORK_SCHEDULE,
    );
    const otBuf = await buildOtFormWorkbook({
      kind: 'ot',
      rows: evaluated.rows,
      meta: {
        employeeName: 'Test Employee',
        position: 'Engineer',
        dateFiled: '2026-04-16',
        supervisorName: 'Gilbert Dioquino',
        otPurpose: 'Need AM Support',
        rdotPurpose: 'Due to understaff',
        actualJobDone: '=SUM(1,2)',
      },
      cutoffLabel: 'Apr 1–15, 2026',
      startDate: '2026-04-01',
      endDate: '2026-04-15',
    });
    const wbOt = new ExcelJS.Workbook();
    await wbOt.xlsx.load(otBuf as unknown as ArrayBuffer);
    // 2 qualifying dates paired on 1 worksheet + 1 Cutoff Summary sheet = 2 worksheets total
    assert.equal(wbOt.worksheets.length, 2);
    assert.equal(wbOt.worksheets[0].getRow(37).height, 14);
  });

  // 17. User permissions
  it('17. User permissions: missing token rejected with 401 and standard user blocked from admin with 403', async () => {
    const reqNoAuth = { headers: {} } as AuthRequest;
    const resNoAuth = createMockRes();
    let calledNext = false;
    await requireAuth(reqNoAuth, resNoAuth as never, () => {
      calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(resNoAuth.statusCode, 401);

    const reqStdUser = {
      dbUser: { id: 10, role: 'user', isSuspended: false },
    } as unknown as AuthRequest;
    const resStdUser = createMockRes();
    requireAdmin(reqStdUser, resStdUser as never, () => {
      calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(resStdUser.statusCode, 403);
  });

  // 18. Administrator permissions
  it('18. Administrator permissions: active admin passes requireAdmin with no-store headers and CutoffLockedError is HTTP 423', () => {
    const reqAdmin = {
      dbUser: { id: 1, role: 'admin', isSuspended: false },
    } as unknown as AuthRequest;
    const resAdmin = createMockRes();
    let nextCalled = false;
    requireAdmin(reqAdmin, resAdmin as never, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.match(resAdmin.headers['Cache-Control'] ?? '', /no-store/);

    const lockErr = new CutoffLockedError(99, 'Apr 1–15, 2026');
    assert.equal(lockErr.statusCode, 423);
    assert.match(lockErr.message, /locked/i);
  });

  // 19. Suspended accounts
  it('19. Suspended accounts: suspended admin is rejected with 403 even with admin role', () => {
    const reqSuspendedAdmin = {
      dbUser: { id: 2, role: 'admin', isSuspended: true },
    } as unknown as AuthRequest;
    const resSuspended = createMockRes();
    let nextCalled = false;
    requireAdmin(reqSuspendedAdmin, resSuspended as never, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(resSuspended.statusCode, 403);
  });

  // 20. Database transaction rollback
  it('20. Database transaction rollback: failed PostgreSQL transaction leaves zero partial rows', async () => {
    const rollbackUid = `test_tx_rollback_${Date.now()}`;

    await assert.rejects(async () => {
      await db.transaction(async (tx) => {
        await tx.insert(users).values({
          uid: rollbackUid,
          email: `${rollbackUid}@test.local`,
          username: rollbackUid.slice(0, 40),
          displayName: 'Should Rollback',
          role: 'user',
          isSuspended: false,
        });
        throw new Error('Simulated mid-batch failure');
      });
    }, /Simulated mid-batch failure/);

    const persisted = await db.select().from(users).where(eq(users.uid, rollbackUid));
    assert.equal(persisted.length, 0);
  });
});

after(async () => {
  await createPool().end();
});
