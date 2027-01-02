import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  attendanceAnomalies,
  attendanceRecords,
  cutoffPeriods,
  exportHistory,
  importHistory,
  notifications,
  rawAttendanceLogs,
  users,
  workSchedules,
} from '../db/schema.ts';
import {
  getUserFirstCutoffEnd,
  getUserLockedCutoffPeriods,
  getUserScheduleConfig,
  toScheduleConfig,
} from '../db/queries.ts';
import {
  DEFAULT_WORK_SCHEDULE,
  getCutoffForDate,
  getTodayManilaDate,
  type WorkScheduleConfig,
} from '../shared/attendanceEngine.ts';
import {
  ANOMALY_TYPE_LABELS,
  detectAnomaliesForRecords,
  type AnomalyCode,
  type AnomalyResolutionStatus,
  type AnomalySeverity,
} from '../shared/anomalyEngine.ts';

export const VALID_EMPLOYMENT_STATUSES = [
  'active',
  'probationary',
  'contract',
  'on_leave',
  'inactive',
] as const;

export type EmploymentStatus = (typeof VALID_EMPLOYMENT_STATUSES)[number];

export const VALID_ANOMALY_CODES = Object.keys(ANOMALY_TYPE_LABELS) as AnomalyCode[];
export const VALID_ANOMALY_STATUSES: AnomalyResolutionStatus[] = ['open', 'resolved', 'dismissed'];

export interface EnrichedAnomalyItem {
  key: string;
  attendanceRecordId: number;
  userId: number;
  userEmail?: string;
  userName?: string | null;
  username?: string;
  workDate: string;
  timeIn: string | null;
  timeOut: string | null;
  recordStatus: string;
  workingMinutes: number;
  validOvertimeMinutes: number;
  isRestDay: boolean;
  isCutoffLocked: boolean;
  lockedCutoffLabel: string | null;
  anomalyCode: AnomalyCode;
  label: string;
  severity: AnomalySeverity;
  description: string;
  details: string;
  rawPunchCount: number;
  resolutionStatus: AnomalyResolutionStatus;
  resolutionNote: string | null;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
}

const SEVERITY_ORDER: Record<AnomalySeverity, number> = { high: 0, medium: 1, low: 2 };
const STATUS_ORDER: Record<AnomalyResolutionStatus, number> = { open: 0, resolved: 1, dismissed: 2 };

