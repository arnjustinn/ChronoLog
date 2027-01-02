import { and, asc, count, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from './index.ts';
import {
  adminAuditLogs,
  attendanceRecords,
  attendanceRevisions,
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
  parseDailySchedules,
  parseRestDaysString,
  type CalculatedAttendance,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine.ts';

const INITIAL_ADMIN_EMAIL = 'arnjustinn@gmail.com';

export class CutoffLockedError extends Error {
  statusCode = 423;
  cutoffId: number;
  cutoffLabel: string;

  constructor(cutoffId: number, cutoffLabel: string) {
    super(
      `Payroll cutoff "${cutoffLabel}" is finalized and locked. An administrator must unlock it with a recorded reason before changes can be made.`,
    );
    this.name = 'CutoffLockedError';
    this.cutoffId = cutoffId;
    this.cutoffLabel = cutoffLabel;
  }
}

export interface RevisionActor {
  id: number | null;
  email: string;
  role: 'user' | 'admin' | 'system';
}

export function serializeAttendanceSnapshot(
  rec: typeof attendanceRecords.$inferSelect | null | undefined,
): Record<string, unknown> | null {
  if (!rec) return null;
  return {
    id: rec.id,
    cutoffPeriodId: rec.cutoffPeriodId,
    workDate: rec.workDate,
    timeIn: rec.timeIn,
    timeOut: rec.timeOut,
    scheduledTimeIn: rec.scheduledTimeIn,
    scheduledTimeOut: rec.scheduledTimeOut,
    isOvernight: rec.isOvernight,
    isRestDay: rec.isRestDay,
    workingMinutes: rec.workingMinutes,
    regularMinutes: rec.regularMinutes,
    validOvertimeMinutes: rec.validOvertimeMinutes,
    beforeScheduleOtMinutes: rec.beforeScheduleOtMinutes,
    afterScheduleOtMinutes: rec.afterScheduleOtMinutes,
    restDayMinutes: rec.restDayMinutes,
    invalidOvertimeMinutes: rec.invalidOvertimeMinutes,
    undertimeMinutes: rec.undertimeMinutes,
    earlyOutMinutes: rec.earlyOutMinutes,
    lateMinutes: rec.lateMinutes,
    status: rec.status,
    source: rec.source,
    notes: rec.notes,
  };
}

export async function recordAttendanceRevision(
  entry: {
    attendanceRecordId: number | null;
    targetUserId: number;
    workDate: string;
    action:
      | 'created'
      | 'updated'
      | 'deleted'
      | 'recalculated'
      | 'admin_updated'
      | 'admin_deleted'
      | 'restored';
    actor: RevisionActor;
    previousValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
    reason?: string | null;
  },
  tx: Pick<typeof db, 'insert'> = db,
) {
  await tx.insert(attendanceRevisions).values({
    attendanceRecordId: entry.attendanceRecordId,
    targetUserId: entry.targetUserId,
    workDate: entry.workDate,
    action: entry.action,
    actorUserId: entry.actor.id,
    actorEmail: entry.actor.email,
    actorRole: entry.actor.role,
    previousValues: entry.previousValues ? JSON.stringify(entry.previousValues) : null,
    newValues: entry.newValues ? JSON.stringify(entry.newValues) : null,
    reason: entry.reason?.trim() || null,
  });
}

export async function getLockedCutoffForDate(
  userId: number,
  workDate: string,
  existingCutoffPeriodId?: number | null,
  tx: Pick<typeof db, 'select'> = db,
) {
  if (existingCutoffPeriodId) {
    const [byId] = await tx
      .select()
      .from(cutoffPeriods)
      .where(
        and(
          eq(cutoffPeriods.id, existingCutoffPeriodId),
          eq(cutoffPeriods.userId, userId),
          eq(cutoffPeriods.isLocked, true),
        ),
      );
    if (byId) return byId;
  }

  const [byRange] = await tx
    .select()
    .from(cutoffPeriods)
    .where(
      and(
        eq(cutoffPeriods.userId, userId),
        eq(cutoffPeriods.isLocked, true),
        lte(cutoffPeriods.startDate, workDate),
        gte(cutoffPeriods.endDate, workDate),
      ),
    );
  return byRange ?? null;
}

export async function assertNotInLockedCutoff(
  userId: number,
  workDate: string,
  existingCutoffPeriodId?: number | null,
  tx: Pick<typeof db, 'select'> = db,
): Promise<void> {
  const locked = await getLockedCutoffForDate(userId, workDate, existingCutoffPeriodId, tx);
  if (locked) {
    throw new CutoffLockedError(locked.id, locked.label);
  }
}

export async function getUserLockedCutoffPeriods(userId: number) {
  return db
    .select()
    .from(cutoffPeriods)
    .where(and(eq(cutoffPeriods.userId, userId), eq(cutoffPeriods.isLocked, true)));
}

export async function getCutoffLockStatus(
  userId: number,
  year: number,
  month: number,
  half: 1 | 2,
) {
  const [row] = await db
    .select()
    .from(cutoffPeriods)
    .where(
      and(
        eq(cutoffPeriods.userId, userId),
        eq(cutoffPeriods.year, year),
        eq(cutoffPeriods.month, month),
        eq(cutoffPeriods.half, half),
      ),
    );
  if (!row) {
    return {
      cutoffPeriodId: null,
      isLocked: false,
      lockedAt: null,
      lockReason: null,
      unlockedAt: null,
      unlockReason: null,
    };
  }
  return {
    cutoffPeriodId: row.id,
    isLocked: row.isLocked,
    lockedAt: row.lockedAt,
    lockReason: row.lockReason,
    unlockedAt: row.unlockedAt,
    unlockReason: row.unlockReason,
  };
}

export function isBootstrapAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === INITIAL_ADMIN_EMAIL) return true;
  const envList = (process.env['ADMIN_EMAILS'] ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return envList.includes(normalized);
}

const initializedDefaultsUserIds = new Set<number>();
const LAST_LOGIN_THROTTLE_MS = 5 * 60 * 1000;

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const rawPrefix = (email.includes('@') ? email.split('@')[0] : `user_${uid.slice(0, 6)}`)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 36);
    const baseUsername = rawPrefix.length >= 2 ? rawPrefix : `user_${uid.slice(0, 6)}`;
    const bootstrapAdmin = isBootstrapAdminEmail(email);
    const now = new Date();

    // Check if an account already exists for this Firebase UID first (always fresh role/suspension check)
    const [existingByUid] = await db.select().from(users).where(eq(users.uid, uid));
    let user: typeof users.$inferSelect;
    let isNewlyCreated = false;

    if (existingByUid) {
      const lastLoginTime = existingByUid.lastLoginAt
        ? new Date(existingByUid.lastLoginAt).getTime()
        : 0;
      const needsUpdate =
        existingByUid.email !== email ||
        !lastLoginTime ||
        now.getTime() - lastLoginTime >= LAST_LOGIN_THROTTLE_MS;

      if (needsUpdate) {
        const [updated] = await db
          .update(users)
          .set({
            email,
            lastLoginAt: now,
            updatedAt: now,
          })
          .where(eq(users.id, existingByUid.id))
          .returning();
        user = updated;
      } else {
        user = existingByUid;
      }
    } else {
      isNewlyCreated = true;
      // Ensure generated default username does not collide with an existing user
      let candidateUsername = baseUsername;
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, candidateUsername));
      if (taken) {
        candidateUsername = `${baseUsername.slice(0, 36)}_${uid.slice(0, 6)}`;
      }

      const [inserted] = await db
        .insert(users)
        .values({
          uid,
          email,
          username: candidateUsername,
          displayName: displayName || baseUsername,
          role: bootstrapAdmin ? 'admin' : 'user',
          isSuspended: false,
          lastLoginAt: now,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email,
            lastLoginAt: now,
            updatedAt: now,
          },
        })
        .returning();
      user = inserted;
    }

    // Ensure default work schedule and settings exist atomically (once per process per user)
    if (isNewlyCreated || !initializedDefaultsUserIds.has(user.id)) {
      await Promise.all([
        db
          .insert(workSchedules)
          .values({ userId: user.id })
          .onConflictDoNothing({ target: workSchedules.userId }),
        db
          .insert(userSettings)
          .values({ userId: user.id })
          .onConflictDoNothing({ target: userSettings.userId }),
      ]);
      if (initializedDefaultsUserIds.size > 5000) {
        initializedDefaultsUserIds.clear();
      }
      initializedDefaultsUserIds.add(user.id);
    }

    return user;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Unable to load user profile. Please try again.', { cause: error });
  }
}

