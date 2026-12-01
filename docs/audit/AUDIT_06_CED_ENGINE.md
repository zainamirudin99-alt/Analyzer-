# AUDIT 06 — CED Document Scoring Engine Audit

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** Alur ekstraksi PDF → teks (`UploadTab.tsx`, `src/lib/pdf-parser.ts`, `/api/extract`), penilaian 18 Indikator CED (`CC1–2`, `GHG1–7`, `EC1–3`, `RC1–4`, `ACC1–2`; skor `0–5`, maks `90`) serta preset/rubrik/skill kustom, pencegahan halusinasi, penyimpanan ke `ced_results`, filter hasil, dan ekspor (`ResultsTab.tsx`, `results-export-builder.ts`).

---

## 1. Audit Pipeline Ekstraksi PDF → Teks

1. **Pemotongan Dini 220 KB di Client (`src/components/UploadTab.tsx:471`):**
   - `extractedData.text.slice(0, 220000)` memotong laporan tahunan/keberlanjutan panjang (150–400 halaman) **sebelum** seleksi halaman berbasis kata kunci `preprocessTextForCED()` dijalankan di server. Bab emisi GRK (GHG) dan energi pada laporan perusahaan tambang/emiten Indonesia umumnya berada di paruh akhir dokumen sehingga berisiko terpotong sebelum dibaca AI.
2. **Ketidakkonsistenan Penanda Halaman (`src/lib/pdf-parser.ts:17-53` vs `UploadTab.tsx:327`):**
   - Ekstraksi browser menyisipkan `--- HALAMAN N ---`, sedangkan ekstraksi server (`pdf-parser.ts`) menghapus penanda halaman, sehingga splitter halaman di `preprocessTextForCED()` (`src/lib/gemini.ts:265`) tidak bekerja saat fallback server dipakai.
   - `src/lib/pdf-parser.ts:69` memiliki blok `catch {}` kosong (ditandai `error` oleh `aislop`: `swallowed-exception`).
3. **Batas Teks OpenAI Terlalu Kecil (`src/lib/openai.ts:113`):**
   - Memotong teks dokumen pada `45.000` karakter (dibandingkan 200k Gemini & 250k Claude) meskipun `gpt-4o`/`gpt-4o-mini` mendukung konteks 128k token.
4. **Tidak Ada OCR & Bug Halusinasi PDF Scan pada OpenAI/Claude (`UploadTab.tsx:260,472-483`, `analyze/route.ts:117-158`):**
   - Dropzone menampilkan `"Max 25 MB"`, namun PDF scan (`<50 chars`) > 4.2 MB ditolak karena batas payload Vercel 4.5 MB.
   - Untuk PDF scan ≤ 4.2 MB, `base64Fallback` hanya diteruskan ke Gemini; OpenAI dan Claude menerima `pdfText: undefined` dan tetap mengembalikan skor 18 indikator hasil halusinasi murni sebagai `success: true`.
5. **External CDN `pdf.js` Tanpa SRI (`UploadTab.tsx:304-306`):**
   - Memuat skrip `cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js` secara dinamis tanpa atribut `integrity` (risiko supply-chain & gagal di lingkungan offline).

---

## 2. Audit 18 Indikator CED, Rubrik & Risiko Halusinasi

- **Kesesuaian Struktur 18 Indikator (`types.ts:14-28`, `gemini.ts:110-127`, `schema.sql:18-49`):**
  - Climate Change (`CC1`, `CC2`), Greenhouse Gas (`GHG1`–`GHG7`), Energy Consumption (`EC1`–`EC3`), Reduction Commitment (`RC1`–`RC4`), Accountability (`ACC1`, `ACC2`). Rentang `0–5`, total maksimum `90`, `disclosure_level` dihitung dari rasio total terhadap `maxScore`.