export async function listUserAnomalies(
  userId: number,
  filters?: {
    startDate?: string;
    endDate?: string;
    anomalyCode?: string;
    status?: string;
    q?: string;
  },
): Promise<{
  anomalies: EnrichedAnomalyItem[];
  summary: {
    total: number;
    open: number;
    resolved: number;
    dismissed: number;
    highSeverityOpen: number;
  };
}> {
  const conditions = [eq(attendanceRecords.userId, userId)];
  if (filters?.startDate) conditions.push(gte(attendanceRecords.workDate, filters.startDate));
  if (filters?.endDate) conditions.push(lte(attendanceRecords.workDate, filters.endDate));

  const [records, schedule, lockedCutoffs] = await Promise.all([
    db
      .select()
      .from(attendanceRecords)
      .where(and(...conditions))
      .orderBy(desc(attendanceRecords.workDate))
      .limit(350),
    getUserScheduleConfig(userId),
    getUserLockedCutoffPeriods(userId),
  ]);

  if (records.length === 0) {
    return {
      anomalies: [],
      summary: { total: 0, open: 0, resolved: 0, dismissed: 0, highSeverityOpen: 0 },
    };
  }

  const recordIds = records.map((r) => r.id);
  const [rawLogs, resolutionRows] = await Promise.all([
    db
      .select({
        id: rawAttendanceLogs.id,
        attendanceRecordId: rawAttendanceLogs.attendanceRecordId,
        rawTimestamp: rawAttendanceLogs.rawTimestamp,
        parsedIso: rawAttendanceLogs.parsedIso,
        source: rawAttendanceLogs.source,
      })
      .from(rawAttendanceLogs)
      .where(and(eq(rawAttendanceLogs.userId, userId), inArray(rawAttendanceLogs.attendanceRecordId, recordIds))),
    db
      .select()
      .from(attendanceAnomalies)
      .where(and(eq(attendanceAnomalies.userId, userId), inArray(attendanceAnomalies.attendanceRecordId, recordIds))),
  ]);

  const recordMap = new Map(records.map((r) => [r.id, r]));
  const resMap = new Map(
    resolutionRows.map((row) => [`${row.attendanceRecordId}:${row.anomalyCode}`, row]),
  );

  const detected = detectAnomaliesForRecords(records, rawLogs, schedule);

  const allEnriched: EnrichedAnomalyItem[] = detected.map((item) => {
    const rec = recordMap.get(item.attendanceRecordId)!;
    const saved = resMap.get(`${item.attendanceRecordId}:${item.anomalyCode}`);
    const lockHit = lockedCutoffs.find(
      (c) => rec.workDate >= c.startDate && rec.workDate <= c.endDate,
    );
    const resolutionStatus: AnomalyResolutionStatus =
      saved?.status === 'resolved' || saved?.status === 'dismissed' ? saved.status : 'open';

    return {
      key: `${item.attendanceRecordId}:${item.anomalyCode}`,
      attendanceRecordId: item.attendanceRecordId,
      userId: item.userId,
      workDate: item.workDate,
      timeIn: rec.timeIn,
      timeOut: rec.timeOut,
      recordStatus: rec.status,
      workingMinutes: rec.workingMinutes,
      validOvertimeMinutes: rec.validOvertimeMinutes,
      isRestDay: rec.isRestDay,
      isCutoffLocked: Boolean(lockHit),
      lockedCutoffLabel: lockHit?.label ?? null,
      anomalyCode: item.anomalyCode,
      label: item.label,
      severity: item.severity,
      description: item.description,
      details: item.details,
      rawPunchCount: item.rawPunchCount,
      resolutionStatus,
      resolutionNote: saved?.resolutionNote ?? null,
      resolvedByEmail: saved?.resolvedByEmail ?? null,
      resolvedAt: saved?.resolvedAt ? saved.resolvedAt.toISOString() : null,
    };
  });

  const summary = {
    total: allEnriched.length,
    open: allEnriched.filter((a) => a.resolutionStatus === 'open').length,
    resolved: allEnriched.filter((a) => a.resolutionStatus === 'resolved').length,
    dismissed: allEnriched.filter((a) => a.resolutionStatus === 'dismissed').length,
    highSeverityOpen: allEnriched.filter((a) => a.resolutionStatus === 'open' && a.severity === 'high')
      .length,
  };

  let filtered = allEnriched;
  if (filters?.anomalyCode && filters.anomalyCode !== 'all') {
    filtered = filtered.filter((a) => a.anomalyCode === filters.anomalyCode);
  }
  if (filters?.status && filters.status !== 'all') {
    filtered = filtered.filter((a) => a.resolutionStatus === filters.status);
  }
  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    filtered = filtered.filter(
      (a) =>
        a.workDate.toLowerCase().includes(q) ||
        a.label.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.details.toLowerCase().includes(q) ||
        (a.resolutionNote && a.resolutionNote.toLowerCase().includes(q)),
    );
  }

  filtered.sort((a, b) => {
    const st = STATUS_ORDER[a.resolutionStatus] - STATUS_ORDER[b.resolutionStatus];
    if (st !== 0) return st;
    const sev = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sev !== 0) return sev;
    return b.workDate.localeCompare(a.workDate);
  });

  return { anomalies: filtered, summary };
}

