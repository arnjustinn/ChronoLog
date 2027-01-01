import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from './index.ts';
import {
  attendanceRecords,
  cfsCredentials,
  cutoffPeriods,
  importHistory,
  rawAttendanceLogs,
  users,
  userSettings,
  workSchedules,
} from './schema.ts';
import {
  calculateAttendanceMetrics,
  DEFAULT_WORK_SCHEDULE,
  getCutoffForDate,
  parseRestDaysString,
  type CalculatedAttendance,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const defaultUsername = email.includes('@') ? email.split('@')[0] : `user_${uid.slice(0, 6)}`;
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        username: defaultUsername,
        displayName: displayName || defaultUsername,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          updatedAt: new Date(),
        },
      })
      .returning();

    const user = result[0];

    // Ensure default work schedule and settings exist atomically
    await db
      .insert(workSchedules)
      .values({ userId: user.id })
      .onConflictDoNothing({ target: workSchedules.userId });

    await db
      .insert(userSettings)
      .values({ userId: user.id })
      .onConflictDoNothing({ target: userSettings.userId });

    return user;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Unable to load user profile. Please try again.', { cause: error });
  }
}

export async function getUserProfileBundle(userId: number) {
  try {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    const [schedule] = await db
      .select()
      .from(workSchedules)
      .where(eq(workSchedules.userId, userId));
    const [settings] = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    const [cfs] = await db
      .select({
        id: cfsCredentials.id,
        cfsUsernameHint: cfsCredentials.cfsUsernameHint,
        bioId: cfsCredentials.bioId,
        connectionStatus: cfsCredentials.connectionStatus,
        lastTestedAt: cfsCredentials.lastTestedAt,
        lastRetrievalAt: cfsCredentials.lastRetrievalAt,
        lastRetrievalStatus: cfsCredentials.lastRetrievalStatus,
        updatedAt: cfsCredentials.updatedAt,
      })
      .from(cfsCredentials)
      .where(eq(cfsCredentials.userId, userId));

    return {
      user,
      schedule: schedule ? toScheduleConfig(schedule) : DEFAULT_WORK_SCHEDULE,
      settings: settings ?? {
        theme: 'light',
        sidebarCollapsed: false,
        firstCutoffStart: 1,
        firstCutoffEnd: 15,
        secondCutoffStart: 16,
        autoAssignCutoff: true,
        timezone: 'Asia/Manila',
      },
      cfs: cfs
        ? { ...cfs, connected: true }
        : {
            connected: false,
            cfsUsernameHint: '',
            bioId: '',
            connectionStatus: 'disconnected',
            lastTestedAt: null,
            lastRetrievalAt: null,
            lastRetrievalStatus: null,
          },
    };
  } catch (error) {
    console.error('Failed to load user profile bundle:', error);
    throw new Error('Unable to load account configuration.', { cause: error });
  }
}

export function toScheduleConfig(row: typeof workSchedules.$inferSelect): WorkScheduleConfig {
  return {
    regularTimeIn: row.regularTimeIn,
    regularTimeOut: row.regularTimeOut,
    lunchStart: row.lunchStart,
    lunchEnd: row.lunchEnd,
    unpaidBreakMinutes: row.unpaidBreakMinutes,
    requiredWorkingMinutes: row.requiredWorkingMinutes,
    minOvertimeMinutes: row.minOvertimeMinutes,
    enableBeforeScheduleOt: row.enableBeforeScheduleOt,
    enableAfterScheduleOt: row.enableAfterScheduleOt,
    restDayMaxOtMinutes: row.restDayMaxOtMinutes,
    restDays: parseRestDaysString(row.restDays),
    overnightCutoffHour: row.overnightCutoffHour,
  };
}

export async function getUserScheduleConfig(userId: number): Promise<WorkScheduleConfig> {
  try {
    const [row] = await db.select().from(workSchedules).where(eq(workSchedules.userId, userId));
    return row ? toScheduleConfig(row) : DEFAULT_WORK_SCHEDULE;
  } catch (error) {
    console.error('Failed to load work schedule:', error);
    throw new Error('Unable to load work schedule.', { cause: error });
  }
}

export async function getUserFirstCutoffEnd(userId: number): Promise<number> {
  try {
    const [row] = await db
      .select({ firstCutoffEnd: userSettings.firstCutoffEnd })
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    return row?.firstCutoffEnd ?? 15;
  } catch (error) {
    console.error('Failed to read cutoff settings:', error);
    return 15;
  }
}

