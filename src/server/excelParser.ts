import ExcelJS from 'exceljs';
import {
  extractTimestampsFromRawText,
  pad2,
  parseFlexibleTimestamp,
  type ParsedTimestamp,
} from '../shared/attendanceEngine.ts';

function dateObjectToTimestamp(dt: Date): ParsedTimestamp | null {
  if (Number.isNaN(dt.getTime())) return null;
  const raw = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())} ${pad2(
    dt.getUTCHours(),
  )}:${pad2(dt.getUTCMinutes())}:${pad2(dt.getUTCSeconds())}`;
  return parseFlexibleTimestamp(raw);
}

function excelSerialToDate(serial: number): Date | null {
  if (!Number.isFinite(serial) || serial < 36526 || serial > 73050) return null;
  const utcDays = Math.floor(serial - 25569);
  const frac = serial - Math.floor(serial);
  const ms = utcDays * 86400000 + Math.round(frac * 86400000);
  return new Date(ms);
}

function cellValueToPrimitive(value: ExcelJS.CellValue): string | number | Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') {
    if ('result' in value && value.result !== undefined) {
      return cellValueToPrimitive(value.result as ExcelJS.CellValue);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((r) => r.text).join('');
    }
  }
  return String(value);
}

const FORMULA_TRIGGER_RE = /^[\t\r ]*[=+\-@]/;

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel DDE & formula execution)
 * by prefixing untrusted text that starts with =, +, -, @, tab, or CR with a single quote.
 * Numeric values remain real numbers.
 */
export function sanitizeExcelCell<T extends string | number>(value: T): T {
  if (typeof value !== 'string') return value;
  if (FORMULA_TRIGGER_RE.test(value)) {
    return `'${value}` as T;
  }
  return value;
}

function validateSpreadsheetBuffer(buffer: Buffer, isCsv: boolean): void {
  if (!buffer || buffer.length === 0) {
    throw new Error(isCsv ? 'Invalid CSV file: file is empty.' : 'Invalid Excel file: file is empty.');
  }
  if (isCsv) {
    // Reject binary payloads masquerading as CSV
    const sampleLen = Math.min(buffer.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (buffer[i] === 0x00) {
        throw new Error('Invalid CSV file: binary content detected.');
      }
    }
    return;
  }

  // .xlsx is an OOXML ZIP archive starting with PK\x03\x04 (or empty/spanned ZIP header)
  const hasZipMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);

  if (!hasZipMagic) {
    throw new Error('Invalid Excel file: file signature does not match a valid .xlsx workbook.');
  }
}

/**
 * Extracts attendance timestamps from .xlsx or .csv buffers using ExcelJS.
 * Handles single datetime columns, separate Date + Time columns, and Excel Date objects.
 */