export async function listAdminAnomalies(filters?: {
  userId?: number;
  startDate?: string;
  endDate?: string;
  anomalyCode?: string;
  status?: string;
  q?: string;
}): Promise<{
  anomalies: EnrichedAnomalyItem[];
  summary: {
    total: number;
    open: number;
    resolved: number;
    dismissed: number;
    highSeverityOpen: number;
  };
}> {
  const userRows = filters?.userId
    ? await db.select().from(users).where(eq(users.id, filters.userId))
    : await db.select().from(users).orderBy(desc(users.createdAt)).limit(100);

  if (userRows.length === 0) {
    return {
      anomalies: [],
      summary: { total: 0, open: 0, resolved: 0, dismissed: 0, highSeverityOpen: 0 },
    };
  }

  const userIds = userRows.map((u) => u.id);
  const userMap = new Map(userRows.map((u) => [u.id, u]));

  const recConditions = [inArray(attendanceRecords.userId, userIds)];
  if (filters?.startDate) recConditions.push(gte(attendanceRecords.workDate, filters.startDate));
  if (filters?.endDate) recConditions.push(lte(attendanceRecords.workDate, filters.endDate));

  // Batched parallel queries (eliminates N+1 per-user loop)
  const [allRecords, allSchedules, allLockedCutoffs] = await Promise.all([
    db
      .select()
      .from(attendanceRecords)
      .where(and(...recConditions))
      .orderBy(desc(attendanceRecords.workDate))
      .limit(1500),
    db.select().from(workSchedules).where(inArray(workSchedules.userId, userIds)),
    db
      .select()
      .from(cutoffPeriods)
      .where(and(inArray(cutoffPeriods.userId, userIds), eq(cutoffPeriods.isLocked, true))),
  ]);

  if (allRecords.length === 0) {
    return {
      anomalies: [],
      summary: { total: 0, open: 0, resolved: 0, dismissed: 0, highSeverityOpen: 0 },
    };
  }

  const recordIds = allRecords.map((r) => r.id);
  const [allRawLogs, allResolutionRows] = await Promise.all([
    db
      .select({
        id: rawAttendanceLogs.id,
        userId: rawAttendanceLogs.userId,
        attendanceRecordId: rawAttendanceLogs.attendanceRecordId,
        rawTimestamp: rawAttendanceLogs.rawTimestamp,
        parsedIso: rawAttendanceLogs.parsedIso,
        source: rawAttendanceLogs.source,
      })
      .from(rawAttendanceLogs)
      .where(inArray(rawAttendanceLogs.attendanceRecordId, recordIds)),
    db
      .select()
      .from(attendanceAnomalies)
      .where(inArray(attendanceAnomalies.attendanceRecordId, recordIds)),
  ]);

  const scheduleByUser = new Map<number, WorkScheduleConfig>(
    allSchedules.map((s) => [s.userId, toScheduleConfig(s)]),
  );
  const lockedByUser = new Map<number, typeof allLockedCutoffs>();
  for (const cp of allLockedCutoffs) {
    const arr = lockedByUser.get(cp.userId) ?? [];
    arr.push(cp);
    lockedByUser.set(cp.userId, arr);
  }
  const recordsByUser = new Map<number, typeof allRecords>();
  for (const rec of allRecords) {
    const arr = recordsByUser.get(rec.userId) ?? [];
    arr.push(rec);
    recordsByUser.set(rec.userId, arr);
  }
  const rawLogsByUser = new Map<number, typeof allRawLogs>();
  for (const log of allRawLogs) {
    const arr = rawLogsByUser.get(log.userId) ?? [];
    arr.push(log);
    rawLogsByUser.set(log.userId, arr);
  }

  const recordMap = new Map(allRecords.map((r) => [r.id, r]));
  const resMap = new Map(
    allResolutionRows.map((row) => [`${row.attendanceRecordId}:${row.anomalyCode}`, row]),
  );

  const allItems: EnrichedAnomalyItem[] = [];
  const summary = { total: 0, open: 0, resolved: 0, dismissed: 0, highSeverityOpen: 0 };

  for (const [uid, uRecords] of recordsByUser.entries()) {
    const u = userMap.get(uid);
    if (!u) continue;
    const schedule = scheduleByUser.get(uid) ?? DEFAULT_WORK_SCHEDULE;
    const userLocked = lockedByUser.get(uid) ?? [];
    const uRawLogs = rawLogsByUser.get(uid) ?? [];
    const detected = detectAnomaliesForRecords(uRecords, uRawLogs, schedule);

    for (const item of detected) {
      const rec = recordMap.get(item.attendanceRecordId)!;
      const saved = resMap.get(`${item.attendanceRecordId}:${item.anomalyCode}`);
      const lockHit = userLocked.find(
        (c) => rec.workDate >= c.startDate && rec.workDate <= c.endDate,
      );
      const resolutionStatus: AnomalyResolutionStatus =
        saved?.status === 'resolved' || saved?.status === 'dismissed' ? saved.status : 'open';

      summary.total += 1;
      if (resolutionStatus === 'open') {
        summary.open += 1;
        if (item.severity === 'high') summary.highSeverityOpen += 1;
      } else if (resolutionStatus === 'resolved') {
        summary.resolved += 1;
      } else {
        summary.dismissed += 1;
      }

      if (filters?.anomalyCode && filters.anomalyCode !== 'all' && item.anomalyCode !== filters.anomalyCode) {
        continue;
      }
      if (filters?.status && filters.status !== 'all' && resolutionStatus !== filters.status) {
        continue;
      }

      allItems.push({
        key: `${item.attendanceRecordId}:${item.anomalyCode}`,
        attendanceRecordId: item.attendanceRecordId,
        userId: item.userId,
        userEmail: u.email,
        userName: u.displayName,
        username: u.username,
        workDate: item.workDate,
        timeIn: rec.timeIn,
        timeOut: rec.timeOut,
        recordStatus: rec.status,
        workingMinutes: rec.workingMinutes,
        validOvertimeMinutes: rec.validOvertimeMinutes,
        isRestDay: rec.isRestDay,
        isCutoffLocked: Boolean(lockHit),
        lockedCutoffLabel: lockHit?.label ?? null,
        anomalyCode: item.anomalyCode,
        label: item.label,
        severity: item.severity,
        description: item.description,
        details: item.details,
        rawPunchCount: item.rawPunchCount,
        resolutionStatus,
        resolutionNote: saved?.resolutionNote ?? null,
        resolvedByEmail: saved?.resolvedByEmail ?? null,
        resolvedAt: saved?.resolvedAt ? saved.resolvedAt.toISOString() : null,
      });
    }
  }

  let filtered = allItems;
  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    filtered = filtered.filter(
      (a) =>
        a.workDate.toLowerCase().includes(q) ||
        a.label.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        (a.userEmail && a.userEmail.toLowerCase().includes(q)) ||
        (a.userName && a.userName.toLowerCase().includes(q)) ||
        (a.username && a.username.toLowerCase().includes(q)) ||
        (a.resolutionNote && a.resolutionNote.toLowerCase().includes(q)),
    );
  }

  filtered.sort((a, b) => {
    const st = STATUS_ORDER[a.resolutionStatus] - STATUS_ORDER[b.resolutionStatus];
    if (st !== 0) return st;
    const sev = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sev !== 0) return sev;
    return b.workDate.localeCompare(a.workDate);
  });

  return { anomalies: filtered.slice(0, 300), summary };
}

