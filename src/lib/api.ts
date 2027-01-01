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
  createdAt: string;
  updatedAt: string;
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

  updateAccount: async (payload: { username: string; displayName: string }) =>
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
    parseJson<{ record: AttendanceRecord; rawLogs: RawAttendanceLog[] }>(
      await authFetch(`/api/attendance/${id}`),
    ),

  createManualAttendance: async (payload: {
    workDate: string;
    timeIn: string | null;
    timeOut: string | null;
    scheduledTimeIn?: string | null;
    scheduledTimeOut?: string | null;
    isRestDayOverride?: boolean;
    notes?: string;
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
    },
  ) =>
    parseJson<{ record: AttendanceRecord }>(
      await authFetch(`/api/attendance/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
    ),

  deleteAttendance: async (id: number) =>
    parseJson<{ deletedId: number }>(await authFetch(`/api/attendance/${id}`, { method: 'DELETE' })),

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
};
