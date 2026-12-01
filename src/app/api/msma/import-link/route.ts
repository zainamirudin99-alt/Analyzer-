import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { parseMsmaGoogleSheetsUrl } from '@/features/multi-source-accuracy/utils/gsheet-url';
import { safeFetchGoogleUrl } from '@/lib/google-sheets';
import { readResponseBufferWithLimit } from '@/lib/url-guard';
import { validateFileSignature } from '@/lib/file-signature';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;

export async function POST(req: NextRequest) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const body = await req.json().catch(() => ({}));
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';

    const parsed = parseMsmaGoogleSheetsUrl(rawUrl);
    if (!parsed.isValid || !parsed.multiSheetExportUrl || !parsed.spreadsheetId) {
      return NextResponse.json(
        { success: false, error: parsed.error || 'Tautan Google Sheets tidak valid.' },
        { status: 400 }
      );
    }

    let fetched: { response?: Response; authRequired?: boolean; error?: string };
    try {
      fetched = await safeFetchGoogleUrl(
        parsed.multiSheetExportUrl,
        controller.signal,
        'CED-Analyzer-MSMA/1.0 (Multi-Sheet-Importer)'
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return NextResponse.json(
          {
            success: false,
            error: 'Koneksi ke Google Sheets melebihi batas waktu 15 detik. Coba lagi atau unduh file sebagai .xlsx.'
          },
          { status: 408 }
        );
      }
      return NextResponse.json(
        {
          success: false,
          error: err instanceof Error ? err.message : 'Gagal mengakses tautan Google Sheets.'
        },
        { status: 400 }
      );
    }

    if (fetched.authRequired) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Akses Google Sheets masih bersifat privat. Ubah pengaturan berbagi ke "Anyone with the link (Viewer)" atau unduh sebagai .xlsx lalu unggah pada tab Excel.'
        },
        { status: 403 }
      );
    }

    if (fetched.error || !fetched.response) {
      return NextResponse.json(
        { success: false, error: fetched.error || 'Gagal mengakses tautan Google Sheets.' },
        { status: 400 }
      );
    }

    const response = fetched.response;
    if (response.status === 401 || response.status === 403) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Akses Google Sheets ditolak (Private/Restricted). Setel berbagi ke "Anyone with the link (Viewer)" atau unggah berkas .xlsx secara langsung.'
        },
        { status: 403 }
      );
    }

    if (!response.ok) {
      return NextResponse.json(
        {
          success: false,
          error: `Gagal mengunduh Google Sheets (HTTP ${response.status}). Pastikan ID tautan benar dan file masih tersedia.`
        },
        { status: 400 }
      );
    }

    const readRes = await readResponseBufferWithLimit(response, MAX_SPREADSHEET_BYTES);
    if (!readRes.ok || !readRes.buffer) {
      return NextResponse.json(
        { success: false, error: readRes.error || 'Ukuran Google Sheets melebihi batas 10 MB.' },
        { status: 413 }
      );
    }

    const buffer = readRes.buffer;
    if (buffer.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Berkas hasil unduhan Google Sheets kosong (0 byte).' },
        { status: 400 }
      );
    }

    const sig = validateFileSignature(buffer);
    if (!sig.isValid || sig.format !== 'xlsx') {
      return NextResponse.json(
        {
          success: false,
          error:
            sig.error ||
            'Respon Google bukan berkas spreadsheet .xlsx yang sah (kemungkinan tautan masih privat atau mengandung makro terlarang). Aktifkan akses "Anyone with the link (Viewer)" lalu coba lagi.'
        },
        { status: 400 }
      );
    }

    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheetNames = workbook.SheetNames ?? [];
    if (sheetNames.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Spreadsheet tidak memiliki worksheet yang dapat dibaca.' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        sourceType: 'google_sheets',
        spreadsheetId: parsed.spreadsheetId,
        detectedGid: parsed.detectedGid ?? null,
        originalName: `Google_Sheets_${parsed.spreadsheetId.slice(0, 12)}.xlsx`,
        sizeBytes: buffer.length,
        sheetNames,
        fileBase64: buffer.toString('base64')
      }
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      return NextResponse.json(
        {
          success: false,
          error: 'Unduhan Google Sheets melebihi batas waktu 15 detik.'
        },
        { status: 408 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'Gagal memproses impor Google Sheets.'
      },
      { status: 500 }
    );
  } finally {
    clearTimeout(timer);
  }
}
