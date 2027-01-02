import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    username: text('username').notNull(),
    displayName: text('display_name'),
    employeeCode: text('employee_code'),
    department: text('department'),
    position: text('position'),
    supervisorName: text('supervisor_name'),
    employmentStatus: text('employment_status').notNull().default('active'), // active | probationary | contract | on_leave | inactive
    hireDate: text('hire_date'), // YYYY-MM-DD
    role: text('role').notNull().default('user'), // 'user' | 'admin'
    isSuspended: boolean('is_suspended').notNull().default(false),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_username_idx').on(table.username),
    index('users_department_idx').on(table.department),
  ],
);

export const workSchedules = pgTable('work_schedules', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  regularTimeIn: text('regular_time_in').notNull().default('10:30'),
  regularTimeOut: text('regular_time_out').notNull().default('21:00'),
  lunchStart: text('lunch_start').notNull().default('12:00'),
  lunchEnd: text('lunch_end').notNull().default('13:00'),
  unpaidBreakMinutes: integer('unpaid_break_minutes').notNull().default(60),
  requiredWorkingMinutes: integer('required_working_minutes').notNull().default(480),
  minOvertimeMinutes: integer('min_overtime_minutes').notNull().default(120),
  enableBeforeScheduleOt: boolean('enable_before_schedule_ot').notNull().default(true),
  enableAfterScheduleOt: boolean('enable_after_schedule_ot').notNull().default(true),
  restDayMaxOtMinutes: integer('rest_day_max_ot_minutes').notNull().default(480),
  restDays: text('rest_days').notNull().default('0,6'),
  dailySchedules: text('daily_schedules'), // JSON map: { "0": { timeIn, timeOut }, ... }
  overnightCutoffHour: integer('overnight_cutoff_hour').notNull().default(6),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const cutoffPeriods = pgTable(
  'cutoff_periods',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    half: integer('half').notNull(), // 1 = 1st-15th, 2 = 16th-end
    label: text('label').notNull(),
    startDate: text('start_date').notNull(), // YYYY-MM-DD
    endDate: text('end_date').notNull(), // YYYY-MM-DD
    isLocked: boolean('is_locked').notNull().default(false),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedByUserId: integer('locked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lockReason: text('lock_reason'),
    unlockedAt: timestamp('unlocked_at', { withTimezone: true }),
    unlockedByUserId: integer('unlocked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    unlockReason: text('unlock_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cutoff_periods_user_ymh_idx').on(table.userId, table.year, table.month, table.half),
    index('cutoff_periods_locked_idx').on(table.isLocked),
  ],
);

export const importHistory = pgTable(
  'import_history',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    source: text('source').notNull(), // cfs | excel | csv | raw_paste | manual
    bioId: text('bio_id'),
    dateRangeStart: text('date_range_start'),
    dateRangeEnd: text('date_range_end'),
    fileName: text('file_name'),
    storedFilePath: text('stored_file_path'),
    extractedTimestamps: integer('extracted_timestamps').notNull().default(0),
    processedRecords: integer('processed_records').notNull().default(0),
    savedRecords: integer('saved_records').notNull().default(0),
    duplicatesDetected: integer('duplicates_detected').notNull().default(0),
    status: text('status').notNull().default('previewed'), // previewed | saved | failed
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('import_history_user_created_idx').on(table.userId, table.createdAt)],
);

export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    cutoffPeriodId: integer('cutoff_period_id').references(() => cutoffPeriods.id, {
      onDelete: 'set null',
    }),
    workDate: text('work_date').notNull(), // YYYY-MM-DD (Asia/Manila)
    timeIn: text('time_in'), // YYYY-MM-DDTHH:mm:ss (Asia/Manila wall clock)
    timeOut: text('time_out'), // YYYY-MM-DDTHH:mm:ss (Asia/Manila wall clock)
    scheduledTimeIn: text('scheduled_time_in'), // optional per-shift HH:mm override
    scheduledTimeOut: text('scheduled_time_out'), // optional per-shift HH:mm override
    isOvernight: boolean('is_overnight').notNull().default(false),
    isRestDay: boolean('is_rest_day').notNull().default(false),
    workingMinutes: integer('working_minutes').notNull().default(0),
    regularMinutes: integer('regular_minutes').notNull().default(0),
    validOvertimeMinutes: integer('valid_overtime_minutes').notNull().default(0),
    beforeScheduleOtMinutes: integer('before_schedule_ot_minutes').notNull().default(0),
    afterScheduleOtMinutes: integer('after_schedule_ot_minutes').notNull().default(0),
    restDayMinutes: integer('rest_day_minutes').notNull().default(0),
    invalidOvertimeMinutes: integer('invalid_overtime_minutes').notNull().default(0),
    undertimeMinutes: integer('undertime_minutes').notNull().default(0),
    earlyOutMinutes: integer('early_out_minutes').notNull().default(0),
    lateMinutes: integer('late_minutes').notNull().default(0),
    status: text('status').notNull().default('Present'),
    source: text('source').notNull().default('manual'), // manual | excel | raw_paste | cfs
    notes: text('notes'),
    warnings: text('warnings'), // JSON string array
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('attendance_records_user_date_idx').on(table.userId, table.workDate),
    index('attendance_records_cutoff_idx').on(table.userId, table.cutoffPeriodId),
    check(
      'attendance_records_non_negative_minutes_chk',
      sql`${table.workingMinutes} >= 0 AND ${table.regularMinutes} >= 0 AND ${table.validOvertimeMinutes} >= 0 AND ${table.beforeScheduleOtMinutes} >= 0 AND ${table.afterScheduleOtMinutes} >= 0 AND ${table.restDayMinutes} >= 0 AND ${table.invalidOvertimeMinutes} >= 0 AND ${table.undertimeMinutes} >= 0 AND ${table.earlyOutMinutes} >= 0 AND ${table.lateMinutes} >= 0`,
    ),
  ],
);