export async function ensureCutoffPeriod(
  userId: number,
  workDate: string,
  firstCutoffEnd: number,
  tx: Pick<typeof db, 'insert' | 'select'> = db,
) {
  const desc = getCutoffForDate(workDate, firstCutoffEnd);
  const [inserted] = await tx
    .insert(cutoffPeriods)
    .values({
      userId,
      year: desc.year,
      month: desc.month,
      half: desc.half,
      label: desc.label,
      startDate: desc.startDate,
      endDate: desc.endDate,
    })
    .onConflictDoUpdate({
      target: [cutoffPeriods.userId, cutoffPeriods.year, cutoffPeriods.month, cutoffPeriods.half],
      set: {
        label: desc.label,
        startDate: desc.startDate,
        endDate: desc.endDate,
        updatedAt: new Date(),
      },
    })
    .returning();
  return inserted;
}

export async function findExistingWorkDates(userId: number, workDates: string[]): Promise<Set<string>> {
  if (workDates.length === 0) return new Set();
  try {
    const rows = await db
      .select({ workDate: attendanceRecords.workDate })
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.userId, userId), inArray(attendanceRecords.workDate, workDates)));
    return new Set(rows.map((r) => r.workDate));
  } catch (error) {
    console.error('Duplicate work date lookup failed:', error);
    throw new Error('Unable to verify duplicate records.', { cause: error });
  }
}

/**
 * Saves confirmed attendance records atomically in a single PostgreSQL transaction,
 * automatically assigning each record to its payroll cutoff period and preserving raw logs.
 */
export async function saveProcessedAttendanceBatch(params: {
  userId: number;
  source: 'manual' | 'excel' | 'raw_paste' | 'cfs';
  overwriteDuplicates: boolean;
  importId?: number | null;
  items: Array<{
    workDate: string;
    timeIn: string | null;
    timeOut: string | null;
    scheduledTimeIn?: string | null;
    scheduledTimeOut?: string | null;
    isRestDayOverride?: boolean;
    notes?: string | null;
    rawTimestamps?: { raw: string; iso: string }[];
  }>;
}) {
  const { userId, source, overwriteDuplicates, importId, items } = params;
  const schedule = await getUserScheduleConfig(userId);
  const firstCutoffEnd = await getUserFirstCutoffEnd(userId);

  try {
    return await db.transaction(async (tx) => {
      let savedCount = 0;
      let skippedDuplicates = 0;
      const savedRecords: (typeof attendanceRecords.$inferSelect)[] = [];

      for (const item of items) {
        const calc: CalculatedAttendance = calculateAttendanceMetrics(
          {
            workDate: item.workDate,
            timeIn: item.timeIn,
            timeOut: item.timeOut,
            scheduledTimeIn: item.scheduledTimeIn,
            scheduledTimeOut: item.scheduledTimeOut,
            isRestDayOverride: item.isRestDayOverride,
            rawTimestamps: item.rawTimestamps,
          },
          schedule,
        );

        const [existing] = await tx
          .select()
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.userId, userId),
              eq(attendanceRecords.workDate, calc.workDate),
            ),
          );

        if (existing && !overwriteDuplicates) {
          skippedDuplicates++;
          continue;
        }

        const cutoff = await ensureCutoffPeriod(userId, calc.workDate, firstCutoffEnd, tx);

        const recordPayload = {
          userId,
          cutoffPeriodId: cutoff.id,
          workDate: calc.workDate,
          timeIn: calc.timeIn,
          timeOut: calc.timeOut,
          scheduledTimeIn: calc.scheduledTimeIn,
          scheduledTimeOut: calc.scheduledTimeOut,
          isOvernight: calc.isOvernight,
          isRestDay: calc.isRestDay,
          workingMinutes: calc.workingMinutes,
          regularMinutes: calc.regularMinutes,
          validOvertimeMinutes: calc.validOvertimeMinutes,
          beforeScheduleOtMinutes: calc.beforeScheduleOtMinutes,
          afterScheduleOtMinutes: calc.afterScheduleOtMinutes,
          restDayMinutes: calc.restDayMinutes,
          invalidOvertimeMinutes: calc.invalidOvertimeMinutes,
          undertimeMinutes: calc.undertimeMinutes,
          earlyOutMinutes: calc.earlyOutMinutes,
          lateMinutes: calc.lateMinutes,
          status: calc.status,
          source,
          notes: item.notes ?? null,
          warnings: calc.warnings.length > 0 ? JSON.stringify(calc.warnings) : null,
          updatedAt: new Date(),
        };

        let recordRow: typeof attendanceRecords.$inferSelect;
        if (existing) {
          const [updated] = await tx
            .update(attendanceRecords)
            .set(recordPayload)
            .where(and(eq(attendanceRecords.id, existing.id), eq(attendanceRecords.userId, userId)))
            .returning();
          recordRow = updated;
        } else {
          const [inserted] = await tx
            .insert(attendanceRecords)
            .values(recordPayload)
            .returning();
          recordRow = inserted;
        }

        savedRecords.push(recordRow);
        savedCount++;

        if (item.rawTimestamps && item.rawTimestamps.length > 0) {
          await tx.insert(rawAttendanceLogs).values(
            item.rawTimestamps.map((rt) => ({
              userId,
              attendanceRecordId: recordRow.id,
              importId: importId ?? null,
              rawTimestamp: rt.raw,
              parsedIso: rt.iso,
              source,
            })),
          );
        }
      }

      if (importId) {
        await tx
          .update(importHistory)
          .set({
            savedRecords: savedCount,
            duplicatesDetected: skippedDuplicates,
            status: 'saved',
          })
          .where(and(eq(importHistory.id, importId), eq(importHistory.userId, userId)));
      }

      return { savedCount, skippedDuplicates, records: savedRecords };
    });
  } catch (error) {
    console.error('Attendance batch transaction failed:', error);
    throw new Error('Failed to save attendance records. No partial data was written.', {
      cause: error,
    });
  }
}