export async function updateAnomalyResolution(params: {
  targetUserId: number;
  attendanceRecordId: number;
  anomalyCode: AnomalyCode;
  status: AnomalyResolutionStatus;
  resolutionNote?: string | null;
  actor: { id: number; email: string };
}) {
  const [record] = await db
    .select()
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.id, params.attendanceRecordId),
        eq(attendanceRecords.userId, params.targetUserId),
      ),
    )
    .limit(1);

  if (!record) {
    throw new Error('Attendance record not found.');
  }

  const now = new Date();
  const isClosed = params.status === 'resolved' || params.status === 'dismissed';
  const cleanNote = params.resolutionNote?.trim().slice(0, 400) || null;

  const [saved] = await db
    .insert(attendanceAnomalies)
    .values({
      userId: params.targetUserId,
      attendanceRecordId: params.attendanceRecordId,
      anomalyCode: params.anomalyCode,
      status: params.status,
      resolvedByUserId: isClosed ? params.actor.id : null,
      resolvedByEmail: isClosed ? params.actor.email : null,
      resolutionNote: cleanNote,
      resolvedAt: isClosed ? now : null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [attendanceAnomalies.attendanceRecordId, attendanceAnomalies.anomalyCode],
      set: {
        status: params.status,
        resolvedByUserId: isClosed ? params.actor.id : null,
        resolvedByEmail: isClosed ? params.actor.email : null,
        resolutionNote: cleanNote,
        resolvedAt: isClosed ? now : null,
        updatedAt: now,
      },
    })
    .returning();

  return { saved, record };
}