export async function parseSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string,
): Promise<{ parsed: ParsedTimestamp[]; invalidRows: string[]; sheetName: string }> {
  const lower = fileName.toLowerCase();
  const isCsv = lower.endsWith('.csv') || lower.endsWith('.txt');
  validateSpreadsheetBuffer(buffer, isCsv);

  if (isCsv) {
    const text = buffer.toString('utf8');
    const { parsed, invalidLines } = extractTimestampsFromRawText(text);
    return { parsed, invalidRows: invalidLines, sheetName: 'CSV' };
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    return { parsed: [], invalidRows: [], sheetName: 'Empty' };
  }

  const parsed: ParsedTimestamp[] = [];
  const invalidRows: string[] = [];

  sheet.eachRow((excelRow, rowNumber) => {
    const cells: Array<string | number | Date | null> = [];
    excelRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cells[colNumber - 1] = cellValueToPrimitive(cell.value);
    });

    if (cells.every((c) => c === null || String(c).trim() === '')) return;

    let foundInRow = false;

    for (let colIdx = 0; colIdx < cells.length; colIdx++) {
      const cell = cells[colIdx];
      if (cell === null || cell === '') continue;

      if (cell instanceof Date) {
        const hasTime =
          cell.getUTCHours() !== 0 || cell.getUTCMinutes() !== 0 || cell.getUTCSeconds() !== 0;
        if (hasTime) {
          const ts = dateObjectToTimestamp(cell);
          if (ts) {
            parsed.push(ts);
            foundInRow = true;
            continue;
          }
        } else {
          // Date-only cell, check next cell for time
          const nextCell = cells[colIdx + 1];
          const datePrefix = `${cell.getUTCFullYear()}-${pad2(cell.getUTCMonth() + 1)}-${pad2(
            cell.getUTCDate(),
          )}`;
          if (nextCell instanceof Date) {
            const combined = `${datePrefix} ${pad2(nextCell.getUTCHours())}:${pad2(
              nextCell.getUTCMinutes(),
            )}:${pad2(nextCell.getUTCSeconds())}`;
            const ts = parseFlexibleTimestamp(combined);
            if (ts) {
              parsed.push(ts);
              foundInRow = true;
              colIdx++;
              continue;
            }
          } else if (typeof nextCell === 'number' && nextCell >= 0 && nextCell < 1) {
            const totalSec = Math.round(nextCell * 86400);
            const hh = Math.floor(totalSec / 3600);
            const mm = Math.floor((totalSec % 3600) / 60);
            const ss = totalSec % 60;
            const ts = parseFlexibleTimestamp(`${datePrefix} ${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`);
            if (ts) {
              parsed.push(ts);
              foundInRow = true;
              colIdx++;
              continue;
            }
          } else if (typeof nextCell === 'string' && nextCell.trim()) {
            const ts = parseFlexibleTimestamp(`${datePrefix} ${nextCell.trim()}`);
            if (ts) {
              parsed.push(ts);
              foundInRow = true;
              colIdx++;
              continue;
            }
          }
        }
      }

      if (typeof cell === 'number' && cell > 36526 && cell < 73050) {
        if (Math.abs(cell - Math.floor(cell)) > 0.00001) {
          const dt = excelSerialToDate(cell);
          const ts = dt ? dateObjectToTimestamp(dt) : null;
          if (ts) {
            parsed.push(ts);
            foundInRow = true;
            continue;
          }
        } else {
          const nextCell = cells[colIdx + 1];
          if (typeof nextCell === 'number' && nextCell >= 0 && nextCell < 1) {
            const dt = excelSerialToDate(cell + nextCell);
            const ts = dt ? dateObjectToTimestamp(dt) : null;
            if (ts) {
              parsed.push(ts);
              foundInRow = true;
              colIdx++;
              continue;
            }
          }
        }
      }

      if (typeof cell === 'string') {
        const direct = parseFlexibleTimestamp(cell);
        if (direct) {
          parsed.push(direct);
          foundInRow = true;
          continue;
        }
        const nextCell = cells[colIdx + 1];
        if (nextCell !== null && nextCell !== undefined && String(nextCell).trim() !== '') {
          let nextStr = String(nextCell).trim();
          if (nextCell instanceof Date) {
            nextStr = `${pad2(nextCell.getUTCHours())}:${pad2(nextCell.getUTCMinutes())}:${pad2(
              nextCell.getUTCSeconds(),
            )}`;
          } else if (typeof nextCell === 'number' && nextCell >= 0 && nextCell < 1) {
            const totalSec = Math.round(nextCell * 86400);
            nextStr = `${pad2(Math.floor(totalSec / 3600))}:${pad2(
              Math.floor((totalSec % 3600) / 60),
            )}:${pad2(totalSec % 60)}`;
          }
          const combined = parseFlexibleTimestamp(`${cell.trim()} ${nextStr}`);
          if (combined) {
            parsed.push(combined);
            foundInRow = true;
            colIdx++;
            continue;
          }
        }
      }
    }

    if (!foundInRow && rowNumber > 1) {
      const joined = cells
        .map((c) => String(c ?? '').trim())
        .filter(Boolean)
        .join(' | ');
      if (
        joined &&
        !/^(bio|id|name|employee|date|time|status|total|summary|department)/i.test(joined)
      ) {
        invalidRows.push(joined);
      }
    }
  });

  return { parsed, invalidRows, sheetName: sheet.name };
}

export async function buildWorkbookFromRows(
  sheetName: string,
  rows: Array<Array<string | number>>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  for (const row of rows) {
    ws.addRow(row.map((cell) => sanitizeExcelCell(cell)));
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

/**
 * Generates a realistic sample Excel (.xlsx) workbook buffer containing the
 * overnight shift example and typical biometric timestamps for testing/reference.
 */
export async function buildSampleAttendanceWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Attendance_InOut');
  ws.columns = [
    { header: 'Bio ID', width: 10 },
    { header: 'Employee', width: 20 },
    { header: 'Date', width: 14 },
    { header: 'Time', width: 12 },
    { header: 'Log Type', width: 10 },
  ];

  const rows = [
    ['1042', 'Personal Account', '2026-11-29', '10:20 AM', 'IN'],
    ['1042', 'Personal Account', '2026-11-30', '03:02 AM', 'OUT'],
    ['1042', 'Personal Account', '2026-11-30', '08:02 AM', 'IN'],
    ['1042', 'Personal Account', '2026-11-30', '09:02 PM', 'OUT'],
    ['1042', 'Personal Account', '2026-11-30', '09:05 PM', 'OUT'],
    ['1042', 'Personal Account', '2026-12-01', '10:25 AM', 'IN'],
    ['1042', 'Personal Account', '2026-12-01', '09:10 PM', 'OUT'],
    ['1042', 'Personal Account', '2026-12-02', '10:48 AM', 'IN'],
    ['1042', 'Personal Account', '2026-12-02', '09:02 PM', 'OUT'],
    ['1042', 'Personal Account', '2026-12-03', '10:30 AM', 'IN'],
    ['1042', 'Personal Account', '2026-12-03', '11:45 PM', 'OUT'],
    ['1042', 'Personal Account', '2026-12-04', '10:28 AM', 'IN'],
    ['1042', 'Personal Account', '2026-12-04', '06:30 PM', 'OUT'],
  ];

  for (const r of rows) ws.addRow(r);
  ws.getRow(1).font = { bold: true };
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}
