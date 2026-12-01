// ============================================================
// File Signature (Magic Bytes) Validator & CSV/Excel Sanitizer
// ============================================================

export type SupportedFormat = 'xlsx' | 'xls' | 'csv' | 'sav' | 'dta';

export interface FileValidationResult {
  isValid: boolean;
  format?: SupportedFormat;
  error?: string;
  isMacroEnabled?: boolean;
}

/**
 * Validasi signature file (Magic Bytes) untuk .xlsx, .xls, dan .csv
 * Mencegah pemalsuan ekstensi (.exe diubah ke .xlsx) dan menolak makro (.xlsm)
 */
export function validateFileSignature(buffer: Buffer): FileValidationResult {
  if (!buffer || buffer.length === 0) {
    return { isValid: false, error: 'File kosong (0 bytes).' };
  }

  // Maksimal 10 MB (10485760 bytes)
  if (buffer.length > 10485760) {
    return { isValid: false, error: 'Ukuran file melebihi batas maksimal 10 MB.' };
  }

  // 1. Cek ZIP / OOXML (.xlsx atau .xlsm)
  // Magic bytes: 50 4B 03 04 (PK..)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    // Scan penuh terhadap buffer ZIP agar vbaProject.bin yang berada di akhir arsip tidak lolos
    if (
      buffer.includes(Buffer.from('vbaProject.bin', 'utf-8')) ||
      buffer.includes(Buffer.from('macroEnabled', 'utf-8'))
    ) {
      return {
        isValid: false,
        isMacroEnabled: true,
        error: 'File mengandung Macro (.xlsm). Demi keamanan sistem, spreadsheet makro ditolak.'
      };
    }

    // Pastikan ini adalah spreadsheet OpenXML (memuat xl/ atau workbook.xml atau [Content_Types].xml)
    if (
      buffer.includes(Buffer.from('xl/', 'utf-8')) ||
      buffer.includes(Buffer.from('workbook.xml', 'utf-8')) ||
      buffer.includes(Buffer.from('[Content_Types].xml', 'utf-8'))
    ) {
      return { isValid: true, format: 'xlsx' };
    }

    return {
      isValid: false,
      error: 'Arsip ZIP terdeteksi tetapi bukan spreadsheet Excel (.xlsx) yang valid.'
    };
  }

  // 2. Cek Compound File Binary Format (CFBF / OLE2 untuk .xls legacy)
  // Magic bytes: D0 CF 11 E0 A1 B1 1A E1
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return { isValid: true, format: 'xls' };
  }

  // 3. Cek SPSS Data File (.sav / .zsav)
  // Magic bytes: 24 46 4C 32 ($FL2) atau 24 46 4C 33 ($FL3)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x24 &&
    buffer[1] === 0x46 &&
    buffer[2] === 0x4c &&
    (buffer[3] === 0x32 || buffer[3] === 0x33)
  ) {
    return { isValid: true, format: 'sav' };
  }

  // 4. Cek Stata Data File (.dta)
  // Modern Stata 117+ starts with <stata_dta> (0x3C 0x73 0x74 0x61 0x74 0x61 0x5F 0x64 0x74 0x61 0x3E)
  // Legacy Stata 113-115 starts with release byte 0x71 (113), 0x72 (114), 0x73 (115) followed by byteorder 0x01/0x02
  if (
    buffer.length >= 11 &&
    buffer.toString('ascii', 0, 11) === '<stata_dta>'
  ) {
    return { isValid: true, format: 'dta' };
  }
  if (
    buffer.length >= 4 &&
    [113, 114, 115].includes(buffer[0]) &&
    (buffer[1] === 1 || buffer[1] === 2)
  ) {
    return { isValid: true, format: 'dta' };
  }

  // 5. Cek CSV (Plaintext ASCII / UTF-8)
  // Tidak boleh ada null bytes (\0) di 4096 byte pertama
  const checkLength = Math.min(buffer.length, 4096);
  let hasNullByte = false;
  for (let i = 0; i < checkLength; i++) {
    if (buffer[i] === 0x00) {
      hasNullByte = true;
      break;
    }
  }

  if (!hasNullByte) {
    // Validasi apakah terdapat pemisah baris dan karakter teks, namun tolak HTML/SVG/XML palsu
    const textPreview = buffer.toString('utf-8', 0, checkLength);
    const trimmedPreview = textPreview.trimStart().toLowerCase();
    if (
      trimmedPreview.startsWith('<!doctype html') ||
      trimmedPreview.startsWith('<html') ||
      trimmedPreview.startsWith('<svg') ||
      trimmedPreview.startsWith('<script')
    ) {
      return {
        isValid: false,
        error: 'Konten HTML/SVG/Script tidak valid sebagai dataset CSV.'
      };
    }
    if (textPreview.includes('\n') || textPreview.includes(',') || textPreview.includes(';')) {
      return { isValid: true, format: 'csv' };
    }
  }

  return {
    isValid: false,
    error: 'Format file tidak didukung atau ekstensi dipalsukan. Hanya mendukung file .xlsx, .xls, .csv, .sav, dan .dta yang sah.'
  };
}

/**
 * Netralisasi Formula Injection (CSV / Excel Injection)
 * Menetralkan sel yang diawali karakter eksekusi formula: '=', '+', '-', '@', '\t', '\r'
 * sesuai AGENTS.md §5 (seluruh sel teks berawalan karakter tersebut dinetralkan; nilai bertipe number tidak disentuh).
 */
export function sanitizeCellValue(val: unknown): unknown {
  if (typeof val === 'string') {
    if (val.startsWith('\t') || val.startsWith('\r')) {
      return `'${val}`;
    }
    const trimmed = val.trim();
    if (['=', '+', '-', '@'].some(char => trimmed.startsWith(char))) {
      return `'${val}`;
    }
  }
  return val;
}