/* ============================================================================
 * EXPORT HISTORY SERVICE
 * ========================================================================== */

export async function recordExportHistory(entry: {
  userId: number;
  generatedByUserId: number | null;
  generatedByEmail: string;
  exportType: 'cutoff_excel' | 'ot_form' | 'rdot_form' | 'audit_excel';
  fileName: string;
  cutoffPeriodId?: number | null;
  cutoffLabel?: string | null;
  dateRangeStart?: string | null;
  dateRangeEnd?: string | null;
  recordCount?: number;
  totalMinutes?: number;
  status?: 'completed' | 'failed';
  metadata?: Record<string, unknown> | null;
}) {
  try {
    await db.insert(exportHistory).values({
      userId: entry.userId,
      generatedByUserId: entry.generatedByUserId,
      generatedByEmail: entry.generatedByEmail,
      exportType: entry.exportType,
      fileName: entry.fileName.slice(0, 220),
      cutoffPeriodId: entry.cutoffPeriodId ?? null,
      cutoffLabel: entry.cutoffLabel?.slice(0, 120) ?? null,
      dateRangeStart: entry.dateRangeStart ?? null,
      dateRangeEnd: entry.dateRangeEnd ?? null,
      recordCount: Math.max(0, entry.recordCount ?? 0),
      totalMinutes: Math.max(0, entry.totalMinutes ?? 0),
      status: entry.status ?? 'completed',
      metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
    });
  } catch (err) {
    console.warn('Failed to record export history entry:', err);
  }
}

export async function listUserExportHistory(
  userId: number,
  filters?: { exportType?: string; q?: string },
) {
  const conditions = [eq(exportHistory.userId, userId)];
  if (filters?.exportType && filters.exportType !== 'all') {
    conditions.push(eq(exportHistory.exportType, filters.exportType));
  }

  let rows = await db
    .select()
    .from(exportHistory)
    .where(and(...conditions))
    .orderBy(desc(exportHistory.createdAt))
    .limit(150);

  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.fileName.toLowerCase().includes(q) ||
        (r.cutoffLabel && r.cutoffLabel.toLowerCase().includes(q)) ||
        r.exportType.toLowerCase().includes(q),
    );
  }

  return rows;
}

export async function listAdminExportHistory(filters?: {
  userId?: number;
  exportType?: string;
  q?: string;
}) {
  const conditions = [];
  if (filters?.userId) conditions.push(eq(exportHistory.userId, filters.userId));
  if (filters?.exportType && filters.exportType !== 'all') {
    conditions.push(eq(exportHistory.exportType, filters.exportType));
  }

  let rows = await db
    .select({
      id: exportHistory.id,
      userId: exportHistory.userId,
      userEmail: users.email,
      userName: users.displayName,
      username: users.username,
      generatedByEmail: exportHistory.generatedByEmail,
      exportType: exportHistory.exportType,
      fileName: exportHistory.fileName,
      cutoffPeriodId: exportHistory.cutoffPeriodId,
      cutoffLabel: exportHistory.cutoffLabel,
      dateRangeStart: exportHistory.dateRangeStart,
      dateRangeEnd: exportHistory.dateRangeEnd,
      recordCount: exportHistory.recordCount,
      totalMinutes: exportHistory.totalMinutes,
      status: exportHistory.status,
      metadata: exportHistory.metadata,
      createdAt: exportHistory.createdAt,
    })
    .from(exportHistory)
    .innerJoin(users, eq(exportHistory.userId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(exportHistory.createdAt))
    .limit(200);

  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.fileName.toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q) ||
        (r.userName && r.userName.toLowerCase().includes(q)) ||
        (r.cutoffLabel && r.cutoffLabel.toLowerCase().includes(q)) ||
        r.generatedByEmail.toLowerCase().includes(q),
    );
  }

  return rows;
}

