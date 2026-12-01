import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { validateRegressionConfig, ValidationConfig } from '../../../../lib/regression-validator';
import { validateFileSignature } from '../../../../lib/file-signature';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { rows, fileBase64, sheetName, config } = body as {
      rows?: Record<string, any>[];
      fileBase64?: string;
      sheetName?: string;
      config: ValidationConfig;
    };

    if (!config) {
      return NextResponse.json(
        { success: false, error: 'Konfigurasi regresi (config) wajib disertakan.' },
        { status: 400 }
      );
    }

    let targetRows: Record<string, any>[] = rows || [];

    if (!targetRows || targetRows.length === 0) {
      if (fileBase64) {
        if (typeof fileBase64 !== 'string' || fileBase64.length > 14_000_000) {
          return NextResponse.json(
            { success: false, error: 'Ukuran file melebihi batas maksimal 10 MB.' },
            { status: 413 }
          );
        }
        const buffer = Buffer.from(fileBase64, 'base64');
        const sigCheck = validateFileSignature(buffer);
        if (!sigCheck.isValid || !['xlsx', 'xls', 'csv'].includes(sigCheck.format || '')) {
          return NextResponse.json(
            { success: false, error: sigCheck.error || 'Format file tidak didukung (hanya .xlsx, .xls, .csv).' },
            { status: 400 }
          );
        }
        const workbook = XLSX.read(buffer, { type: 'buffer' });
        const selectedSheet = sheetName || workbook.SheetNames[0];
        const worksheet = selectedSheet ? workbook.Sheets[selectedSheet] : undefined;
        if (!worksheet) {
          return NextResponse.json(
            { success: false, error: `Sheet "${selectedSheet || ''}" tidak ditemukan pada workbook.` },
            { status: 400 }
          );
        }
        targetRows = XLSX.utils.sheet_to_json(worksheet, { defval: null });
      } else {
        return NextResponse.json(
          { success: false, error: 'Data baris (rows) atau fileBase64 wajib disertakan.' },
          { status: 400 }
        );
      }
    }

    const summary = validateRegressionConfig(targetRows, config);

    return NextResponse.json({
      success: true,
      data: summary
    });
  } catch (err: any) {
    console.error('[Engine Validate Error]:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Gagal memvalidasi konfigurasi regresi.' },
      { status: 500 }
    );
  }
}
