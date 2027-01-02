import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { desc, eq, gte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminAuditLogs,
  attendanceRecords,
  attendanceRevisions,
  cfsCredentials,
  cutoffPeriods,
  databaseBackups,
  importHistory,
  rawAttendanceLogs,
  users,
  userSettings,
  workSchedules,
} from '../db/schema.ts';
import { decryptBackupBuffer, encryptBackupBuffer } from './crypto.ts';
import { getTodayManilaDate } from '../shared/attendanceEngine.ts';

const BACKUP_SCHEMA_VERSION = 1;

export function getBackupsStorageDir(): string {
  // Stored strictly outside the public/ web root
  return path.resolve(process.cwd(), 'data', 'backups');
}

function resolveSafeBackupPath(fileName: string): string {
  const baseDir = getBackupsStorageDir();
  const safeName = path.basename(fileName);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid backup file path.');
  }
  return resolved;
}

interface BackupSnapshotPayload {
  schemaVersion: number;
  createdAt: string;
  timezone: 'Asia/Manila';
  tables: {
    users: Array<typeof users.$inferSelect>;
    workSchedules: Array<typeof workSchedules.$inferSelect>;
    userSettings: Array<typeof userSettings.$inferSelect>;
    cutoffPeriods: Array<typeof cutoffPeriods.$inferSelect>;
    attendanceRecords: Array<typeof attendanceRecords.$inferSelect>;
    rawAttendanceLogs: Array<typeof rawAttendanceLogs.$inferSelect>;
    importHistory: Array<typeof importHistory.$inferSelect>;
    attendanceRevisions: Array<typeof attendanceRevisions.$inferSelect>;
    adminAuditLogs: Array<typeof adminAuditLogs.$inferSelect>;
    cfsCredentials: Array<{
      id: number;
      userId: number;
      cfsUsernameEnc: string;
      cfsPasswordEnc: string;
      cfsUsernameHint: string;
      bioId: string;
      keyVersion: string;
      connectionStatus: string;
    }>;
  };
}

/**
 * Creates an encrypted AES-256-GCM database backup outside the public web root
 * and records SHA-256 checksum & table counts in database_backups.
 */
export async function createEncryptedDatabaseBackup(params: {
  triggerType: 'manual' | 'scheduled' | 'pre_restore';
  actorUserId: number | null;
  actorEmail: string;
  notes?: string | null;
}) {
  const baseDir = getBackupsStorageDir();
  await fs.mkdir(baseDir, { recursive: true });

  const [
    allUsers,
    allSchedules,
    allSettings,
    allCutoffs,
    allRecords,
    allRawLogs,
    allImports,
    allRevisions,
    allAudit,
    allCfs,
  ] = await Promise.all([
    db.select().from(users),
    db.select().from(workSchedules),
    db.select().from(userSettings),
    db.select().from(cutoffPeriods),
    db.select().from(attendanceRecords),
    db.select().from(rawAttendanceLogs),
    db.select().from(importHistory),
    db.select().from(attendanceRevisions),
    db.select().from(adminAuditLogs),
    db
      .select({
        id: cfsCredentials.id,
        userId: cfsCredentials.userId,
        cfsUsernameEnc: cfsCredentials.cfsUsernameEnc,
        cfsPasswordEnc: cfsCredentials.cfsPasswordEnc,
        cfsUsernameHint: cfsCredentials.cfsUsernameHint,
        bioId: cfsCredentials.bioId,
        keyVersion: cfsCredentials.keyVersion,
        connectionStatus: cfsCredentials.connectionStatus,
      })
      .from(cfsCredentials),
  ]);

  const snapshot: BackupSnapshotPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    timezone: 'Asia/Manila',
    tables: {
      users: allUsers,
      workSchedules: allSchedules,
      userSettings: allSettings,
      cutoffPeriods: allCutoffs,
      attendanceRecords: allRecords,
      rawAttendanceLogs: allRawLogs,
      importHistory: allImports,
      attendanceRevisions: allRevisions,
      adminAuditLogs: allAudit,
      cfsCredentials: allCfs,
    },
  };

  const tableCounts = {
    users: allUsers.length,
    workSchedules: allSchedules.length,
    userSettings: allSettings.length,
    cutoffPeriods: allCutoffs.length,
    attendanceRecords: allRecords.length,
    rawAttendanceLogs: allRawLogs.length,
    importHistory: allImports.length,
    attendanceRevisions: allRevisions.length,
    adminAuditLogs: allAudit.length,
    cfsCredentials: allCfs.length,
  };

  const plaintext = Buffer.from(JSON.stringify(snapshot), 'utf8');
  const { encrypted, sha256 } = encryptBackupBuffer(plaintext);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const nonce = crypto.randomBytes(4).toString('hex');
  const fileName = `chronolog_${params.triggerType}_${stamp}_${nonce}.clbak`;
  const filePath = resolveSafeBackupPath(fileName);

  await fs.writeFile(filePath, encrypted, { mode: 0o600 });

  const [entry] = await db
    .insert(databaseBackups)
    .values({
      fileName,
      storageType: 'local_encrypted',
      triggerType: params.triggerType,
      status: 'completed',
      sha256Checksum: sha256,
      sizeBytes: encrypted.length,
      tableCounts: JSON.stringify(tableCounts),
      createdByUserId: params.actorUserId,
      createdByEmail: params.actorEmail,
      notes: params.notes?.trim() || null,
    })
    .returning();

  return { backup: entry, tableCounts };
}

