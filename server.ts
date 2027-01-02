import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import {
  attendanceRecords,
  attendanceRevisions,
  cfsCredentials,
  importHistory,
  users,
  userSettings,
  workSchedules,
} from './src/db/schema.ts';
import {
  assertNotInLockedCutoff,
  CutoffLockedError,
  ensureCutoffPeriod,
  findExistingWorkDates,
  getAttendanceRecordWithRawLogs,
  getCutoffLockStatus,
  getOrCreateUser,
  getUserFirstCutoffEnd,
  getUserLockedCutoffPeriods,
  getUserProfileBundle,
  getUserScheduleConfig,
  listAttendanceRecords,
  recalculateAllUserRecords,
  recordAttendanceRevision,
  saveProcessedAttendanceBatch,
  serializeAttendanceSnapshot,
} from './src/db/queries.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  calculateAttendanceMetrics,
  dayOfWeekFromDateStr,
  daysInMonth,
  extractTimestampsFromRawText,
  getCutoffForDate,
  getTodayManilaDate,
  pad2,
  parseDailySchedules,
  processRawTimestamps,
  shiftCutoff,
} from './src/shared/attendanceEngine.ts';
import {
  decryptSecret,
  encryptSecret,
  getActiveKeyVersion,
  isPersistentEncryptionKeyConfigured,
  maskUsername,
} from './src/server/crypto.ts';
import {
  buildSampleAttendanceWorkbook,
  buildWorkbookFromRows,
  parseSpreadsheetBuffer,
} from './src/server/excelParser.ts';
import {
  formatMinutesDecimal,
  formatTimeDisplay,
} from './src/shared/attendanceEngine.ts';
import {
  listUserAnomalies,
  listUserExportHistory,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  recordExportHistory,
  sanitizeEmployeeProfileInput,
  updateAnomalyResolution,
  VALID_ANOMALY_CODES,
  VALID_ANOMALY_STATUSES,
} from './src/server/phase3Service.ts';
import type { AnomalyCode, AnomalyResolutionStatus } from './src/shared/anomalyEngine.ts';
import {
  authenticateCfsSession,
  getImportsStorageDir,
  retrieveCfsAttendance,
} from './src/server/cfsService.ts';
import {
  buildOtFormFilename,
  evaluateOtFormRows,
  getFilingDateAfterCutoff,
} from './src/shared/otFormEngine.ts';
import { buildOtFormWorkbook, DEFAULT_SUPERVISOR_NAME } from './src/server/otFormExcel.ts';
import { createAdminRouter } from './src/server/adminRoutes.ts';
import { ensureDailyScheduledBackup } from './src/server/backupService.ts';

const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.csv']);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB max
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error('Only .xlsx and .csv files are accepted.'));
      return;
    }
    cb(null, true);
  },
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

function summarizeRecords(
  records: (typeof attendanceRecords.$inferSelect)[],
  startDate?: string,
  endDate?: string,
) {
  let daysPresent = 0;
  let totalWorkingMinutes = 0;
  let totalRegularMinutes = 0;
  let totalOvertimeMinutes = 0;
  let totalBeforeOtMinutes = 0;
  let totalAfterOtMinutes = 0;
  let totalUndertimeMinutes = 0;
  let totalLateMinutes = 0;
  let totalRestDayMinutes = 0;
  let incompleteCount = 0;
  let lateDaysCount = 0;
  let restDaysWorked = 0;

  for (const r of records) {
    if (r.status === 'Incomplete') {
      incompleteCount++;
      continue;
    }
    if (r.status === 'Absent') continue;

    daysPresent++;
    totalWorkingMinutes += r.workingMinutes;
    totalRegularMinutes += r.regularMinutes;
    totalOvertimeMinutes += r.validOvertimeMinutes;
    totalBeforeOtMinutes += r.beforeScheduleOtMinutes;
    totalAfterOtMinutes += r.afterScheduleOtMinutes;
    totalUndertimeMinutes += r.undertimeMinutes;
    totalLateMinutes += r.lateMinutes;
    totalRestDayMinutes += r.restDayMinutes;
    if (r.lateMinutes > 0) lateDaysCount++;
    if (r.isRestDay && r.workingMinutes > 0) restDaysWorked++;
  }

  return {
    startDate: startDate ?? null,
    endDate: endDate ?? null,
    daysPresent,
    totalWorkingMinutes,
    totalRegularMinutes,
    totalOvertimeMinutes,
    totalBeforeOtMinutes,
    totalAfterOtMinutes,
    totalUndertimeMinutes,
    totalLateMinutes,
    totalRestDayMinutes,
    incompleteCount,
    lateDaysCount,
    restDaysWorked,
    recordCount: records.length,
  };
}

