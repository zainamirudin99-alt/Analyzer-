// ============================================================
// Google Sheets Safe Fetcher & SSRF Guard
// ============================================================

import { isAllowedGoogleExportHost, readResponseBufferWithLimit } from './url-guard';

export interface GoogleSheetsFetchResult {
  success: boolean;
  buffer?: Buffer;
  spreadsheetId?: string;
  error?: string;
  statusNote?: string;
}

const ALLOWED_HOSTS = ['docs.google.com', 'drive.google.com'];
const MAX_SHEET_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 5;

/**
 * Validasi dan ekstrak spreadsheet ID dari link Google Sheets
 */
export function parseGoogleSheetsUrl(rawUrl: string): { isValid: boolean; spreadsheetId?: string; gid?: string; error?: string } {
  try {
    const parsed = new URL(rawUrl.trim());

    // 1. Protokol wajib HTTPS
    if (parsed.protocol !== 'https:') {
      return { isValid: false, error: 'Protokol URL harus menggunakan https://' };
    }

    // 2. Host wajib ada dalam allowlist (mencegah SSRF)
    if (!ALLOWED_HOSTS.includes(parsed.hostname.toLowerCase())) {
      return {
        isValid: false,
        error: `Host '${parsed.hostname}' tidak diizinkan. Hanya menerima link dari Google Sheets (docs.google.com).`
      };
    }

    // 3. Cegah port khusus
    if (parsed.port && parsed.port !== '443') {
      return { isValid: false, error: 'Port kustom tidak diizinkan demi keamanan SSRF.' };
    }

    // 4. Ekstrak spreadsheet ID
    const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (!match || !match[1]) {
      return {
        isValid: false,
        error: 'Pola URL tidak valid. Pastikan link memiliki format: https://docs.google.com/spreadsheets/d/{ID_SPREADSHEET}/edit'
      };
    }

    const spreadsheetId = match[1];
    const rawGid = parsed.searchParams.get('gid');
    let gid = rawGid && /^[0-9]+$/.test(rawGid) ? rawGid : undefined;
    if (!gid && parsed.hash) {
      const hashMatch = parsed.hash.match(/gid=([0-9]+)/);
      if (hashMatch) {
        gid = hashMatch[1];
      }
    }

    return { isValid: true, spreadsheetId, gid };
  } catch (err: any) {
    return { isValid: false, error: 'Format URL tidak valid atau rusak.' };
  }
}

export async function safeFetchGoogleUrl(
  initialUrl: string,
  signal: AbortSignal,
  userAgent = 'CED-Analyzer-Bot/1.0 (Google-Sheets-Importer)'
): Promise<{ response?: Response; authRequired?: boolean; error?: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: { 'User-Agent': userAgent },
      signal,
      redirect: 'manual'
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { error: 'Redirect Google tidak menyertakan alamat tujuan.' };
      }
      const nextParsed = new URL(location, currentUrl);
      if (
        nextParsed.protocol !== 'https:' ||
        nextParsed.username ||
        nextParsed.password ||
        (nextParsed.port && nextParsed.port !== '443') ||
        !isAllowedGoogleExportHost(nextParsed.hostname)
      ) {
        return { error: `Redirect ke host '${nextParsed.hostname}' ditolak demi keamanan SSRF.` };
      }
      if (nextParsed.hostname.toLowerCase() === 'accounts.google.com') {
        return { authRequired: true };
      }
      currentUrl = nextParsed.toString();
      continue;
    }

    return { response: res };
  }

  return { error: 'Terlalu banyak redirect saat mengakses dokumen Google.' };
}

/**
 * Mengunduh spreadsheet Google Sheets sebagai .xlsx dengan proteksi SSRF,
 * manual redirect check, timeout 15 detik, dan batas ukuran 10 MB.
 */
export async function fetchGoogleSheetAsXlsx(rawUrl: string): Promise<GoogleSheetsFetchResult> {
  const parseResult = parseGoogleSheetsUrl(rawUrl);
  if (!parseResult.isValid || !parseResult.spreadsheetId) {
    return { success: false, error: parseResult.error };
  }

  const { spreadsheetId, gid } = parseResult;
  let exportUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=xlsx`;
  if (gid && /^[0-9]+$/.test(gid)) {
    exportUrl += `&gid=${encodeURIComponent(gid)}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000); // 15s timeout

  try {
    const fetchResult = await safeFetchGoogleUrl(exportUrl, controller.signal);
    if (fetchResult.authRequired) {
      return {
        success: false,
        error: 'Akses Google Sheets ditolak (Private/Restricted).',
        statusNote: 'Pastikan spreadsheet diatur ke "Siapa saja yang memiliki link dapat melihat" (Anyone with the link can view), atau unduh spreadsheet sebagai file .xlsx lalu gunakan opsi Unggah File.'
      };
    }
    if (fetchResult.error || !fetchResult.response) {
      return { success: false, error: fetchResult.error || 'Gagal menghubungi Google Sheets.' };
    }

    const response = fetchResult.response;

    if (response.status === 401 || response.status === 403 || response.url.includes('accounts.google.com/ServiceLogin')) {
      return {
        success: false,
        error: 'Akses Google Sheets ditolak (Private/Restricted).',
        statusNote: 'Pastikan spreadsheet diatur ke "Siapa saja yang memiliki link dapat melihat" (Anyone with the link can view), atau unduh spreadsheet sebagai file .xlsx lalu gunakan opsi Unggah File.'
      };
    }

    if (!response.ok) {
      return {
        success: false,
        error: `Gagal mengunduh spreadsheet dari Google (HTTP ${response.status}: ${response.statusText}).`,
        statusNote: 'Pastikan ID spreadsheet benar dan file belum dihapus.'
      };
    }

    const readRes = await readResponseBufferWithLimit(response, MAX_SHEET_BYTES);
    if (!readRes.ok) {
      return { success: false, error: readRes.error };
    }
    const buffer = readRes.buffer;

    if (buffer.length === 0) {
      return {
        success: false,
        error: 'File spreadsheet kosong (0 bytes).'
      };
    }

    return {
      success: true,
      buffer,
      spreadsheetId
    };
  } catch (err: any) {
    if (err.name === 'AbortError') {
      return {
        success: false,
        error: 'Koneksi ke Google Sheets timeout (melebihi batas 15 detik). Silakan coba lagi atau unggah file secara langsung.'
      };
    }
    return {
      success: false,
      error: `Terjadi kendala jaringan saat mengunduh Google Sheets: ${err.message}`
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
