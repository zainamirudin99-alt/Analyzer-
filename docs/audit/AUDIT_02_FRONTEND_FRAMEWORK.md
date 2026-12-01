# AUDIT 02 — Next.js 14 Framework, React 18, Frontend, UI/UX, Responsive & i18n Audit

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** App Router, batas Server/Client Component, `next.config.js`, `tsconfig.json` & `src/global.d.ts`, React 18 hooks & lifecycle, Design System Tokens (`globals.css`), Dark/Light Mode contrast, responsivitas (`360/375/768/1440px`), aksesibilitas, dan lokalisasi (`ID`/`EN`).

---

## 1. Audit Next.js 14 App Router & Konfigurasi

1. **`next.config.js` Mematikan Seluruh Pengaman (`next.config.js:3-9`):**
   - `reactStrictMode: false`, `typescript: { ignoreBuildErrors: true }`, `eslint: { ignoreDuringBuilds: true }`, tanpa `poweredByHeader: false`, tanpa `experimental.optimizePackageImports: ['lucide-react']`, dan tanpa `headers()` keamanan.
2. **Boundary App Router Hilang (`src/app/`):**
   - Tidak ada `src/app/error.tsx`, `src/app/global-error.tsx`, `src/app/loading.tsx`, maupun `src/app/not-found.tsx`. Error render pada tabel/grafik apa pun meruntuhkan seluruh halaman menjadi layar error bawaan Next.js tanpa tombol pemulihan.
3. **Blanket `'use client'` & Bundle Awal Membengkak (`src/app/page.tsx`, `PanelTabHub.tsx`):**
   - `page.tsx:1` memuat secara statis seluruh 6 tab (termasuk `RegressionTab` 92 KB, `PanelTabHub` → 5 modul panel 634 KB, `xlsx` 400 KB, `docx`+`jszip` 374 KB+, dan modul server AI `gemini/openai/claude.ts` 54 KB) sebelum pengguna login. Total bundel `/` mencapai **3,15 MB raw / 876,5 KB gzipped (~895 kB First Load JS)**.
4. **Ambient Override `src/global.d.ts:19-197`:**
   - Mendeklarasikan ulang `react`, `JSX.IntrinsicElements`, `next/server`, `@supabase/supabase-js`, `lucide-react`, `process`, dan `Buffer` menjadi `any`, dan salah mengetik `useRef<T>` (`L37`), menutupi 64 strict TypeScript errors.
5. **Render-Blocking Font & Media 2,86 MB:**
   - `globals.css:7` memakai `@import url('https://fonts.googleapis.com/...')` (4 keluarga font) yang menghambat FCP/LCP.
   - `Header.tsx`, `AuthGate.tsx`, dan `NavigationDrawer.tsx` (9× `<SideLogoIcon>`) merender `logo.png` berukuran 2,86 MB.

---

## 2. Audit React 18 Hooks, State, Memory & Hydration

- **Loop Tak Terbatas (`PanelAccuracyTab.tsx:801-821` — HIGH):** Jika `evaluateAccuracyPreprocessingRecommendations()` melempar error di dalam `catch {}`, `recommendation` tetap `null` sementara `isRecommending` kembali `false`, memicu `useEffect` berulang tanpa henti.
- **Double Synchronous Estimation di Mount (`PanelTab.tsx:437-446` — HIGH):** Dua `useEffect` sama-sama menjalankan estimasi Grunfeld lengkap saat mount, dengan dependency array tidak lengkap.
- **Freeze Main-Thread per Ketikan Karakter (`MultiSourceAccuracyTab.tsx:185,1529-1545` — HIGH):** Setiap `onChange` pada input metadata mendorong snapshot ke Undo stack dan menjalankan ulang `runFullMsmaPipeline` (250 bootstrap + 8 skenario) secara sinkron.
- **Kalkulasi Berat Sinkron saat Render (`PanelMethodologyComparisonPanel.tsx:74-87` — HIGH):** Menjalankan Opsi 2 + Opsi 3 sekaligus di dalam `useMemo` pada render pertama.
- **Memory & Timer Leaks (`MEDIUM`):**
  - `UploadTab.tsx:756`: `URL.createObjectURL` tidak pernah di-`revokeObjectURL`.
  - `MsmaCharts.tsx:49-73`: Ekspor PNG tidak memiliki `img.onerror` untuk mencabut blob URL.
  - `AuthGate.tsx:72-105`: `syncTimerRef` tidak dibersihkan pada cleanup `useEffect`.
  - **0 `AbortController`** di seluruh 40 panggilan `fetch()` pada 32 komponen UI; `ResultsTab.tsx:194-223` rentan race overwrite.
