import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  username: text('username').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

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
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('cutoff_periods_user_ymh_idx').on(table.userId, table.year, table.month, table.half),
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
  connectionStatus: text('connection_status').notNull().default('untested'),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastRetrievalAt: timestamp('last_retrieval_at', { withTimezone: true }),
  lastRetrievalStatus: text('last_retrieval_status'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ one, many }) => ({
  workSchedule: one(workSchedules, { fields: [users.id], references: [workSchedules.userId] }),
  settings: one(userSettings, { fields: [users.id], references: [userSettings.userId] }),
  cfsCredential: one(cfsCredentials, { fields: [users.id], references: [cfsCredentials.userId] }),
  attendanceRecords: many(attendanceRecords),
  rawLogs: many(rawAttendanceLogs),
  cutoffPeriods: many(cutoffPeriods),
  importHistory: many(importHistory),
}));

export const attendanceRecordsRelations = relations(attendanceRecords, ({ one, many }) => ({
  user: one(users, { fields: [attendanceRecords.userId], references: [users.id] }),
  cutoffPeriod: one(cutoffPeriods, {
    fields: [attendanceRecords.cutoffPeriodId],
    references: [cutoffPeriods.id],
  }),
  rawLogs: many(rawAttendanceLogs),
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
