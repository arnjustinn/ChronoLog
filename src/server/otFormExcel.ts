import ExcelJS from 'exceljs';
import {
  formatMinutesDecimal,
  formatTimeDisplay,
} from '../shared/attendanceEngine.ts';
import {
  formatLongDate,
  formatShortSheetName,
  type EvaluatedOtFormRow,
} from '../shared/otFormEngine.ts';
import { sanitizeExcelCell } from './excelParser.ts';

export const DEFAULT_SUPERVISOR_NAME = 'Gilbert Dioquino';

export interface OtFormMetadata {
  employeeName: string;
  position: string;
  dateFiled: string; // YYYY-MM-DD
  supervisorName: string;
  otPurpose: string;
  rdotPurpose: string;
  actualJobDone: string;
}

const THIN_BLACK: ExcelJS.Border = { style: 'thin', color: { argb: 'FF000000' } };
const MEDIUM_BLACK: ExcelJS.Border = { style: 'medium', color: { argb: 'FF000000' } };

const FONT_REGULAR: Partial<ExcelJS.Font> = { name: 'Calibri', size: 10, color: { argb: 'FF000000' } };
const FONT_BOLD: Partial<ExcelJS.Font> = {
  name: 'Calibri',
  size: 10,
  bold: true,
  color: { argb: 'FF000000' },
};
const FONT_BANNER: Partial<ExcelJS.Font> = {
  name: 'Calibri',
  size: 11,
  bold: true,
  color: { argb: 'FFFFFFFF' },
};
const FILL_BLACK: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF000000' },
};
const FILL_CHECKED_GREEN: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF548235' },
};
const FILL_WHITE: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFFFFF' },
};

const FORM_BLOCK_OFFSET = 36; // Top form: rows 2..36, Spacer: row 37, Bottom form: rows 38..72

function setBottomLine(ws: ExcelJS.Worksheet, row: number, colStart: number, colEnd: number) {
  for (let c = colStart; c <= colEnd; c++) {
    const cell = ws.getCell(row, c);
    cell.border = { ...cell.border, bottom: THIN_BLACK };
  }
}

function setBoxBorder(
  ws: ExcelJS.Worksheet,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
  style: ExcelJS.Border = MEDIUM_BLACK,
) {
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const cell = ws.getCell(r, c);
      const next: Partial<ExcelJS.Borders> = { ...cell.border };
      if (r === r1) next.top = style;
      if (r === r2) next.bottom = style;
      if (c === c1) next.left = style;
      if (c === c2) next.right = style;
      cell.border = next;
    }
  }
}

function configureFormSheetLayout(ws: ExcelJS.Worksheet, hasTwoForms: boolean) {
  ws.views = [{ showGridLines: true }];
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: hasTwoForms ? 'portrait' : 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
    margins: { left: 0.25, right: 0.25, top: 0.25, bottom: 0.25, header: 0.1, footer: 0.1 },
  };

  // Columns A through R (exact proportions from reference image)
  const colWidths = [
    3,  // A (left margin)
    4,  // B (outer frame left padding)
    11, // C
    11, // D (checkbox col left)
    11, // E
    10, // F
    11, // G
    11, // H
    5,  // I (center gutter)
    5,  // J
    13, // K (right labels)
    11, // L (checkbox col right / From:)
    12, // M (From value)
    7,  // N (To:)
    12, // O (To value)
    11, // P
    4,  // Q (outer frame right padding)
    3,  // R (right margin)
  ];
  colWidths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  ws.getRow(1).height = 10;
}

/**
 * Renders a single SCHEDULE REQUEST FORM block starting at `rowOffset + 2` through `rowOffset + 36`.
 * Two blocks fit vertically per worksheet separated by a single small spacer row (row 37).
 */