async function resolveCurrentUser(req: AuthRequest) {
  if (req.dbUser) return req.dbUser;
  const uid = req.user!.uid;
  const email = req.user!.email ?? `${uid}@user.local`;
  const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
  return getOrCreateUser(uid, email, name);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Baseline HTTP security headers (iframe-safe; avoids X-Frame-Options)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Vary', 'Authorization');
    }
    next();
  });

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timezone: 'Asia/Manila' });
  });

  // Admin Console API (strictly protected by Firebase Auth + server-side Admin RBAC)
  app.use('/api/admin', createAdminRouter());

  // Current user profile, schedule, settings, and masked CFS state
  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const bundle = await getUserProfileBundle(user.id);
      res.json({
        ...bundle,
        cfsEncryptionConfigured: isPersistentEncryptionKeyConfigured(),
        todayManila: getTodayManilaDate(),
      });
    } catch (error: unknown) {
      console.error('GET /api/me failed:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load profile' });
    }
  });

  // Update personal Attendance Tracker username / displayName
  app.patch('/api/account', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

      if (username.length < 2 || username.length > 48 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
        res.status(400).json({
          error: 'Username must be 2–48 characters using letters, numbers, dots, hyphens, or underscores.',
        });
        return;
      }

      const [existingUsername] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.username, username), ne(users.id, user.id)));

      if (existingUsername) {
        res.status(409).json({ error: 'That username is already taken. Please choose another.' });
        return;
      }

      const profileMeta = sanitizeEmployeeProfileInput(req.body ?? {});

      const [updated] = await db
        .update(users)
        .set({
          username,
          displayName: displayName || username,
          ...(profileMeta.employeeCode !== undefined ? { employeeCode: profileMeta.employeeCode } : {}),
          ...(profileMeta.department !== undefined ? { department: profileMeta.department } : {}),
          ...(profileMeta.position !== undefined ? { position: profileMeta.position } : {}),
          ...(profileMeta.supervisorName !== undefined ? { supervisorName: profileMeta.supervisorName } : {}),
          ...(profileMeta.hireDate !== undefined ? { hireDate: profileMeta.hireDate } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();

      res.json({ user: updated });
    } catch (error: unknown) {
      if (error instanceof Error && (error.message.includes('Employee ID') || error.message.includes('Hire date'))) {
        res.status(400).json({ error: error.message });
        return;
      }
      console.error('PATCH /api/account failed:', error);
      res.status(500).json({ error: 'Unable to update account details.' });
    }
  });

  // Update appearance, sidebar, and cutoff preferences
  app.put('/api/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const body = req.body ?? {};
      const patch: Partial<typeof userSettings.$inferInsert> = { updatedAt: new Date() };

      if (body.theme === 'light' || body.theme === 'dark') {
        patch.theme = body.theme;
      }
      if (typeof body.sidebarCollapsed === 'boolean') {
        patch.sidebarCollapsed = body.sidebarCollapsed;
      }
      if (typeof body.autoAssignCutoff === 'boolean') {
        patch.autoAssignCutoff = body.autoAssignCutoff;
      }
      if (
        Number.isInteger(body.firstCutoffEnd) &&
        body.firstCutoffEnd >= 5 &&
        body.firstCutoffEnd <= 25
      ) {
        patch.firstCutoffStart = 1;
        patch.firstCutoffEnd = body.firstCutoffEnd;
        patch.secondCutoffStart = body.firstCutoffEnd + 1;
      }

      const [updated] = await db
        .update(userSettings)
        .set(patch)
        .where(eq(userSettings.userId, user.id))
        .returning();

      let recalcSummary = { recalculated: 0, skippedLocked: 0 };
      if (body.recalculateCutoffs === true) {
        recalcSummary = await recalculateAllUserRecords(user.id, {
          reassignCutoffs: true,
          actor: {
            id: user.id,
            email: user.email,
            role: user.role === 'admin' ? 'admin' : 'user',
          },
          reason: 'Cutoff split settings updated by user',
        });
      }

      res.json({ settings: updated, ...recalcSummary });
    } catch (error: unknown) {
      console.error('PUT /api/settings failed:', error);
      res.status(500).json({ error: 'Unable to save settings.' });
    }
  });

  // Update work schedule and overtime calculation rules
  app.put('/api/schedule', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const b = req.body ?? {};

      if (
        !TIME_RE.test(String(b.regularTimeIn ?? '')) ||
        !TIME_RE.test(String(b.regularTimeOut ?? '')) ||
        !TIME_RE.test(String(b.lunchStart ?? '')) ||
        !TIME_RE.test(String(b.lunchEnd ?? ''))
      ) {
        res.status(400).json({ error: 'All schedule times must use HH:MM 24-hour format.' });
        return;
      }

      const unpaidBreakMinutes = Math.min(240, Math.max(0, Number(b.unpaidBreakMinutes ?? 60)));
      const requiredWorkingMinutes = Math.min(
        960,
        Math.max(60, Number(b.requiredWorkingMinutes ?? 480)),
      );
      const minOvertimeMinutes = Math.min(480, Math.max(0, Number(b.minOvertimeMinutes ?? 120)));
      const restDayMaxOtMinutes = Math.min(
        960,
        Math.max(60, Number(b.restDayMaxOtMinutes ?? 480)),
      );
      const overnightCutoffHour = Math.min(10, Math.max(1, Number(b.overnightCutoffHour ?? 6)));
      const restDaysArr: number[] = Array.isArray(b.restDays)
        ? b.restDays.map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [0, 6];
      const sanitizedDailySchedules = parseDailySchedules(b.dailySchedules);
      const dailySchedulesJson =
        Object.keys(sanitizedDailySchedules).length > 0
          ? JSON.stringify(sanitizedDailySchedules)
          : null;

      await db
        .update(workSchedules)
        .set({
          regularTimeIn: b.regularTimeIn,
          regularTimeOut: b.regularTimeOut,
          lunchStart: b.lunchStart,
          lunchEnd: b.lunchEnd,
          unpaidBreakMinutes,
          requiredWorkingMinutes,
          minOvertimeMinutes,
          enableBeforeScheduleOt: Boolean(b.enableBeforeScheduleOt ?? true),
          enableAfterScheduleOt: Boolean(b.enableAfterScheduleOt ?? true),
          restDayMaxOtMinutes,
          restDays: restDaysArr.join(','),
          dailySchedules: dailySchedulesJson,
          overnightCutoffHour,
          updatedAt: new Date(),
        })
        .where(eq(workSchedules.userId, user.id));

      let recalculated = 0;
      let skippedLocked = 0;
      if (b.recalculateExisting !== false) {
        // Recalculate open attendance metrics without touching finalized/locked payroll cutoffs
        const result = await recalculateAllUserRecords(user.id, {
          reassignCutoffs: false,
          actor: {
            id: user.id,
            email: user.email,
            role: user.role === 'admin' ? 'admin' : 'user',
          },
          reason: 'Work schedule updated by user',
        });
        recalculated = result.recalculated;
        skippedLocked = result.skippedLocked;
      }

      const schedule = await getUserScheduleConfig(user.id);
      res.json({ schedule, recalculated, skippedLocked });
    } catch (error: unknown) {
      console.error('PUT /api/schedule failed:', error);
      res.status(500).json({ error: 'Unable to update work schedule.' });
    }
  });

  // Dashboard analytics & current cutoff summary (100% database-driven, single-pass aggregation)
  app.get('/api/dashboard', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const today = getTodayManilaDate();

      const [firstCutoffEnd, allRecords] = await Promise.all([
        getUserFirstCutoffEnd(user.id),
        listAttendanceRecords({ userId: user.id, sortDir: 'desc' }),
      ]);
      const currentCutoff = getCutoffForDate(today, firstCutoffEnd);

      const cutoffRecords: (typeof attendanceRecords.$inferSelect)[] = [];
      const monthMap = new Map<
        string,
        {
          month: string;
          daysPresent: number;
          workingHours: number;
          overtimeHours: number;
          undertimeHours: number;
          lateMinutes: number;
          onTimeDays: number;
        }
      >();
      const statusCounts = {
        onTime: 0,
        late: 0,
        undertime: 0,
        restDay: 0,
        incomplete: 0,
      };

      for (const r of allRecords) {
        if (r.workDate >= currentCutoff.startDate && r.workDate <= currentCutoff.endDate) {
          cutoffRecords.push(r);
        }

        const ym = r.workDate.slice(0, 7);
        const cur = monthMap.get(ym) ?? {
          month: ym,
          daysPresent: 0,
          workingHours: 0,
          overtimeHours: 0,
          undertimeHours: 0,
          lateMinutes: 0,
          onTimeDays: 0,
        };
        if (r.status !== 'Incomplete' && r.status !== 'Absent') {
          cur.daysPresent++;
          cur.workingHours += r.workingMinutes / 60;
          cur.overtimeHours += r.validOvertimeMinutes / 60;
          cur.undertimeHours += r.undertimeMinutes / 60;
          cur.lateMinutes += r.lateMinutes;
          if (r.lateMinutes === 0 && !r.isRestDay) cur.onTimeDays++;
        }
        monthMap.set(ym, cur);

        if (r.status === 'Incomplete') statusCounts.incomplete++;
        else if (r.isRestDay) statusCounts.restDay++;
        else if (r.lateMinutes > 0) statusCounts.late++;
        else if (r.undertimeMinutes > 0) statusCounts.undertime++;
        else statusCounts.onTime++;
      }

      // If current calendar cutoff has no records yet, also expose latest populated cutoff info
      let activeCutoff = currentCutoff;
      let activeCutoffRecords = cutoffRecords;
      let usingLatestPopulatedCutoff = false;

      if (cutoffRecords.length === 0 && allRecords.length > 0) {
        activeCutoff = getCutoffForDate(allRecords[0].workDate, firstCutoffEnd);
        activeCutoffRecords = allRecords.filter(
          (r) => r.workDate >= activeCutoff.startDate && r.workDate <= activeCutoff.endDate,
        );
        usingLatestPopulatedCutoff = true;
      }

      const summary = summarizeRecords(
        activeCutoffRecords,
        activeCutoff.startDate,
        activeCutoff.endDate,
      );

      const recentAttendance = allRecords.slice(0, 8);

      // Daily chart data (up to last 14 recorded days in ascending order)
      const chartRecords = allRecords
        .slice(0, 14)
        .reverse()
        .map((r) => ({
          workDate: r.workDate,
          label: r.workDate.slice(5),
          workingHours: Number((r.workingMinutes / 60).toFixed(2)),
          overtimeHours: Number((r.validOvertimeMinutes / 60).toFixed(2)),
          undertimeHours: Number((r.undertimeMinutes / 60).toFixed(2)),
          lateMinutes: r.lateMinutes,
          status: r.status,
        }));

      const monthlySummary = Array.from(monthMap.values())
        .sort((a, b) => a.month.localeCompare(b.month))
        .slice(-6)
        .map((m) => ({
          ...m,
          workingHours: Number(m.workingHours.toFixed(2)),
          overtimeHours: Number(m.overtimeHours.toFixed(2)),
          undertimeHours: Number(m.undertimeHours.toFixed(2)),
          consistencyPct: m.daysPresent > 0 ? Math.round((m.onTimeDays / m.daysPresent) * 100) : 0,
        }));

      res.json({
        currentCutoff,
        activeCutoff,
        usingLatestPopulatedCutoff,
        summary,
        allTimeTotalRecords: allRecords.length,
        recentAttendance,
        chartRecords,
        monthlySummary,
        statusCounts,
      });
    } catch (error: unknown) {
      console.error('GET /api/dashboard failed:', error);
      res.status(500).json({ error: 'Unable to load dashboard analytics.' });
    }
  });

  // List attendance records with filters
  app.get('/api/attendance', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const startDate =
        typeof req.query.startDate === 'string' && DATE_RE.test(req.query.startDate)
          ? req.query.startDate
          : undefined;
      const endDate =
        typeof req.query.endDate === 'string' && DATE_RE.test(req.query.endDate)
          ? req.query.endDate
          : undefined;
      const source = typeof req.query.source === 'string' ? req.query.source : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';

      const [records, lockedCutoffs] = await Promise.all([
        listAttendanceRecords({
          userId: user.id,
          startDate,
          endDate,
          source,
          status,
          sortDir,
        }),
        getUserLockedCutoffPeriods(user.id),
      ]);

      const lockedById = new Map(lockedCutoffs.map((c) => [c.id, c]));
      const enrichedRecords = records.map((r) => {
        const lockedMatch =
          (r.cutoffPeriodId ? lockedById.get(r.cutoffPeriodId) ?? null : null) ??
          lockedCutoffs.find((c) => r.workDate >= c.startDate && r.workDate <= c.endDate) ??
          null;
        return {
          ...r,
          isCutoffLocked: Boolean(lockedMatch),
          lockedCutoffLabel: lockedMatch?.label ?? null,
        };
      });

      res.json({
        records: enrichedRecords,
        lockedCutoffIds: Array.from(lockedById.keys()),
      });
    } catch (error: unknown) {
      console.error('GET /api/attendance failed:', error);
      res.status(500).json({ error: 'Unable to load attendance records.' });
    }
  });

  // Get attendance record detail + raw logs + revision history
  app.get('/api/attendance/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }
      const detail = await getAttendanceRecordWithRawLogs(user.id, id);
      if (!detail) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }
      res.json(detail);
    } catch (error: unknown) {
      console.error('GET /api/attendance/:id failed:', error);
      res.status(500).json({ error: 'Unable to load attendance details.' });
    }
  });

  // Get immutable revision history for a specific user-owned attendance record
  app.get('/api/attendance/:id/revisions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }
      const [rec] = await db
        .select({ id: attendanceRecords.id, workDate: attendanceRecords.workDate })
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.id, id), eq(attendanceRecords.userId, user.id)));
      if (!rec) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }
      const revisions = await db
        .select()
        .from(attendanceRevisions)
        .where(
          and(
            eq(attendanceRevisions.targetUserId, user.id),
            eq(attendanceRevisions.workDate, rec.workDate),
          ),
        )
        .orderBy(desc(attendanceRevisions.createdAt))
        .limit(50);
      res.json({ revisions });
    } catch (error: unknown) {
      console.error('GET /api/attendance/:id/revisions failed:', error);
      res.status(500).json({ error: 'Unable to load attendance change history.' });
    }
  });

  // Create single manual attendance record
  app.post('/api/attendance', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const {
        workDate,
        timeIn,
        timeOut,
        scheduledTimeIn,
        scheduledTimeOut,
        isRestDayOverride,
        notes,
        overwriteDuplicates,
      } = req.body ?? {};

      if (!DATE_RE.test(String(workDate ?? ''))) {
        res.status(400).json({ error: 'Valid work date (YYYY-MM-DD) is required.' });
        return;
      }
      if (timeIn && !ISO_TS_RE.test(String(timeIn))) {
        res.status(400).json({ error: 'Invalid Time In format.' });
        return;
      }
      if (timeOut && !ISO_TS_RE.test(String(timeOut))) {
        res.status(400).json({ error: 'Invalid Time Out format.' });
        return;
      }
      const cleanSchedIn =
        typeof scheduledTimeIn === 'string' && scheduledTimeIn.trim()
          ? scheduledTimeIn.trim()
          : null;
      const cleanSchedOut =
        typeof scheduledTimeOut === 'string' && scheduledTimeOut.trim()
          ? scheduledTimeOut.trim()
          : null;
      if (cleanSchedIn && !TIME_RE.test(cleanSchedIn)) {
        res.status(400).json({ error: 'Invalid Supposed Time In format (HH:MM).' });
        return;
      }
      if (cleanSchedOut && !TIME_RE.test(cleanSchedOut)) {
        res.status(400).json({ error: 'Invalid Supposed Time Out format (HH:MM).' });
        return;
      }

      const existing = await findExistingWorkDates(user.id, [workDate]);
      if (existing.has(workDate) && !overwriteDuplicates) {
        res.status(409).json({
          error: `An attendance record for ${workDate} already exists. Enable overwrite or edit the existing record.`,
          duplicate: true,
        });
        return;
      }

      const rawTimestamps: { raw: string; iso: string }[] = [];
      if (timeIn) rawTimestamps.push({ raw: `Manual IN: ${timeIn}`, iso: timeIn });
      if (timeOut) rawTimestamps.push({ raw: `Manual OUT: ${timeOut}`, iso: timeOut });

      const result = await saveProcessedAttendanceBatch({
        userId: user.id,
        source: 'manual',
        overwriteDuplicates: Boolean(overwriteDuplicates),
        actor: {
          id: user.id,
          email: user.email,
          role: user.role === 'admin' ? 'admin' : 'user',
        },
        reason: typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : null,
        items: [
          {
            workDate,
            timeIn: timeIn || null,
            timeOut: timeOut || null,
            scheduledTimeIn: cleanSchedIn,
            scheduledTimeOut: cleanSchedOut,
            isRestDayOverride:
              typeof isRestDayOverride === 'boolean' ? isRestDayOverride : undefined,
            notes: typeof notes === 'string' ? notes.trim() || null : null,
            rawTimestamps,
          },
        ],
      });

      res.status(201).json({ record: result.records[0] });
    } catch (error: unknown) {
      if (error instanceof CutoffLockedError) {
        res.status(423).json({ error: error.message, cutoffLocked: true, cutoffLabel: error.cutoffLabel });
        return;
      }
      console.error('POST /api/attendance failed:', error);
      res.status(500).json({ error: 'Unable to save attendance record.' });
    }
  });

  // Update attendance record & recalculate via centralized engine
  app.put('/api/attendance/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.id, id), eq(attendanceRecords.userId, user.id)));

      if (!existing) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }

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

      const editReason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 300)
          : 'Manual attendance edit';

      // Enforce finalized cutoff lock on both original and target work dates
      await assertNotInLockedCutoff(user.id, existing.workDate, existing.cutoffPeriodId);
      if (workDate !== existing.workDate) {
        await assertNotInLockedCutoff(user.id, workDate);
      }

      const schedule = await getUserScheduleConfig(user.id);
      const firstCutoffEnd = await getUserFirstCutoffEnd(user.id);
      const calc = calculateAttendanceMetrics(
        { workDate, timeIn, timeOut, scheduledTimeIn, scheduledTimeOut, isRestDayOverride },
        schedule,
      );

      const updated = await db.transaction(async (tx) => {
        const cutoff = await ensureCutoffPeriod(user.id, calc.workDate, firstCutoffEnd, tx);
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
          .where(and(eq(attendanceRecords.id, id), eq(attendanceRecords.userId, user.id)))
          .returning();

        await recordAttendanceRevision(
          {
            attendanceRecordId: row.id,
            targetUserId: user.id,
            workDate: row.workDate,
            action: 'updated',
            actor: {
              id: user.id,
              email: user.email,
              role: user.role === 'admin' ? 'admin' : 'user',
            },
            previousValues: serializeAttendanceSnapshot(existing),
            newValues: serializeAttendanceSnapshot(row),
            reason: editReason,
          },
          tx,
        );

        return row;
      });

      res.json({ record: updated });
    } catch (error: unknown) {
      if (error instanceof CutoffLockedError) {
        res.status(423).json({ error: error.message, cutoffLocked: true, cutoffLabel: error.cutoffLabel });
        return;
      }
      console.error('PUT /api/attendance/:id failed:', error);
      res.status(500).json({ error: 'Unable to update attendance record.' });
    }
  });

  // Delete attendance record (blocked if payroll cutoff is locked; logged to revision history)
  app.delete('/api/attendance/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.id, id), eq(attendanceRecords.userId, user.id)));

      if (!existing) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }

      await assertNotInLockedCutoff(user.id, existing.workDate, existing.cutoffPeriodId);

      await db.transaction(async (tx) => {
        await recordAttendanceRevision(
          {
            attendanceRecordId: existing.id,
            targetUserId: user.id,
            workDate: existing.workDate,
            action: 'deleted',
            actor: {
              id: user.id,
              email: user.email,
              role: user.role === 'admin' ? 'admin' : 'user',
            },
            previousValues: serializeAttendanceSnapshot(existing),
            newValues: null,
            reason:
              typeof req.body?.reason === 'string' && req.body.reason.trim()
                ? req.body.reason.trim().slice(0, 300)
                : 'Deleted by user',
          },
          tx,
        );

        await tx
          .delete(attendanceRecords)
          .where(and(eq(attendanceRecords.id, id), eq(attendanceRecords.userId, user.id)));
      });

      res.json({ deletedId: id });
    } catch (error: unknown) {
      if (error instanceof CutoffLockedError) {
        res.status(423).json({ error: error.message, cutoffLocked: true, cutoffLabel: error.cutoffLabel });
        return;
      }
      console.error('DELETE /api/attendance/:id failed:', error);
      res.status(500).json({ error: 'Unable to delete attendance record.' });
    }
  });

  // Attendance Processor: Preview pasted raw timestamps (never saves!)
  app.post('/api/processor/preview-raw', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText : '';
      if (!rawText.trim()) {
        res.status(400).json({ error: 'Please paste at least one attendance timestamp.' });
        return;
      }

      const schedule = await getUserScheduleConfig(user.id);
      const { parsed, invalidLines } = extractTimestampsFromRawText(rawText);

      if (parsed.length === 0) {
        res.status(400).json({
          error:
            'No valid attendance timestamps could be recognized. Use formats like "November 29, 2026, 10:20 AM" or "2026-11-29 10:20".',
          invalidLines,
        });
        return;
      }

      const processed = processRawTimestamps(parsed, schedule);
      const existingDates = await findExistingWorkDates(
        user.id,
        processed.map((p) => p.workDate),
      );

      const preview = processed.map((item) => ({
        ...item,
        isDuplicate: existingDates.has(item.workDate),
      }));

      res.json({
        source: 'raw_paste',
        extractedTimestamps: parsed.length,
        invalidLines,
        duplicatesDetected: preview.filter((p) => p.isDuplicate).length,
        preview,
      });
    } catch (error: unknown) {
      console.error('POST /api/processor/preview-raw failed:', error);
      res.status(500).json({ error: 'Failed to process raw timestamps.' });
    }
  });

  // Attendance Processor: Upload Excel/CSV & preview (never auto-saves attendance!)
  app.post('/api/processor/preview-upload', requireAuth, (req: AuthRequest, res) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message || 'Invalid file upload.' });
        return;
      }

      try {
        const user = await resolveCurrentUser(req);
        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          res.status(400).json({ error: 'Please upload a non-empty .xlsx, .xls, or .csv file.' });
          return;
        }

        const parsedSheet = await parseSpreadsheetBuffer(file.buffer, file.originalname);
        if (parsedSheet.parsed.length === 0) {
          res.status(400).json({
            error:
              'The uploaded file contained no recognizable attendance timestamps. Verify the date/time columns.',
            invalidLines: parsedSheet.invalidRows,
          });
          return;
        }

        // Archive original uploaded file outside public web root
        const baseDir = getImportsStorageDir();
        await fs.mkdir(baseDir, { recursive: true });
        const ext = path.extname(file.originalname).toLowerCase() || '.xlsx';
        const safeStoredName = `upload_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
        const destPath = path.resolve(baseDir, safeStoredName);
        if (!destPath.startsWith(baseDir + path.sep)) {
          res.status(400).json({ error: 'Invalid file path.' });
          return;
        }
        await fs.writeFile(destPath, file.buffer);

        const schedule = await getUserScheduleConfig(user.id);
        const processed = processRawTimestamps(parsedSheet.parsed, schedule);
        const existingDates = await findExistingWorkDates(
          user.id,
          processed.map((p) => p.workDate),
        );

        const preview = processed.map((item) => ({
          ...item,
          isDuplicate: existingDates.has(item.workDate),
        }));
        const duplicatesDetected = preview.filter((p) => p.isDuplicate).length;

        const [historyRow] = await db
          .insert(importHistory)
          .values({
            userId: user.id,
            source: ext === '.csv' ? 'csv' : 'excel',
            fileName: file.originalname.slice(0, 120),
            storedFilePath: safeStoredName,
            extractedTimestamps: parsedSheet.parsed.length,
            processedRecords: preview.length,
            duplicatesDetected,
            status: 'previewed',
          })
          .returning();

        res.json({
          source: 'excel',
          importId: historyRow.id,
          fileName: file.originalname,
          sheetName: parsedSheet.sheetName,
          extractedTimestamps: parsedSheet.parsed.length,
          invalidLines: parsedSheet.invalidRows,
          duplicatesDetected,
          preview,
        });
      } catch (error: unknown) {
        console.error('POST /api/processor/preview-upload failed:', error);
        const msg =
          error instanceof Error &&
          (error.message.includes('Invalid Excel') || error.message.includes('Invalid CSV'))
            ? error.message
            : 'Could not read the spreadsheet file. Ensure it is a valid Excel or CSV workbook.';
        res.status(400).json({ error: msg });
      }
    });
  });

  // Attendance Processor: Recalculate edited preview row before committing
  app.post('/api/processor/recalculate-row', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const {
        workDate,
        timeIn,
        timeOut,
        scheduledTimeIn,
        scheduledTimeOut,
        isRestDayOverride,
        rawTimestamps,
      } = req.body ?? {};
      if (!DATE_RE.test(String(workDate ?? ''))) {
        res.status(400).json({ error: 'Valid workDate (YYYY-MM-DD) is required.' });
        return;
      }
      const cleanSchedIn =
        typeof scheduledTimeIn === 'string' && scheduledTimeIn.trim()
          ? scheduledTimeIn.trim()
          : null;
      const cleanSchedOut =
        typeof scheduledTimeOut === 'string' && scheduledTimeOut.trim()
          ? scheduledTimeOut.trim()
          : null;
      if (cleanSchedIn && !TIME_RE.test(cleanSchedIn)) {
        res.status(400).json({ error: 'Invalid Supposed Time In format (HH:MM).' });
        return;
      }
      if (cleanSchedOut && !TIME_RE.test(cleanSchedOut)) {
        res.status(400).json({ error: 'Invalid Supposed Time Out format (HH:MM).' });
        return;
      }
      const schedule = await getUserScheduleConfig(user.id);
      const calc = calculateAttendanceMetrics(
        {
          workDate,
          timeIn: timeIn || null,
          timeOut: timeOut || null,
          scheduledTimeIn: cleanSchedIn,
          scheduledTimeOut: cleanSchedOut,
          isRestDayOverride:
            typeof isRestDayOverride === 'boolean' ? isRestDayOverride : undefined,
          rawTimestamps: Array.isArray(rawTimestamps) ? rawTimestamps : [],
        },
        schedule,
      );
      const existing = await findExistingWorkDates(user.id, [workDate]);
      res.json({ row: { ...calc, isDuplicate: existing.has(workDate) } });
    } catch (error: unknown) {
      console.error('POST /api/processor/recalculate-row failed:', error);
      res.status(500).json({ error: 'Failed to recalculate attendance row.' });
    }
  });

  // Attendance Processor: Commit confirmed preview rows in a DB transaction
  app.post('/api/processor/commit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const { source, overwriteDuplicates, importId, items } = req.body ?? {};

      const validSources = new Set(['manual', 'excel', 'raw_paste', 'cfs']);
      const safeSource = validSources.has(source) ? source : 'raw_paste';

      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'No attendance records selected to save.' });
        return;
      }

      const sanitizedItems = [];
      for (const item of items) {
        if (!DATE_RE.test(String(item?.workDate ?? ''))) {
          res.status(400).json({ error: `Invalid work date: ${String(item?.workDate ?? '')}` });
          return;
        }
        if (item.timeIn && !ISO_TS_RE.test(String(item.timeIn))) {
          res.status(400).json({ error: `Invalid Time In for ${item.workDate}` });
          return;
        }
        if (item.timeOut && !ISO_TS_RE.test(String(item.timeOut))) {
          res.status(400).json({ error: `Invalid Time Out for ${item.workDate}` });
          return;
        }
        const cleanSchedIn =
          typeof item.scheduledTimeIn === 'string' && item.scheduledTimeIn.trim()
            ? item.scheduledTimeIn.trim()
            : null;
        const cleanSchedOut =
          typeof item.scheduledTimeOut === 'string' && item.scheduledTimeOut.trim()
            ? item.scheduledTimeOut.trim()
            : null;
        if (cleanSchedIn && !TIME_RE.test(cleanSchedIn)) {
          res.status(400).json({ error: `Invalid Supposed Time In for ${item.workDate}` });
          return;
        }
        if (cleanSchedOut && !TIME_RE.test(cleanSchedOut)) {
          res.status(400).json({ error: `Invalid Supposed Time Out for ${item.workDate}` });
          return;
        }
        sanitizedItems.push({
          workDate: String(item.workDate),
          timeIn: item.timeIn ? String(item.timeIn) : null,
          timeOut: item.timeOut ? String(item.timeOut) : null,
          scheduledTimeIn: cleanSchedIn,
          scheduledTimeOut: cleanSchedOut,
          isRestDayOverride:
            typeof item.isRestDayOverride === 'boolean' ? item.isRestDayOverride : undefined,
          notes: typeof item.notes === 'string' ? item.notes.trim() || null : null,
          rawTimestamps: Array.isArray(item.rawTimestamps)
            ? item.rawTimestamps
                .filter((r: unknown) => r && typeof r === 'object')
                .map((r: { raw?: string; iso?: string }) => ({
                  raw: String(r.raw ?? ''),
                  iso: String(r.iso ?? ''),
                }))
            : [],
        });
      }

      const result = await saveProcessedAttendanceBatch({
        userId: user.id,
        source: safeSource,
        overwriteDuplicates: Boolean(overwriteDuplicates),
        importId: Number.isInteger(importId) ? importId : null,
        actor: {
          id: user.id,
          email: user.email,
          role: user.role === 'admin' ? 'admin' : 'user',
        },
        items: sanitizedItems,
      });

      res.json(result);
    } catch (error: unknown) {
      if (error instanceof CutoffLockedError) {
        res.status(423).json({
          error: error.message,
          cutoffLocked: true,
          cutoffLabel: error.cutoffLabel,
        });
        return;
      }
      console.error('POST /api/processor/commit failed:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to commit attendance records.',
      });
    }
  });

  // Download sample attendance Excel file for testing & reference
  app.get('/api/processor/sample-excel', requireAuth, async (_req, res) => {
    const buffer = await buildSampleAttendanceWorkbook();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="sample_attendance_logs.xlsx"');
    res.send(buffer);
  });

  // Import history + authenticated original reference Excel download
  app.get('/api/imports', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const history = await db
        .select({
          id: importHistory.id,
          source: importHistory.source,
          bioId: importHistory.bioId,
          dateRangeStart: importHistory.dateRangeStart,
          dateRangeEnd: importHistory.dateRangeEnd,
          fileName: importHistory.fileName,
          hasFile: importHistory.storedFilePath,
          extractedTimestamps: importHistory.extractedTimestamps,
          processedRecords: importHistory.processedRecords,
          savedRecords: importHistory.savedRecords,
          duplicatesDetected: importHistory.duplicatesDetected,
          status: importHistory.status,
          errorMessage: importHistory.errorMessage,
          createdAt: importHistory.createdAt,
        })
        .from(importHistory)
        .where(eq(importHistory.userId, user.id))
        .orderBy(desc(importHistory.createdAt))
        .limit(25);

      res.json({
        imports: history.map((h) => ({
          ...h,
          hasFile: Boolean(h.hasFile),
        })),
      });
    } catch (error: unknown) {
      console.error('GET /api/imports failed:', error);
      res.status(500).json({ error: 'Unable to load import history.' });
    }
  });

  app.get('/api/imports/:id/file', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid import ID.' });
        return;
      }

      const [entry] = await db
        .select()
        .from(importHistory)
        .where(and(eq(importHistory.id, id), eq(importHistory.userId, user.id)));

      if (!entry || !entry.storedFilePath) {
        res.status(404).json({ error: 'Reference file not found.' });
        return;
      }

      const baseDir = getImportsStorageDir();
      const resolvedPath = path.resolve(baseDir, path.basename(entry.storedFilePath));
      if (!resolvedPath.startsWith(baseDir + path.sep)) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      const fileBuffer = await fs.readFile(resolvedPath);
      const downloadName = (entry.fileName || entry.storedFilePath).replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader(
        'Content-Type',
        downloadName.endsWith('.csv')
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.send(fileBuffer);
    } catch (error: unknown) {
      console.error('GET /api/imports/:id/file failed:', error);
      res.status(404).json({ error: 'Archived file is no longer available on disk.' });
    }
  });

  // CFS Integration: Save/Update encrypted credentials (separate from Attendance Tracker account)
  app.post('/api/cfs/credentials', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const cfsUsername =
        typeof req.body?.cfsUsername === 'string' ? req.body.cfsUsername.trim() : '';
      const cfsPassword =
        typeof req.body?.cfsPassword === 'string' ? req.body.cfsPassword : '';
      const bioId = typeof req.body?.bioId === 'string' ? req.body.bioId.trim() : '';

      if (bioId.length > 40) {
        res.status(400).json({ error: 'Bio ID must be 40 characters or fewer.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(cfsCredentials)
        .where(eq(cfsCredentials.userId, user.id));

      if (!existing && (!cfsUsername || !cfsPassword)) {
        res.status(400).json({ error: 'CFS Username and CFS Password are required.' });
        return;
      }

      const usernameEnc = cfsUsername ? encryptSecret(cfsUsername) : existing!.cfsUsernameEnc;
      const passwordEnc = cfsPassword ? encryptSecret(cfsPassword) : existing!.cfsPasswordEnc;
      const usernameHint = cfsUsername ? maskUsername(cfsUsername) : existing!.cfsUsernameHint;

      const activeKeyVersion = getActiveKeyVersion();
      const [saved] = await db
        .insert(cfsCredentials)
        .values({
          userId: user.id,
          cfsUsernameEnc: usernameEnc,
          cfsPasswordEnc: passwordEnc,
          cfsUsernameHint: usernameHint,
          bioId,
          keyVersion: activeKeyVersion,
          connectionStatus: 'untested',
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: cfsCredentials.userId,
          set: {
            cfsUsernameEnc: usernameEnc,
            cfsPasswordEnc: passwordEnc,
            cfsUsernameHint: usernameHint,
            bioId,
            keyVersion: activeKeyVersion,
            connectionStatus: 'untested',
            updatedAt: new Date(),
          },
        })
        .returning({
          id: cfsCredentials.id,
          cfsUsernameHint: cfsCredentials.cfsUsernameHint,
          bioId: cfsCredentials.bioId,
          connectionStatus: cfsCredentials.connectionStatus,
          lastTestedAt: cfsCredentials.lastTestedAt,
          lastRetrievalAt: cfsCredentials.lastRetrievalAt,
          lastRetrievalStatus: cfsCredentials.lastRetrievalStatus,
        });

      res.json({
        cfs: { ...saved, connected: true },
        cfsEncryptionConfigured: isPersistentEncryptionKeyConfigured(),
      });
    } catch (error: unknown) {
      console.error('POST /api/cfs/credentials failed:', error);
      res.status(500).json({ error: 'Unable to save encrypted CFS credentials.' });
    }
  });

  // CFS Integration: Test live connection against https://r2groupcfs.ph/login
  app.post('/api/cfs/test', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const [creds] = await db
        .select()
        .from(cfsCredentials)
        .where(eq(cfsCredentials.userId, user.id));

      if (!creds) {
        res.status(400).json({ error: 'No CFS account is configured yet. Save your CFS credentials first.' });
        return;
      }

      let username: string;
      let password: string;
      try {
        username = decryptSecret(creds.cfsUsernameEnc);
        password = decryptSecret(creds.cfsPasswordEnc);
      } catch {
        res.status(400).json({
          error:
            'Stored CFS credentials could not be decrypted (encryption key changed). Please update and re-save your CFS credentials.',
        });
        return;
      }

      const result = await authenticateCfsSession(username, password);
      const newStatus = result.ok ? 'connected' : 'failed';

      const [updated] = await db
        .update(cfsCredentials)
        .set({
          connectionStatus: newStatus,
          lastTestedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(cfsCredentials.userId, user.id))
        .returning({
          id: cfsCredentials.id,
          cfsUsernameHint: cfsCredentials.cfsUsernameHint,
          bioId: cfsCredentials.bioId,
          connectionStatus: cfsCredentials.connectionStatus,
          lastTestedAt: cfsCredentials.lastTestedAt,
          lastRetrievalAt: cfsCredentials.lastRetrievalAt,
          lastRetrievalStatus: cfsCredentials.lastRetrievalStatus,
        });

      res.json({
        ok: result.ok,
        message: result.message,
        requiresManualFallback: result.requiresManualFallback,
        cfs: { ...updated, connected: true },
      });
    } catch (error: unknown) {
      console.error('POST /api/cfs/test failed:', error);
      res.status(500).json({ error: 'CFS connection test failed unexpectedly.' });
    }
  });

  // CFS Integration: Disconnect CFS account
  app.delete('/api/cfs/credentials', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      await db.delete(cfsCredentials).where(eq(cfsCredentials.userId, user.id));
      res.json({
        cfs: {
          connected: false,
          cfsUsernameHint: '',
          bioId: '',
          connectionStatus: 'disconnected',
          lastTestedAt: null,
          lastRetrievalAt: null,
          lastRetrievalStatus: null,
        },
      });
    } catch (error: unknown) {
      console.error('DELETE /api/cfs/credentials failed:', error);
      res.status(500).json({ error: 'Unable to disconnect CFS account.' });
    }
  });

  // CFS Automatic Attendance Retrieval (fetches & previews — NEVER auto-saves records!)
  app.post('/api/cfs/fetch', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const bioId = typeof req.body?.bioId === 'string' ? req.body.bioId.trim() : '';
      const startDate = typeof req.body?.startDate === 'string' ? req.body.startDate.trim() : '';
      const endDate = typeof req.body?.endDate === 'string' ? req.body.endDate.trim() : '';

      if (!bioId) {
        res.status(400).json({ error: 'Bio ID is required.' });
        return;
      }
      if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate) || startDate > endDate) {
        res.status(400).json({ error: 'Provide a valid Start Date and End Date (Start <= End).' });
        return;
      }

      const [creds] = await db
        .select()
        .from(cfsCredentials)
        .where(eq(cfsCredentials.userId, user.id));

      if (!creds) {
        res.status(400).json({
          error: 'CFS account is not connected. Configure your CFS credentials in CFS Integration first.',
        });
        return;
      }

      let username: string;
      let password: string;
      try {
        username = decryptSecret(creds.cfsUsernameEnc);
        password = decryptSecret(creds.cfsPasswordEnc);
      } catch {
        res.status(400).json({
          error: 'Stored CFS credentials must be re-saved before fetching attendance.',
        });
        return;
      }

      const retrieval = await retrieveCfsAttendance({
        username,
        password,
        bioId,
        startDate,
        endDate,
      });

      if (!retrieval.ok) {
        await db
          .update(cfsCredentials)
          .set({
            connectionStatus: retrieval.requiresManualFallback ? creds.connectionStatus : 'failed',
            lastRetrievalAt: new Date(),
            lastRetrievalStatus: `Failed: ${retrieval.message.slice(0, 180)}`,
            updatedAt: new Date(),
          })
          .where(eq(cfsCredentials.userId, user.id));

        await db.insert(importHistory).values({
          userId: user.id,
          source: 'cfs',
          bioId,
          dateRangeStart: startDate,
          dateRangeEnd: endDate,
          fileName: retrieval.fileName ?? null,
          storedFilePath: retrieval.storedFilePath ?? null,
          status: 'failed',
          errorMessage: retrieval.message,
        });

        res.status(422).json({
          ok: false,
          error: retrieval.message,
          requiresManualFallback: retrieval.requiresManualFallback,
          warnings: retrieval.warnings,
        });
        return;
      }

      const schedule = await getUserScheduleConfig(user.id);
      const processed = processRawTimestamps(retrieval.extractedTimestamps, schedule);
      const existingDates = await findExistingWorkDates(
        user.id,
        processed.map((p) => p.workDate),
      );
      const preview = processed.map((item) => ({
        ...item,
        isDuplicate: existingDates.has(item.workDate),
      }));
      const duplicatesDetected = preview.filter((p) => p.isDuplicate).length;

      const [historyRow] = await db
        .insert(importHistory)
        .values({
          userId: user.id,
          source: 'cfs',
          bioId,
          dateRangeStart: startDate,
          dateRangeEnd: endDate,
          fileName: retrieval.fileName ?? null,
          storedFilePath: retrieval.storedFilePath ?? null,
          extractedTimestamps: retrieval.extractedTimestamps.length,
          processedRecords: preview.length,
          duplicatesDetected,
          status: 'previewed',
        })
        .returning();

      await db
        .update(cfsCredentials)
        .set({
          connectionStatus: 'connected',
          lastRetrievalAt: new Date(),
          lastRetrievalStatus: `Success (${preview.length} records previewed)`,
          updatedAt: new Date(),
        })
        .where(eq(cfsCredentials.userId, user.id));

      res.json({
        ok: true,
        source: 'cfs',
        importId: historyRow.id,
        message: retrieval.message,
        fileName: retrieval.fileName,
        bioId,
        dateRange: { startDate, endDate },
        extractedTimestamps: retrieval.extractedTimestamps.length,
        processedRecords: preview.length,
        duplicatesDetected,
        warnings: retrieval.warnings,
        preview,
      });
    } catch (error: unknown) {
      console.error('POST /api/cfs/fetch failed:', error);
      res.status(500).json({ error: 'CFS automatic retrieval encountered an unexpected error.' });
    }
  });

  // Payroll Cutoff Reports & Comparison
  app.get('/api/cutoffs/summary', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const firstCutoffEnd = await getUserFirstCutoffEnd(user.id);
      const today = getTodayManilaDate();
      const defaultCutoff = getCutoffForDate(today, firstCutoffEnd);

      const year = Number(req.query.year) || defaultCutoff.year;
      const month = Number(req.query.month) || defaultCutoff.month;
      const half: 1 | 2 = Number(req.query.half) === 2 ? 2 : Number(req.query.half) === 1 ? 1 : defaultCutoff.half;

      const sampleDay = half === 1 ? 1 : Math.min(firstCutoffEnd + 1, daysInMonth(year, month));
      const cutoff = getCutoffForDate(`${year}-${pad2(month)}-${pad2(sampleDay)}`, firstCutoffEnd);

      const records = await listAttendanceRecords({
        userId: user.id,
        startDate: cutoff.startDate,
        endDate: cutoff.endDate,
        sortDir: 'asc',
      });

      const summary = summarizeRecords(records, cutoff.startDate, cutoff.endDate);

      // Compare against previous cutoff (or requested comparison cutoff)
      const prevCutoff = shiftCutoff(cutoff.year, cutoff.month, cutoff.half, -1, firstCutoffEnd);
      const compareYear = Number(req.query.compareYear) || prevCutoff.year;
      const compareMonth = Number(req.query.compareMonth) || prevCutoff.month;
      const compareHalf: 1 | 2 =
        Number(req.query.compareHalf) === 1 || Number(req.query.compareHalf) === 2
          ? (Number(req.query.compareHalf) as 1 | 2)
          : prevCutoff.half;

      const cmpSampleDay =
        compareHalf === 1 ? 1 : Math.min(firstCutoffEnd + 1, daysInMonth(compareYear, compareMonth));
      const compareCutoff = getCutoffForDate(
        `${compareYear}-${pad2(compareMonth)}-${pad2(cmpSampleDay)}`,
        firstCutoffEnd,
      );
      const compareRecords = await listAttendanceRecords({
        userId: user.id,
        startDate: compareCutoff.startDate,
        endDate: compareCutoff.endDate,
        sortDir: 'asc',
      });
      const compareSummary = summarizeRecords(
        compareRecords,
        compareCutoff.startDate,
        compareCutoff.endDate,
      );

      const lockStatus = await getCutoffLockStatus(user.id, cutoff.year, cutoff.month, cutoff.half);

      res.json({
        cutoff,
        lockStatus,
        summary,
        records,
        compareCutoff,
        compareSummary,
      });
    } catch (error: unknown) {
      console.error('GET /api/cutoffs/summary failed:', error);
      res.status(500).json({ error: 'Unable to load cutoff summary.' });
    }
  });

  // Server-side Cutoff Report Excel export (.xlsx via ExcelJS)
  app.get('/api/cutoffs/export-excel', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const firstCutoffEnd = await getUserFirstCutoffEnd(user.id);
      const today = getTodayManilaDate();
      const defaultCutoff = getCutoffForDate(today, firstCutoffEnd);

      const year = Number(req.query.year) || defaultCutoff.year;
      const month = Number(req.query.month) || defaultCutoff.month;
      const half: 1 | 2 =
        Number(req.query.half) === 2 ? 2 : Number(req.query.half) === 1 ? 1 : defaultCutoff.half;

      const sampleDay = half === 1 ? 1 : Math.min(firstCutoffEnd + 1, daysInMonth(year, month));
      const cutoff = getCutoffForDate(`${year}-${pad2(month)}-${pad2(sampleDay)}`, firstCutoffEnd);

      const records = await listAttendanceRecords({
        userId: user.id,
        startDate: cutoff.startDate,
        endDate: cutoff.endDate,
        sortDir: 'asc',
      });
      const summary = summarizeRecords(records, cutoff.startDate, cutoff.endDate);

      const rows: Array<Array<string | number>> = [
        ['ChronoLog Payroll Cutoff Attendance Report'],
        ['Account', user.displayName || user.username],
        ['Cutoff Period', cutoff.label],
        ['Date Range', `${cutoff.startDate} to ${cutoff.endDate}`],
        [],
        ['Days Present', summary.daysPresent],
        ['Total Working Hours', Number(formatMinutesDecimal(summary.totalWorkingMinutes))],
        ['Total Valid Overtime (hrs)', Number(formatMinutesDecimal(summary.totalOvertimeMinutes))],
        ['Total Undertime (hrs)', Number(formatMinutesDecimal(summary.totalUndertimeMinutes))],
        ['Total Late Minutes', summary.totalLateMinutes],
        ['Total Rest-Day Work (hrs)', Number(formatMinutesDecimal(summary.totalRestDayMinutes))],
        ['Incomplete Attendance', summary.incompleteCount],
        [],
        [
          'Work Date',
          'Time In',
          'Time Out',
          'Overnight',
          'Working Hrs',
          'Valid OT (hrs)',
          'Before OT (min)',
          'After OT (min)',
          'Rest Day (hrs)',
          'Undertime (min)',
          'Late (min)',
          'Status',
          'Source',
        ],
        ...records.map((r) => [
          r.workDate,
          formatTimeDisplay(r.timeIn),
          formatTimeDisplay(r.timeOut),
          r.isOvernight ? 'Yes' : 'No',
          Number(formatMinutesDecimal(r.workingMinutes)),
          Number(formatMinutesDecimal(r.validOvertimeMinutes)),
          r.beforeScheduleOtMinutes,
          r.afterScheduleOtMinutes,
          Number(formatMinutesDecimal(r.restDayMinutes)),
          r.undertimeMinutes,
          r.lateMinutes,
          r.status,
          r.source,
        ]),
      ];

      const buffer = await buildWorkbookFromRows(`Cutoff_${cutoff.key}`, rows);
      const exportFileName = `Attendance_Cutoff_${cutoff.key}.xlsx`;

      await recordExportHistory({
        userId: user.id,
        generatedByUserId: user.id,
        generatedByEmail: user.email,
        exportType: 'cutoff_excel',
        fileName: exportFileName,
        cutoffLabel: cutoff.label,
        dateRangeStart: cutoff.startDate,
        dateRangeEnd: cutoff.endDate,
        recordCount: records.length,
        totalMinutes: summary.totalWorkingMinutes,
        metadata: { year: cutoff.year, month: cutoff.month, half: cutoff.half, key: cutoff.key },
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${exportFileName}"`,
      );
      res.send(buffer);
    } catch (error: unknown) {
      console.error('GET /api/cutoffs/export-excel failed:', error);
      res.status(500).json({ error: 'Unable to export Excel report.' });
    }
  });

  // OT Forms & Rest Day OT Form Preview
  app.get('/api/ot-forms/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
      const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';

      if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate) || startDate > endDate) {
        res.status(400).json({ error: 'Provide a valid Start Date and End Date (Start <= End).' });
        return;
      }

      const schedule = await getUserScheduleConfig(user.id);
      const records = await listAttendanceRecords({
        userId: user.id,
        startDate,
        endDate,
        sortDir: 'asc',
      });

      const evaluation = evaluateOtFormRows(records, schedule);
      res.json({
        startDate,
        endDate,
        evaluation,
      });
    } catch (error: unknown) {
      console.error('GET /api/ot-forms/preview failed:', error);
      res.status(500).json({ error: 'Unable to evaluate overtime forms for this range.' });
    }
  });

  // OT Forms & Rest Day OT Form Excel Export (.xlsx)
  app.post('/api/ot-forms/export', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const { kind, startDate, endDate, cutoffLabel, selectedRecordIds, metadata } = req.body ?? {};

      if (kind !== 'ot' && kind !== 'rdot') {
        res.status(400).json({ error: 'Form type must be "ot" or "rdot".' });
        return;
      }
      if (
        typeof startDate !== 'string' ||
        typeof endDate !== 'string' ||
        !DATE_RE.test(startDate) ||
        !DATE_RE.test(endDate) ||
        startDate > endDate
      ) {
        res.status(400).json({ error: 'Provide a valid Start Date and End Date.' });
        return;
      }

      const schedule = await getUserScheduleConfig(user.id);
      const records = await listAttendanceRecords({
        userId: user.id,
        startDate,
        endDate,
        sortDir: 'asc',
      });

      const evaluation = evaluateOtFormRows(records, schedule);
      const idFilter =
        Array.isArray(selectedRecordIds) && selectedRecordIds.length > 0
          ? new Set(selectedRecordIds.map((v: unknown) => Number(v)).filter(Number.isInteger))
          : null;

      const qualifyingRows = evaluation.rows.filter((row) => {
        const matchesKind = kind === 'ot' ? row.qualifiesForOtForm : row.qualifiesForRdotForm;
        if (!matchesKind) return false;
        if (idFilter && !idFilter.has(row.id)) return false;
        return true;
      });

      if (qualifyingRows.length === 0) {
        res.status(400).json({
          error:
            kind === 'ot'
              ? 'No qualifying regular overtime shifts found for the selected period.'
              : 'No qualifying rest-day attendance shifts found for the selected period.',
        });
        return;
      }

      const defaultDateFiled = getFilingDateAfterCutoff(endDate);
      const rawDateFiled =
        typeof metadata?.dateFiled === 'string' && DATE_RE.test(metadata.dateFiled)
          ? metadata.dateFiled
          : defaultDateFiled;

      const meta = {
        employeeName:
          typeof metadata?.employeeName === 'string' && metadata.employeeName.trim()
            ? metadata.employeeName.trim().slice(0, 100)
            : user.displayName || user.username,
        position:
          typeof metadata?.position === 'string' && metadata.position.trim()
            ? metadata.position.trim().slice(0, 100)
            : user.position || '',
        dateFiled: rawDateFiled,
        supervisorName:
          typeof metadata?.supervisorName === 'string' && metadata.supervisorName.trim()
            ? metadata.supervisorName.trim().slice(0, 100)
            : user.supervisorName || DEFAULT_SUPERVISOR_NAME,
        otPurpose: 'Need AM Support',
        rdotPurpose:
          typeof metadata?.rdotPurpose === 'string' && metadata.rdotPurpose.trim()
            ? metadata.rdotPurpose.trim().slice(0, 200)
            : 'Due to understaff',
        actualJobDone:
          typeof metadata?.actualJobDone === 'string'
            ? metadata.actualJobDone.trim().slice(0, 240)
            : '',
      };

      const safeCutoffLabel =
        typeof cutoffLabel === 'string' && cutoffLabel.trim()
          ? cutoffLabel.trim().slice(0, 80)
          : `${startDate} to ${endDate}`;

      const buffer = await buildOtFormWorkbook({
        kind,
        rows: qualifyingRows,
        meta,
        cutoffLabel: safeCutoffLabel,
        startDate,
        endDate,
      });

      const fileName = buildOtFormFilename(kind, startDate, endDate);
      const totalFormMinutes = qualifyingRows.reduce(
        (acc, row) => acc + (kind === 'ot' ? row.regularFormOtMinutes : row.restDayCreditedMinutes),
        0,
      );

      await recordExportHistory({
        userId: user.id,
        generatedByUserId: user.id,
        generatedByEmail: user.email,
        exportType: kind === 'ot' ? 'ot_form' : 'rdot_form',
        fileName,
        cutoffLabel: safeCutoffLabel,
        dateRangeStart: startDate,
        dateRangeEnd: endDate,
        recordCount: qualifyingRows.length,
        totalMinutes: totalFormMinutes,
        metadata: { kind, dateFiled: rawDateFiled, employeeName: meta.employeeName },
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('X-Export-Filename', fileName);
      res.send(buffer);
    } catch (error: unknown) {
      console.error('POST /api/ot-forms/export failed:', error);
      res.status(500).json({ error: 'Unable to generate Excel OT form.' });
    }
  });

  // Phase 3: Attendance Anomaly Center (User-scoped)
  app.get('/api/anomalies', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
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

      const result = await listUserAnomalies(user.id, {
        startDate,
        endDate,
        anomalyCode,
        status,
        q,
      });
      res.json(result);
    } catch (error: unknown) {
      console.error('GET /api/anomalies failed:', error);
      res.status(500).json({ error: 'Unable to load attendance anomalies.' });
    }
  });

  app.post('/api/anomalies/:recordId/resolve', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const recordId = Number(req.params.recordId);
      if (!Number.isInteger(recordId) || recordId <= 0) {
        res.status(400).json({ error: 'Invalid attendance record ID.' });
        return;
      }

      const anomalyCode = typeof req.body?.anomalyCode === 'string' ? req.body.anomalyCode.trim() : '';
      const status = typeof req.body?.status === 'string' ? req.body.status.trim() : 'resolved';
      const resolutionNote =
        typeof req.body?.resolutionNote === 'string' ? req.body.resolutionNote.trim() : null;

      if (!(VALID_ANOMALY_CODES as string[]).includes(anomalyCode)) {
        res.status(400).json({ error: 'Invalid anomaly type.' });
        return;
      }
      if (!(VALID_ANOMALY_STATUSES as string[]).includes(status)) {
        res.status(400).json({ error: 'Status must be open, resolved, or dismissed.' });
        return;
      }

      const { saved } = await updateAnomalyResolution({
        targetUserId: user.id,
        attendanceRecordId: recordId,
        anomalyCode: anomalyCode as AnomalyCode,
        status: status as AnomalyResolutionStatus,
        resolutionNote,
        actor: { id: user.id, email: user.email },
      });

      res.json({ resolution: saved });
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes('not found')) {
        res.status(404).json({ error: error.message });
        return;
      }
      console.error('POST /api/anomalies/:recordId/resolve failed:', error);
      res.status(500).json({ error: 'Unable to update anomaly status.' });
    }
  });

  // Phase 3: Export History (User-scoped)
  app.get('/api/exports', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const exportType = typeof req.query.exportType === 'string' ? req.query.exportType : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const exportsList = await listUserExportHistory(user.id, { exportType, q });
      res.json({ exports: exportsList });
    } catch (error: unknown) {
      console.error('GET /api/exports failed:', error);
      res.status(500).json({ error: 'Unable to load export history.' });
    }
  });

  // Phase 3: Smart Notification Center (User-scoped)
  app.get('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const unreadOnly = req.query.unreadOnly === 'true';
      const result = await listUserNotifications(user.id, unreadOnly);
      res.json(result);
    } catch (error: unknown) {
      console.error('GET /api/notifications failed:', error);
      res.status(500).json({ error: 'Unable to load notifications.' });
    }
  });

  app.post('/api/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid notification ID.' });
        return;
      }
      const updated = await markNotificationRead(user.id, id);
      if (!updated) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
      }
      res.json({ notification: updated });
    } catch (error: unknown) {
      console.error('POST /api/notifications/:id/read failed:', error);
      res.status(500).json({ error: 'Unable to mark notification as read.' });
    }
  });

  app.post('/api/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      await markAllNotificationsRead(user.id);
      res.json({ ok: true });
    } catch (error: unknown) {
      console.error('POST /api/notifications/read-all failed:', error);
      res.status(500).json({ error: 'Unable to mark notifications as read.' });
    }
  });

  // Monthly Attendance Calendar
  app.get('/api/calendar', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await resolveCurrentUser(req);
      const today = getTodayManilaDate();
      const [todayY, todayM] = today.split('-').map(Number);

      const year = Math.min(2100, Math.max(2000, Number(req.query.year) || todayY));
      const month = Math.min(12, Math.max(1, Number(req.query.month) || todayM));
      const totalDays = daysInMonth(year, month);
      const startDate = `${year}-${pad2(month)}-01`;
      const endDate = `${year}-${pad2(month)}-${pad2(totalDays)}`;

      const schedule = await getUserScheduleConfig(user.id);
      const records = await listAttendanceRecords({
        userId: user.id,
        startDate,
        endDate,
        sortDir: 'asc',
      });

      const byDate = new Map(records.map((r) => [r.workDate, r]));
      const days = [];
      for (let d = 1; d <= totalDays; d++) {
        const workDate = `${year}-${pad2(month)}-${pad2(d)}`;
        const weekday = dayOfWeekFromDateStr(workDate);
        const isScheduledRestDay = schedule.restDays.includes(weekday);
        const record = byDate.get(workDate) ?? null;

        let indicator: 'present' | 'late' | 'incomplete' | 'rest_day' | 'absent' | 'upcoming' =
          'upcoming';

        if (record) {
          if (record.status === 'Incomplete') indicator = 'incomplete';
          else if (record.isRestDay) indicator = 'rest_day';
          else if (record.lateMinutes > 0) indicator = 'late';
          else if (record.status === 'Absent') indicator = 'absent';
          else indicator = 'present';
        } else if (isScheduledRestDay) {
          indicator = 'rest_day';
        } else if (workDate < today) {
          indicator = 'absent';
        }

        days.push({
          workDate,
          day: d,
          weekday,
          isScheduledRestDay,
          indicator,
          record,
        });
      }

      res.json({ year, month, today, restDays: schedule.restDays, days });
    } catch (error: unknown) {
      console.error('GET /api/calendar failed:', error);
      res.status(500).json({ error: 'Unable to load monthly calendar.' });
    }
  });

  // Mount Vite middleware in development or static dist in production
  const isProd = process.env['NODE_ENV'] === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env['PORT']) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`ChronoLog Attendance Tracker server listening on http://0.0.0.0:${port}`);
    // Non-blocking daily encrypted backup check (Asia/Manila) + periodic 6h check
    void ensureDailyScheduledBackup();
    const timer = setInterval(() => {
      void ensureDailyScheduledBackup();
    }, 6 * 60 * 60 * 1000);
    timer.unref();
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