export const rawAttendanceLogs = pgTable(
  'raw_attendance_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    attendanceRecordId: integer('attendance_record_id').references(() => attendanceRecords.id, {
      onDelete: 'set null',
    }),
    importId: integer('import_id').references(() => importHistory.id, { onDelete: 'set null' }),
    rawTimestamp: text('raw_timestamp').notNull(),
    parsedIso: text('parsed_iso').notNull(), // YYYY-MM-DDTHH:mm:ss
    source: text('source').notNull().default('raw_paste'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('raw_logs_user_record_idx').on(table.userId, table.attendanceRecordId),
    index('raw_logs_parsed_idx').on(table.userId, table.parsedIso),
  ],
);

export const attendanceRevisions = pgTable(
  'attendance_revisions',
  {
    id: serial('id').primaryKey(),
    attendanceRecordId: integer('attendance_record_id').references(() => attendanceRecords.id, {
      onDelete: 'set null',
    }),
    targetUserId: integer('target_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    workDate: text('work_date').notNull(),
    action: text('action').notNull(), // created | updated | deleted | recalculated | admin_updated | admin_deleted | restored
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull().default('user'), // user | admin | system
    previousValues: text('previous_values'), // JSON snapshot before modification
    newValues: text('new_values'), // JSON snapshot after modification
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('attendance_revisions_target_created_idx').on(table.targetUserId, table.createdAt),
    index('attendance_revisions_record_created_idx').on(table.attendanceRecordId, table.createdAt),
    index('attendance_revisions_target_date_idx').on(table.targetUserId, table.workDate),
  ],
);

export const userSettings = pgTable('user_settings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  theme: text('theme').notNull().default('light'),
  sidebarCollapsed: boolean('sidebar_collapsed').notNull().default(false),
  firstCutoffStart: integer('first_cutoff_start').notNull().default(1),
  firstCutoffEnd: integer('first_cutoff_end').notNull().default(15),
  secondCutoffStart: integer('second_cutoff_start').notNull().default(16),
  autoAssignCutoff: boolean('auto_assign_cutoff').notNull().default(true),
  timezone: text('timezone').notNull().default('Asia/Manila'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const cfsCredentials = pgTable('cfs_credentials', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  cfsUsernameEnc: text('cfs_username_enc').notNull(),
  cfsPasswordEnc: text('cfs_password_enc').notNull(),
  cfsUsernameHint: text('cfs_username_hint').notNull(),
  bioId: text('bio_id').notNull(),
  keyVersion: text('key_version').notNull().default('v1'),
  connectionStatus: text('connection_status').notNull().default('untested'),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastRetrievalAt: timestamp('last_retrieval_at', { withTimezone: true }),
  lastRetrievalStatus: text('last_retrieval_status'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(), // user | attendance | schedule | cutoff | backup | security | system
    targetId: text('target_id'),
    summary: text('summary').notNull(),
    metadata: text('metadata'), // JSON details (never contains secrets/passwords)
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('admin_audit_logs_created_idx').on(table.createdAt),
    index('admin_audit_logs_actor_idx').on(table.actorUserId),
    index('admin_audit_logs_action_idx').on(table.action),
  ],
);

export const databaseBackups = pgTable(
  'database_backups',
  {
    id: serial('id').primaryKey(),
    fileName: text('file_name').notNull(),
    storageType: text('storage_type').notNull().default('local_encrypted'),
    triggerType: text('trigger_type').notNull().default('manual'), // manual | scheduled | pre_restore
    status: text('status').notNull().default('completed'), // completed | verified | failed
    sha256Checksum: text('sha256_checksum').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    tableCounts: text('table_counts'), // JSON summary of row counts
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdByEmail: text('created_by_email').notNull(),
    notes: text('notes'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('database_backups_created_idx').on(table.createdAt)],
);

export const attendanceAnomalies = pgTable(
  'attendance_anomalies',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    attendanceRecordId: integer('attendance_record_id')
      .references(() => attendanceRecords.id, { onDelete: 'cascade' })
      .notNull(),
    anomalyCode: text('anomaly_code').notNull(), // missing_time_in | missing_time_out | duplicate_punches | unusually_long_shift | unexpected_overnight | suspicious_ot | invalid_time_range | conflicting_schedule | uncertain_rest_day
    status: text('status').notNull().default('open'), // open | resolved | dismissed
    resolvedByUserId: integer('resolved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    resolvedByEmail: text('resolved_by_email'),
    resolutionNote: text('resolution_note'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('attendance_anomalies_record_code_idx').on(
      table.attendanceRecordId,
      table.anomalyCode,
    ),
    index('attendance_anomalies_user_status_idx').on(table.userId, table.status),
  ],
);

export const exportHistory = pgTable(
  'export_history',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    generatedByUserId: integer('generated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    generatedByEmail: text('generated_by_email').notNull(),
    exportType: text('export_type').notNull(), // cutoff_excel | ot_form | rdot_form | audit_excel
    fileName: text('file_name').notNull(),
    cutoffPeriodId: integer('cutoff_period_id').references(() => cutoffPeriods.id, {
      onDelete: 'set null',
    }),
    cutoffLabel: text('cutoff_label'),
    dateRangeStart: text('date_range_start'),
    dateRangeEnd: text('date_range_end'),
    recordCount: integer('record_count').notNull().default(0),
    totalMinutes: integer('total_minutes').notNull().default(0),
    status: text('status').notNull().default('completed'), // completed | failed
    metadata: text('metadata'), // JSON summary (e.g., year/month/half/filters)
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('export_history_user_created_idx').on(table.userId, table.createdAt),
    index('export_history_type_created_idx').on(table.exportType, table.createdAt),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull(), // incomplete_attendance | import_failed | cutoff_deadline | account_change | cutoff_lock | system
    severity: text('severity').notNull().default('info'), // info | warning | critical
    title: text('title').notNull(),
    message: text('message').notNull(),
    actionTarget: text('action_target'), // anomalies | records | reports | cfs | settings | account
    dedupeKey: text('dedupe_key'),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_read_created_idx').on(table.userId, table.isRead, table.createdAt),
    uniqueIndex('notifications_user_dedupe_idx').on(table.userId, table.dedupeKey),
  ],
);

export const usersRelations = relations(users, ({ one, many }) => ({
  workSchedule: one(workSchedules, { fields: [users.id], references: [workSchedules.userId] }),
  settings: one(userSettings, { fields: [users.id], references: [userSettings.userId] }),
  cfsCredential: one(cfsCredentials, { fields: [users.id], references: [cfsCredentials.userId] }),
  attendanceRecords: many(attendanceRecords),
  rawLogs: many(rawAttendanceLogs),
  cutoffPeriods: many(cutoffPeriods),
  importHistory: many(importHistory),
  adminAuditLogs: many(adminAuditLogs),
  revisions: many(attendanceRevisions),
  anomalies: many(attendanceAnomalies),
  exports: many(exportHistory),
  notifications: many(notifications),
}));

export const attendanceRecordsRelations = relations(attendanceRecords, ({ one, many }) => ({
  user: one(users, { fields: [attendanceRecords.userId], references: [users.id] }),
  cutoffPeriod: one(cutoffPeriods, {
    fields: [attendanceRecords.cutoffPeriodId],
    references: [cutoffPeriods.id],
  }),
  rawLogs: many(rawAttendanceLogs),
  revisions: many(attendanceRevisions),
}));

export const rawAttendanceLogsRelations = relations(rawAttendanceLogs, ({ one }) => ({
  user: one(users, { fields: [rawAttendanceLogs.userId], references: [users.id] }),
  attendanceRecord: one(attendanceRecords, {
    fields: [rawAttendanceLogs.attendanceRecordId],
    references: [attendanceRecords.id],
  }),
  importBatch: one(importHistory, {
    fields: [rawAttendanceLogs.importId],
    references: [importHistory.id],
  }),
}));

export const attendanceRevisionsRelations = relations(attendanceRevisions, ({ one }) => ({
  targetUser: one(users, { fields: [attendanceRevisions.targetUserId], references: [users.id] }),
  attendanceRecord: one(attendanceRecords, {
    fields: [attendanceRevisions.attendanceRecordId],
    references: [attendanceRecords.id],
  }),
}));

export const adminAuditLogsRelations = relations(adminAuditLogs, ({ one }) => ({
  actor: one(users, { fields: [adminAuditLogs.actorUserId], references: [users.id] }),
}));