/* ============================================================================
 * SMART NOTIFICATIONS SERVICE
 * ========================================================================== */

export async function createUserNotification(params: {
  userId: number;
  category:
    | 'incomplete_attendance'
    | 'import_failed'
    | 'cutoff_deadline'
    | 'account_change'
    | 'cutoff_lock'
    | 'system';
  severity?: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  actionTarget?: 'anomalies' | 'records' | 'reports' | 'exports' | 'cfs' | 'settings' | 'account';
  dedupeKey?: string | null;
}) {
  try {
    const values = {
      userId: params.userId,
      category: params.category,
      severity: params.severity ?? 'info',
      title: params.title.slice(0, 140),
      message: params.message.slice(0, 480),
      actionTarget: params.actionTarget ?? null,
      dedupeKey: params.dedupeKey ?? null,
    };

    if (params.dedupeKey) {
      await db
        .insert(notifications)
        .values(values)
        .onConflictDoNothing({
          target: [notifications.userId, notifications.dedupeKey],
        });
    } else {
      await db.insert(notifications).values(values);
    }
  } catch (err) {
    console.warn('Failed to create notification:', err);
  }
}

function diffDaysYmd(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const da = Date.UTC(ay, am - 1, ad);
  const dbTime = Date.UTC(by, bm - 1, bd);
  return Math.round((dbTime - da) / (24 * 60 * 60 * 1000));
}

const lastNotifSyncByUser = new Map<number, number>();
const NOTIF_SYNC_THROTTLE_MS = 60 * 1000;