function renderScheduleRequestBlock(
  ws: ExcelJS.Worksheet,
  kind: 'ot' | 'rdot',
  row: EvaluatedOtFormRow,
  meta: OtFormMetadata,
  rowOffset: number,
) {
  const r = (baseRow: number) => baseRow + rowOffset;
  const merge = (c1: string, r1: number, c2: string, r2: number) => {
    ws.mergeCells(`${c1}${r(r1)}:${c2}${r(r2)}`);
  };
  const cellAt = (col: string, baseRow: number) => ws.getCell(`${col}${r(baseRow)}`);

  // Row heights for this block
  ws.getRow(r(2)).height = 10;
  ws.getRow(r(3)).height = 22;
  ws.getRow(r(4)).height = 10;
  ws.getRow(r(5)).height = 19;
  ws.getRow(r(6)).height = 19;
  ws.getRow(r(7)).height = 10;
  ws.getRow(r(8)).height = 20;
  ws.getRow(r(9)).height = 10;
  for (let i = 10; i <= 20; i++) ws.getRow(r(i)).height = 18;
  ws.getRow(r(21)).height = 10;
  ws.getRow(r(22)).height = 20;
  ws.getRow(r(23)).height = 10;
  for (let i = 24; i <= 30; i++) ws.getRow(r(i)).height = 18;
  ws.getRow(r(31)).height = 10;
  ws.getRow(r(32)).height = 22;
  ws.getRow(r(33)).height = 18;
  ws.getRow(r(34)).height = 22;
  ws.getRow(r(35)).height = 18;
  ws.getRow(r(36)).height = 10;

  // Apply default white background inside outer form box B(2+offset):Q(36+offset)
  for (let i = 2; i <= 36; i++) {
    for (let c = 2; c <= 17; c++) {
      const cell = ws.getCell(r(i), c);
      cell.font = FONT_REGULAR;
      cell.fill = FILL_WHITE;
    }
  }

  // Row 3: SCHEDULE REQUEST FORM black banner (C3:P3)
  merge('C', 3, 'P', 3);
  const titleCell = cellAt('C', 3);
  titleCell.value = 'SCHEDULE REQUEST FORM';
  titleCell.font = FONT_BANNER;
  titleCell.fill = FILL_BLACK;
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };

  // Row 5: NAME & DATE FILED
  merge('C', 5, 'D', 5);
  cellAt('C', 5).value = 'NAME:';
  cellAt('C', 5).font = FONT_BOLD;
  cellAt('C', 5).alignment = { vertical: 'middle' };

  merge('E', 5, 'H', 5);
  cellAt('E', 5).value = sanitizeExcelCell(meta.employeeName || '');
  cellAt('E', 5).font = FONT_REGULAR;
  cellAt('E', 5).alignment = { horizontal: 'center', vertical: 'middle' };
  setBottomLine(ws, r(5), 5, 8);

  merge('J', 5, 'K', 5);
  cellAt('J', 5).value = 'DATE FILED:';
  cellAt('J', 5).font = FONT_BOLD;
  cellAt('J', 5).alignment = { vertical: 'middle' };

  merge('L', 5, 'O', 5);
  cellAt('L', 5).value = formatLongDate(meta.dateFiled);
  cellAt('L', 5).font = FONT_REGULAR;
  cellAt('L', 5).alignment = { horizontal: 'center', vertical: 'middle' };
  setBottomLine(ws, r(5), 12, 15);

  // Row 6: POSITION
  merge('C', 6, 'D', 6);
  cellAt('C', 6).value = 'POSITION:';
  cellAt('C', 6).font = FONT_BOLD;
  cellAt('C', 6).alignment = { vertical: 'middle' };

  merge('E', 6, 'H', 6);
  cellAt('E', 6).value = sanitizeExcelCell(meta.position || '');
  cellAt('E', 6).font = FONT_REGULAR;
  cellAt('E', 6).alignment = { horizontal: 'center', vertical: 'middle' };
  setBottomLine(ws, r(6), 5, 8);

  // Row 8: Checkboxes (OB unchecked, OT checked olive green)
  const obBox = cellAt('D', 8);
  obBox.fill = FILL_WHITE;
  obBox.border = { top: MEDIUM_BLACK, bottom: MEDIUM_BLACK, left: MEDIUM_BLACK, right: MEDIUM_BLACK };
  merge('E', 8, 'H', 8);
  cellAt('E', 8).value = 'Official Business (OB)';
  cellAt('E', 8).font = FONT_BOLD;
  cellAt('E', 8).alignment = { vertical: 'middle' };

  const otBox = cellAt('L', 8);
  otBox.fill = FILL_CHECKED_GREEN;
  otBox.border = { top: MEDIUM_BLACK, bottom: MEDIUM_BLACK, left: MEDIUM_BLACK, right: MEDIUM_BLACK };
  merge('M', 8, 'P', 8);
  cellAt('M', 8).value = 'Overtime (OT)';
  cellAt('M', 8).font = FONT_BOLD;
  cellAt('M', 8).alignment = { vertical: 'middle' };

  // Rows 10–13 Left: Official Business (OB) template fields (left blank)
  merge('C', 10, 'D', 10);
  cellAt('C', 10).value = 'Destination:';
  cellAt('C', 10).font = FONT_BOLD;
  merge('E', 10, 'H', 10);
  setBottomLine(ws, r(10), 5, 8);

  merge('C', 11, 'D', 11);
  cellAt('C', 11).value = 'Date Applied:';
  cellAt('C', 11).font = FONT_BOLD;
  merge('E', 11, 'H', 11);
  setBottomLine(ws, r(11), 5, 8);

  merge('C', 12, 'D', 12);
  cellAt('C', 12).value = 'Covered Time:';
  cellAt('C', 12).font = FONT_BOLD;
  merge('E', 12, 'H', 12);
  setBottomLine(ws, r(12), 5, 8);

  cellAt('D', 13).value = 'From:';
  cellAt('D', 13).font = FONT_BOLD;
  cellAt('D', 13).alignment = { horizontal: 'right', vertical: 'middle' };
  setBottomLine(ws, r(13), 5, 5);
  cellAt('F', 13).value = 'To:';
  cellAt('F', 13).font = FONT_BOLD;
  cellAt('F', 13).alignment = { horizontal: 'right', vertical: 'middle' };
  setBottomLine(ws, r(13), 7, 7);

  // Rows 10–13 Right: Overtime (OT) POPULATED SECTION
  merge('K', 10, 'L', 10);
  cellAt('K', 10).value = 'Date Applied:';
  cellAt('K', 10).font = FONT_BOLD;
  cellAt('K', 10).alignment = { vertical: 'middle' };

  merge('M', 10, 'P', 10);
  cellAt('M', 10).value = formatLongDate(row.workDate);
  cellAt('M', 10).font = FONT_REGULAR;
  cellAt('M', 10).alignment = { horizontal: 'center', vertical: 'middle' };
  setBottomLine(ws, r(10), 13, 16);

  merge('K', 11, 'L', 11);
  cellAt('K', 11).value = 'Covered Time:';
  cellAt('K', 11).font = FONT_BOLD;
  cellAt('K', 11).alignment = { vertical: 'middle' };

  merge('M', 11, 'P', 11);
  if (kind === 'rdot') {
    // RDOT Covered Time is always exactly 'RDOT'
    cellAt('M', 11).value = 'RDOT';
  } else {
    const hrs = formatMinutesDecimal(row.regularFormOtMinutes);
    const label =
      row.morningOt.qualified && row.eveningOt.qualified
        ? `${hrs} hrs (Morning & Evening OT)`
        : row.morningOt.qualified
          ? `${hrs} hrs (Morning OT)`
          : `${hrs} hrs (Evening OT)`;
    cellAt('M', 11).value = label;
  }
  cellAt('M', 11).font = FONT_REGULAR;
  cellAt('M', 11).alignment = { horizontal: 'center', vertical: 'middle' };
  setBottomLine(ws, r(11), 13, 16);

  // Row 12 (and Row 13 if combined Morning + Evening OT)
  cellAt('L', 12).value = 'From:';
  cellAt('L', 12).font = FONT_BOLD;
  cellAt('L', 12).alignment = { horizontal: 'right', vertical: 'middle' };
  cellAt('N', 12).value = 'To:';
  cellAt('N', 12).font = FONT_BOLD;
  cellAt('N', 12).alignment = { horizontal: 'right', vertical: 'middle' };
  setBottomLine(ws, r(12), 13, 13);
  setBottomLine(ws, r(12), 15, 15);

  if (kind === 'rdot') {
    // RDOT Time uses the employee's scheduled shift time (e.g. 10:30 AM to 9:00 PM)
    cellAt('M', 12).value = row.scheduledTimeInDisplay;
    cellAt('O', 12).value = row.scheduledTimeOutDisplay;
  } else if (row.morningOt.qualified && row.eveningOt.qualified) {
    // Row 12: Morning OT (8:30 AM – 10:00 AM)
    cellAt('M', 12).value = row.morningOt.startDisplay;
    cellAt('O', 12).value = row.morningOt.endDisplay;
    // Row 13: Evening OT (9:00 PM – 11:00 PM)
    cellAt('L', 13).value = 'From:';
    cellAt('L', 13).font = FONT_BOLD;
    cellAt('L', 13).alignment = { horizontal: 'right', vertical: 'middle' };
    cellAt('M', 13).value = row.eveningOt.startDisplay;
    cellAt('M', 13).alignment = { horizontal: 'center', vertical: 'middle' };
    setBottomLine(ws, r(13), 13, 13);
    cellAt('N', 13).value = 'To:';
    cellAt('N', 13).font = FONT_BOLD;
    cellAt('N', 13).alignment = { horizontal: 'right', vertical: 'middle' };
    cellAt('O', 13).value = row.eveningOt.endDisplay;
    cellAt('O', 13).alignment = { horizontal: 'center', vertical: 'middle' };
    setBottomLine(ws, r(13), 15, 15);
  } else if (row.morningOt.qualified) {
    cellAt('M', 12).value = row.morningOt.startDisplay;
    cellAt('O', 12).value = row.morningOt.endDisplay;
  } else {
    cellAt('M', 12).value = row.eveningOt.startDisplay;
    cellAt('O', 12).value = row.eveningOt.endDisplay;
  }
  cellAt('M', 12).alignment = { horizontal: 'center', vertical: 'middle' };
  cellAt('O', 12).alignment = { horizontal: 'center', vertical: 'middle' };

  // Rows 15–17 Left: OB Purpose
  merge('C', 15, 'D', 15);
  cellAt('C', 15).value = 'Purpose:';
  cellAt('C', 15).font = FONT_BOLD;
  merge('C', 16, 'H', 16);
  setBottomLine(ws, r(16), 3, 8);
  merge('C', 17, 'H', 17);
  setBottomLine(ws, r(17), 3, 8);

  // Rows 15–20 Right: OT Purpose & Actual Job Done (clean, no Actual Log or Actual Rendered lines)
  merge('K', 15, 'L', 15);
  cellAt('K', 15).value = 'Purpose:';
  cellAt('K', 15).font = FONT_BOLD;

  merge('K', 16, 'P', 16);
  cellAt('K', 16).value = sanitizeExcelCell(
    kind === 'rdot' ? meta.rdotPurpose : row.autoOtPurpose || meta.otPurpose,
  );
  cellAt('K', 16).alignment = { horizontal: 'center', vertical: 'middle' };
  setBottomLine(ws, r(16), 11, 16);

  merge('K', 17, 'P', 17);
  setBottomLine(ws, r(17), 11, 16);

  merge('K', 18, 'P', 18);
  cellAt('K', 18).value = 'Actual Job Done: (attached reports)';
  cellAt('K', 18).font = FONT_BOLD;
  cellAt('K', 18).alignment = { vertical: 'middle' };

  merge('K', 19, 'P', 19);
  cellAt('K', 19).value = sanitizeExcelCell(meta.actualJobDone || '');
  cellAt('K', 19).alignment = { horizontal: 'center', vertical: 'middle' };
  setBottomLine(ws, r(19), 11, 16);

  merge('K', 20, 'P', 20);
  setBottomLine(ws, r(20), 11, 16);

  // Row 22: Bottom Checkboxes (Offsetting & Change of Work Schedule — both unchecked)
  const offBox = cellAt('D', 22);
  offBox.fill = FILL_WHITE;
  offBox.border = { top: MEDIUM_BLACK, bottom: MEDIUM_BLACK, left: MEDIUM_BLACK, right: MEDIUM_BLACK };
  merge('E', 22, 'H', 22);
  cellAt('E', 22).value = 'Offsetting (Attached Reference)';
  cellAt('E', 22).font = FONT_BOLD;
  cellAt('E', 22).alignment = { vertical: 'middle' };

  const cwsBox = cellAt('L', 22);
  cwsBox.fill = FILL_WHITE;
  cwsBox.border = { top: MEDIUM_BLACK, bottom: MEDIUM_BLACK, left: MEDIUM_BLACK, right: MEDIUM_BLACK };
  merge('M', 22, 'P', 22);
  cellAt('M', 22).value = 'Change of Work Schedule';
  cellAt('M', 22).font = FONT_BOLD;
  cellAt('M', 22).alignment = { vertical: 'middle' };

  // Rows 24–30 Left: Offsetting Table
  const offsetHeaders: Array<[string, string, string]> = [
    ['C', 'D', 'Date Covered'],
    ['E', 'F', 'No. of Extended Days'],
    ['G', 'H', 'No. of Offsetting Hours'],
  ];
  for (const [c1, c2, text] of offsetHeaders) {
    merge(c1, 24, c2, 24);
    const startCell = cellAt(c1, 24);
    startCell.value = text;
    startCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF000000' } };
    startCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  }

  for (let i = 24; i <= 29; i++) {
    if (i > 24) {
      merge('C', i, 'D', i);
      merge('E', i, 'F', i);
      merge('G', i, 'H', i);
    }
    for (let c = 3; c <= 8; c++) {
      ws.getCell(r(i), c).border = {
        top: THIN_BLACK,
        bottom: THIN_BLACK,
        left: THIN_BLACK,
        right: THIN_BLACK,
      };
    }
  }

  merge('C', 30, 'D', 30);
  cellAt('C', 30).value = 'Total';
  cellAt('C', 30).font = FONT_BOLD;
  cellAt('C', 30).alignment = { horizontal: 'center', vertical: 'middle' };
  merge('E', 30, 'F', 30);
  setBottomLine(ws, r(30), 5, 6);

  // Rows 24–30 Right: Change of Work Schedule (blank template fields)
  merge('K', 24, 'L', 24);
  cellAt('K', 24).value = 'Date Applied:';
  cellAt('K', 24).font = FONT_BOLD;
  merge('M', 24, 'P', 24);
  setBottomLine(ws, r(24), 13, 16);

  merge('K', 25, 'L', 25);
  cellAt('K', 25).value = 'Official Work Schedule';
  cellAt('K', 25).font = FONT_BOLD;
  merge('M', 25, 'P', 25);
  setBottomLine(ws, r(25), 13, 16);

  cellAt('L', 26).value = 'From:';
  cellAt('L', 26).font = FONT_BOLD;
  cellAt('L', 26).alignment = { horizontal: 'right', vertical: 'middle' };
  setBottomLine(ws, r(26), 13, 13);
  cellAt('N', 26).value = 'To:';
  cellAt('N', 26).font = FONT_BOLD;
  cellAt('N', 26).alignment = { horizontal: 'right', vertical: 'middle' };
  setBottomLine(ws, r(26), 15, 15);

  merge('K', 27, 'L', 27);
  cellAt('K', 27).value = 'Moved to:';
  cellAt('K', 27).font = FONT_BOLD;
  merge('M', 27, 'P', 27);
  setBottomLine(ws, r(27), 13, 16);

  cellAt('L', 28).value = 'From:';
  cellAt('L', 28).font = FONT_BOLD;
  cellAt('L', 28).alignment = { horizontal: 'right', vertical: 'middle' };
  setBottomLine(ws, r(28), 13, 13);
  cellAt('N', 28).value = 'To:';
  cellAt('N', 28).font = FONT_BOLD;
  cellAt('N', 28).alignment = { horizontal: 'right', vertical: 'middle' };
  setBottomLine(ws, r(28), 15, 15);

  merge('K', 29, 'L', 29);
  cellAt('K', 29).value = 'Justification:';
  cellAt('K', 29).font = FONT_BOLD;
  merge('M', 29, 'P', 29);
  setBottomLine(ws, r(29), 13, 16);

  merge('M', 30, 'P', 30);
  setBottomLine(ws, r(30), 13, 16);

  // Row 32: APPROVAL black banner (C32:P32)
  merge('C', 32, 'P', 32);
  const approvalCell = cellAt('C', 32);
  approvalCell.value = 'APPROVAL';
  approvalCell.font = FONT_BANNER;
  approvalCell.fill = FILL_BLACK;
  approvalCell.alignment = { horizontal: 'center', vertical: 'middle' };

  // Rows 33–35: Signatures
  merge('C', 33, 'E', 33);
  cellAt('C', 33).value = 'Requested by:';
  cellAt('C', 33).alignment = { vertical: 'middle' };

  merge('G', 33, 'I', 33);
  cellAt('G', 33).value = 'Approved by:';
  cellAt('G', 33).alignment = { vertical: 'middle' };

  merge('N', 33, 'P', 33);
  cellAt('N', 33).value = 'Received by:';
  cellAt('N', 33).alignment = { vertical: 'middle' };

  merge('C', 34, 'E', 34);
  cellAt('C', 34).value = sanitizeExcelCell(meta.employeeName || '');
  cellAt('C', 34).alignment = { horizontal: 'center', vertical: 'bottom' };
  setBottomLine(ws, r(34), 3, 5);

  merge('G', 34, 'I', 34);
  cellAt('G', 34).value = DEFAULT_SUPERVISOR_NAME;
  cellAt('G', 34).alignment = { horizontal: 'center', vertical: 'bottom' };
  setBottomLine(ws, r(34), 7, 9);

  merge('K', 34, 'L', 34);
  setBottomLine(ws, r(34), 11, 12);

  merge('N', 34, 'P', 34);
  setBottomLine(ws, r(34), 14, 16);

  merge('C', 35, 'E', 35);
  cellAt('C', 35).value = 'Requesting Employee';
  cellAt('C', 35).alignment = { horizontal: 'center', vertical: 'top' };

  merge('G', 35, 'I', 35);
  cellAt('G', 35).value = 'Immediate Supervisor';
  cellAt('G', 35).alignment = { horizontal: 'center', vertical: 'top' };

  merge('K', 35, 'L', 35);
  cellAt('K', 35).value = 'RDU/RFC';
  cellAt('K', 35).alignment = { horizontal: 'center', vertical: 'top' };

  merge('N', 35, 'P', 35);
  cellAt('N', 35).value = 'HR';
  cellAt('N', 35).alignment = { horizontal: 'center', vertical: 'top' };

  // Outer Black Frame around B(2+offset):Q(36+offset)
  setBoxBorder(ws, r(2), 2, r(36), 17, MEDIUM_BLACK);
}