- **Risiko Halusinasi & Ketiadaan Verifikasi Bukti:**
  - **Kritis (Silent Heuristic Fallback):** Jika AI gagal, `evaluateDocumentHeuristically` (`gemini.ts:660-740`) memberi skor 1–5 hanya berdasarkan hitungan frekuensi kata kunci mentah tanpa bukti konteks, lalu menyimpannya atas nama model AI.
  - **Ketiadaan Bukti / Referensi Halaman:** Prompt saat ini (`gemini.ts:201-203`) meminta JSON angka murni (`{"CC1": 0, ...}`) tanpa kutipan kalimat (*evidence snippet*) maupun nomor halaman. Akibatnya tidak ada mekanisme audit otomatis apakah skor > 0 benar-benar didukung teks dalam dokumen.
  - **Ketidakcocokan Rubrik Fisik A4 vs Teks Polos (`gemini.ts:173-179`):** Rubrik skor 2–5 merujuk proporsi halaman A4 (`≤ ½ halaman`, `1 halaman penuh A4`, `> 1 halaman A4`), sementara teks yang dikirim ke LLM kehilangan tata letak halaman jika halaman tercampur atau dipotong.
  - **Seleksi Kata Kunci Bias (`gemini.ts:231-240,269-285`):** `baseKeywords` memuat kata laporan keuangan umum (`kinerja`, `audit`, `tata kelola`), mengisi kuota teks sejak halaman awal dan berpotensi menggeser halaman tabel emisi di bagian akhir.

---

## 3. Audit Penyimpanan Database, Total Skor & Filter Hasil

1. **Kontradiksi Constraint `SMALLINT CHECK (0..5)` (`analyze/route.ts:234-250`, `schema.sql:18-43`):**
   - Jika preset `default_ced_18` dijalankan dengan rubrik non-0..5 (mis. `quantitative_count`), nilai besar (mis. `1500000`) gagal masuk ke kolom `cc1..acc2` (`CHECK BETWEEN 0 AND 5`), menyebabkan kegagalan INSERT Supabase.
2. **Kolom `total_score` Database Selalu `0` untuk Preset Kustom (`analyze/route.ts:237-267`, `schema.sql:46-49`):**
   - Untuk preset selain `default_ced_18`, seluruh kolom `cc1..acc2` diisi `0` sehingga kolom `total_score GENERATED ALWAYS AS (...) STORED` bernilai `0` di SQL; skor asli disimpan di komentar HTML `<!--ANALYZER_META:...-->` pada kolom `notes`.
3. **Salah Denominator `maxScore` di `ResultsTab.tsx:284`:**
   - Menggunakan `displayIndicatorItems.length * 5` secara hardcoded, bukan `getPresetMaxScore(currentPresetForColumns)`. Jika preset kustom memakai rubrik `0–3` atau `0–10`, persentase dan klasifikasi di tabel hasil tidak konsisten dengan `UploadTab` & `analyze/route.ts`.
4. **Race Condition Penghapusan (`ResultsTab.tsx:248-259`):**
   - Event `analyzer_records_changed` dipicu sebelum `await fetch(DELETE /api/results)` tuntas, memunculkan kembali baris yang sedang dihapus.
5. **Kredensial Supabase Browser Diabaikan (`analyze/route.ts:228`):**
   - `getSupabaseServerClient()` dipanggil tanpa argumen `req`, sehingga pengguna dengan kredensial Supabase kustom gagal menyimpan hasil CED ke database mereka.

---

## 4. Audit Benchmark Sintetis CED & Keamanan Custom Skill

- **Uji Benchmark Sintetis (akan dikunci sebagai automated test di Fase 11 & 13):**
  - Dokumen sintetis dengan bukti eksplisit terukur pada `CC1`, `GHG1`, `GHG2`, `EC1`, `RC1`, `ACC1` dan nol pengungkapan pada indikator lain (`CC2`, `GHG3–7`, `EC2–3`, `RC2–4`, `ACC2`) harus menghasilkan skor `0` pada indikator tanpa bukti, `total_score` identik dengan penjumlahan 18 butir (maks `90`), dan tidak boleh diam-diam memproduksi skor AI palsu ketika respons provider invalid/gagal.
- **Keamanan Custom AI Skill & Impor Indikator:**
  - `skillContent` disuntikkan mentah tanpa batas panjang ke system & user prompt (`gemini.ts:139-147`) — perlu batas panjang (16 KB) dan delimiter pembatas agar tidak menimpa format JSON skor.
  - `skills/parse/route.ts` rentan ZIP bomb (`zlib.inflateRawSync` tanpa `maxOutputLength`).
  - `indicator-importer.ts:7` mengimpor `jszip` secara langsung padahal tidak terdaftar di `package.json`.
  - `results-export-builder.ts` memiliki celah formula injection pada header/TSV dan HTML injection pada clipboard HTML.
