# AUDIT 10 — Import, Export & File Processing Audit

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** PDF, TXT, XLSX, XLS, CSV, SPSS `.sav`, Stata `.dta`, Google Sheets/Docs import, serta ekspor XLSX, CSV, DOCX, PDF, dan Clipboard TSV/HTML di seluruh modul.

---

## 1. Matriks Validasi & Keamanan Pemrosesan File

| Format / Jalur | Lokasi Utama | Temuan Kritis & Tinggi |
|---|---|---|
| **Excel (`.xlsx`/`.xls`)** | `file-signature.ts`, `api/regression/upload`, `api/engine/{inspect,validate}`, `api/msma/import-link`, `indicator-importer.ts` | (1) `xlsx@0.18.5` memiliki CVE-2023-30533 & CVE-2024-22363. (2) `file-signature.ts:37` hanya memindai 100 KB pertama untuk `vbaProject.bin` sehingga `.xlsm` > 100 KB lolos; `L49` meloloskan `.docx`/`.pptx` sebagai `.xlsx`. (3) `api/engine/{inspect,validate}` mem-parse `fileBase64` tanpa batas ukuran & tanpa cek signature/makro. (4) `api/regression/upload` melakukan `arrayBuffer()` sebelum cek 10 MB dan mengembalikan `allRows` + `fileBase64` (> 4.5 MB limit Vercel). |
| **CSV & Pemisah Desimal/Ribuan** | `file-signature.ts:115-121`, `panel-accuracy-validation.ts:41-45,72-80`, `panel-adv-preprocessing.ts:21`, `msma/utils/numerical.ts:17-21`, `regression-data-processor.ts:288,519`, `regression-engine.ts:1181` | (1) **Korupsi 1000×:** `"1,500"` → `1.5`, `"1.500,25"` → `1.50025`, `"1,234,567"` → `NaN` di Option 2, Option 4, & Regression; Option 3 menghapus semua koma (`"12,5"` → `125`!). (2) `panel-accuracy-validation.ts:72-80` memakai `.split(sep)` mentah yang pecah pada tanda kutip. (3) `file-signature.ts:115-121` menerima halaman HTML/JS/SVG sebagai CSV valid. |
| **SPSS `.sav` & Stata `.dta`** | `src/lib/spss-stata-parser.ts:33-39,190-216,262-377` | **Parser Rusak Total:** `.sav` membaca offset `12–28` (di dalam string nama produk 60-byte) bukan offset spesifikasi `68–84`; `.dta` 117–119 mem-parse tag biner `<K>`/`<N>` dengan ASCII `parseInt`, membaca semua kolom sebagai double 8-byte, dan memotong di 100 baris; `.dta` 113–115 mengembalikan `rows: []`. |
| **Google Sheets & Docs** | `src/lib/google-sheets.ts:50-124`, `api/indicators/import-link/route.ts:77,105`, `api/msma/import-link/route.ts:15-19,136` | `google-sheets.ts:90` & `indicators/import-link:77` memakai `redirect: 'follow'` (melanggar I8 SSRF), `gid` tidak divalidasi `/^\d+$/`, Docs tanpa batas ukuran `text()`, dan `msma/import-link` belum mengecek makro `.xlsm` serta membaca full `arrayBuffer()` sebelum cek 10 MB bila tanpa `Content-Length`. |
| **PDF Upload & Ekstraksi** | `api/extract/route.ts`, `api/analyze/route.ts`, `pdf-parser.ts`, `UploadTab.tsx:304-327,471` | Tidak ada cek magic bytes `%PDF-` dan batas ukuran pre-buffer; `pdf-parser.ts` menghilangkan penanda `--- HALAMAN N ---` dan menelan error pada `catch {}` (`L69`); `UploadTab` memotong teks 220 KB sebelum seleksi kata kunci. |
| **Custom Skill `.skill`/`.zip`** | `api/skills/parse/route.ts:64-228`, `indicators-storage.ts:380-518` | Tanpa batas ukuran upload & `zlib.inflateRawSync` tanpa `maxOutputLength` → **ZIP decompression bomb DoS**. |
| **Formula Injection & XSS Ekspor** | `file-signature.ts:133-141`, `results-export-builder.ts`, `regression-export-xlsx.ts:582`, `panel-accuracy-export-xlsx.ts:407-409`, `panel-adv-export.ts:58-59`, `RegressionResultsView.tsx:1184-1200` | `sanitizeCellValue` melewatkan `\t`, `\r` dan merusak string angka negatif (`"-12.5"` → `"'-12.5"`); impor `regression/upload` & `import-link` tidak disanitasi; header/TSV/CSV di beberapa modul terlewat; clipboard HTML (`results-export-builder.ts:580-749`) tanpa HTML escaping (XSS). |
| **PDF / DOCX / CSV Output** | `msma/services/export-service.ts:604,710`, `panel-adv-export.ts:379-450`, `results-export-builder.ts:547`, `PanelAccuracyTab.tsx:1256` | Em-dash UTF-8 `—` di header PDF MSMA merender `â€”` di setiap halaman; simbol Unicode matematika hilang di PDF Opsi 3; baris monospace > 182–184 karakter terpotong diam-diam; beberapa ekspor CSV tanpa UTF-8 BOM `\uFEFF`; `results-export-builder.ts` memanggil `Packer.toBuffer` di modul `'use client'`; nama file unduhan belum disanitasi dari karakter ilegal `/ \ : * ? " < > |`. |

---

## 2. Prioritas Perbaikan Pemrosesan File (Fase 14)

1. Buat utilitas tunggal `parseLocalizedNumber()` untuk angka lokal ID/EN/ribuan dan terapkan seragam di Opsi 2, Opsi 3, Opsi 4, dan Regresi.
2. Perkeras `google-sheets.ts` (`redirect: 'manual'` + allowlist Google + validasi `gid` + cek 10 MB), `skills/parse` (batas 2 MB + `maxOutputLength` anti ZIP-bomb), `file-signature.ts` (pindai full ZIP untuk `xl/workbook.xml` & `vbaProject.bin`, tolak HTML/SVG sebagai CSV, dukung `\t`/`\r` dan jaga angka negatif), serta cek `%PDF-` + batas ukuran di `/api/extract` & `/api/analyze`.
3. Hapus `fileBase64` ganda dari respons `/api/regression/upload` & `/api/regression/import-link` agar tetap di bawah batas 4.5 MB Vercel.
4. Perbaiki sanitasi formula & `escapeHtml` pada `results-export-builder.ts`, `regression-export-xlsx.ts`, `panel-accuracy-export-xlsx.ts`, `panel-adv-export.ts`, serta perbaiki mojibake `—` & pemotongan baris pada PDF MSMA / Opsi 3 dan tambahkan `\uFEFF` BOM pada CSV.
5. Perbaiki atau tolak secara jujur (HTTP 415 bila format biner tak didukung penuh) pada `spss-stata-parser.ts` agar tidak menghasilkan data korup diam-diam.
