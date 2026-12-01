# AUDIT 12 — Performance & Resource Optimization Audit (Vercel Free & Supabase Free)

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Target Infrastruktur:** Vercel Free Plan (Hobby: 4.5 MB body limit, 10s default function timeout, 100 GB bandwidth) & Supabase Free Plan (500 MB DB, auto-pause 7 hari).

---

## 1. Pengukuran Baseline Bundle & Aset

### A. JavaScript Bundle `/` (`.next/app-build-manifest.json` sebelum optimasi)
- **First Load JS `/`:** **895 kB** (`page.js` 808 kB + shared 87.3 kB; total **3,154.9 KB raw / 876.5 KB gzipped**).
- **Komposisi Utama:**
  - `app/page-*.js`: **1,953.5 KB raw (511.6 KB gz)** — 112 file sumber diimpor statis di halaman utama (`page.tsx` + `PanelTabHub.tsx`), termasuk seluruh 6 tab, seluruh 5 modul panel, semua engine statistik, dan modul server AI (`gemini.ts`/`openai.ts`/`claude.ts`).
  - `xlsx`: **400.2 KB raw (135.9 KB gz)** — ditarik statis oleh 4 jalur (`MultiSourceAccuracyTab`, `PanelAccuracyTab` lewat impor CSV, `GuideTab`, `ResultsTab`).
  - `docx` + `jszip`: **373.7+ KB raw (~140 KB gz)** — ditarik statis oleh `GuideTab` dan `ResultsTab`.
- **Potensi Reduksi Tanpa Mengubah Fitur:** Pemisahan *dynamic import* (`next/dynamic`) untuk tab tidak aktif di `page.tsx` dan sub-modul di `PanelTabHub.tsx`, pemisahan `generatePanelAccuracyCSV` dari `panel-accuracy-export-xlsx.ts`, serta `optimizePackageImports: ['lucide-react']` diproyeksikan memangkas **> 60–75% First Load JS** pada `/` (khususnya saat login di `AuthGate`).

### B. Aset Statis & Bandwidth
- `public/favicon.ico`, `public/favicon.png`, `public/logo.png`, `public/new-logo.png`: masing-masing **2,86 MB** (total **11,45 MB** identik!). Setiap kunjungan halaman mengunduh 5,7+ MB hanya untuk ikon tab & logo header/drawer.
- `globals.css:7` melakukan `@import` eksternal 4 keluarga Google Fonts (render-blocking FCP/LCP).

---

## 2. Bottleneck CPU, Memori & Latensi Runtime

1. **Main-Thread Freeze pada MSMA Step 3 (`MultiSourceAccuracyTab.tsx:185,1529-1545`):**
   - Setiap ketikan huruf pada metadata sumber mengeksekusi ulang `runFullMsmaPipeline` secara sinkron (250 replikasi bootstrap klaster + 8 skenario sensitivitas).
2. **Double Synchronous Fit (`PanelTab.tsx:437-446`) & Eager Dual-Engine Render (`PanelMethodologyComparisonPanel.tsx:74-87`):**
   - `PanelTab` menghitung regresi Grunfeld **dua kali** saat mount; Komparator menghitung Opsi 2 + Opsi 3 sekaligus saat render awal.
   - `AdvancedStatisticalSuitePanel.tsx:101-210` menghitung semua 5 tab analitik lanjutan sekaligus meski tab tidak dibuka.
3. **Batas Waktu Eksekusi Vercel Free (10s Hobby / 60s Pro):**
   - `gemini.ts`: worst-case 294 detik; `settings/route.ts` `POST`: menguji 15–30 model tanpa `maxDuration`.
   - `api/panel-adv-accuracy/fit`: mode `compare_2_and_3` dengan `highPrecision = true` menjalankan Opsi 2 MCMC + Opsi 3 MCMC + hingga 1.800 replikasi Monte Carlo sinkron dalam 1 request (risiko 504 pada $P \ge 300, J \ge 6$).
   - 10 API route berat (`extract`, `settings`, `export-*`, `skills/parse`, `translate`) tidak menetapkan `export const maxDuration`.
4. **Batas Ukuran Payload Vercel (4.5 MB):**
   - `/api/regression/upload` dan `/api/regression/import-link` mengembalikan `allRows` + `fileBase64` sekaligus.
   - `requirements.txt` menyertakan `openpyxl` yang tidak dipakai `api/py/validate.py`, membengkakkan ukuran Python serverless bundle.
5. **Pemborosan Quota Database & Function Invocations:**
   - `useSupabaseKeepalive.ts` memanggil `/api/cron/keepalive` setiap 15 menit per tab browser terbuka (bahkan sebelum login).
   - `GET /api/results` mengambil seluruh tabel `ced_results` tanpa filter SQL kepemilikan maupun paginasi.
   - `testClaudeConnection` mengirim `max_tokens` hingga `40960` + `thinking.budget_tokens` `32768` hanya untuk ping `"OK"`.
6. **Memory Leaks Browser:** `UploadTab.tsx:756` (`createObjectURL` tanpa `revokeObjectURL`), `MsmaCharts.tsx:49-73` (tanpa `img.onerror` revoke), dan 40 `fetch()` tanpa `AbortController`.

---

## 3. Target Optimasi Aman (Fase 14)

- **Frontend Bundle:** Terapkan `next/dynamic` pada tab di `page.tsx` & sub-modul di `PanelTabHub.tsx` (sambil menjaga tab yang sudah dibuka tetap terpasang agar state tidak hilang saat pindah tab), pisahkan `generatePanelAccuracyCSV` agar `PanelAccuracyTab` tidak menarik `xlsx` secara statis, tambahkan `optimizePackageImports: ['lucide-react']` di `next.config.js`, dan kompresi/hapus duplikasi media 2.86 MB bila aman.
- **Responsivitas UI:** Hentikan pemanggilan `useSupabaseKeepalive` 15-menit di browser, perbaiki double-mount `PanelTab`, lindungi loop error `PanelAccuracyTab`, dan kurangi thrashing `MultiSourceAccuracyTab` saat mengetik metadata.
- **Backend/AI:** Tambahkan `maxDuration`, timeout `AbortController`, ping ringan Claude (`max_tokens: 16`), hapus `fileBase64` berlebih dari respons upload/import-link, dan hapus `openpyxl` tak terpakai dari `requirements.txt`.
