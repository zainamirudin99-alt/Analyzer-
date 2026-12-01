import { NextRequest, NextResponse } from 'next/server';
import { extractTextFromPdf } from '@/lib/pdf-parser';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_PDF_BYTES = 40 * 1024 * 1024; // 40 MB guard

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({
        success: false,
        error: 'File PDF belum diunggah.'
      }, { status: 400 });
    }

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      return NextResponse.json({
        success: false,
        error: 'Hanya file PDF yang didukung.'
      }, { status: 400 });
    }

    if (file.size > MAX_PDF_BYTES) {
      return NextResponse.json({
        success: false,
        error: 'Ukuran file PDF melebihi batas maksimal 40 MB.'
      }, { status: 413 });
    }

    console.log(`[Extract API] Membaca file: ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)...`);
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Validasi Magic Bytes %PDF-
    if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return NextResponse.json({
        success: false,
        error: 'Signature file tidak valid. Pastikan berkas yang diunggah benar-benar dokumen PDF (%PDF-).'
      }, { status: 400 });
    }

    const extraction = await extractTextFromPdf(buffer);
    if (!extraction.success) {
      return NextResponse.json({
        success: false,
        error: extraction.error || 'Gagal mengekstrak teks dari dokumen PDF (file mungkin rusak atau terenkripsi).'
      }, { status: 422 });
    }

    return NextResponse.json({
      success: true,
      data: {
        fileName: file.name,
        fileSize: file.size,
        pageCount: extraction.pageCount,
        totalCharacters: extraction.totalCharacters,
        isScanned: extraction.isScannedOrEmpty,
        text: extraction.text
      }
    });
  } catch (err: any) {
    console.error('[Extract API] Error:', err);
    return NextResponse.json({
      success: false,
      error: err?.message || 'Gagal mengekstrak teks dari PDF.'
    }, { status: 500 });
  }
}