export async function listAttendanceRecords(params: {
  userId: number;
  startDate?: string;
  endDate?: string;
  source?: string;
  status?: string;
  sortDir?: 'asc' | 'desc';
}) {
  try {
    const conditions = [eq(attendanceRecords.userId, params.userId)];
    if (params.startDate) conditions.push(gte(attendanceRecords.workDate, params.startDate));
    if (params.endDate) conditions.push(lte(attendanceRecords.workDate, params.endDate));
    if (params.source && params.source !== 'all') {
      conditions.push(eq(attendanceRecords.source, params.source));
    }
    if (params.status && params.status !== 'all') {
      conditions.push(eq(attendanceRecords.status, params.status));
    }

    const order =
      params.sortDir === 'asc' ? asc(attendanceRecords.workDate) : desc(attendanceRecords.workDate);

    return await db
      .select()
      .from(attendanceRecords)
      .where(and(...conditions))
      .orderBy(order);
  } catch (error) {
    console.error('Failed to query attendance records:', error);
    throw new Error('Unable to load attendance records.', { cause: error });
  }
}

export async function getAttendanceRecordWithRawLogs(userId: number, recordId: number) {
  try {
    const [record] = await db
      .select()
      .from(attendanceRecords)
      .where(and(eq(attendanceRecords.id, recordId), eq(attendanceRecords.userId, userId)));
    if (!record) return null;

    const logs = await db
      .select()
      .from(rawAttendanceLogs)
      .where(
        and(
          eq(rawAttendanceLogs.userId, userId),
          eq(rawAttendanceLogs.attendanceRecordId, recordId),
        ),
      )
      .orderBy(asc(rawAttendanceLogs.parsedIso));

    return { record, rawLogs: logs };
  } catch (error) {
    console.error('Failed to load attendance record details:', error);
    throw new Error('Unable to load attendance details.', { cause: error });
  }
}

export async function recalculateAllUserRecords(userId: number) {
  const schedule = await getUserScheduleConfig(userId);
  const firstCutoffEnd = await getUserFirstCutoffEnd(userId);
  try {
    const all = await db
      .select()
      .from(attendanceRecords)
      .where(eq(attendanceRecords.userId, userId));

    await db.transaction(async (tx) => {
      for (const rec of all) {
        const calc = calculateAttendanceMetrics(
          {
            workDate: rec.workDate,
            timeIn: rec.timeIn,
            timeOut: rec.timeOut,
            scheduledTimeIn: rec.scheduledTimeIn,
            scheduledTimeOut: rec.scheduledTimeOut,
          },
          schedule,
        );
        const cutoff = await ensureCutoffPeriod(userId, rec.workDate, firstCutoffEnd, tx);
        await tx
          .update(attendanceRecords)
          .set({
            cutoffPeriodId: cutoff.id,
            isOvernight: calc.isOvernight,
            isRestDay: calc.isRestDay,
            workingMinutes: calc.workingMinutes,
            regularMinutes: calc.regularMinutes,
            validOvertimeMinutes: calc.validOvertimeMinutes,
            beforeScheduleOtMinutes: calc.beforeScheduleOtMinutes,
            afterScheduleOtMinutes: calc.afterScheduleOtMinutes,
            restDayMinutes: calc.restDayMinutes,
            invalidOvertimeMinutes: calc.invalidOvertimeMinutes,
            undertimeMinutes: calc.undertimeMinutes,
            earlyOutMinutes: calc.earlyOutMinutes,
            lateMinutes: calc.lateMinutes,
            status: calc.status,
            warnings: calc.warnings.length > 0 ? JSON.stringify(calc.warnings) : null,
            updatedAt: new Date(),
          })
          .where(and(eq(attendanceRecords.id, rec.id), eq(attendanceRecords.userId, userId)));
      }
    });
    return all.length;
  } catch (error) {
    console.error('Failed to recalculate records:', error);
    throw new Error('Unable to recalculate attendance records.', { cause: error });
  }
}