export async function syncSmartNotificationsForUser(userId: number) {
  const nowMs = Date.now();
  const prevSync = lastNotifSyncByUser.get(userId) ?? 0;
  if (nowMs - prevSync < NOTIF_SYNC_THROTTLE_MS) {
    return;
  }
  if (lastNotifSyncByUser.size > 5000) {
    lastNotifSyncByUser.clear();
  }
  lastNotifSyncByUser.set(userId, nowMs);

  const today = getTodayManilaDate();
  const firstCutoffEnd = await getUserFirstCutoffEnd(userId);
  const currentCutoff = getCutoffForDate(today, firstCutoffEnd);

  const [incompleteRows, recentFailedRows] = await Promise.all([
    db
      .select({ id: attendanceRecords.id, workDate: attendanceRecords.workDate })
      .from(attendanceRecords)
      .where(
        and(
          eq(attendanceRecords.userId, userId),
          eq(attendanceRecords.status, 'Incomplete'),
          gte(attendanceRecords.workDate, currentCutoff.startDate),
          lte(attendanceRecords.workDate, currentCutoff.endDate),
        ),
      )
      .limit(20),
    db
      .select()
      .from(importHistory)
      .where(and(eq(importHistory.userId, userId), eq(importHistory.status, 'failed')))
      .orderBy(desc(importHistory.createdAt))
      .limit(1),
  ]);

  const tasks: Promise<void>[] = [];

  // 1. Upcoming cutoff deadline (within 2 days of cutoff end)
  const daysRemaining = diffDaysYmd(today, currentCutoff.endDate);
  if (daysRemaining >= 0 && daysRemaining <= 2) {
    const dayLabel =
      daysRemaining === 0
        ? 'ends today'
        : daysRemaining === 1
          ? 'ends tomorrow'
          : `ends in ${daysRemaining} days`;
    tasks.push(
      createUserNotification({
        userId,
        category: 'cutoff_deadline',
        severity: daysRemaining === 0 ? 'warning' : 'info',
        title: `Cutoff Deadline: ${currentCutoff.label}`,
        message: `Your current payroll cutoff (${currentCutoff.startDate} to ${currentCutoff.endDate}) ${dayLabel}. Review anomalies and export your reports before cutoff lock.`,
        actionTarget: 'reports',
        dedupeKey: `cutoff_deadline:${currentCutoff.key}:${today}`,
      }),
    );
  }

  // 2. Incomplete attendance records in current cutoff
  if (incompleteRows.length > 0) {
    const datesPreview = incompleteRows
      .slice(0, 3)
      .map((r) => r.workDate)
      .join(', ');
    tasks.push(
      createUserNotification({
        userId,
        category: 'incomplete_attendance',
        severity: 'warning',
        title: `${incompleteRows.length} Incomplete Shift${incompleteRows.length === 1 ? '' : 's'} in Current Cutoff`,
        message: `Missing Time In or Time Out detected on ${datesPreview}${incompleteRows.length > 3 ? ` (+${incompleteRows.length - 3} more)` : ''}. Inspect and resolve in the Anomaly Center.`,
        actionTarget: 'anomalies',
        dedupeKey: `incomplete:${currentCutoff.key}:${incompleteRows.length}:${incompleteRows[0].workDate}`,
      }),
    );
  }

  // 3. Recent failed import or CFS retrieval
  const recentFailed = recentFailedRows[0];
  if (recentFailed) {
    const ageMs = nowMs - recentFailed.createdAt.getTime();
    if (ageMs <= 7 * 24 * 60 * 60 * 1000) {
      tasks.push(
        createUserNotification({
          userId,
          category: 'import_failed',
          severity: 'critical',
          title: `Recent ${recentFailed.source.toUpperCase()} Import Failed`,
          message:
            recentFailed.errorMessage?.slice(0, 260) ||
            'An attendance import or CFS retrieval did not complete. Check your source file or CFS credentials.',
          actionTarget: recentFailed.source === 'cfs' ? 'cfs' : 'records',
          dedupeKey: `import_failed:${recentFailed.id}`,
        }),
      );
    }
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

export async function listUserNotifications(userId: number, unreadOnly = false) {
  await syncSmartNotificationsForUser(userId);

  const allRows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(60);

  const unreadCount = allRows.filter((n) => !n.isRead).length;
  const filtered = unreadOnly ? allRows.filter((n) => !n.isRead) : allRows;

  return { notifications: filtered, unreadCount };
}

export async function markNotificationRead(userId: number, notificationId: number) {
  const [updated] = await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
    .returning();
  return updated ?? null;
}

export async function markAllNotificationsRead(userId: number) {
  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
}

/* ============================================================================
 * EMPLOYEE PROFILE SANITIZATION
 * ========================================================================== */

export function sanitizeEmployeeProfileInput(body: Record<string, unknown>) {
  const cleanStr = (val: unknown, maxLen: number): string | null | undefined => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const s = String(val).trim();
    return s.length > 0 ? s.slice(0, maxLen) : null;
  };

  const employeeCode = cleanStr(body.employeeCode, 40);
  if (employeeCode && !/^[A-Za-z0-9._-]+$/.test(employeeCode)) {
    throw new Error('Employee ID may only contain letters, numbers, dots, dashes, and underscores.');
  }

  const hireDate = cleanStr(body.hireDate, 10);
  if (hireDate && !/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) {
    throw new Error('Hire date must use YYYY-MM-DD format.');
  }

  let employmentStatus: EmploymentStatus | undefined;
  if (body.employmentStatus !== undefined) {
    const raw = String(body.employmentStatus).trim().toLowerCase();
    if (!(VALID_EMPLOYMENT_STATUSES as readonly string[]).includes(raw)) {
      throw new Error('Invalid employment status.');
    }
    employmentStatus = raw as EmploymentStatus;
  }

  return {
    employeeCode,
    department: cleanStr(body.department, 80),
    position: cleanStr(body.position, 80),
    supervisorName: cleanStr(body.supervisorName, 100),
    employmentStatus,
    hireDate,
  };
}