function populateSummarySheet(
  ws: ExcelJS.Worksheet,
  kind: 'ot' | 'rdot',
  rows: EvaluatedOtFormRow[],
  meta: OtFormMetadata,
  cutoffLabel: string,
  startDate: string,
  endDate: string,
) {
  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  const title =
    kind === 'ot' ? 'OVERTIME FORM — CUTOFF SUMMARY' : 'REST DAY OT (RDOT) — CUTOFF SUMMARY';

  ws.mergeCells('A1:I1');
  const t = ws.getCell('A1');
  t.value = title;
  t.font = FONT_BANNER;
  t.fill = FILL_BLACK;
  t.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 24;

  ws.addRow([
    'Employee Name:',
    sanitizeExcelCell(meta.employeeName || '—'),
    '',
    'Position:',
    sanitizeExcelCell(meta.position || '—'),
  ]);
  ws.addRow([
    'Cutoff Period:',
    sanitizeExcelCell(cutoffLabel),
    '',
    'Date Range:',
    `${startDate} to ${endDate}`,
  ]);
  ws.addRow([
    'Date Filed:',
    formatLongDate(meta.dateFiled),
    '',
    'Immediate Supervisor:',
    DEFAULT_SUPERVISOR_NAME,
  ]);
  ws.addRow([]);

  for (let r = 2; r <= 4; r++) {
    ws.getCell(r, 1).font = FONT_BOLD;
    ws.getCell(r, 4).font = FONT_BOLD;
  }

  const headerRowIdx = 6;
  const headers =
    kind === 'ot'
      ? [
          'Work Date',
          'Actual Time In',
          'Actual Time Out',
          'Morning OT Period',
          'Morning OT (hrs)',
          'Evening OT Period',
          'Evening OT (hrs)',
          'Total OT (hrs)',
          'Purpose',
        ]
      : [
          'Work Date',
          'Covered Time',
          'Scheduled Time',
          'Actual Time In',
          'Actual Time Out',
          'Actual Rendered (hrs)',
          'Credited RDOT (hrs)',
          'Purpose',
          'Status',
        ];

  const hRow = ws.addRow(headers);
  hRow.height = 22;
  hRow.eachCell((cell) => {
    cell.font = FONT_BANNER;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = { top: THIN_BLACK, bottom: THIN_BLACK, left: THIN_BLACK, right: THIN_BLACK };
  });

  const dataStartRow = headerRowIdx + 1;

  for (const r of rows) {
    const dataRow =
      kind === 'ot'
        ? ws.addRow([
            formatLongDate(r.workDate),
            formatTimeDisplay(r.timeIn),
            formatTimeDisplay(r.timeOut),
            r.morningOt.qualified
              ? `${r.morningOt.startDisplay} – ${r.morningOt.endDisplay}`
              : '—',
            Number((r.morningOt.minutes / 60).toFixed(2)),
            r.eveningOt.qualified
              ? `${r.eveningOt.startDisplay} – ${r.eveningOt.endDisplay}`
              : '—',
            Number((r.eveningOt.minutes / 60).toFixed(2)),
            0,
            sanitizeExcelCell(r.autoOtPurpose || meta.otPurpose),
          ])
        : ws.addRow([
            formatLongDate(r.workDate),
            'RDOT',
            `${r.scheduledTimeInDisplay} – ${r.scheduledTimeOutDisplay}`,
            formatTimeDisplay(r.timeIn),
            formatTimeDisplay(r.timeOut),
            Number(formatMinutesDecimal(r.restDayRenderedMinutes)),
            Number(formatMinutesDecimal(r.restDayCreditedMinutes)),
            sanitizeExcelCell(meta.rdotPurpose),
            r.status,
          ]);

    if (kind === 'ot') {
      const rowNum = dataRow.number;
      dataRow.getCell(8).value = {
        formula: `E${rowNum}+G${rowNum}`,
        result: Number((r.regularFormOtMinutes / 60).toFixed(2)),
      };
    }

    dataRow.eachCell((cell, colNum) => {
      cell.font = FONT_REGULAR;
      cell.border = { top: THIN_BLACK, bottom: THIN_BLACK, left: THIN_BLACK, right: THIN_BLACK };
      const isNumCol =
        (kind === 'ot' && (colNum === 5 || colNum === 7 || colNum === 8)) ||
        (kind === 'rdot' && (colNum === 6 || colNum === 7));
      cell.alignment = {
        horizontal: isNumCol ? 'right' : 'center',
        vertical: 'middle',
      };
      if (isNumCol) {
        cell.numFmt = '0.00';
      }
    });
  }

  const dataEndRow = dataStartRow + rows.length - 1;
  if (rows.length > 0) {
    const totalRow =
      kind === 'ot'
        ? ws.addRow([
            'TOTAL',
            `${rows.length} shift${rows.length === 1 ? '' : 's'}`,
            '',
            '',
            {
              formula: `SUM(E${dataStartRow}:E${dataEndRow})`,
              result: Number(
                (rows.reduce((s, r) => s + r.morningOt.minutes, 0) / 60).toFixed(2),
              ),
            },
            '',
            {
              formula: `SUM(G${dataStartRow}:G${dataEndRow})`,
              result: Number(
                (rows.reduce((s, r) => s + r.eveningOt.minutes, 0) / 60).toFixed(2),
              ),
            },
            {
              formula: `SUM(H${dataStartRow}:H${dataEndRow})`,
              result: Number(
                (rows.reduce((s, r) => s + r.regularFormOtMinutes, 0) / 60).toFixed(2),
              ),
            },
            '',
          ])
        : ws.addRow([
            'TOTAL',
            `${rows.length} rest day${rows.length === 1 ? '' : 's'}`,
            '',
            '',
            '',
            {
              formula: `SUM(F${dataStartRow}:F${dataEndRow})`,
              result: Number(
                (rows.reduce((s, r) => s + r.restDayRenderedMinutes, 0) / 60).toFixed(2),
              ),
            },
            {
              formula: `SUM(G${dataStartRow}:G${dataEndRow})`,
              result: Number(
                (rows.reduce((s, r) => s + r.restDayCreditedMinutes, 0) / 60).toFixed(2),
              ),
            },
            '',
            '',
          ]);

    totalRow.eachCell((cell, colNum) => {
      cell.font = FONT_BOLD;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      cell.border = { top: MEDIUM_BLACK, bottom: MEDIUM_BLACK, left: THIN_BLACK, right: THIN_BLACK };
      const isNumCol =
        (kind === 'ot' && (colNum === 5 || colNum === 7 || colNum === 8)) ||
        (kind === 'rdot' && (colNum === 6 || colNum === 7));
      cell.alignment = {
        horizontal: isNumCol ? 'right' : 'center',
        vertical: 'middle',
      };
      if (isNumCol) {
        cell.numFmt = '0.00';
      }
    });
  }

  const widths =
    kind === 'ot'
      ? [20, 15, 15, 22, 15, 22, 15, 15, 22]
      : [20, 14, 22, 15, 15, 19, 18, 22, 14];
  widths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });
}