export async function countActiveAdmins(): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.isSuspended, false)));
  return Number(row?.total ?? 0);
}

export async function recordAdminAuditLog(entry: {
  actorUserId: number | null;
  actorEmail: string;
  action: string;
  targetType: 'user' | 'attendance' | 'schedule' | 'cutoff' | 'backup' | 'security' | 'system';
  targetId?: string | number | null;
  summary: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    await db.insert(adminAuditLogs).values({
      actorUserId: entry.actorUserId,
      actorEmail: entry.actorEmail,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId !== undefined && entry.targetId !== null ? String(entry.targetId) : null,
      summary: entry.summary,
      metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
      ipAddress: entry.ipAddress ?? null,
    });
  } catch (error) {
    console.error('Failed to record admin audit log:', error);
  }
}

export async function getUserProfileBundle(userId: number) {
  try {
    const [[user], [schedule], [settings], [cfs]] = await Promise.all([
      db.select().from(users).where(eq(users.id, userId)),
      db.select().from(workSchedules).where(eq(workSchedules.userId, userId)),
      db.select().from(userSettings).where(eq(userSettings.userId, userId)),
      db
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
        .where(eq(cfsCredentials.userId, userId)),
    ]);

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
    dailySchedules: parseDailySchedules(row.dailySchedules),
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
  actor?: RevisionActor;
  reason?: string | null;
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
  const { userId, source, overwriteDuplicates, importId, items, reason } = params;
  const schedule = await getUserScheduleConfig(userId);
  const firstCutoffEnd = await getUserFirstCutoffEnd(userId);

  let actor = params.actor;
  if (!actor) {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    actor = {
      id: u?.id ?? userId,
      email: u?.email ?? 'unknown@user.local',
      role: u?.role === 'admin' ? 'admin' : 'user',
    };
  }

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

        // Enforce finalized payroll cutoff lock before any write or overwrite
        await assertNotInLockedCutoff(userId, calc.workDate, existing?.cutoffPeriodId, tx);

        const cutoff = await ensureCutoffPeriod(userId, calc.workDate, firstCutoffEnd, tx);
        if (cutoff.isLocked) {
          throw new CutoffLockedError(cutoff.id, cutoff.label);
        }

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

        await recordAttendanceRevision(
          {
            attendanceRecordId: recordRow.id,
            targetUserId: userId,
            workDate: recordRow.workDate,
            action: existing ? 'updated' : 'created',
            actor,
            previousValues: serializeAttendanceSnapshot(existing),
            newValues: serializeAttendanceSnapshot(recordRow),
            reason:
              reason ||
              (existing
                ? `Overwritten via ${source} import`
                : `Created via ${source} entry`),
          },
          tx,
        );

        savedRecords.push(recordRow);
        savedCount++;

        if (item.rawTimestamps && item.rawTimestamps.length > 0) {
          // Deduplicate against already stored raw punches for this record while preserving distinct logs
          const existingLogs = existing
            ? await tx
                .select({ parsedIso: rawAttendanceLogs.parsedIso })
                .from(rawAttendanceLogs)
                .where(
                  and(
                    eq(rawAttendanceLogs.userId, userId),
                    eq(rawAttendanceLogs.attendanceRecordId, recordRow.id),
                  ),
                )
            : [];
          const existingIsoSet = new Set(existingLogs.map((l) => l.parsedIso));
          const toInsert = item.rawTimestamps.filter((rt) => !existingIsoSet.has(rt.iso));
          if (toInsert.length > 0) {
            await tx.insert(rawAttendanceLogs).values(
              toInsert.map((rt) => ({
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
    if (error instanceof CutoffLockedError) {
      throw error;
    }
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

    const [logs, revisions, lockedCutoff] = await Promise.all([
      db
        .select()
        .from(rawAttendanceLogs)
        .where(
          and(
            eq(rawAttendanceLogs.userId, userId),
            eq(rawAttendanceLogs.attendanceRecordId, recordId),
          ),
        )
        .orderBy(asc(rawAttendanceLogs.parsedIso)),
      db
        .select()
        .from(attendanceRevisions)
        .where(
          and(
            eq(attendanceRevisions.targetUserId, userId),
            eq(attendanceRevisions.workDate, record.workDate),
          ),
        )
        .orderBy(desc(attendanceRevisions.createdAt))
        .limit(30),
      getLockedCutoffForDate(userId, record.workDate, record.cutoffPeriodId),
    ]);

    return {
      record,
      rawLogs: logs,
      revisions,
      isCutoffLocked: Boolean(lockedCutoff),
      lockedCutoffLabel: lockedCutoff?.label ?? null,
    };
  } catch (error) {
    console.error('Failed to load attendance record details:', error);
    throw new Error('Unable to load attendance details.', { cause: error });
  }
}

export async function recalculateAllUserRecords(
  userId: number,
  options: { reassignCutoffs?: boolean; actor?: RevisionActor; reason?: string } = {},
): Promise<{ recalculated: number; skippedLocked: number }> {
  const { reassignCutoffs = false } = options;
  const schedule = await getUserScheduleConfig(userId);
  const firstCutoffEnd = await getUserFirstCutoffEnd(userId);
  let actor = options.actor;
  if (!actor) {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    actor = {
      id: u?.id ?? userId,
      email: u?.email ?? 'system@chronolog.local',
      role: u?.role === 'admin' ? 'admin' : 'user',
    };
  }

  try {
    const [all, lockedCutoffs] = await Promise.all([
      db.select().from(attendanceRecords).where(eq(attendanceRecords.userId, userId)),
      getUserLockedCutoffPeriods(userId),
    ]);

    const lockedIdSet = new Set(lockedCutoffs.map((c) => c.id));
    const isRecordLocked = (rec: typeof attendanceRecords.$inferSelect): boolean => {
      if (rec.cutoffPeriodId && lockedIdSet.has(rec.cutoffPeriodId)) return true;
      return lockedCutoffs.some((c) => rec.workDate >= c.startDate && rec.workDate <= c.endDate);
    };

    let recalculated = 0;
    let skippedLocked = 0;

    await db.transaction(async (tx) => {
      for (const rec of all) {
        // Never silently modify finalized / locked payroll cutoffs
        if (isRecordLocked(rec)) {
          skippedLocked++;
          continue;
        }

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

        let cutoffPeriodId = rec.cutoffPeriodId;
        if (reassignCutoffs || cutoffPeriodId === null) {
          const cutoff = await ensureCutoffPeriod(userId, rec.workDate, firstCutoffEnd, tx);
          if (cutoff.isLocked) {
            skippedLocked++;
            continue;
          }
          cutoffPeriodId = cutoff.id;
        }

        const changed =
          rec.cutoffPeriodId !== cutoffPeriodId ||
          rec.workingMinutes !== calc.workingMinutes ||
          rec.validOvertimeMinutes !== calc.validOvertimeMinutes ||
          rec.undertimeMinutes !== calc.undertimeMinutes ||
          rec.lateMinutes !== calc.lateMinutes ||
          rec.isRestDay !== calc.isRestDay ||
          rec.status !== calc.status;

        const [updated] = await tx
          .update(attendanceRecords)
          .set({
            cutoffPeriodId,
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
          .where(and(eq(attendanceRecords.id, rec.id), eq(attendanceRecords.userId, userId)))
          .returning();

        if (changed && updated) {
          await recordAttendanceRevision(
            {
              attendanceRecordId: updated.id,
              targetUserId: userId,
              workDate: updated.workDate,
              action: 'recalculated',
              actor,
              previousValues: serializeAttendanceSnapshot(rec),
              newValues: serializeAttendanceSnapshot(updated),
              reason:
                options.reason ||
                (reassignCutoffs
                  ? 'Cutoff settings updated & recalculated'
                  : 'Work schedule updated & recalculated'),
            },
            tx,
          );
        }

        recalculated++;
      }
    });

    return { recalculated, skippedLocked };
  } catch (error) {
    console.error('Failed to recalculate records:', error);
    throw new Error('Unable to recalculate attendance records.', { cause: error });
  }
}
