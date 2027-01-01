import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  addDaysToDateStr,
  parseFlexibleTimestamp,
  type ParsedTimestamp,
} from '../shared/attendanceEngine.ts';
import { buildWorkbookFromRows } from './excelParser.ts';

const CFS_ORIGIN = 'https://r2groupcfs.ph';
const CFS_LOGIN_URL = `${CFS_ORIGIN}/login`;
const CFS_INOUT_URL = `${CFS_ORIGIN}/attendance/inout`;
const CFS_SEARCH_INOUTS_URL = `${CFS_ORIGIN}/attendance/search_inouts`;
const REQUEST_TIMEOUT_MS = 15000;
const CFS_MAX_CHUNK_DAYS = 15; // CFS caps standard accounts at 16 days per search_inouts call

interface CfsInoutRow {
  branch_name?: string;
  Userid?: string | number;
  employee_name?: string;
  CheckTime?: string;
  Sensorid?: string | number;
  ClientName?: string;
}

class CookieJar {
  private cookies = new Map<string, string>();

  absorb(response: Response): void {
    const getSetCookie = (response.headers as unknown as { getSetCookie?: () => string[] })
      .getSetCookie;
    const rawCookies = typeof getSetCookie === 'function' ? getSetCookie.call(response.headers) : [];
    const fallback = response.headers.get('set-cookie');
    const all = rawCookies.length > 0 ? rawCookies : fallback ? [fallback] : [];

    for (const cookieStr of all) {
      const firstPair = cookieStr.split(';')[0]?.trim();
      if (!firstPair) continue;
      const eqIdx = firstPair.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = firstPair.slice(0, eqIdx).trim();
      const val = firstPair.slice(eqIdx + 1).trim();
      this.cookies.set(name, val);
    }
  }

  toHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

function assertAllowedCfsUrl(targetUrl: string): URL {
  const resolved = new URL(targetUrl, CFS_ORIGIN);
  if (resolved.protocol !== 'https:' || resolved.hostname !== 'r2groupcfs.ph') {
    throw new Error('Blocked request outside the authorized CFS portal host.');
  }
  return resolved;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function readAttr(tagHtml: string, attrName: string): string {
  const re = new RegExp(`${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tagHtml.match(re);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
}

function extractTagBlocks(html: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}\\b[^>]*>`, 'gi');
  return html.match(re) ?? [];
}

function extractElementTextById(html: string, id: string): string {
  const re = new RegExp(`<[^>]+id=["']${id}["'][^>]*>([\\s\\S]*?)<\\/`, 'i');
  const m = html.match(re);
  return m ? stripTags(m[1]) : '';
}

function buildDateChunks(
  startDate: string,
  endDate: string,
  maxSpanDays = CFS_MAX_CHUNK_DAYS,
): Array<{ start: string; end: string }> {
  const chunks: Array<{ start: string; end: string }> = [];
  let cursor = startDate;
  let guard = 0;

  while (cursor <= endDate && guard < 36) {
    const candidateEnd = addDaysToDateStr(cursor, maxSpanDays - 1);
    const chunkEnd = candidateEnd < endDate ? candidateEnd : endDate;
    chunks.push({ start: cursor, end: chunkEnd });
    cursor = addDaysToDateStr(chunkEnd, 1);
    guard++;
  }

  return chunks;
}

async function cfsFetch(
  jar: CookieJar,
  targetUrl: string,
  init: RequestInit = {},
): Promise<Response> {
  const safeUrl = assertAllowedCfsUrl(targetUrl);
  const headers = new Headers(init.headers);
  const cookieHeader = jar.toHeader();
  if (cookieHeader) headers.set('Cookie', cookieHeader);
  headers.set(
    'User-Agent',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(safeUrl.toString(), {
      ...init,
      headers,
      redirect: 'manual',
      signal: controller.signal,
    });
    jar.absorb(res);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function followRedirects(jar: CookieJar, initialRes: Response, maxHops = 5): Promise<Response> {
  let res = initialRes;
  let hops = 0;
  while (res.status >= 300 && res.status < 400 && hops < maxHops) {
    const loc = res.headers.get('location');
    if (!loc) break;
    res = await cfsFetch(jar, loc, { method: 'GET' });
    hops++;
  }
  return res;
}

export interface CfsAuthResult {
  ok: boolean;
  message: string;
  requiresManualFallback?: boolean;
  jar?: CookieJar;
  inoutHtml?: string;
}

/**
 * Authenticates with https://r2groupcfs.ph/login (CodeIgniter session form)
 * and verifies access to https://r2groupcfs.ph/attendance/inout.
 */
export async function authenticateCfsSession(
  username: string,
  password: string,
): Promise<CfsAuthResult> {
  const jar = new CookieJar();

  try {
    const loginPageRes = await cfsFetch(jar, CFS_LOGIN_URL, { method: 'GET' });
    const loginHtml = await loginPageRes.text();

    // Respect security controls: never bypass CAPTCHA or MFA
    if (/g-recaptcha|h-captcha|turnstile|captcha|name=["'][^"']*otp/i.test(loginHtml)) {
      return {
        ok: false,
        requiresManualFallback: true,
        message:
          'CFS portal presented an interactive verification challenge (CAPTCHA/MFA). Please download the Excel report manually from CFS and upload it in the Upload Excel tab.',
      };
    }

    const firstForm = extractTagBlocks(loginHtml, 'form')[0] ?? '';
    const formAction = readAttr(firstForm, 'action') || CFS_LOGIN_URL;
    const payload = new URLSearchParams();

    for (const inputTag of extractTagBlocks(loginHtml, 'input')) {
      if (readAttr(inputTag, 'type').toLowerCase() === 'hidden') {
        const name = readAttr(inputTag, 'name');
        const value = readAttr(inputTag, 'value');
        if (name) payload.set(name, value);
      }
    }

    payload.set('username', username);
    payload.set('password', password);

    const postRes = await cfsFetch(jar, formAction, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: CFS_LOGIN_URL,
      },
      body: payload.toString(),
    });

    const afterLoginRes = await followRedirects(jar, postRes);
    const afterLoginHtml = await afterLoginRes.text();

    const infoMsg = extractElementTextById(afterLoginHtml, 'info_message');
    const stillLoginPage =
      /<title>\s*Login\s*\|\s*CFS\s*<\/title>/i.test(afterLoginHtml) ||
      /action=["'][^"']*\/login["']/i.test(afterLoginHtml);

    if (stillLoginPage) {
      return {
        ok: false,
        message: infoMsg
          ? `CFS authentication failed: ${infoMsg}`
          : 'Invalid CFS username or password. Please verify your CFS portal credentials.',
      };
    }

    const inoutInitial = await cfsFetch(jar, CFS_INOUT_URL, { method: 'GET' });
    const inoutRes = await followRedirects(jar, inoutInitial);
    const inoutHtml = await inoutRes.text();

    if (/<title>\s*Login\s*\|\s*CFS\s*<\/title>/i.test(inoutHtml)) {
      return {
        ok: false,
        message:
          'CFS session expired before reaching the attendance page. Please verify your credentials.',
      };
    }

    return {
      ok: true,
      message: 'Authenticated with CFS portal and verified access to Attendance In/Out.',
      jar,
      inoutHtml,
    };
  } catch (error: unknown) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      requiresManualFallback: true,
      message: isAbort
        ? 'Connection to r2groupcfs.ph timed out. Check network access or upload your CFS Excel file manually.'
        : 'Unable to reach r2groupcfs.ph right now. Check network connectivity or upload your CFS Excel file manually.',
    };
  }
}

export interface CfsRetrievalResult {
  ok: boolean;
  message: string;
  requiresManualFallback?: boolean;
  fileName?: string;
  storedFilePath?: string;
  extractedTimestamps: ParsedTimestamp[];
  warnings: string[];
  retrievalMethod?: 'cfs_search_inouts_api';
}

export function getImportsStorageDir(): string {
  return path.resolve(process.cwd(), 'storage', 'imports');
}

async function persistReferenceFile(
  buffer: Buffer,
  suggestedName: string,
): Promise<{ fileName: string; storedFilePath: string }> {
  const baseDir = getImportsStorageDir();
  await fs.mkdir(baseDir, { recursive: true });
  const ext = path.extname(suggestedName).replace(/[^a-zA-Z0-9.]/g, '') || '.xlsx';
  const safeName = `cfs_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
  const fullPath = path.resolve(baseDir, safeName);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  await fs.writeFile(fullPath, buffer);
  return { fileName: safeName, storedFilePath: safeName };
}

/**
 * Retrieves attendance logs directly from CFS's exact DataTables data endpoint:
 * GET https://r2groupcfs.ph/attendance/search_inouts?search_item=<bioId>&start=<YYYY-MM-DD>&end=<YYYY-MM-DD>
 *
 * Since CFS's "Excel" button is a client-side DataTables buttons-html5 export of #attendance_table,
 * querying search_inouts returns the exact rows (branch_name, Userid, employee_name, CheckTime,
 * Sensorid, ClientName) and builds an identical archived .xlsx workbook for verification & download.
 */
export async function retrieveCfsAttendance(params: {
  username: string;
  password: string;
  bioId: string;
  startDate: string;
  endDate: string;
}): Promise<CfsRetrievalResult> {
  const { username, password, bioId, startDate, endDate } = params;
  const warnings: string[] = [];

  const auth = await authenticateCfsSession(username, password);
  if (!auth.ok || !auth.jar) {
    return {
      ok: false,
      message: auth.message,
      requiresManualFallback: auth.requiresManualFallback,
      extractedTimestamps: [],
      warnings,
    };
  }

  const jar = auth.jar;
  const chunks = buildDateChunks(startDate, endDate, CFS_MAX_CHUNK_DAYS);
  if (chunks.length > 1) {
    warnings.push(
      `Date range split into ${chunks.length} CFS query windows (max ${CFS_MAX_CHUNK_DAYS} days per CFS request) and merged automatically.`,
    );
  }

  const allRows: CfsInoutRow[] = [];
  const seenKeys = new Set<string>();

  try {
    for (const chunk of chunks) {
      const qs = new URLSearchParams({
        search_item: bioId,
        start: chunk.start,
        end: chunk.end,
      });

      const res = await followRedirects(
        jar,
        await cfsFetch(jar, `${CFS_SEARCH_INOUTS_URL}?${qs.toString()}`, {
          method: 'GET',
          headers: {
            Referer: CFS_INOUT_URL,
            'X-Requested-With': 'XMLHttpRequest',
            Accept: 'application/json, text/javascript, */*; q=0.01',
          },
        }),
      );

      const text = await res.text();

      if (/<title>\s*Login\s*\|\s*CFS\s*<\/title>/i.test(text) || res.status === 401 || res.status === 403) {
        return {
          ok: false,
          message: 'CFS session expired while querying attendance logs. Please test your CFS credentials and retry.',
          extractedTimestamps: [],
          warnings,
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          requiresManualFallback: true,
          message: `CFS attendance query returned HTTP ${res.status}. Please retry or upload the Excel file manually.`,
          extractedTimestamps: [],
          warnings,
        };
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(text);
      } catch {
        return {
          ok: false,
          requiresManualFallback: true,
          message:
            'CFS returned an unexpected non-JSON response from /attendance/search_inouts. Please upload your downloaded CFS Excel file using the Upload Excel tab.',
          extractedTimestamps: [],
          warnings,
        };
      }

      const rowsArray: CfsInoutRow[] = Array.isArray(parsedJson)
        ? (parsedJson as CfsInoutRow[])
        : Array.isArray((parsedJson as { data?: unknown })?.data)
          ? ((parsedJson as { data: CfsInoutRow[] }).data)
          : [];

      for (const row of rowsArray) {
        const dedupeKey = `${row.Userid ?? ''}|${row.CheckTime ?? ''}|${row.ClientName ?? ''}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        allRows.push(row);
      }
    }

    if (allRows.length === 0) {
      return {
        ok: false,
        message: `Connected to CFS successfully, but 0 attendance logs were found for Bio ID ${bioId} between ${startDate} and ${endDate}.`,
        extractedTimestamps: [],
        warnings,
      };
    }

    const extractedTimestamps: ParsedTimestamp[] = [];
    // Match exact DataTables Excel export columns from r2groupcfs.ph/attendance/inout
    const excelRows: Array<Array<string | number>> = [
      ['Branch', 'Bio ID', 'Name', 'Date/Time', 'Device Location'],
    ];

    for (const row of allRows) {
      const checkTime = String(row.CheckTime ?? '').trim();
      excelRows.push([
        String(row.branch_name ?? ''),
        String(row.Userid ?? bioId),
        String(row.employee_name ?? ''),
        checkTime,
        String(row.ClientName ?? ''),
      ]);

      const ts = parseFlexibleTimestamp(checkTime);
      if (ts) {
        extractedTimestamps.push(ts);
      } else if (checkTime) {
        warnings.push(`Could not parse CFS CheckTime value: "${checkTime}"`);
      }
    }

    if (extractedTimestamps.length === 0) {
      return {
        ok: false,
        message: `CFS returned ${allRows.length} rows, but none contained a valid Date/Time value.`,
        extractedTimestamps: [],
        warnings,
      };
    }

    const xlsxBuffer = await buildWorkbookFromRows('CFS_Attendance_InOut', excelRows);
    const saved = await persistReferenceFile(
      xlsxBuffer,
      `CFS_Attendance_${bioId}_${startDate}_to_${endDate}.xlsx`,
    );

    const employeeName = allRows[0]?.employee_name ? ` (${allRows[0].employee_name})` : '';
    return {
      ok: true,
      message: `Retrieved ${extractedTimestamps.length} attendance logs from CFS${employeeName} and archived matching Excel report.`,
      fileName: saved.fileName,
      storedFilePath: saved.storedFilePath,
      extractedTimestamps,
      warnings,
      retrievalMethod: 'cfs_search_inouts_api',
    };
  } catch (error: unknown) {
    console.error('CFS search_inouts retrieval error:', error);
    const isAbort = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      requiresManualFallback: true,
      message: isAbort
        ? 'CFS attendance query timed out. Try a shorter date range or upload your CFS Excel file manually.'
        : 'Failed to retrieve attendance logs from CFS due to a network error. Please retry or upload the Excel file manually.',
      extractedTimestamps: [],
      warnings,
    };
  }
}