export async function buildOtFormWorkbook(params: {
  kind: 'ot' | 'rdot';
  rows: EvaluatedOtFormRow[];
  meta: OtFormMetadata;
  cutoffLabel: string;
  startDate: string;
  endDate: string;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ChronoLog Attendance Tracker';
  wb.created = new Date();

  const usedNames = new Set<string>();
  // Pair 2 dates per worksheet stacked vertically, separated by a single small spacer row (row 37)
  for (let i = 0; i < params.rows.length; i += 2) {
    const topRow = params.rows[i];
    const bottomRow = params.rows[i + 1] ?? null;

    const baseName = bottomRow
      ? `${formatShortSheetName(topRow.workDate)} & ${formatShortSheetName(bottomRow.workDate)}`.slice(
          0,
          31,
        )
      : formatShortSheetName(topRow.workDate);

    let uniqueName = baseName;
    let counter = 2;
    while (usedNames.has(uniqueName)) {
      uniqueName = `${baseName.slice(0, 26)} (${counter++})`;
    }
    usedNames.add(uniqueName);

    const ws = wb.addWorksheet(uniqueName);
    configureFormSheetLayout(ws, Boolean(bottomRow));
    renderScheduleRequestBlock(ws, params.kind, topRow, params.meta, 0);

    if (bottomRow) {
      // Single small spacer row separating top form (B2:Q36) and bottom form (B38:Q72)
      ws.getRow(37).height = 14;
      renderScheduleRequestBlock(ws, params.kind, bottomRow, params.meta, FORM_BLOCK_OFFSET);
    }
  }

  const summarySheet = wb.addWorksheet('Cutoff Summary');
  populateSummarySheet(
    summarySheet,
    params.kind,
    params.rows,
    params.meta,
    params.cutoffLabel,
    params.startDate,
    params.endDate,
  );

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
