import { authFetch } from './firebase';
import type { CalculatedAttendance, CutoffDescriptor, WorkScheduleConfig } from '../shared/attendanceEngine';
import {
  buildOtFormFilename,
  type OtFormsEvaluationResult,
} from '../shared/otFormEngine';

export interface UserAccount {
  id: number;
  uid: string;
  email: string;
  username: string;
  displayName: string | null;
  employeeCode?: string | null;
  department?: string | null;
  position?: string | null;
  supervisorName?: string | null;
  employmentStatus?: 'active' | 'probationary' | 'contract' | 'on_leave' | 'inactive' | string;
  hireDate?: string | null;
  role: 'admin' | 'user';
  isSuspended: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AnomalyItem {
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
  anomalyCode: string;
  label: string;
  severity: 'high' | 'medium' | 'low';
  description: string;
  details: string;
  rawPunchCount: number;
  resolutionStatus: 'open' | 'resolved' | 'dismissed';
  resolutionNote: string | null;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
}

export interface AnomalySummary {
  total: number;
  open: number;
  resolved: number;
  dismissed: number;
  highSeverityOpen: number;
}

export interface ExportHistoryItem {
  id: number;
  userId: number;
  userEmail?: string;
  userName?: string | null;
  username?: string;
  generatedByEmail: string;
  exportType: 'cutoff_excel' | 'ot_form' | 'rdot_form' | 'audit_excel' | string;
  fileName: string;
  cutoffPeriodId: number | null;
  cutoffLabel: string | null;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  recordCount: number;
  totalMinutes: number;
  status: string;
  metadata: string | null;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  userId: number;
  category: string;
  severity: 'info' | 'warning' | 'critical' | string;
  title: string;
  message: string;
  actionTarget: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface UserSettingsData {
  theme: 'light' | 'dark';
  sidebarCollapsed: boolean;
  firstCutoffStart: number;
  firstCutoffEnd: number;
  secondCutoffStart: number;
  autoAssignCutoff: boolean;
  timezone: string;
}

export interface CfsStatusData {
  connected: boolean;
  cfsUsernameHint: string;
  bioId: string;
  connectionStatus: 'connected' | 'failed' | 'untested' | 'disconnected' | string;
  lastTestedAt: string | null;
  lastRetrievalAt: string | null;
  lastRetrievalStatus: string | null;
}

export interface ProfileBundle {
  user: UserAccount;
  schedule: WorkScheduleConfig;
  settings: UserSettingsData;
  cfs: CfsStatusData;
  cfsEncryptionConfigured: boolean;
  todayManila: string;
}

export interface AttendanceRecord {
  id: number;
  userId: number;
  cutoffPeriodId: number | null;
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
  beforeScheduleOtMinutes: number;
  afterScheduleOtMinutes: number;
  restDayMinutes: number;
  invalidOvertimeMinutes: number;
  undertimeMinutes: number;
  earlyOutMinutes: number;
  lateMinutes: number;
  status: string;
  source: string;
  notes: string | null;
  warnings: string | null;
  isCutoffLocked?: boolean;
  lockedCutoffLabel?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRevisionItem {
  id: number;
  attendanceRecordId: number | null;
  targetUserId: number;
  workDate: string;
  action: string;
  actorUserId: number | null;
  actorEmail: string;
  actorRole: string;
  previousValues: string | null;
  newValues: string | null;
  reason: string | null;
  createdAt: string;
}

export interface CutoffLockStatus {
  cutoffPeriodId: number | null;
  isLocked: boolean;
  lockedAt: string | null;
  lockReason: string | null;
  unlockedAt: string | null;
  unlockReason: string | null;
}

export interface RawAttendanceLog {
  id: number;
  rawTimestamp: string;
  parsedIso: string;
  source: string;
  createdAt: string;
}

export interface PreviewRow extends CalculatedAttendance {
  isDuplicate: boolean;
  selected?: boolean;
  notes?: string;
}

export interface ImportHistoryItem {
  id: number;
  source: string;
  bioId: string | null;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  fileName: string | null;
  hasFile: boolean;
  extractedTimestamps: number;
  processedRecords: number;
  savedRecords: number;
  duplicatesDetected: number;
  status: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface CutoffSummaryMetrics {
  startDate: string | null;
  endDate: string | null;
  daysPresent: number;
  totalWorkingMinutes: number;
  totalRegularMinutes: number;
  totalOvertimeMinutes: number;
  totalBeforeOtMinutes: number;
  totalAfterOtMinutes: number;
  totalUndertimeMinutes: number;
  totalLateMinutes: number;
  totalRestDayMinutes: number;
  incompleteCount: number;
  lateDaysCount: number;
  restDaysWorked: number;
  recordCount: number;
}

export interface DashboardPayload {
  currentCutoff: CutoffDescriptor;
  activeCutoff: CutoffDescriptor;
  usingLatestPopulatedCutoff: boolean;
  summary: CutoffSummaryMetrics;
  allTimeTotalRecords: number;
  recentAttendance: AttendanceRecord[];
  chartRecords: Array<{
    workDate: string;
    label: string;
    workingHours: number;
    overtimeHours: number;
    undertimeHours: number;
    lateMinutes: number;
    status: string;
  }>;
  monthlySummary: Array<{
    month: string;
    daysPresent: number;
    workingHours: number;
    overtimeHours: number;
    undertimeHours: number;
    lateMinutes: number;
    onTimeDays: number;
    consistencyPct: number;
  }>;
  statusCounts: {
    onTime: number;
    late: number;
    undertime: number;
    restDay: number;
    incomplete: number;
  };
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { details?: unknown; status?: number };
    err.details = data;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}

export const api = {
  getMe: async (): Promise<ProfileBundle> => parseJson(await authFetch('/api/me')),

  updateAccount: async (payload: {
    username: string;
    displayName: string;
    employeeCode?: string | null;
    department?: string | null;
    position?: string | null;
    supervisorName?: string | null;
    hireDate?: string | null;
  }) =>
    parseJson<{ user: UserAccount }>(
      await authFetch('/api/account', { method: 'PATCH', body: JSON.stringify(payload) }),
    ),

  updateSettings: async (payload: Partial<UserSettingsData> & { recalculateCutoffs?: boolean }) =>
    parseJson<{ settings: UserSettingsData }>(
      await authFetch('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
    ),

  updateSchedule: async (payload: WorkScheduleConfig & { recalculateExisting?: boolean }) =>
    parseJson<{ schedule: WorkScheduleConfig; recalculated: number }>(
      await authFetch('/api/schedule', { method: 'PUT', body: JSON.stringify(payload) }),
    ),

  getDashboard: async (): Promise<DashboardPayload> => parseJson(await authFetch('/api/dashboard')),

  listAttendance: async (params?: {
    startDate?: string;
    endDate?: string;
    source?: string;
    status?: string;
    sortDir?: 'asc' | 'desc';
  }) => {
    const q = new URLSearchParams();
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.source && params.source !== 'all') q.set('source', params.source);
    if (params?.status && params.status !== 'all') q.set('status', params.status);
    if (params?.sortDir) q.set('sortDir', params.sortDir);
    const qs = q.toString();
    return parseJson<{ records: AttendanceRecord[] }>(
      await authFetch(`/api/attendance${qs ? `?${qs}` : ''}`),
    );
  },

  getAttendanceDetail: async (id: number) =>
    parseJson<{
      record: AttendanceRecord;
      rawLogs: RawAttendanceLog[];
      revisions: AttendanceRevisionItem[];
      isCutoffLocked: boolean;
      lockedCutoffLabel: string | null;
    }>(await authFetch(`/api/attendance/${id}`)),

  getAttendanceRevisions: async (id: number) =>
    parseJson<{ revisions: AttendanceRevisionItem[] }>(
      await authFetch(`/api/attendance/${id}/revisions`),
    ),

  createManualAttendance: async (payload: {
    workDate: string;
    timeIn: string | null;
    timeOut: string | null;
    scheduledTimeIn?: string | null;
    scheduledTimeOut?: string | null;
    isRestDayOverride?: boolean;
    notes?: string;
    reason?: string;
    overwriteDuplicates?: boolean;
  }) =>
    parseJson<{ record: AttendanceRecord }>(
      await authFetch('/api/attendance', { method: 'POST', body: JSON.stringify(payload) }),
    ),

  updateAttendance: async (
    id: number,
    payload: {
      workDate?: string;
      timeIn?: string | null;
      timeOut?: string | null;
      scheduledTimeIn?: string | null;
      scheduledTimeOut?: string | null;
      isRestDayOverride?: boolean;
      notes?: string;
      reason?: string;
    },
  ) =>
    parseJson<{ record: AttendanceRecord }>(
      await authFetch(`/api/attendance/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
    ),

  deleteAttendance: async (id: number, reason?: string) =>
    parseJson<{ deletedId: number }>(
      await authFetch(`/api/attendance/${id}`, {
        method: 'DELETE',
        body: reason ? JSON.stringify({ reason }) : undefined,
      }),
    ),

  previewRawLogs: async (rawText: string) =>
    parseJson<{
      source: 'raw_paste';
      extractedTimestamps: number;
      invalidLines: string[];
      duplicatesDetected: number;
      preview: PreviewRow[];
    }>(
      await authFetch('/api/processor/preview-raw', {
        method: 'POST',
        body: JSON.stringify({ rawText }),
      }),
    ),

  previewExcelUpload: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return parseJson<{
      source: 'excel';
      importId: number;
      fileName: string;
      sheetName: string;
      extractedTimestamps: number;
      invalidLines: string[];
      duplicatesDetected: number;
      preview: PreviewRow[];
    }>(await authFetch('/api/processor/preview-upload', { method: 'POST', body: fd }));
  },

  recalculatePreviewRow: async (payload: {
    workDate: string;
    timeIn: string | null;
    timeOut: string | null;
    scheduledTimeIn?: string | null;
    scheduledTimeOut?: string | null;
    isRestDayOverride?: boolean;
    rawTimestamps?: { raw: string; iso: string }[];
  }) =>
    parseJson<{ row: PreviewRow }>(
      await authFetch('/api/processor/recalculate-row', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    ),

  commitPreview: async (payload: {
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
      notes?: string;
      rawTimestamps?: { raw: string; iso: string }[];
    }>;
  }) =>
    parseJson<{ savedCount: number; skippedDuplicates: number; records: AttendanceRecord[] }>(
      await authFetch('/api/processor/commit', { method: 'POST', body: JSON.stringify(payload) }),
    ),

  downloadSampleExcel: async () => {
    const res = await authFetch('/api/processor/sample-excel');
    if (!res.ok) throw new Error('Failed to download sample Excel file.');
    const blob = await res.blob();
    triggerBlobDownload(blob, 'sample_attendance_logs.xlsx');
  },

  getImports: async () =>
    parseJson<{ imports: ImportHistoryItem[] }>(await authFetch('/api/imports')),

  downloadImportFile: async (importId: number, fallbackName: string) => {
    const res = await authFetch(`/api/imports/${importId}/file`);
    if (!res.ok) throw new Error('Original reference file is unavailable.');
    const blob = await res.blob();
    triggerBlobDownload(blob, fallbackName || `import_${importId}.xlsx`);
  },

  saveCfsCredentials: async (payload: {
    cfsUsername: string;
    cfsPassword: string;
    bioId: string;
  }) =>
    parseJson<{ cfs: CfsStatusData; cfsEncryptionConfigured: boolean }>(
      await authFetch('/api/cfs/credentials', { method: 'POST', body: JSON.stringify(payload) }),
    ),

  testCfsConnection: async () =>
    parseJson<{
      ok: boolean;
      message: string;
      requiresManualFallback?: boolean;
      cfs: CfsStatusData;
    }>(await authFetch('/api/cfs/test', { method: 'POST' })),

  disconnectCfs: async () =>
    parseJson<{ cfs: CfsStatusData }>(
      await authFetch('/api/cfs/credentials', { method: 'DELETE' }),
    ),

  fetchCfsAttendance: async (payload: { bioId: string; startDate: string; endDate: string }) =>
    parseJson<{
      ok: boolean;
      source: 'cfs';
      importId: number;
      message: string;
      fileName?: string;
      bioId: string;
      dateRange: { startDate: string; endDate: string };
      extractedTimestamps: number;
      processedRecords: number;
      duplicatesDetected: number;
      warnings: string[];
      preview: PreviewRow[];
    }>(await authFetch('/api/cfs/fetch', { method: 'POST', body: JSON.stringify(payload) })),

  getCutoffSummary: async (params: {
    year: number;
    month: number;
    half: 1 | 2;
    compareYear?: number;
    compareMonth?: number;
    compareHalf?: 1 | 2;
  }) => {
    const q = new URLSearchParams({
      year: String(params.year),
      month: String(params.month),
      half: String(params.half),
    });
    if (params.compareYear && params.compareMonth && params.compareHalf) {
      q.set('compareYear', String(params.compareYear));
      q.set('compareMonth', String(params.compareMonth));
      q.set('compareHalf', String(params.compareHalf));
    }
    return parseJson<{
      cutoff: CutoffDescriptor;
      lockStatus: CutoffLockStatus;
      summary: CutoffSummaryMetrics;
      records: AttendanceRecord[];
      compareCutoff: CutoffDescriptor;
      compareSummary: CutoffSummaryMetrics;
    }>(await authFetch(`/api/cutoffs/summary?${q.toString()}`));
  },

  downloadCutoffExcel: async (params: { year: number; month: number; half: 1 | 2; key: string }) => {
    const q = new URLSearchParams({
      year: String(params.year),
      month: String(params.month),
      half: String(params.half),
    });
    const res = await authFetch(`/api/cutoffs/export-excel?${q.toString()}`);
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(
        typeof errBody?.error === 'string'
          ? errBody.error
          : `Failed to generate Excel cutoff report (${res.status}).`,
      );
    }
    const blob = await res.blob();
    triggerBlobDownload(blob, `Attendance_Cutoff_${params.key}.xlsx`);
  },

  getCalendar: async (year: number, month: number) =>
    parseJson<{
      year: number;
      month: number;
      today: string;
      restDays: number[];
      days: Array<{
        workDate: string;
        day: number;
        weekday: number;
        isScheduledRestDay: boolean;
        indicator: 'present' | 'late' | 'incomplete' | 'rest_day' | 'absent' | 'upcoming';
        record: AttendanceRecord | null;
      }>;
    }>(await authFetch(`/api/calendar?year=${year}&month=${month}`)),

  getOtFormsPreview: async (params: { startDate: string; endDate: string }) => {
    const q = new URLSearchParams({
      startDate: params.startDate,
      endDate: params.endDate,
    });
    return parseJson<{
      startDate: string;
      endDate: string;
      evaluation: OtFormsEvaluationResult;
    }>(await authFetch(`/api/ot-forms/preview?${q.toString()}`));
  },

  exportOtFormExcel: async (payload: {
    kind: 'ot' | 'rdot';
    startDate: string;
    endDate: string;
    cutoffLabel?: string;
    selectedRecordIds?: number[];
    metadata: {
      employeeName: string;
      position: string;
      dateFiled: string;
      supervisorName: string;
      otPurpose: string;
      rdotPurpose: string;
      actualJobDone: string;
    };
  }) => {
    const res = await authFetch('/api/ot-forms/export', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(
        typeof errBody?.error === 'string'
          ? errBody.error
          : `Failed to export ${payload.kind === 'ot' ? 'Overtime' : 'Rest Day OT'} Form.`,
      );
    }
    const blob = await res.blob();
    const fallbackName = buildOtFormFilename(payload.kind, payload.startDate, payload.endDate);
    const headerName = res.headers.get('X-Export-Filename') || fallbackName;
    triggerBlobDownload(blob, headerName);
    return headerName;
  },

  listAnomalies: async (params?: {
    startDate?: string;
    endDate?: string;
    anomalyCode?: string;
    status?: string;
    q?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.anomalyCode && params.anomalyCode !== 'all') q.set('anomalyCode', params.anomalyCode);
    if (params?.status && params.status !== 'all') q.set('status', params.status);
    if (params?.q) q.set('q', params.q);
    const qs = q.toString();
    return parseJson<{ anomalies: AnomalyItem[]; summary: AnomalySummary }>(
      await authFetch(`/api/anomalies${qs ? `?${qs}` : ''}`),
    );
  },

  resolveAnomaly: async (
    recordId: number,
    payload: {
      anomalyCode: string;
      status: 'open' | 'resolved' | 'dismissed';
      resolutionNote?: string;
    },
  ) =>
    parseJson<{ resolution: { id: number; status: string } }>(
      await authFetch(`/api/anomalies/${recordId}/resolve`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    ),

  listExports: async (params?: { exportType?: string; q?: string }) => {
    const q = new URLSearchParams();
    if (params?.exportType && params.exportType !== 'all') q.set('exportType', params.exportType);
    if (params?.q) q.set('q', params.q);
    const qs = q.toString();
    return parseJson<{ exports: ExportHistoryItem[] }>(
      await authFetch(`/api/exports${qs ? `?${qs}` : ''}`),
    );
  },

  listNotifications: async (unreadOnly = false) =>
    parseJson<{ notifications: NotificationItem[]; unreadCount: number }>(
      await authFetch(`/api/notifications${unreadOnly ? '?unreadOnly=true' : ''}`),
    ),

  markNotificationRead: async (id: number) =>
    parseJson<{ notification: NotificationItem }>(
      await authFetch(`/api/notifications/${id}/read`, { method: 'POST' }),
    ),

  markAllNotificationsRead: async () =>
    parseJson<{ ok: boolean }>(await authFetch('/api/notifications/read-all', { method: 'POST' })),
};

export interface AdminAuditLogItem {
  id: number;
  actorUserId: number | null;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  summary: string;
  metadata: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface AdminAttendanceRow {
  id: number;
  userId: number;
  userEmail: string;
  userName: string | null;
  username: string;
  workDate: string;
  timeIn: string | null;
  timeOut: string | null;
  scheduledTimeIn?: string | null;
  scheduledTimeOut?: string | null;
  isOvernight?: boolean;
  isRestDay: boolean;
  workingMinutes: number;
  regularMinutes?: number;
  validOvertimeMinutes: number;
  undertimeMinutes?: number;
  lateMinutes: number;
  status: string;
  source: string;
  notes?: string | null;
  updatedAt: string;
}

export interface AdminOverviewPayload {
  metrics: {
    totalUsers: number;
    adminCount: number;
    suspendedCount: number;
    totalRecords: number;
    incompleteCount: number;
    lateCount: number;
    totalWorkingMinutes: number;
    totalOvertimeMinutes: number;
    restDayShifts: number;
    totalRawLogs: number;
    totalImports: number;
    failedImports: number;
    connectedCfs: number;
    totalCutoffs?: number;
    lockedCutoffs?: number;
    totalRevisions?: number;
    totalBackups?: number;
    lastBackupAt?: string | null;
    totalExports?: number;
  };
  recentAudit: AdminAuditLogItem[];
  recentAttendance: AdminAttendanceRow[];
}

export interface AdminUserSummary {
  id: number;
  uid: string;
  email: string;
  username: string;
  displayName: string | null;
  employeeCode?: string | null;
  department?: string | null;
  position?: string | null;
  supervisorName?: string | null;
  employmentStatus?: string;
  hireDate?: string | null;
  role: 'admin' | 'user';
  isSuspended: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  stats: {
    recordCount: number;
    rawLogCount: number;
    importCount: number;
    lastWorkDate: string | null;
    totalOvertimeMinutes: number;
    incompleteCount: number;
  };
  schedule: {
    regularTimeIn: string;
    regularTimeOut: string;
    restDays: number[];
    customDayCount: number;
  };
  cfs: {
    connected: boolean;
    cfsUsernameHint: string;
    bioId: string;
    connectionStatus: string;
    lastRetrievalAt: string | null;
  };
}

export interface AdminUserDetailPayload {
  user: UserAccount;
  schedule: WorkScheduleConfig;
  settings: UserSettingsData;
  cfs: CfsStatusData;
  recentRecords: AttendanceRecord[];
  recentImports: Omit<ImportHistoryItem, 'hasFile'>[];
}

export interface AdminImportRow {
  id: number;
  userId: number;
  userEmail: string;
  userName: string | null;
  username: string;
  source: string;
  bioId: string | null;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  fileName: string | null;
  extractedTimestamps: number;
  processedRecords: number;
  savedRecords: number;
  duplicatesDetected: number;
  status: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface AdminCutoffRow {
  id: number;
  userId: number;
  userEmail: string;
  userName: string | null;
  username: string;
  year: number;
  month: number;
  half: number;
  label: string;
  startDate: string;
  endDate: string;
  isLocked: boolean;
  lockedAt: string | null;
  lockedByEmail: string | null;
  lockReason: string | null;
  unlockedAt: string | null;
  unlockedByEmail: string | null;
  unlockReason: string | null;
  recordCount: number;
  totalWorkingMinutes: number;
  totalOvertimeMinutes: number;
  incompleteCount: number;
  updatedAt: string;
}

export interface AdminRevisionRow extends AttendanceRevisionItem {
  targetEmail: string;
  targetName: string | null;
}

export interface AdminBackupRow {
  id: number;
  fileName: string;
  storageType: string;
  triggerType: string;
  status: string;
  sha256Checksum: string;
  sizeBytes: number;
  tableCounts: string | null;
  createdByEmail: string;
  notes: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface EncryptionStatusInfo {
  persistentKeyConfigured: boolean;
  activeKeyVersion: string;
  previousKeyCount: number;
  rotationReady: boolean;
}

export const adminApi = {
  getOverview: async (): Promise<AdminOverviewPayload> =>
    parseJson(await authFetch('/api/admin/overview')),

  listUsers: async (params?: { q?: string; role?: string; status?: string }) => {
    const q = new URLSearchParams();
    if (params?.q) q.set('q', params.q);
    if (params?.role && params.role !== 'all') q.set('role', params.role);
    if (params?.status && params.status !== 'all') q.set('status', params.status);
    const qs = q.toString();
    return parseJson<{ users: AdminUserSummary[] }>(
      await authFetch(`/api/admin/users${qs ? `?${qs}` : ''}`),
    );
  },

  getUserDetail: async (userId: number): Promise<AdminUserDetailPayload> =>
    parseJson(await authFetch(`/api/admin/users/${userId}`)),

  updateUserRole: async (userId: number, role: 'admin' | 'user') =>
    parseJson<{ user: UserAccount }>(
      await authFetch(`/api/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    ),

  updateUserStatus: async (userId: number, isSuspended: boolean) =>
    parseJson<{ user: UserAccount }>(
      await authFetch(`/api/admin/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isSuspended }),
      }),
    ),

  updateUserSchedule: async (
    userId: number,
    payload: WorkScheduleConfig & { recalculateExisting?: boolean },
  ) =>
    parseJson<{ schedule: WorkScheduleConfig; recalculated: number; skippedLocked?: number }>(
      await authFetch(`/api/admin/users/${userId}/schedule`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    ),

  listAttendance: async (params?: {
    userId?: number;
    startDate?: string;
    endDate?: string;
    status?: string;
    source?: string;
    q?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.userId) q.set('userId', String(params.userId));
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.status && params.status !== 'all') q.set('status', params.status);
    if (params?.source && params.source !== 'all') q.set('source', params.source);
    if (params?.q) q.set('q', params.q);
    const qs = q.toString();
    return parseJson<{ records: AdminAttendanceRow[] }>(
      await authFetch(`/api/admin/attendance${qs ? `?${qs}` : ''}`),
    );
  },

  updateAttendance: async (
    recordId: number,
    payload: {
      workDate?: string;
      timeIn?: string | null;
      timeOut?: string | null;
      scheduledTimeIn?: string | null;
      scheduledTimeOut?: string | null;
      isRestDayOverride?: boolean;
      notes?: string;
      reason: string;
    },
  ) =>
    parseJson<{ record: AttendanceRecord }>(
      await authFetch(`/api/admin/attendance/${recordId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    ),

  deleteAttendance: async (recordId: number, reason?: string) =>
    parseJson<{ deletedId: number }>(
      await authFetch(`/api/admin/attendance/${recordId}`, {
        method: 'DELETE',
        body: reason ? JSON.stringify({ reason }) : undefined,
      }),
    ),

  listCutoffs: async (params?: { userId?: number; locked?: string }) => {
    const q = new URLSearchParams();
    if (params?.userId) q.set('userId', String(params.userId));
    if (params?.locked && params.locked !== 'all') q.set('locked', params.locked);
    const qs = q.toString();
    return parseJson<{ cutoffs: AdminCutoffRow[] }>(
      await authFetch(`/api/admin/cutoffs${qs ? `?${qs}` : ''}`),
    );
  },

  ensureCutoff: async (payload: { userId: number; year: number; month: number; half: 1 | 2 }) =>
    parseJson<{ cutoff: AdminCutoffRow }>(
      await authFetch('/api/admin/cutoffs/ensure', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    ),

  lockCutoff: async (cutoffId: number, reason?: string) =>
    parseJson<{ cutoff: AdminCutoffRow }>(
      await authFetch(`/api/admin/cutoffs/${cutoffId}/lock`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    ),

  unlockCutoff: async (cutoffId: number, reason: string) =>
    parseJson<{ cutoff: AdminCutoffRow; reminder: string }>(
      await authFetch(`/api/admin/cutoffs/${cutoffId}/unlock`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    ),

  listRevisions: async (params?: {
    userId?: number;
    workDate?: string;
    action?: string;
    q?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.userId) q.set('userId', String(params.userId));
    if (params?.workDate) q.set('workDate', params.workDate);
    if (params?.action && params.action !== 'all') q.set('action', params.action);
    if (params?.q) q.set('q', params.q);
    const qs = q.toString();
    return parseJson<{ revisions: AdminRevisionRow[] }>(
      await authFetch(`/api/admin/revisions${qs ? `?${qs}` : ''}`),
    );
  },

  listImports: async () =>
    parseJson<{ imports: AdminImportRow[] }>(await authFetch('/api/admin/imports')),

  listAuditLogs: async (params?: {
    action?: string;
    targetType?: string;
    q?: string;
    startDate?: string;
    endDate?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.action && params.action !== 'all') q.set('action', params.action);
    if (params?.targetType && params.targetType !== 'all') q.set('targetType', params.targetType);
    if (params?.q) q.set('q', params.q);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const qs = q.toString();
    return parseJson<{ logs: AdminAuditLogItem[] }>(
      await authFetch(`/api/admin/audit-logs${qs ? `?${qs}` : ''}`),
    );
  },

  downloadAuditLogsExcel: async (params?: { action?: string; targetType?: string }) => {
    const q = new URLSearchParams();
    if (params?.action && params.action !== 'all') q.set('action', params.action);
    if (params?.targetType && params.targetType !== 'all') q.set('targetType', params.targetType);
    const qs = q.toString();
    const res = await authFetch(`/api/admin/audit-logs/export${qs ? `?${qs}` : ''}`);
    if (!res.ok) throw new Error('Failed to export audit logs.');
    const blob = await res.blob();
    triggerBlobDownload(blob, `ChronoLog_Audit_Log_${new Date().toISOString().slice(0, 10)}.xlsx`);
  },

  listBackups: async () =>
    parseJson<{
      backups: AdminBackupRow[];
      encryptionStatus: EncryptionStatusInfo;
      cfsKeyVersions: Array<{ keyVersion: string; count: number }>;
    }>(await authFetch('/api/admin/backups')),

  createBackup: async (notes?: string) =>
    parseJson<{ backup: AdminBackupRow; tableCounts: Record<string, number> }>(
      await authFetch('/api/admin/backups', {
        method: 'POST',
        body: JSON.stringify({ notes }),
      }),
    ),

  verifyBackup: async (backupId: number) =>
    parseJson<{
      backup: AdminBackupRow;
      keyVersion: string;
      counts: Record<string, number>;
    }>(await authFetch(`/api/admin/backups/${backupId}/verify`, { method: 'POST' })),

  downloadBackup: async (backupId: number, fileName: string) => {
    const res = await authFetch(`/api/admin/backups/${backupId}/download`);
    if (!res.ok) throw new Error('Failed to download encrypted backup archive.');
    const blob = await res.blob();
    triggerBlobDownload(blob, fileName || `chronolog_backup_${backupId}.clbak`);
  },

  restoreBackup: async (backupId: number, confirmText: string, reason: string) =>
    parseJson<{
      restoredBackupId: number;
      safetyBackupId: number;
      restoredCounts: {
        restoredSchedules: number;
        restoredCutoffs: number;
        restoredRecords: number;
        restoredRawLogs: number;
      };
    }>(
      await authFetch(`/api/admin/backups/${backupId}/restore`, {
        method: 'POST',
        body: JSON.stringify({ confirmText, reason }),
      }),
    ),

  rotateCfsKeys: async () =>
    parseJson<{
      activeKeyVersion: string;
      rotatedCount: number;
      alreadyCurrentCount: number;
      failedCount: number;
    }>(await authFetch('/api/admin/security/rotate-cfs-keys', { method: 'POST' })),

  updateUserProfile: async (
    userId: number,
    payload: {
      displayName?: string;
      employeeCode?: string | null;
      department?: string | null;
      position?: string | null;
      supervisorName?: string | null;
      employmentStatus?: string;
      hireDate?: string | null;
    },
  ) =>
    parseJson<{ user: UserAccount }>(
      await authFetch(`/api/admin/users/${userId}/profile`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    ),

  listAnomalies: async (params?: {
    userId?: number;
    startDate?: string;
    endDate?: string;
    anomalyCode?: string;
    status?: string;
    q?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.userId) q.set('userId', String(params.userId));
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.anomalyCode && params.anomalyCode !== 'all') q.set('anomalyCode', params.anomalyCode);
    if (params?.status && params.status !== 'all') q.set('status', params.status);
    if (params?.q) q.set('q', params.q);
    const qs = q.toString();
    return parseJson<{ anomalies: AnomalyItem[]; summary: AnomalySummary }>(
      await authFetch(`/api/admin/anomalies${qs ? `?${qs}` : ''}`),
    );
  },

  resolveAnomaly: async (
    recordId: number,
    payload: {
      targetUserId: number;
      anomalyCode: string;
      status: 'open' | 'resolved' | 'dismissed';
      resolutionNote?: string;
    },
  ) =>
    parseJson<{ resolution: { id: number; status: string } }>(
      await authFetch(`/api/admin/anomalies/${recordId}/resolve`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    ),

  listExports: async (params?: { userId?: number; exportType?: string; q?: string }) => {
    const q = new URLSearchParams();
    if (params?.userId) q.set('userId', String(params.userId));
    if (params?.exportType && params.exportType !== 'all') q.set('exportType', params.exportType);
    if (params?.q) q.set('q', params.q);
    const qs = q.toString();
    return parseJson<{ exports: ExportHistoryItem[] }>(
      await authFetch(`/api/admin/exports${qs ? `?${qs}` : ''}`),
    );
  },
};