- **Hydration & FOUC:** `theme.tsx:26` mendefinisikan state `mounted` yang tidak pernah dipakai sehingga `ThemeToggle.tsx` berkedip ikon pada Light Mode; `use-msma-history.ts:36` memanggil `new Date().toLocaleTimeString` di initial state; `useLanguage()` (`i18n.ts:27-38`) memicu flash bahasa ID→EN tiap reload dan tidak memperbarui `document.documentElement.lang`.
- **Kehilangan State saat Pindah Tab (`page.tsx:91-116`, `PanelTabHub.tsx:186-192`):** Conditional rendering membongkar (*unmount*) tab dan opsi panel tidak aktif sehingga data unggahan, konfigurasi, dan hasil analisis hilang saat berpindah tab.
- **Dereference Nullable Tanpa Guard:** `PanelTab.tsx:2161` (`fitResult.correlationMatrix.variables`), `RegressionResultsView.tsx:1335,1740,2787` (`recommendationOutput`, `spssValidationReport`).

---

## 3. Audit Design System, Dark/Light Mode Contrast & Token Hygiene

1. **CRITICAL — Badge User Header Tidak Terlihat di Light Mode (`src/components/Header.tsx:82-95`):**
   - Menggunakan inline `color: '#ffffff'` dan `background: 'rgba(255,255,255,0.14)'` di atas latar Light Mode `--header-bg: rgba(255,255,255,0.92)` (**kontras ~1,0:1**).
2. **CRITICAL — 32 Tombol/Tab Aktif Putih di Atas Neon Cyan pada Default Dark Mode:**
   - Di `[data-theme="dark"]` (`globals.css:142,202`), `--primary` / `--accent-primary` adalah `#00e5ff`. 32 tombol/tab di 12 komponen memasangkannya dengan `color: '#ffffff'` (**kontras 1,55:1**, gagal WCAG AA 4,5:1), padahal token `--text-inverse: #050811` sudah tersedia!
3. **CRITICAL — Grafik SVG Tidak Terlihat di Dark Mode (`MsmaCharts.tsx`, `PanelAdvancedAccuracyCharts.tsx`):**
   - 38 warna gelap hardcoded (`#0f172a`, `#1e293b`, `#334155`, `#475569`) dirender di atas kartu Dark Mode `#111827` (**kontras 1,07:1–2,55:1**).
4. **HIGH — 84 Teks Pastel Dark-Only di `RegressionResultsView.tsx` (467 hex hardcoded):**
   - `#a7f3d0`, `#fde68a`, `#fca5a5`, `#fecaca` dirender di atas kartu Light Mode putih (**kontras 1,25:1–1,46:1** — peringatan *Spurious Regression* tidak terbaca di Light Mode).
5. **MEDIUM — Token & Kelas CSS Hilang:**
   - `--primary-hover` (`globals.css:2152`) dan `--shadow-sm` (`globals.css:2247`) tidak terdefinisi.
   - `.drawer-logo-badge` (`NavigationDrawer.tsx:105`) dan `.theme-toggle-glow` (`ThemeToggle.tsx:35`) tidak punya aturan CSS di `globals.css`.
   - Typo merek `ANALYZE(?)` di `AuthGate.tsx:581` (seharusnya `ANALYZER(?)`).

---

## 4. Audit Responsivitas (`360/375/768/1440px`), Aksesibilitas & i18n

- **Header & Auth Topbar Mobile (`globals.css:231,298-427,1747-1780` — HIGH):**
  - `.app-header` memiliki tinggi kaku `height: 72px; padding: 0 28px` tanpa `@media` breakpoint, meluber di viewport `360–768px`.
  - `.auth-topbar` tetap (*fixed*) menabrak kartu login di `360/375px`.
  - `body { overflow-x: auto }` membiarkan scroll horizontal tingkat halaman (melanggar `AGENTS.md` §5).
- **Grid Multi-Kolom Inline Kaku (`HIGH`):** `SettingsTab.tsx:1337` (`repeat(4, 1fr)`), `SettingsTab.tsx:1683`, `GuideTab.tsx:1190,1506,1768`, `RegressionTab.tsx:1597`, `UploadTab.tsx:1832` tidak memiliki fallback mobile.
- **Target Sentuh & Auto-Zoom iOS (`MEDIUM`):** `.drawer-close-btn` (`36×36`), `.theme-toggle-btn` (`38px`), `.nav-hamburger-btn` (`42×42`), toggle password `AuthGate` (`29×29`), tombol collapse `PanelStepper` (`24px`) berada di bawah minimum $44 \times 44\text{ px}$. Aturan font mobile `16px` (`globals.css:1674`) melewatkan `input[type="email"]`, `input[type="number"]`, dan `textarea`.
- **Aksesibilitas (`MEDIUM`):** 40 pemanggilan `alert()`/`confirm()` memblokir UI; 16 `<div>`/`<span>` interaktif tanpa `role="button"`/`tabIndex`; 44 `<button>` tanpa `type="button"`; `<h1>` di dalam `<dialog>` pada `MsmaModals.tsx:109`.
- **Cakupan i18n ID/EN (`HIGH`):** 22 dari 30 komponen UI (seluruh Regresi SPSS, Panel Opsi 1–3, Komparator, dan Opsi 4 MSMA) belum memakai `useLanguage()`, dan modal TXT `UploadTab.tsx:1934-2010` masih hardcoded Bahasa Indonesia meski mode EN aktif.