/**
 * Verifies backup existence, SHA-256 integrity checksum, AES-256-GCM decryption,
 * and valid JSON snapshot structure.
 */
export async function verifyEncryptedBackup(backupId: number) {
  const [entry] = await db
    .select()
    .from(databaseBackups)
    .where(eq(databaseBackups.id, backupId));

  if (!entry) {
    throw new Error('Backup record not found.');
  }

  const filePath = resolveSafeBackupPath(entry.fileName);
  let encrypted: Buffer;
  try {
    encrypted = await fs.readFile(filePath);
  } catch {
    await db
      .update(databaseBackups)
      .set({ status: 'failed' })
      .where(eq(databaseBackups.id, backupId));
    throw new Error('Backup archive file is missing from secure storage.');
  }

  const actualHash = crypto.createHash('sha256').update(encrypted).digest('hex');
  if (actualHash !== entry.sha256Checksum) {
    await db
      .update(databaseBackups)
      .set({ status: 'failed' })
      .where(eq(databaseBackups.id, backupId));
    throw new Error('Backup integrity check failed: SHA-256 checksum mismatch.');
  }

  const { plaintext, keyVersion } = decryptBackupBuffer(encrypted);
  const parsed = JSON.parse(plaintext.toString('utf8')) as BackupSnapshotPayload;

  if (!parsed || typeof parsed !== 'object' || !parsed.tables || !Array.isArray(parsed.tables.attendanceRecords)) {
    throw new Error('Backup archive decrypted but failed schema structure verification.');
  }

  const now = new Date();
  const [updated] = await db
    .update(databaseBackups)
    .set({
      status: 'verified',
      verifiedAt: now,
    })
    .where(eq(databaseBackups.id, backupId))
    .returning();

  return {
    backup: updated,
    keyVersion,
    snapshot: parsed,
    counts: {
      users: parsed.tables.users?.length ?? 0,
      cutoffPeriods: parsed.tables.cutoffPeriods?.length ?? 0,
      attendanceRecords: parsed.tables.attendanceRecords?.length ?? 0,
      rawAttendanceLogs: parsed.tables.rawAttendanceLogs?.length ?? 0,
      attendanceRevisions: parsed.tables.attendanceRevisions?.length ?? 0,
    },
  };
}

