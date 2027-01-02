import express from 'express';
import { and, count, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminAuditLogs,
  attendanceRecords,
  attendanceRevisions,
  cfsCredentials,
  cutoffPeriods,
  databaseBackups,
  exportHistory,
  importHistory,
  rawAttendanceLogs,
  users,
  workSchedules,
} from '../db/schema.ts';
import {
  assertNotInLockedCutoff,
  countActiveAdmins,
  CutoffLockedError,
  ensureCutoffPeriod,
  getUserFirstCutoffEnd,
  getUserProfileBundle,
  getUserScheduleConfig,
  recalculateAllUserRecords,
  recordAdminAuditLog,
  recordAttendanceRevision,
  serializeAttendanceSnapshot,
  toScheduleConfig,
} from '../db/queries.ts';
import {
  createAdminRateLimiter,
  getClientIp,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../middleware/auth.ts';
import {
  calculateAttendanceMetrics,
  daysInMonth,
  DEFAULT_WORK_SCHEDULE,
  pad2,
  parseDailySchedules,
} from '../shared/attendanceEngine.ts';
import { getEncryptionKeyStatus, rotateSecretCiphertext } from './crypto.ts';
import { buildWorkbookFromRows } from './excelParser.ts';
import {
  createEncryptedDatabaseBackup,
  readEncryptedBackupFile,
  restoreFromEncryptedBackup,
  verifyEncryptedBackup,
} from './backupService.ts';
import {
  createUserNotification,
  listAdminAnomalies,
  listAdminExportHistory,
  recordExportHistory,
  sanitizeEmployeeProfileInput,
  updateAnomalyResolution,
  VALID_ANOMALY_CODES,
  VALID_ANOMALY_STATUSES,
} from './phase3Service.ts';
import type { AnomalyCode, AnomalyResolutionStatus } from '../shared/anomalyEngine.ts';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function createAdminRouter() {
  const router = express.Router();

  // Every route under /api/admin requires verified Firebase Auth + active Admin role
  router.use(requireAuth, requireAdmin);

  const readLimiter = createAdminRateLimiter({ windowMs: 60_000, maxRequests: 120 });
  const writeLimiter = createAdminRateLimiter({ windowMs: 60_000, maxRequests: 35 });

  // 1. System-wide Overview Dashboard
  router.get('/overview', readLimiter, async (_req: AuthRequest, res) => {
    try {
      const [
        userTotals,
        recordTotals,
        rawLogTotals,
        importTotals,
        cfsTotals,
        cutoffTotals,
        revisionTotals,
        backupTotals,
        exportTotals,
        recentAudit,
        recentAttendance,
      ] = await Promise.all([
        db
          .select({
            totalUsers: count(),
            adminCount: sql<number>`COALESCE(SUM(CASE WHEN ${users.role} = 'admin' THEN 1 ELSE 0 END), 0)`,
            suspendedCount: sql<number>`COALESCE(SUM(CASE WHEN ${users.isSuspended} = true THEN 1 ELSE 0 END), 0)`,
          })
          .from(users),
        db
          .select({
            totalRecords: count(),
            incompleteCount: sql<number>`COALESCE(SUM(CASE WHEN ${attendanceRecords.status} = 'Incomplete' THEN 1 ELSE 0 END), 0)`,
            lateCount: sql<number>`COALESCE(SUM(CASE WHEN ${attendanceRecords.lateMinutes} > 0 THEN 1 ELSE 0 END), 0)`,
            totalWorkingMinutes: sql<number>`COALESCE(SUM(${attendanceRecords.workingMinutes}), 0)`,
            totalOvertimeMinutes: sql<number>`COALESCE(SUM(${attendanceRecords.validOvertimeMinutes}), 0)`,
            restDayShifts: sql<number>`COALESCE(SUM(CASE WHEN ${attendanceRecords.isRestDay} = true AND ${attendanceRecords.workingMinutes} > 0 THEN 1 ELSE 0 END), 0)`,
          })
          .from(attendanceRecords),
        db.select({ totalRawLogs: count() }).from(rawAttendanceLogs),
        db
          .select({
            totalImports: count(),
            failedImports: sql<number>`COALESCE(SUM(CASE WHEN ${importHistory.status} = 'failed' THEN 1 ELSE 0 END), 0)`,
          })
          .from(importHistory),
        db.select({ connectedCfs: count() }).from(cfsCredentials),
        db
          .select({
            totalCutoffs: count(),
            lockedCutoffs: sql<number>`COALESCE(SUM(CASE WHEN ${cutoffPeriods.isLocked} = true THEN 1 ELSE 0 END), 0)`,
          })
          .from(cutoffPeriods),
        db.select({ totalRevisions: count() }).from(attendanceRevisions),
        db
          .select({
            totalBackups: count(),
            lastBackupAt: sql<string | null>`MAX(${databaseBackups.createdAt})`,
          })
          .from(databaseBackups),
        db.select({ totalExports: count() }).from(exportHistory),
        db
          .select()
          .from(adminAuditLogs)
          .orderBy(desc(adminAuditLogs.createdAt))
          .limit(10),
        db
          .select({
            id: attendanceRecords.id,
            userId: attendanceRecords.userId,
            userEmail: users.email,
            userName: users.displayName,
            username: users.username,
            workDate: attendanceRecords.workDate,
            timeIn: attendanceRecords.timeIn,
            timeOut: attendanceRecords.timeOut,
            workingMinutes: attendanceRecords.workingMinutes,
            validOvertimeMinutes: attendanceRecords.validOvertimeMinutes,
            lateMinutes: attendanceRecords.lateMinutes,
            status: attendanceRecords.status,
            source: attendanceRecords.source,
            isRestDay: attendanceRecords.isRestDay,
            updatedAt: attendanceRecords.updatedAt,
          })
          .from(attendanceRecords)
          .innerJoin(users, eq(attendanceRecords.userId, users.id))
          .orderBy(desc(attendanceRecords.workDate), desc(attendanceRecords.updatedAt))
          .limit(12),
      ]);

      const u = userTotals[0];
      const r = recordTotals[0];
      const imp = importTotals[0];
      const cp = cutoffTotals[0];
      const bk = backupTotals[0];

      res.json({
        metrics: {
          totalUsers: Number(u?.totalUsers ?? 0),
          adminCount: Number(u?.adminCount ?? 0),
          suspendedCount: Number(u?.suspendedCount ?? 0),
          totalRecords: Number(r?.totalRecords ?? 0),
          incompleteCount: Number(r?.incompleteCount ?? 0),
          lateCount: Number(r?.lateCount ?? 0),
          totalWorkingMinutes: Number(r?.totalWorkingMinutes ?? 0),
          totalOvertimeMinutes: Number(r?.totalOvertimeMinutes ?? 0),
          restDayShifts: Number(r?.restDayShifts ?? 0),
          totalRawLogs: Number(rawLogTotals[0]?.totalRawLogs ?? 0),
          totalImports: Number(imp?.totalImports ?? 0),
          failedImports: Number(imp?.failedImports ?? 0),
          connectedCfs: Number(cfsTotals[0]?.connectedCfs ?? 0),
          totalCutoffs: Number(cp?.totalCutoffs ?? 0),
          lockedCutoffs: Number(cp?.lockedCutoffs ?? 0),
          totalRevisions: Number(revisionTotals[0]?.totalRevisions ?? 0),
          totalBackups: Number(bk?.totalBackups ?? 0),
          lastBackupAt: bk?.lastBackupAt ?? null,
          totalExports: Number(exportTotals[0]?.totalExports ?? 0),
        },
        recentAudit,
        recentAttendance,
      });
    } catch (error) {
      console.error('GET /api/admin/overview failed:', error);
      res.status(500).json({ error: 'Unable to load admin overview.' });
    }
  });

  // 2. Users Directory with per-user attendance, schedule, and masked CFS summary
  router.get('/users', readLimiter, async (req: AuthRequest, res) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const roleFilter = typeof req.query.role === 'string' ? req.query.role : 'all';
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';

      const [allUsers, allSchedules, allCfs, recordStats, rawStats, importStats] = await Promise.all([
        db.select().from(users).orderBy(desc(users.createdAt)),
        db.select().from(workSchedules),
        db
          .select({
            userId: cfsCredentials.userId,
            cfsUsernameHint: cfsCredentials.cfsUsernameHint,
            bioId: cfsCredentials.bioId,
            connectionStatus: cfsCredentials.connectionStatus,
            lastRetrievalAt: cfsCredentials.lastRetrievalAt,
          })
          .from(cfsCredentials),
        db
          .select({
            userId: attendanceRecords.userId,
            recordCount: count(),
            lastWorkDate: sql<string | null>`MAX(${attendanceRecords.workDate})`,
            totalOvertimeMinutes: sql<number>`COALESCE(SUM(${attendanceRecords.validOvertimeMinutes}), 0)`,
            incompleteCount: sql<number>`COALESCE(SUM(CASE WHEN ${attendanceRecords.status} = 'Incomplete' THEN 1 ELSE 0 END), 0)`,
          })
          .from(attendanceRecords)
          .groupBy(attendanceRecords.userId),
        db
          .select({
            userId: rawAttendanceLogs.userId,
            rawLogCount: count(),
          })
          .from(rawAttendanceLogs)
          .groupBy(rawAttendanceLogs.userId),
        db
          .select({
            userId: importHistory.userId,
            importCount: count(),
          })
          .from(importHistory)
          .groupBy(importHistory.userId),
      ]);

      const schedMap = new Map(allSchedules.map((s) => [s.userId, toScheduleConfig(s)]));
      const cfsMap = new Map(allCfs.map((c) => [c.userId, c]));
      const recMap = new Map(recordStats.map((r) => [r.userId, r]));
      const rawMap = new Map(rawStats.map((r) => [r.userId, Number(r.rawLogCount)]));
      const impMap = new Map(importStats.map((r) => [r.userId, Number(r.importCount)]));

      const enriched = allUsers
        .map((u) => {
          const sched = schedMap.get(u.id) ?? DEFAULT_WORK_SCHEDULE;
          const cfs = cfsMap.get(u.id);
          const rec = recMap.get(u.id);
          const customDayCount = Object.keys(sched.dailySchedules ?? {}).length;

          return {
            id: u.id,
            uid: u.uid,
            email: u.email,
            username: u.username,
            displayName: u.displayName,
            employeeCode: u.employeeCode,
            department: u.department,
            position: u.position,
            supervisorName: u.supervisorName,
            employmentStatus: u.employmentStatus,
            hireDate: u.hireDate,
            role: u.role === 'admin' ? 'admin' : 'user',
            isSuspended: u.isSuspended,
            lastLoginAt: u.lastLoginAt,
            createdAt: u.createdAt,
            stats: {
              recordCount: Number(rec?.recordCount ?? 0),
              rawLogCount: rawMap.get(u.id) ?? 0,
              importCount: impMap.get(u.id) ?? 0,
              lastWorkDate: rec?.lastWorkDate ?? null,
              totalOvertimeMinutes: Number(rec?.totalOvertimeMinutes ?? 0),
              incompleteCount: Number(rec?.incompleteCount ?? 0),
            },
            schedule: {
              regularTimeIn: sched.regularTimeIn,
              regularTimeOut: sched.regularTimeOut,
              restDays: sched.restDays,
              customDayCount,
            },
            cfs: cfs
              ? {
                  connected: true,
                  cfsUsernameHint: cfs.cfsUsernameHint,
                  bioId: cfs.bioId,
                  connectionStatus: cfs.connectionStatus,
                  lastRetrievalAt: cfs.lastRetrievalAt,
                }
              : {
                  connected: false,
                  cfsUsernameHint: '',
                  bioId: '',
                  connectionStatus: 'disconnected',
                  lastRetrievalAt: null,
                },
          };
        })
        .filter((u) => {
          if (roleFilter === 'admin' && u.role !== 'admin') return false;
          if (roleFilter === 'user' && u.role !== 'user') return false;
          if (statusFilter === 'active' && u.isSuspended) return false;
          if (statusFilter === 'suspended' && !u.isSuspended) return false;
          if (search) {
            const hay = `${u.email} ${u.username} ${u.displayName ?? ''} ${u.employeeCode ?? ''} ${u.department ?? ''} ${u.position ?? ''} ${u.supervisorName ?? ''} ${u.cfs.bioId}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          return true;
        });

      res.json({ users: enriched });
    } catch (error) {
      console.error('GET /api/admin/users failed:', error);
      res.status(500).json({ error: 'Unable to load users directory.' });
    }
  });

  // 3. Detailed User Inspector (profile, full flexible schedule, recent records, recent imports)
  router.get('/users/:id', readLimiter, async (req: AuthRequest, res) => {
    try {
      const targetId = parsePositiveInt(req.params.id);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const bundle = await getUserProfileBundle(targetId);
      if (!bundle.user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const [records, imports] = await Promise.all([
        db
          .select()
          .from(attendanceRecords)
          .where(eq(attendanceRecords.userId, targetId))
          .orderBy(desc(attendanceRecords.workDate))
          .limit(30),
        db
          .select({
            id: importHistory.id,
            source: importHistory.source,
            bioId: importHistory.bioId,
            dateRangeStart: importHistory.dateRangeStart,
            dateRangeEnd: importHistory.dateRangeEnd,
            fileName: importHistory.fileName,
            extractedTimestamps: importHistory.extractedTimestamps,
            processedRecords: importHistory.processedRecords,
            savedRecords: importHistory.savedRecords,
            duplicatesDetected: importHistory.duplicatesDetected,
            status: importHistory.status,
            errorMessage: importHistory.errorMessage,
            createdAt: importHistory.createdAt,
          })
          .from(importHistory)
          .where(eq(importHistory.userId, targetId))
          .orderBy(desc(importHistory.createdAt))
          .limit(15),
      ]);

      res.json({
        user: bundle.user,
        schedule: bundle.schedule,
        settings: bundle.settings,
        cfs: bundle.cfs,
        recentRecords: records,
        recentImports: imports,
      });
    } catch (error) {
      console.error('GET /api/admin/users/:id failed:', error);
      res.status(500).json({ error: 'Unable to load user details.' });
    }
  });

  // 4. Update User Role (Promote / Demote Admin) with self-lockout & last-admin guards
  router.patch('/users/:id/role', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const targetId = parsePositiveInt(req.params.id);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const nextRole = req.body?.role;
      if (nextRole !== 'admin' && nextRole !== 'user') {
        res.status(400).json({ error: 'Role must be either "admin" or "user".' });
        return;
      }

      if (targetId === actor.id && nextRole !== 'admin') {
        res.status(400).json({ error: 'You cannot remove your own administrator access.' });
        return;
      }

      const [target] = await db.select().from(users).where(eq(users.id, targetId));
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (target.role === 'admin' && nextRole === 'user') {
        const activeAdmins = await countActiveAdmins();
        if (activeAdmins <= 1 && !target.isSuspended) {
          res.status(400).json({ error: 'Cannot demote the last active administrator.' });
          return;
        }
      }

      const [updated] = await db
        .update(users)
        .set({ role: nextRole, updatedAt: new Date() })
        .where(eq(users.id, targetId))
        .returning();

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'user.role_updated',
        targetType: 'user',
        targetId: updated.id,
        summary: `Changed ${updated.email} role from ${target.role} to ${nextRole}.`,
        metadata: { previousRole: target.role, nextRole, targetEmail: updated.email },
        ipAddress: getClientIp(req),
      });

      await createUserNotification({
        userId: updated.id,
        category: 'account_change',
        severity: 'info',
        title: 'Account Role Updated',
        message: `Your ChronoLog role was changed to ${nextRole === 'admin' ? 'Administrator' : 'Standard User'} by ${actor.email}.`,
        actionTarget: 'account',
      });

      res.json({ user: updated });
    } catch (error) {
      console.error('PATCH /api/admin/users/:id/role failed:', error);
      res.status(500).json({ error: 'Unable to update user role.' });
    }
  });

  // 4b. Update Employee Profile Metadata (Employee ID, Department, Position, Supervisor, Employment Status)
  router.put('/users/:id/profile', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const targetId = parsePositiveInt(req.params.id);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const [target] = await db.select().from(users).where(eq(users.id, targetId));
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const profileMeta = sanitizeEmployeeProfileInput(req.body ?? {});
      const displayName =
        typeof req.body?.displayName === 'string' && req.body.displayName.trim()
          ? req.body.displayName.trim().slice(0, 100)
          : target.displayName;

      const [updated] = await db
        .update(users)
        .set({
          displayName,
          ...(profileMeta.employeeCode !== undefined ? { employeeCode: profileMeta.employeeCode } : {}),
          ...(profileMeta.department !== undefined ? { department: profileMeta.department } : {}),
          ...(profileMeta.position !== undefined ? { position: profileMeta.position } : {}),
          ...(profileMeta.supervisorName !== undefined ? { supervisorName: profileMeta.supervisorName } : {}),
          ...(profileMeta.employmentStatus !== undefined ? { employmentStatus: profileMeta.employmentStatus } : {}),
          ...(profileMeta.hireDate !== undefined ? { hireDate: profileMeta.hireDate } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetId))
        .returning();

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'user.profile_updated',
        targetType: 'user',
        targetId: updated.id,
        summary: `Updated employee profile for ${updated.email} (${updated.employeeCode || 'no ID'}, ${updated.department || 'no dept'}, ${updated.employmentStatus}).`,
        metadata: {
          targetEmail: updated.email,
          employeeCode: updated.employeeCode,
          department: updated.department,
          position: updated.position,
          supervisorName: updated.supervisorName,
          employmentStatus: updated.employmentStatus,
          hireDate: updated.hireDate,
        },
        ipAddress: getClientIp(req),
      });

      await createUserNotification({
        userId: updated.id,
        category: 'account_change',
        severity: 'info',
        title: 'Employee Profile Updated',
        message: `An administrator (${actor.email}) updated your employee profile details (Department: ${updated.department || '—'}, Status: ${updated.employmentStatus}).`,
        actionTarget: 'account',
      });

      res.json({ user: updated });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Employee ID') ||
          error.message.includes('Hire date') ||
          error.message.includes('employment status'))
      ) {
        res.status(400).json({ error: error.message });
        return;
      }
      console.error('PUT /api/admin/users/:id/profile failed:', error);
      res.status(500).json({ error: 'Unable to update employee profile.' });
    }
  });

  // 5. Suspend or Reactivate User Account with self-lockout & last-admin guards
  router.patch('/users/:id/status', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const targetId = parsePositiveInt(req.params.id);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const isSuspended = req.body?.isSuspended;
      if (typeof isSuspended !== 'boolean') {
        res.status(400).json({ error: 'isSuspended boolean is required.' });
        return;
      }

      if (targetId === actor.id && isSuspended) {
        res.status(400).json({ error: 'You cannot suspend your own account.' });
        return;
      }

      const [target] = await db.select().from(users).where(eq(users.id, targetId));
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (target.role === 'admin' && isSuspended && !target.isSuspended) {
        const activeAdmins = await countActiveAdmins();
        if (activeAdmins <= 1) {
          res.status(400).json({ error: 'Cannot suspend the last active administrator.' });
          return;
        }
      }

      const [updated] = await db
        .update(users)
        .set({ isSuspended, updatedAt: new Date() })
        .where(eq(users.id, targetId))
        .returning();

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: isSuspended ? 'user.suspended' : 'user.reactivated',
        targetType: 'user',
        targetId: updated.id,
        summary: isSuspended
          ? `Suspended account ${updated.email}.`
          : `Reactivated account ${updated.email}.`,
        metadata: { targetEmail: updated.email, isSuspended },
        ipAddress: getClientIp(req),
      });

      res.json({ user: updated });
    } catch (error) {
      console.error('PATCH /api/admin/users/:id/status failed:', error);
      res.status(500).json({ error: 'Unable to update account status.' });
    }
  });

  // 6. Admin update of a user's flexible work schedule
  router.put('/users/:id/schedule', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const targetId = parsePositiveInt(req.params.id);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const [target] = await db.select().from(users).where(eq(users.id, targetId));
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const body = req.body ?? {};
      const regularTimeIn = typeof body.regularTimeIn === 'string' ? body.regularTimeIn : '10:30';
      const regularTimeOut = typeof body.regularTimeOut === 'string' ? body.regularTimeOut : '21:00';
      const lunchStart = typeof body.lunchStart === 'string' ? body.lunchStart : '12:00';
      const lunchEnd = typeof body.lunchEnd === 'string' ? body.lunchEnd : '13:00';

      if (
        !TIME_RE.test(regularTimeIn) ||
        !TIME_RE.test(regularTimeOut) ||
        !TIME_RE.test(lunchStart) ||
        !TIME_RE.test(lunchEnd)
      ) {
        res.status(400).json({ error: 'Schedule times must use HH:mm format.' });
        return;
      }

      const restDaysArr = Array.isArray(body.restDays)
        ? Array.from(
            new Set(
              body.restDays
                .map((n: unknown) => Number(n))
                .filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6),
            ),
          )
        : [0, 6];

      const cleanDaily = parseDailySchedules(body.dailySchedules);
      const dailySchedulesJson =
        Object.keys(cleanDaily).length > 0 ? JSON.stringify(cleanDaily) : null;

      const [updated] = await db
        .update(workSchedules)
        .set({
          regularTimeIn,
          regularTimeOut,
          lunchStart,
          lunchEnd,
          unpaidBreakMinutes: Math.max(0, Math.min(240, Number(body.unpaidBreakMinutes) || 60)),
          requiredWorkingMinutes: Math.max(
            60,
            Math.min(960, Number(body.requiredWorkingMinutes) || 480),
          ),
          minOvertimeMinutes: Math.max(15, Math.min(480, Number(body.minOvertimeMinutes) || 120)),
          enableBeforeScheduleOt: Boolean(body.enableBeforeScheduleOt ?? true),
          enableAfterScheduleOt: Boolean(body.enableAfterScheduleOt ?? true),
          restDayMaxOtMinutes: Math.max(60, Math.min(960, Number(body.restDayMaxOtMinutes) || 480)),
          restDays: restDaysArr.join(','),
          dailySchedules: dailySchedulesJson,
          overnightCutoffHour: Math.max(1, Math.min(10, Number(body.overnightCutoffHour) || 6)),
          updatedAt: new Date(),
        })
        .where(eq(workSchedules.userId, targetId))
        .returning();

      let recalculated = 0;
      let skippedLocked = 0;
      if (body.recalculateExisting === true) {
        const resCalc = await recalculateAllUserRecords(targetId, {
          reassignCutoffs: false,
          actor: { id: actor.id, email: actor.email, role: 'admin' },
          reason: `Work schedule updated by admin (${actor.email})`,
        });
        recalculated = resCalc.recalculated;
        skippedLocked = resCalc.skippedLocked;
      }

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'user.schedule_updated',
        targetType: 'schedule',
        targetId: target.id,
        summary: `Updated work schedule for ${target.email} (default ${regularTimeIn}–${regularTimeOut}, ${Object.keys(cleanDaily).length} custom weekday overrides${recalculated ? `, recalculated ${recalculated} records` : ''}${skippedLocked ? `, preserved ${skippedLocked} locked records` : ''}).`,
        metadata: {
          targetEmail: target.email,
          regularTimeIn,
          regularTimeOut,
          restDays: restDaysArr,
          customWeekdayCount: Object.keys(cleanDaily).length,
          recalculated,
          skippedLocked,
        },
        ipAddress: getClientIp(req),
      });

      await createUserNotification({
        userId: targetId,
        category: 'account_change',
        severity: 'info',
        title: 'Work Schedule Updated by Admin',
        message: `Your default work schedule was updated to ${updated.regularTimeIn}–${updated.regularTimeOut} by ${actor.email}.`,
        actionTarget: 'settings',
      });

      res.json({ schedule: toScheduleConfig(updated), recalculated, skippedLocked });
    } catch (error) {
      console.error('PUT /api/admin/users/:id/schedule failed:', error);
      res.status(500).json({ error: 'Unable to update user schedule.' });
    }
  });

  // 7. Cross-User Attendance Ledger
  router.get('/attendance', readLimiter, async (req: AuthRequest, res) => {
    try {
      const userIdParam = req.query.userId ? parsePositiveInt(req.query.userId) : null;
      const startDate =
        typeof req.query.startDate === 'string' && DATE_RE.test(req.query.startDate)
          ? req.query.startDate
          : undefined;
      const endDate =
        typeof req.query.endDate === 'string' && DATE_RE.test(req.query.endDate)
          ? req.query.endDate
          : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const source = typeof req.query.source === 'string' ? req.query.source : 'all';
      const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const limit = Math.min(300, Math.max(10, Number(req.query.limit) || 120));

      const conditions = [];
      if (userIdParam) conditions.push(eq(attendanceRecords.userId, userIdParam));
      if (startDate) conditions.push(gte(attendanceRecords.workDate, startDate));
      if (endDate) conditions.push(lte(attendanceRecords.workDate, endDate));
      if (status && status !== 'all') conditions.push(eq(attendanceRecords.status, status));
      if (source && source !== 'all') conditions.push(eq(attendanceRecords.source, source));

      const rows = await db
        .select({
          id: attendanceRecords.id,
          userId: attendanceRecords.userId,
          userEmail: users.email,
          userName: users.displayName,
          username: users.username,
          workDate: attendanceRecords.workDate,
          timeIn: attendanceRecords.timeIn,
          timeOut: attendanceRecords.timeOut,
          scheduledTimeIn: attendanceRecords.scheduledTimeIn,
          scheduledTimeOut: attendanceRecords.scheduledTimeOut,
          isOvernight: attendanceRecords.isOvernight,
          isRestDay: attendanceRecords.isRestDay,
          workingMinutes: attendanceRecords.workingMinutes,
          regularMinutes: attendanceRecords.regularMinutes,
          validOvertimeMinutes: attendanceRecords.validOvertimeMinutes,
          undertimeMinutes: attendanceRecords.undertimeMinutes,
          lateMinutes: attendanceRecords.lateMinutes,
          status: attendanceRecords.status,
          source: attendanceRecords.source,
          notes: attendanceRecords.notes,
          updatedAt: attendanceRecords.updatedAt,
        })
        .from(attendanceRecords)
        .innerJoin(users, eq(attendanceRecords.userId, users.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(attendanceRecords.workDate), desc(attendanceRecords.id))
        .limit(limit);

      const filtered = search
        ? rows.filter((r) =>
            `${r.userEmail} ${r.userName ?? ''} ${r.username} ${r.workDate} ${r.status} ${r.notes ?? ''}`
              .toLowerCase()
              .includes(search),
          )
        : rows;

      res.json({ records: filtered });
    } catch (error) {
      console.error('GET /api/admin/attendance failed:', error);
      res.status(500).json({ error: 'Unable to load organization attendance records.' });
    }
  });

  // 8. Admin Edit Attendance Record (enforces cutoff lock — admin must unlock first! Requires reason)
  router.put('/attendance/:id', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const recordId = parsePositiveInt(req.params.id);
      if (!recordId) {
        res.status(400).json({ error: 'Invalid attendance record ID.' });
        return;
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (reason.length < 5) {
        res.status(400).json({ error: 'A clear reason (at least 5 characters) is required for admin attendance edits.' });
        return;
      }

      const [existingRow] = await db
        .select({
          record: attendanceRecords,
          userEmail: users.email,
        })
        .from(attendanceRecords)
        .innerJoin(users, eq(attendanceRecords.userId, users.id))
        .where(eq(attendanceRecords.id, recordId));

      if (!existingRow) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }

      const existing = existingRow.record;
      const workDate =
        typeof req.body?.workDate === 'string' && DATE_RE.test(req.body.workDate)
          ? req.body.workDate
          : existing.workDate;
      const timeIn =
        req.body?.timeIn === null || req.body?.timeIn === ''
          ? null
          : typeof req.body?.timeIn === 'string'
            ? req.body.timeIn
            : existing.timeIn;
      const timeOut =
        req.body?.timeOut === null || req.body?.timeOut === ''
          ? null
          : typeof req.body?.timeOut === 'string'
            ? req.body.timeOut
            : existing.timeOut;
      const scheduledTimeIn =
        req.body?.scheduledTimeIn === null || req.body?.scheduledTimeIn === ''
          ? null
          : typeof req.body?.scheduledTimeIn === 'string'
            ? req.body.scheduledTimeIn.trim()
            : existing.scheduledTimeIn;
      const scheduledTimeOut =
        req.body?.scheduledTimeOut === null || req.body?.scheduledTimeOut === ''
          ? null
          : typeof req.body?.scheduledTimeOut === 'string'
            ? req.body.scheduledTimeOut.trim()
            : existing.scheduledTimeOut;
      const notes =
        typeof req.body?.notes === 'string' ? req.body.notes.trim() || null : existing.notes;
      const isRestDayOverride =
        typeof req.body?.isRestDayOverride === 'boolean' ? req.body.isRestDayOverride : undefined;

      if (timeIn && !ISO_TS_RE.test(timeIn)) {
        res.status(400).json({ error: 'Invalid Time In format.' });
        return;
      }
      if (timeOut && !ISO_TS_RE.test(timeOut)) {
        res.status(400).json({ error: 'Invalid Time Out format.' });
        return;
      }
      if (scheduledTimeIn && !TIME_RE.test(scheduledTimeIn)) {
        res.status(400).json({ error: 'Invalid Supposed Time In format (HH:MM).' });
        return;
      }
      if (scheduledTimeOut && !TIME_RE.test(scheduledTimeOut)) {
        res.status(400).json({ error: 'Invalid Supposed Time Out format (HH:MM).' });
        return;
      }

      // Enforce cutoff lock: even admins must explicitly unlock a cutoff with a recorded reason first
      await assertNotInLockedCutoff(existing.userId, existing.workDate, existing.cutoffPeriodId);
      if (workDate !== existing.workDate) {
        await assertNotInLockedCutoff(existing.userId, workDate);
      }

      const schedule = await getUserScheduleConfig(existing.userId);
      const firstCutoffEnd = await getUserFirstCutoffEnd(existing.userId);
      const calc = calculateAttendanceMetrics(
        { workDate, timeIn, timeOut, scheduledTimeIn, scheduledTimeOut, isRestDayOverride },
        schedule,
      );

      const updated = await db.transaction(async (tx) => {
        const cutoff = await ensureCutoffPeriod(existing.userId, calc.workDate, firstCutoffEnd, tx);
        if (cutoff.isLocked) {
          throw new CutoffLockedError(cutoff.id, cutoff.label);
        }

        const [row] = await tx
          .update(attendanceRecords)
          .set({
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
            notes,
            warnings: calc.warnings.length > 0 ? JSON.stringify(calc.warnings) : null,
            updatedAt: new Date(),
          })
          .where(eq(attendanceRecords.id, recordId))
          .returning();

        await recordAttendanceRevision(
          {
            attendanceRecordId: row.id,
            targetUserId: existing.userId,
            workDate: row.workDate,
            action: 'admin_updated',
            actor: { id: actor.id, email: actor.email, role: 'admin' },
            previousValues: serializeAttendanceSnapshot(existing),
            newValues: serializeAttendanceSnapshot(row),
            reason,
          },
          tx,
        );

        return row;
      });

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'attendance.updated',
        targetType: 'attendance',
        targetId: recordId,
        summary: `Updated attendance record #${recordId} (${updated.workDate}) for ${existingRow.userEmail}. Reason: ${reason}`,
        metadata: {
          recordId,
          workDate: updated.workDate,
          targetEmail: existingRow.userEmail,
          reason,
        },
        ipAddress: getClientIp(req),
      });

      res.json({ record: updated });
    } catch (error) {
      if (error instanceof CutoffLockedError) {
        res.status(423).json({
          error: error.message,
          cutoffLocked: true,
          cutoffLabel: error.cutoffLabel,
        });
        return;
      }
      console.error('PUT /api/admin/attendance/:id failed:', error);
      res.status(500).json({ error: 'Unable to update attendance record.' });
    }
  });

  // 9. Admin Delete Attendance Record (enforces cutoff lock + revision snapshot + audit log)
  router.delete('/attendance/:id', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const recordId = parsePositiveInt(req.params.id);
      if (!recordId) {
        res.status(400).json({ error: 'Invalid attendance record ID.' });
        return;
      }

      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 300)
          : 'Deleted by administrator';

      const [existingRow] = await db
        .select({
          record: attendanceRecords,
          userEmail: users.email,
        })
        .from(attendanceRecords)
        .innerJoin(users, eq(attendanceRecords.userId, users.id))
        .where(eq(attendanceRecords.id, recordId));

      if (!existingRow) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }

      const existing = existingRow.record;
      await assertNotInLockedCutoff(existing.userId, existing.workDate, existing.cutoffPeriodId);

      await db.transaction(async (tx) => {
        await recordAttendanceRevision(
          {
            attendanceRecordId: existing.id,
            targetUserId: existing.userId,
            workDate: existing.workDate,
            action: 'admin_deleted',
            actor: { id: actor.id, email: actor.email, role: 'admin' },
            previousValues: serializeAttendanceSnapshot(existing),
            newValues: null,
            reason,
          },
          tx,
        );

        await tx.delete(attendanceRecords).where(eq(attendanceRecords.id, recordId));
      });

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'attendance.deleted',
        targetType: 'attendance',
        targetId: recordId,
        summary: `Deleted attendance record #${recordId} (${existing.workDate}) for ${existingRow.userEmail}. Reason: ${reason}`,
        metadata: {
          recordId,
          workDate: existing.workDate,
          targetEmail: existingRow.userEmail,
          reason,
        },
        ipAddress: getClientIp(req),
      });

      res.json({ deletedId: recordId });
    } catch (error) {
      if (error instanceof CutoffLockedError) {
        res.status(423).json({
          error: error.message,
          cutoffLocked: true,
          cutoffLabel: error.cutoffLabel,
        });
        return;
      }
      console.error('DELETE /api/admin/attendance/:id failed:', error);
      res.status(500).json({ error: 'Unable to delete attendance record.' });
    }
  });

  // 10. Payroll Cutoff Management (List, Ensure, Lock, Unlock with Mandatory Reason)
  router.get('/cutoffs', readLimiter, async (req: AuthRequest, res) => {
    try {
      const userIdParam = req.query.userId ? parsePositiveInt(req.query.userId) : null;
      const lockFilter = typeof req.query.locked === 'string' ? req.query.locked : 'all';

      const conditions = [];
      if (userIdParam) conditions.push(eq(cutoffPeriods.userId, userIdParam));
      if (lockFilter === 'locked') conditions.push(eq(cutoffPeriods.isLocked, true));
      if (lockFilter === 'unlocked') conditions.push(eq(cutoffPeriods.isLocked, false));

      const [rows, allUsers, stats] = await Promise.all([
        db
          .select({
            id: cutoffPeriods.id,
            userId: cutoffPeriods.userId,
            userEmail: users.email,
            userName: users.displayName,
            username: users.username,
            year: cutoffPeriods.year,
            month: cutoffPeriods.month,
            half: cutoffPeriods.half,
            label: cutoffPeriods.label,
            startDate: cutoffPeriods.startDate,
            endDate: cutoffPeriods.endDate,
            isLocked: cutoffPeriods.isLocked,
            lockedAt: cutoffPeriods.lockedAt,
            lockedByUserId: cutoffPeriods.lockedByUserId,
            lockReason: cutoffPeriods.lockReason,
            unlockedAt: cutoffPeriods.unlockedAt,
            unlockedByUserId: cutoffPeriods.unlockedByUserId,
            unlockReason: cutoffPeriods.unlockReason,
            updatedAt: cutoffPeriods.updatedAt,
          })
          .from(cutoffPeriods)
          .innerJoin(users, eq(cutoffPeriods.userId, users.id))
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(desc(cutoffPeriods.year), desc(cutoffPeriods.month), desc(cutoffPeriods.half)),
        db.select({ id: users.id, email: users.email, displayName: users.displayName }).from(users),
        db
          .select({
            cutoffPeriodId: attendanceRecords.cutoffPeriodId,
            recordCount: count(),
            totalWorkingMinutes: sql<number>`COALESCE(SUM(${attendanceRecords.workingMinutes}), 0)`,
            totalOvertimeMinutes: sql<number>`COALESCE(SUM(${attendanceRecords.validOvertimeMinutes}), 0)`,
            incompleteCount: sql<number>`COALESCE(SUM(CASE WHEN ${attendanceRecords.status} = 'Incomplete' THEN 1 ELSE 0 END), 0)`,
          })
          .from(attendanceRecords)
          .groupBy(attendanceRecords.cutoffPeriodId),
      ]);

      const userEmailMap = new Map(allUsers.map((u) => [u.id, u.email]));
      const statMap = new Map(
        stats
          .filter((s) => s.cutoffPeriodId !== null)
          .map((s) => [s.cutoffPeriodId!, s]),
      );

      const enriched = rows.map((cp) => {
        const st = statMap.get(cp.id);
        return {
          ...cp,
          lockedByEmail: cp.lockedByUserId ? (userEmailMap.get(cp.lockedByUserId) ?? null) : null,
          unlockedByEmail: cp.unlockedByUserId ? (userEmailMap.get(cp.unlockedByUserId) ?? null) : null,
          recordCount: Number(st?.recordCount ?? 0),
          totalWorkingMinutes: Number(st?.totalWorkingMinutes ?? 0),
          totalOvertimeMinutes: Number(st?.totalOvertimeMinutes ?? 0),
          incompleteCount: Number(st?.incompleteCount ?? 0),
        };
      });

      res.json({ cutoffs: enriched });
    } catch (error) {
      console.error('GET /api/admin/cutoffs failed:', error);
      res.status(500).json({ error: 'Unable to load payroll cutoffs.' });
    }
  });

  router.post('/cutoffs/ensure', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const targetUserId = parsePositiveInt(req.body?.userId);
      const year = Number(req.body?.year);
      const month = Number(req.body?.month);
      const half = Number(req.body?.half) === 2 ? 2 : 1;

      if (!targetUserId || !Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
        res.status(400).json({ error: 'Valid userId, year, month, and half (1 or 2) are required.' });
        return;
      }

      const [targetUser] = await db.select().from(users).where(eq(users.id, targetUserId));
      if (!targetUser) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const firstCutoffEnd = await getUserFirstCutoffEnd(targetUserId);
      const sampleDay = half === 1 ? 1 : Math.min(firstCutoffEnd + 1, daysInMonth(year, month));
      const workDate = `${year}-${pad2(month)}-${pad2(sampleDay)}`;
      const cutoff = await ensureCutoffPeriod(targetUserId, workDate, firstCutoffEnd);
      res.json({ cutoff });
    } catch (error) {
      console.error('POST /api/admin/cutoffs/ensure failed:', error);
      res.status(500).json({ error: 'Unable to initialize cutoff period.' });
    }
  });

  router.post('/cutoffs/:id/lock', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const cutoffId = parsePositiveInt(req.params.id);
      if (!cutoffId) {
        res.status(400).json({ error: 'Invalid cutoff period ID.' });
        return;
      }

      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 300)
          : 'Payroll period finalized';

      const [existing] = await db
        .select({
          cutoff: cutoffPeriods,
          userEmail: users.email,
        })
        .from(cutoffPeriods)
        .innerJoin(users, eq(cutoffPeriods.userId, users.id))
        .where(eq(cutoffPeriods.id, cutoffId));

      if (!existing) {
        res.status(404).json({ error: 'Cutoff period not found.' });
        return;
      }

      const now = new Date();
      const [updated] = await db
        .update(cutoffPeriods)
        .set({
          isLocked: true,
          lockedAt: now,
          lockedByUserId: actor.id,
          lockReason: reason,
          updatedAt: now,
        })
        .where(eq(cutoffPeriods.id, cutoffId))
        .returning();

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'cutoff.locked',
        targetType: 'cutoff',
        targetId: updated.id,
        summary: `Locked payroll cutoff "${updated.label}" for ${existing.userEmail}. Note: ${reason}`,
        metadata: {
          cutoffId: updated.id,
          label: updated.label,
          targetEmail: existing.userEmail,
          reason,
        },
        ipAddress: getClientIp(req),
      });

      await createUserNotification({
        userId: updated.userId,
        category: 'cutoff_lock',
        severity: 'info',
        title: `Payroll Cutoff Locked: ${updated.label}`,
        message: `Your cutoff "${updated.label}" was finalized and locked by ${actor.email}. Records inside this cutoff are now read-only.`,
        actionTarget: 'reports',
      });

      res.json({ cutoff: updated });
    } catch (error) {
      console.error('POST /api/admin/cutoffs/:id/lock failed:', error);
      res.status(500).json({ error: 'Unable to lock cutoff period.' });
    }
  });

  // Unlock finalized cutoff (Confirmed Rule #3: mandatory reason, logged to audit, admin must manually re-lock)
  router.post('/cutoffs/:id/unlock', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const cutoffId = parsePositiveInt(req.params.id);
      if (!cutoffId) {
        res.status(400).json({ error: 'Invalid cutoff period ID.' });
        return;
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (reason.length < 8) {
        res.status(400).json({
          error: 'Unlocking a finalized cutoff requires a detailed reason (at least 8 characters).',
        });
        return;
      }

      const [existing] = await db
        .select({
          cutoff: cutoffPeriods,
          userEmail: users.email,
        })
        .from(cutoffPeriods)
        .innerJoin(users, eq(cutoffPeriods.userId, users.id))
        .where(eq(cutoffPeriods.id, cutoffId));

      if (!existing) {
        res.status(404).json({ error: 'Cutoff period not found.' });
        return;
      }

      const now = new Date();
      const [updated] = await db
        .update(cutoffPeriods)
        .set({
          isLocked: false,
          unlockedAt: now,
          unlockedByUserId: actor.id,
          unlockReason: reason.slice(0, 300),
          updatedAt: now,
        })
        .where(eq(cutoffPeriods.id, cutoffId))
        .returning();

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'cutoff.unlocked',
        targetType: 'cutoff',
        targetId: updated.id,
        summary: `Unlocked payroll cutoff "${updated.label}" for ${existing.userEmail}. Reason: ${reason.slice(0, 300)}`,
        metadata: {
          cutoffId: updated.id,
          label: updated.label,
          targetEmail: existing.userEmail,
          reason: reason.slice(0, 300),
          manualRelockRequired: true,
        },
        ipAddress: getClientIp(req),
      });

      await createUserNotification({
        userId: updated.userId,
        category: 'cutoff_lock',
        severity: 'warning',
        title: `Payroll Cutoff Unlocked: ${updated.label}`,
        message: `Your cutoff "${updated.label}" was temporarily unlocked by ${actor.email}. Reason: ${reason.slice(0, 180)}`,
        actionTarget: 'reports',
      });

      res.json({
        cutoff: updated,
        reminder: 'Remember to manually re-lock this payroll cutoff once adjustments are completed.',
      });
    } catch (error) {
      console.error('POST /api/admin/cutoffs/:id/unlock failed:', error);
      res.status(500).json({ error: 'Unable to unlock cutoff period.' });
    }
  });

  // 11. Cross-User Attendance Change History (Immutable Revisions)
  router.get('/revisions', readLimiter, async (req: AuthRequest, res) => {
    try {
      const userIdParam = req.query.userId ? parsePositiveInt(req.query.userId) : null;
      const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : 'all';
      const workDate =
        typeof req.query.workDate === 'string' && DATE_RE.test(req.query.workDate)
          ? req.query.workDate
          : undefined;
      const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const limit = Math.min(250, Math.max(10, Number(req.query.limit) || 100));

      const conditions = [];
      if (userIdParam) conditions.push(eq(attendanceRevisions.targetUserId, userIdParam));
      if (actionFilter && actionFilter !== 'all') conditions.push(eq(attendanceRevisions.action, actionFilter));
      if (workDate) conditions.push(eq(attendanceRevisions.workDate, workDate));

      const rows = await db
        .select({
          id: attendanceRevisions.id,
          attendanceRecordId: attendanceRevisions.attendanceRecordId,
          targetUserId: attendanceRevisions.targetUserId,
          targetEmail: users.email,
          targetName: users.displayName,
          workDate: attendanceRevisions.workDate,
          action: attendanceRevisions.action,
          actorUserId: attendanceRevisions.actorUserId,
          actorEmail: attendanceRevisions.actorEmail,
          actorRole: attendanceRevisions.actorRole,
          previousValues: attendanceRevisions.previousValues,
          newValues: attendanceRevisions.newValues,
          reason: attendanceRevisions.reason,
          createdAt: attendanceRevisions.createdAt,
        })
        .from(attendanceRevisions)
        .innerJoin(users, eq(attendanceRevisions.targetUserId, users.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(attendanceRevisions.createdAt))
        .limit(limit);

      const filtered = search
        ? rows.filter((r) =>
            `${r.targetEmail} ${r.targetName ?? ''} ${r.actorEmail} ${r.workDate} ${r.action} ${r.reason ?? ''}`
              .toLowerCase()
              .includes(search),
          )
        : rows;

      res.json({ revisions: filtered });
    } catch (error) {
      console.error('GET /api/admin/revisions failed:', error);
      res.status(500).json({ error: 'Unable to load attendance revision history.' });
    }
  });

  // 12. Cross-User Import & Sync History
  router.get('/imports', readLimiter, async (req: AuthRequest, res) => {
    try {
      const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
      const rows = await db
        .select({
          id: importHistory.id,
          userId: importHistory.userId,
          userEmail: users.email,
          userName: users.displayName,
          username: users.username,
          source: importHistory.source,
          bioId: importHistory.bioId,
          dateRangeStart: importHistory.dateRangeStart,
          dateRangeEnd: importHistory.dateRangeEnd,
          fileName: importHistory.fileName,
          extractedTimestamps: importHistory.extractedTimestamps,
          processedRecords: importHistory.processedRecords,
          savedRecords: importHistory.savedRecords,
          duplicatesDetected: importHistory.duplicatesDetected,
          status: importHistory.status,
          errorMessage: importHistory.errorMessage,
          createdAt: importHistory.createdAt,
        })
        .from(importHistory)
        .innerJoin(users, eq(importHistory.userId, users.id))
        .orderBy(desc(importHistory.createdAt))
        .limit(limit);

      res.json({ imports: rows });
    } catch (error) {
      console.error('GET /api/admin/imports failed:', error);
      res.status(500).json({ error: 'Unable to load import history.' });
    }
  });

  // 13. Security & Admin Audit Logs (Enhanced Filters + Sanitized Excel Export)
  router.get('/audit-logs', readLimiter, async (req: AuthRequest, res) => {
    try {
      const limit = Math.min(300, Math.max(10, Number(req.query.limit) || 150));
      const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';
      const targetTypeFilter =
        typeof req.query.targetType === 'string' ? req.query.targetType.trim() : '';
      const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const startDate =
        typeof req.query.startDate === 'string' && DATE_RE.test(req.query.startDate)
          ? req.query.startDate
          : undefined;
      const endDate =
        typeof req.query.endDate === 'string' && DATE_RE.test(req.query.endDate)
          ? req.query.endDate
          : undefined;

      const conditions = [];
      if (actionFilter && actionFilter !== 'all') conditions.push(eq(adminAuditLogs.action, actionFilter));
      if (targetTypeFilter && targetTypeFilter !== 'all') {
        conditions.push(eq(adminAuditLogs.targetType, targetTypeFilter));
      }
      if (startDate) {
        conditions.push(gte(adminAuditLogs.createdAt, new Date(`${startDate}T00:00:00+08:00`)));
      }
      if (endDate) {
        conditions.push(lte(adminAuditLogs.createdAt, new Date(`${endDate}T23:59:59+08:00`)));
      }

      const rows = await db
        .select()
        .from(adminAuditLogs)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(adminAuditLogs.createdAt))
        .limit(limit);

      const filtered = search
        ? rows.filter((r) =>
            `${r.actorEmail} ${r.action} ${r.targetType} ${r.summary} ${r.ipAddress ?? ''}`
              .toLowerCase()
              .includes(search),
          )
        : rows;

      res.json({ logs: filtered });
    } catch (error) {
      console.error('GET /api/admin/audit-logs failed:', error);
      res.status(500).json({ error: 'Unable to load audit logs.' });
    }
  });

  router.get('/audit-logs/export', readLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';
      const targetTypeFilter =
        typeof req.query.targetType === 'string' ? req.query.targetType.trim() : '';

      const conditions = [];
      if (actionFilter && actionFilter !== 'all') conditions.push(eq(adminAuditLogs.action, actionFilter));
      if (targetTypeFilter && targetTypeFilter !== 'all') {
        conditions.push(eq(adminAuditLogs.targetType, targetTypeFilter));
      }

      const rows = await db
        .select()
        .from(adminAuditLogs)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(adminAuditLogs.createdAt))
        .limit(500);

      const sheetRows: Array<Array<string | number>> = [
        ['ChronoLog Security & Admin Audit Log Export'],
        ['Exported By', actor.email],
        ['Generated At (UTC)', new Date().toISOString()],
        [],
        ['ID', 'Timestamp (ISO)', 'Actor Email', 'Action', 'Target Type', 'Target ID', 'Summary', 'IP Address'],
        ...rows.map((r) => [
          r.id,
          r.createdAt.toISOString(),
          r.actorEmail,
          r.action,
          r.targetType,
          r.targetId ?? '',
          r.summary,
          r.ipAddress ?? '',
        ]),
      ];

      const buffer = await buildWorkbookFromRows('Admin_Audit_Log', sheetRows);

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'audit.exported',
        targetType: 'system',
        summary: `Exported ${rows.length} admin audit log entries to Excel.`,
        metadata: { count: rows.length, actionFilter: actionFilter || 'all' },
        ipAddress: getClientIp(req),
      });

      const auditFileName = `ChronoLog_Audit_Log_${new Date().toISOString().slice(0, 10)}.xlsx`;

      await recordExportHistory({
        userId: actor.id,
        generatedByUserId: actor.id,
        generatedByEmail: actor.email,
        exportType: 'audit_excel',
        fileName: auditFileName,
        recordCount: rows.length,
        metadata: { actionFilter: actionFilter || 'all' },
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${auditFileName}"`,
      );
      res.send(buffer);
    } catch (error) {
      console.error('GET /api/admin/audit-logs/export failed:', error);
      res.status(500).json({ error: 'Unable to export audit log.' });
    }
  });

  // 14. Encrypted Database Backups, Integrity Verification, Download & Controlled Restore
  router.get('/backups', readLimiter, async (_req: AuthRequest, res) => {
    try {
      const [backups, cfsKeyStats] = await Promise.all([
        db.select().from(databaseBackups).orderBy(desc(databaseBackups.createdAt)).limit(50),
        db
          .select({
            keyVersion: cfsCredentials.keyVersion,
            count: count(),
          })
          .from(cfsCredentials)
          .groupBy(cfsCredentials.keyVersion),
      ]);

      res.json({
        backups,
        encryptionStatus: getEncryptionKeyStatus(),
        cfsKeyVersions: cfsKeyStats.map((s) => ({
          keyVersion: s.keyVersion,
          count: Number(s.count),
        })),
      });
    } catch (error) {
      console.error('GET /api/admin/backups failed:', error);
      res.status(500).json({ error: 'Unable to load backup history.' });
    }
  });

  router.post('/backups', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const notes =
        typeof req.body?.notes === 'string' && req.body.notes.trim()
          ? req.body.notes.trim().slice(0, 300)
          : null;

      const { backup, tableCounts } = await createEncryptedDatabaseBackup({
        triggerType: 'manual',
        actorUserId: actor.id,
        actorEmail: actor.email,
        notes,
      });

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'backup.created',
        targetType: 'backup',
        targetId: backup.id,
        summary: `Created encrypted database backup #${backup.id} (${backup.fileName}, ${backup.sizeBytes} bytes).`,
        metadata: { backupId: backup.id, fileName: backup.fileName, tableCounts },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ backup, tableCounts });
    } catch (error) {
      console.error('POST /api/admin/backups failed:', error);
      res.status(500).json({ error: 'Unable to create encrypted database backup.' });
    }
  });

  router.post('/backups/:id/verify', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const backupId = parsePositiveInt(req.params.id);
      if (!backupId) {
        res.status(400).json({ error: 'Invalid backup ID.' });
        return;
      }

      const result = await verifyEncryptedBackup(backupId);

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'backup.verified',
        targetType: 'backup',
        targetId: backupId,
        summary: `Verified integrity & decryption of backup #${backupId} (${result.backup.fileName}).`,
        metadata: { backupId, keyVersion: result.keyVersion, counts: result.counts },
        ipAddress: getClientIp(req),
      });

      res.json({
        backup: result.backup,
        keyVersion: result.keyVersion,
        counts: result.counts,
      });
    } catch (error) {
      console.error('POST /api/admin/backups/:id/verify failed:', error);
      res.status(422).json({
        error: error instanceof Error ? error.message : 'Backup verification failed.',
      });
    }
  });

  router.get('/backups/:id/download', readLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const backupId = parsePositiveInt(req.params.id);
      if (!backupId) {
        res.status(400).json({ error: 'Invalid backup ID.' });
        return;
      }

      const { fileName, buffer } = await readEncryptedBackupFile(backupId);

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'backup.downloaded',
        targetType: 'backup',
        targetId: backupId,
        summary: `Downloaded encrypted backup archive #${backupId} (${fileName}).`,
        metadata: { backupId, fileName },
        ipAddress: getClientIp(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (error) {
      console.error('GET /api/admin/backups/:id/download failed:', error);
      res.status(404).json({ error: 'Backup archive file could not be downloaded.' });
    }
  });

  router.post('/backups/:id/restore', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const backupId = parsePositiveInt(req.params.id);
      if (!backupId) {
        res.status(400).json({ error: 'Invalid backup ID.' });
        return;
      }

      const confirmText = typeof req.body?.confirmText === 'string' ? req.body.confirmText.trim() : '';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

      if (confirmText !== 'RESTORE') {
        res.status(400).json({ error: 'Type RESTORE exactly to confirm database restoration.' });
        return;
      }
      if (reason.length < 8) {
        res.status(400).json({ error: 'Provide a clear reason (at least 8 characters) before restoring.' });
        return;
      }

      const result = await restoreFromEncryptedBackup({
        backupId,
        actorUserId: actor.id,
        actorEmail: actor.email,
        reason: reason.slice(0, 300),
      });

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'backup.restored',
        targetType: 'backup',
        targetId: backupId,
        summary: `Restored database from backup #${backupId} (pre-restore safety backup #${result.safetyBackupId}). Reason: ${reason.slice(0, 300)}`,
        metadata: {
          backupId,
          safetyBackupId: result.safetyBackupId,
          restoredCounts: result.restoredCounts,
          reason: reason.slice(0, 300),
        },
        ipAddress: getClientIp(req),
      });

      res.json(result);
    } catch (error) {
      console.error('POST /api/admin/backups/:id/restore failed:', error);
      res.status(422).json({
        error: error instanceof Error ? error.message : 'Database restoration failed.',
      });
    }
  });

  // 15. CFS Encryption Key Rotation (Re-encrypts all stored CFS credentials under active key)
  router.post('/security/rotate-cfs-keys', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const allCreds = await db.select().from(cfsCredentials);

      let rotatedCount = 0;
      let alreadyCurrentCount = 0;
      let failedCount = 0;

      await db.transaction(async (tx) => {
        for (const cred of allCreds) {
          try {
            const userRot = rotateSecretCiphertext(cred.cfsUsernameEnc);
            const passRot = rotateSecretCiphertext(cred.cfsPasswordEnc);

            if (userRot.rotated || passRot.rotated || cred.keyVersion !== userRot.keyVersion) {
              await tx
                .update(cfsCredentials)
                .set({
                  cfsUsernameEnc: userRot.ciphertext,
                  cfsPasswordEnc: passRot.ciphertext,
                  keyVersion: userRot.keyVersion,
                  updatedAt: new Date(),
                })
                .where(eq(cfsCredentials.id, cred.id));
              rotatedCount++;
            } else {
              alreadyCurrentCount++;
            }
          } catch {
            failedCount++;
          }
        }
      });

      const status = getEncryptionKeyStatus();

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'security.cfs_keys_rotated',
        targetType: 'security',
        summary: `Executed CFS credential key rotation to ${status.activeKeyVersion}: ${rotatedCount} rotated, ${alreadyCurrentCount} already current, ${failedCount} failed.`,
        metadata: {
          activeKeyVersion: status.activeKeyVersion,
          rotatedCount,
          alreadyCurrentCount,
          failedCount,
        },
        ipAddress: getClientIp(req),
      });

      res.json({
        activeKeyVersion: status.activeKeyVersion,
        rotatedCount,
        alreadyCurrentCount,
        failedCount,
      });
    } catch (error) {
      console.error('POST /api/admin/security/rotate-cfs-keys failed:', error);
      res.status(500).json({ error: 'Unable to rotate CFS credential encryption keys.' });
    }
  });

  // 16. Cross-User Attendance Anomaly Monitor
  router.get('/anomalies', readLimiter, async (req: AuthRequest, res) => {
    try {
      const userIdParam = req.query.userId ? parsePositiveInt(req.query.userId) : undefined;
      const startDate =
        typeof req.query.startDate === 'string' && DATE_RE.test(req.query.startDate)
          ? req.query.startDate
          : undefined;
      const endDate =
        typeof req.query.endDate === 'string' && DATE_RE.test(req.query.endDate)
          ? req.query.endDate
          : undefined;
      const anomalyCode = typeof req.query.anomalyCode === 'string' ? req.query.anomalyCode : 'all';
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;

      const result = await listAdminAnomalies({
        userId: userIdParam ?? undefined,
        startDate,
        endDate,
        anomalyCode,
        status,
        q,
      });
      res.json(result);
    } catch (error) {
      console.error('GET /api/admin/anomalies failed:', error);
      res.status(500).json({ error: 'Unable to load organization attendance anomalies.' });
    }
  });

  router.post('/anomalies/:recordId/resolve', writeLimiter, async (req: AuthRequest, res) => {
    try {
      const actor = req.dbUser!;
      const recordId = parsePositiveInt(req.params.recordId);
      if (!recordId) {
        res.status(400).json({ error: 'Invalid attendance record ID.' });
        return;
      }

      const targetUserId = parsePositiveInt(req.body?.targetUserId);
      const anomalyCode = typeof req.body?.anomalyCode === 'string' ? req.body.anomalyCode.trim() : '';
      const status = typeof req.body?.status === 'string' ? req.body.status.trim() : 'resolved';
      const resolutionNote =
        typeof req.body?.resolutionNote === 'string' ? req.body.resolutionNote.trim() : null;

      if (!targetUserId) {
        res.status(400).json({ error: 'targetUserId is required.' });
        return;
      }
      if (!(VALID_ANOMALY_CODES as string[]).includes(anomalyCode)) {
        res.status(400).json({ error: 'Invalid anomaly type.' });
        return;
      }
      if (!(VALID_ANOMALY_STATUSES as string[]).includes(status)) {
        res.status(400).json({ error: 'Status must be open, resolved, or dismissed.' });
        return;
      }

      const { saved, record } = await updateAnomalyResolution({
        targetUserId,
        attendanceRecordId: recordId,
        anomalyCode: anomalyCode as AnomalyCode,
        status: status as AnomalyResolutionStatus,
        resolutionNote,
        actor: { id: actor.id, email: actor.email },
      });

      await recordAdminAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'anomaly.updated',
        targetType: 'attendance',
        targetId: recordId,
        summary: `Marked anomaly "${anomalyCode}" on record #${recordId} (${record.workDate}) as ${status}.${resolutionNote ? ` Note: ${resolutionNote}` : ''}`,
        metadata: { recordId, targetUserId, anomalyCode, status, resolutionNote },
        ipAddress: getClientIp(req),
      });

      res.json({ resolution: saved });
    } catch (error) {
      if (error instanceof Error && error.message.includes('not found')) {
        res.status(404).json({ error: error.message });
        return;
      }
      console.error('POST /api/admin/anomalies/:recordId/resolve failed:', error);
      res.status(500).json({ error: 'Unable to update anomaly resolution.' });
    }
  });

  // 17. Cross-User Export History
  router.get('/exports', readLimiter, async (req: AuthRequest, res) => {
    try {
      const userIdParam = req.query.userId ? parsePositiveInt(req.query.userId) : undefined;
      const exportType = typeof req.query.exportType === 'string' ? req.query.exportType : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;

      const exportsList = await listAdminExportHistory({
        userId: userIdParam ?? undefined,
        exportType,
        q,
      });
      res.json({ exports: exportsList });
    } catch (error) {
      console.error('GET /api/admin/exports failed:', error);
      res.status(500).json({ error: 'Unable to load organization export history.' });
    }
  });

  return router;
}
