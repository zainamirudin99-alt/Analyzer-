import { NextRequest, NextResponse } from 'next/server';
import { validateFileSignature } from '@/lib/file-signature';
import { parseSpssSav, parseStataDta } from '@/lib/spss-stata-parser';
import * as XLSX from 'xlsx';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json(
        { success: false, error: 'File dataset (.xlsx, .xls, .csv, .sav, .dta) wajib diunggah.' },
        { status: 400 }
      );
    }

    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { success: false, error: 'Ukuran file melebihi batas maksimal 10 MB.' },
        { status: 413 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // 1. Validasi Magic Bytes
    const sigResult = validateFileSignature(buffer);
    if (!sigResult.isValid) {
      return NextResponse.json(
        {
          success: false,
          error: sigResult.error || 'Signature file tidak valid atau format tidak didukung.',
          isMacroEnabled: sigResult.isMacroEnabled
        },
        { status: 400 }
      );
    }

    // 2. Parse SPSS (.sav) atau Stata (.dta)
    if (sigResult.format === 'sav' || sigResult.format === 'dta') {
      const parsed = sigResult.format === 'sav' ? parseSpssSav(buffer) : parseStataDta(buffer);
      const sheetName = sigResult.format === 'sav' ? 'SPSS_Dataset' : 'Stata_Dataset';
      const sheetsData = [{
        sheetName,
        rowCount: parsed.rowCount,
        columnCount: parsed.columnCount,
        columns: parsed.columns,
        previewRows: parsed.previewRows,
        allRows: parsed.rows
      }];

      return NextResponse.json({
        success: true,
        data: {
          sourceType: 'upload',
          originalName: file.name,
          sizeBytes: buffer.length,
          detectedFormat: sigResult.format,
          sheetNames: [sheetName],
          sheets: sheetsData
        }
      });
    }

    // 3. Parse Spreadsheet (.xlsx, .xls, .csv)
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheetNames = workbook.SheetNames;

    if (!sheetNames || sheetNames.length === 0) {
      return NextResponse.json(
        { success: false, error: 'File tidak memuat sheet data yang dapat dibaca.' },
        { status: 400 }
      );
    }

    const sheetsData = sheetNames.map(sheetName => {
      const worksheet = workbook.Sheets[sheetName];
      const rawRows: Record<string, any>[] = XLSX.utils.sheet_to_json(worksheet, { defval: null });
      const columns = rawRows.length > 0 ? Object.keys(rawRows[0]) : [];
      return {
        sheetName,
        rowCount: rawRows.length,
        columnCount: columns.length,
        columns,
        previewRows: rawRows.slice(0, 10),
        allRows: rawRows
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        sourceType: 'upload',
        originalName: file.name,
        sizeBytes: buffer.length,
        detectedFormat: sigResult.format,
        sheetNames,
        sheets: sheetsData
      }
    });
  } catch (err: any) {
    console.error('[Upload Dataset Error]:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Gagal memproses file unggahan.' },
      { status: 500 }
    );
  }
}