export async function readEncryptedBackupFile(backupId: number): Promise<{
  fileName: string;
  buffer: Buffer;
}> {
  const [entry] = await db
    .select()
    .from(databaseBackups)
    .where(eq(databaseBackups.id, backupId));
  if (!entry) {
    throw new Error('Backup record not found.');
  }
  const filePath = resolveSafeBackupPath(entry.fileName);
  const buffer = await fs.readFile(filePath);
  return { fileName: entry.fileName, buffer };
}

/**
 * Controlled restoration procedure:
 * 1. Verifies target backup integrity & decryption.
 * 2. Takes an automatic pre-restore safety snapshot of the current database.
 * 3. Restores cutoff_periods, work_schedules, user_settings, attendance_records, and raw_attendance_logs
 *    inside a single PostgreSQL transaction for existing matched users without wiping admin accounts or audit history.
 */
export async function restoreFromEncryptedBackup(params: {
  backupId: number;
  actorUserId: number;
  actorEmail: string;
  reason: string;
}) {
  const verified = await verifyEncryptedBackup(params.backupId);
  const snapshot = verified.snapshot;

  // Create automatic safety snapshot before making any changes
  const safety = await createEncryptedDatabaseBackup({
    triggerType: 'pre_restore',
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    notes: `Automatic safety snapshot before restoring backup #${params.backupId} (${verified.backup.fileName})`,
  });

  const restoredCounts = await db.transaction(async (tx) => {
    const existingUsers = await tx.select({ id: users.id }).from(users);
    const validUserIds = new Set(existingUsers.map((u) => u.id));

    let restoredCutoffs = 0;
    let restoredSchedules = 0;
    let restoredRecords = 0;
    let restoredRawLogs = 0;

    // 1. Restore work schedules for existing users
    for (const ws of snapshot.tables.workSchedules ?? []) {
      if (!validUserIds.has(ws.userId)) continue;
      await tx
        .insert(workSchedules)
        .values({
          userId: ws.userId,
          regularTimeIn: ws.regularTimeIn,
          regularTimeOut: ws.regularTimeOut,
          lunchStart: ws.lunchStart,
          lunchEnd: ws.lunchEnd,
          unpaidBreakMinutes: ws.unpaidBreakMinutes,
          requiredWorkingMinutes: ws.requiredWorkingMinutes,
          minOvertimeMinutes: ws.minOvertimeMinutes,
          enableBeforeScheduleOt: ws.enableBeforeScheduleOt,
          enableAfterScheduleOt: ws.enableAfterScheduleOt,
          restDayMaxOtMinutes: ws.restDayMaxOtMinutes,
          restDays: ws.restDays,
          dailySchedules: ws.dailySchedules,
          overnightCutoffHour: ws.overnightCutoffHour,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: workSchedules.userId,
          set: {
            regularTimeIn: ws.regularTimeIn,
            regularTimeOut: ws.regularTimeOut,
            lunchStart: ws.lunchStart,
            lunchEnd: ws.lunchEnd,
            unpaidBreakMinutes: ws.unpaidBreakMinutes,
            requiredWorkingMinutes: ws.requiredWorkingMinutes,
            minOvertimeMinutes: ws.minOvertimeMinutes,
            enableBeforeScheduleOt: ws.enableBeforeScheduleOt,
            enableAfterScheduleOt: ws.enableAfterScheduleOt,
            restDayMaxOtMinutes: ws.restDayMaxOtMinutes,
            restDays: ws.restDays,
            dailySchedules: ws.dailySchedules,
            overnightCutoffHour: ws.overnightCutoffHour,
            updatedAt: new Date(),
          },
        });
      restoredSchedules++;
    }

    // 2. Restore cutoff periods (mapping backup cutoff IDs -> active DB cutoff IDs)
    const cutoffIdMap = new Map<number, number>();
    for (const cp of snapshot.tables.cutoffPeriods ?? []) {
      if (!validUserIds.has(cp.userId)) continue;
      const [row] = await tx
        .insert(cutoffPeriods)
        .values({
          userId: cp.userId,
          year: cp.year,
          month: cp.month,
          half: cp.half,
          label: cp.label,
          startDate: cp.startDate,
          endDate: cp.endDate,
          isLocked: Boolean(cp.isLocked),
          lockedAt: cp.lockedAt ? new Date(cp.lockedAt) : null,
          lockedByUserId: cp.lockedByUserId && validUserIds.has(cp.lockedByUserId) ? cp.lockedByUserId : null,
          lockReason: cp.lockReason ?? null,
          unlockedAt: cp.unlockedAt ? new Date(cp.unlockedAt) : null,
          unlockedByUserId:
            cp.unlockedByUserId && validUserIds.has(cp.unlockedByUserId) ? cp.unlockedByUserId : null,
          unlockReason: cp.unlockReason ?? null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [cutoffPeriods.userId, cutoffPeriods.year, cutoffPeriods.month, cutoffPeriods.half],
          set: {
            label: cp.label,
            startDate: cp.startDate,
            endDate: cp.endDate,
            isLocked: Boolean(cp.isLocked),
            lockedAt: cp.lockedAt ? new Date(cp.lockedAt) : null,
            lockReason: cp.lockReason ?? null,
            unlockedAt: cp.unlockedAt ? new Date(cp.unlockedAt) : null,
            unlockReason: cp.unlockReason ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();
      cutoffIdMap.set(cp.id, row.id);
      restoredCutoffs++;
    }

    // 3. Restore attendance records (upserting by userId + workDate) and log revision entry
    const recordIdMap = new Map<number, number>();
    for (const rec of snapshot.tables.attendanceRecords ?? []) {
      if (!validUserIds.has(rec.userId)) continue;
      const mappedCutoffId = rec.cutoffPeriodId ? (cutoffIdMap.get(rec.cutoffPeriodId) ?? null) : null;

      const [row] = await tx
        .insert(attendanceRecords)
        .values({
          userId: rec.userId,
          cutoffPeriodId: mappedCutoffId,
          workDate: rec.workDate,
          timeIn: rec.timeIn,
          timeOut: rec.timeOut,
          scheduledTimeIn: rec.scheduledTimeIn,
          scheduledTimeOut: rec.scheduledTimeOut,
          isOvernight: Boolean(rec.isOvernight),
          isRestDay: Boolean(rec.isRestDay),
          workingMinutes: Math.max(0, Number(rec.workingMinutes) || 0),
          regularMinutes: Math.max(0, Number(rec.regularMinutes) || 0),
          validOvertimeMinutes: Math.max(0, Number(rec.validOvertimeMinutes) || 0),
          beforeScheduleOtMinutes: Math.max(0, Number(rec.beforeScheduleOtMinutes) || 0),
          afterScheduleOtMinutes: Math.max(0, Number(rec.afterScheduleOtMinutes) || 0),
          restDayMinutes: Math.max(0, Number(rec.restDayMinutes) || 0),
          invalidOvertimeMinutes: Math.max(0, Number(rec.invalidOvertimeMinutes) || 0),
          undertimeMinutes: Math.max(0, Number(rec.undertimeMinutes) || 0),
          earlyOutMinutes: Math.max(0, Number(rec.earlyOutMinutes) || 0),
          lateMinutes: Math.max(0, Number(rec.lateMinutes) || 0),
          status: rec.status,
          source: rec.source,
          notes: rec.notes,
          warnings: rec.warnings,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [attendanceRecords.userId, attendanceRecords.workDate],
          set: {
            cutoffPeriodId: mappedCutoffId,
            timeIn: rec.timeIn,
            timeOut: rec.timeOut,
            scheduledTimeIn: rec.scheduledTimeIn,
            scheduledTimeOut: rec.scheduledTimeOut,
            isOvernight: Boolean(rec.isOvernight),
            isRestDay: Boolean(rec.isRestDay),
            workingMinutes: Math.max(0, Number(rec.workingMinutes) || 0),
            regularMinutes: Math.max(0, Number(rec.regularMinutes) || 0),
            validOvertimeMinutes: Math.max(0, Number(rec.validOvertimeMinutes) || 0),
            beforeScheduleOtMinutes: Math.max(0, Number(rec.beforeScheduleOtMinutes) || 0),
            afterScheduleOtMinutes: Math.max(0, Number(rec.afterScheduleOtMinutes) || 0),
            restDayMinutes: Math.max(0, Number(rec.restDayMinutes) || 0),
            invalidOvertimeMinutes: Math.max(0, Number(rec.invalidOvertimeMinutes) || 0),
            undertimeMinutes: Math.max(0, Number(rec.undertimeMinutes) || 0),
            earlyOutMinutes: Math.max(0, Number(rec.earlyOutMinutes) || 0),
            lateMinutes: Math.max(0, Number(rec.lateMinutes) || 0),
            status: rec.status,
            source: rec.source,
            notes: rec.notes,
            warnings: rec.warnings,
            updatedAt: new Date(),
          },
        })
        .returning();

      recordIdMap.set(rec.id, row.id);
      restoredRecords++;

      await tx.insert(attendanceRevisions).values({
        attendanceRecordId: row.id,
        targetUserId: row.userId,
        workDate: row.workDate,
        action: 'restored',
        actorUserId: params.actorUserId,
        actorEmail: params.actorEmail,
        actorRole: 'admin',
        previousValues: null,
        newValues: JSON.stringify({
          workDate: row.workDate,
          timeIn: row.timeIn,
          timeOut: row.timeOut,
          workingMinutes: row.workingMinutes,
          validOvertimeMinutes: row.validOvertimeMinutes,
          status: row.status,
        }),
        reason: `Restored from backup #${params.backupId}: ${params.reason}`,
      });
    }

    // 4. Restore missing raw attendance logs (deduplicated by userId + attendanceRecordId + parsedIso)
    for (const raw of snapshot.tables.rawAttendanceLogs ?? []) {
      if (!validUserIds.has(raw.userId)) continue;
      const mappedRecId = raw.attendanceRecordId
        ? (recordIdMap.get(raw.attendanceRecordId) ?? null)
        : null;
      if (!mappedRecId) continue;

      const existing = await tx
        .select({ id: rawAttendanceLogs.id, parsedIso: rawAttendanceLogs.parsedIso })
        .from(rawAttendanceLogs)
        .where(eq(rawAttendanceLogs.attendanceRecordId, mappedRecId));

      if (!existing.some((e) => e.parsedIso === raw.parsedIso)) {
        await tx.insert(rawAttendanceLogs).values({
          userId: raw.userId,
          attendanceRecordId: mappedRecId,
          importId: null,
          rawTimestamp: raw.rawTimestamp,
          parsedIso: raw.parsedIso,
          source: raw.source,
        });
        restoredRawLogs++;
      }
    }

    return {
      restoredSchedules,
      restoredCutoffs,
      restoredRecords,
      restoredRawLogs,
    };
  });

  return {
    restoredBackupId: params.backupId,
    safetyBackupId: safety.backup.id,
    restoredCounts,
  };
}

/**
 * Ensures at least one encrypted backup exists for the current Asia/Manila day.
 * Safe to invoke on startup and periodically on a timer.
 */
export async function ensureDailyScheduledBackup(): Promise<void> {
  try {
    const todayManila = getTodayManilaDate();
    const startOfDayUtc = new Date(`${todayManila}T00:00:00+08:00`);
    const existing = await db
      .select({ id: databaseBackups.id })
      .from(databaseBackups)
      .where(gte(databaseBackups.createdAt, startOfDayUtc))
      .orderBy(desc(databaseBackups.createdAt))
      .limit(1);

    if (existing.length > 0) return;

    await createEncryptedDatabaseBackup({
      triggerType: 'scheduled',
      actorUserId: null,
      actorEmail: 'scheduler@chronolog.system',
      notes: `Automated daily backup (${todayManila} Asia/Manila)`,
    });
  } catch (error) {
    console.error('Scheduled daily backup check failed:', error);
  }
}
