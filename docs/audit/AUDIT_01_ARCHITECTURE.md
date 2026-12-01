# AUDIT 01 — Complete Repository Discovery & Architecture Map

**Aplikasi:** ANALYZER(?) (`analyzerpdf`, v1.0.0)  
**Tanggal Audit:** 2026-12-01  
**Stack Terverifikasi:** Next.js `14.2.35` (lockfile; `package.json`: `^14.2.25`), React `18.3.1`, TypeScript `5.7.3`, Vanilla CSS Design Tokens (`src/app/globals.css`, 2.498 baris), Supabase (`@supabase/supabase-js` `^2.48.1`), Vitest `5.0.3`, Vercel Free + Supabase Free.

---

## 1. Peta Arsitektur & Ketergantungan (Dependency Map)

```text
Entry & Shell (Next.js App Router)
  src/app/layout.tsx (Server) ──► src/app/globals.css (CSS Tokens + @import Google Fonts)
                              ──► src/lib/theme.tsx (ThemeProvider, 'use client')
  src/app/page.tsx ('use client' — impor statis seluruh 6 tab)
    ├── Hook: src/hooks/useSupabaseKeepalive.ts ──► GET /api/cron/keepalive
    ├── Auth: src/components/AuthGate.tsx ──► /api/auth/{me,login,register,logout,settings} + src/lib/account-sync.ts
    ├── Chrome: Header.tsx, NavigationDrawer.tsx, ThemeToggle.tsx ──► src/lib/{i18n,theme}.ts
    ├── Tab 'upload':   UploadTab.tsx (2.019L) ──► /api/extract, /api/analyze + src/lib/{gemini,openai,claude,indicators-storage,account-sync,i18n,types}.ts
    ├── Tab 'results':  ResultsTab.tsx (1.132L) ──► /api/results + src/lib/results-export-builder.ts (xlsx + docx)
    ├── Tab 'guide':    GuideTab.tsx (2.214L) ──► /api/indicators/import-link + src/lib/indicator-importer.ts (xlsx + docx + phantom jszip)
    ├── Tab 'settings': SettingsTab.tsx (2.002L) ──► /api/settings, /api/skills/parse, /api/cron/keepalive + src/lib/{gemini,openai,claude,account-sync}.ts
    ├── Tab 'regression': RegressionTab.tsx (1.833L) ──► /api/regression/{upload,import-link}, /api/engine/fit
    │     ├── RegressionResultsView.tsx (4.047L) ──► /api/regression/{export-docx,export-xlsx}, /api/py/validate
    │     │     ├── DiagnosticPlots.tsx (893L)
    │     │     └── AdvancedStatisticalSuitePanel.tsx (882L)
    │     ├── MRAResultView.tsx (515L) & ContingencyResultView.tsx (514L)
    │     └── Client-bundled Engines: src/lib/regression-*.ts (14 modul)
    └── Tab 'panel': PanelTabHub.tsx (197L — impor statis seluruh 5 sub-modul)
          ├── Option 1: PanelTab.tsx (3.412L) + PanelStepper + StataConsoleBlock ──► /api/panel/export-{docx,xlsx}, src/lib/{panel-engine,panel-interpretation}.ts
          ├── Option 2: PanelAccuracyTab.tsx (3.689L) + Charts + StepStataPanel ──► /api/panel-accuracy/fit, src/lib/panel-accuracy-*.ts (21 modul)
          ├── Option 3: PanelAdvancedAccuracyTab.tsx (2.168L) + Charts ──► /api/panel-adv-accuracy/{fit,export}, src/lib/panel-adv-*.ts (10 modul)
          ├── Comparator 2v3: PanelMethodologyComparisonPanel.tsx (742L) ──► src/lib/panel-methodology-comparison.ts
          └── Option 4 (MSMA): src/features/multi-source-accuracy/ (25 file terisolasi)
                ├── Components: MultiSourceAccuracyTab (2.790L), MsmaCharts (1.134L), MsmaModals (726L), MsmaFinalReportStep (605L), MsmaStep4ConversionSection (477L)
                ├── Hook: hooks/use-msma-history.ts
                ├── APIs: /api/msma/{import-link,export,ai-interpret}
                └── Engines: engine/*.ts (14 modul), services/export-service.ts, utils/{bibliography,gsheet-url,numerical}.ts

Server Layer (34 Next.js API Routes + 1 Vercel Python Route):
  src/app/api/** ──► src/lib/{supabase,auth-server,auth-token,pdf-parser,google-sheets,spss-stata-parser,file-signature}.ts
                 ──► Supabase PostgreSQL (ced_results, ced_heartbeat, app_users, app_settings)
                 ──► External AI APIs (Google Gemini, OpenAI, Anthropic Claude)
  api/py/validate.py (Vercel Python Serverless, on-demand parity check)
  python_engine/engine/*.py (ARSIP / TIDAK TERHUBUNG ke aplikasi aktif)
```

---

## 2. Inventaris Repositori & Kebersihan Kode

- **Circular Dependencies:** Terverifikasi **0 siklus** pada graf impor statis di seluruh `src/`.
- **Dependensi Tidak Terpakai & Phantom:**
  - **Unused:** `clsx` (`package.json:14`) memiliki **0 pemanggil** di `src/` maupun `tests/`.
  - **Phantom (HIGH):** `src/lib/indicator-importer.ts:7` mengimpor `jszip` langsung tanpa mendaftarkannya di `package.json` (hanya lolos karena hoisting transitif dari `docx`).
  - **Python Unused:** `openpyxl` di `requirements.txt:5` tidak pernah diimpor oleh `api/py/validate.py`, membebani ukuran bundel Lambda Python.
- **Kode Mati / Route Yatim:**
  - `src/components/PanelTabShell.tsx` (placeholder Fase P0, 0 pemanggil di `src/`, hanya dirujuk test lama `navigation-drawer.test.ts`).
  - `python_engine/engine/{fit,health,inspect,plot,validate}.py` — 5 file Python arsip tanpa pemanggil di `src/`.
  - 8 API routes dengan **0 pemanggil frontend**: `/api/engine/{health,inspect,validate}`, `/api/panel/fit`, `/api/panel-accuracy/{export-docx,export-pdf,export-xlsx,recommend-preprocessing}` (catatan: `/api/panel/fit` dipakai oleh integration test `panel-api.test.ts` — jangan dihapus tanpa izin!).
  - **40 named exports tidak terpakai** di `src/lib/` dan `src/features/` (mis. `pdf-parser.ts:78` `extractTextFromPDF`, `gemini.ts:55` `FALLBACK_MODELS`, `panel-engine.ts:39,2130` `safeMatInverse`/`computePanelVIFByApproach`).
- **Logika Duplikat Utama:**
  - `normalCdf` diimplementasikan **4 kali terpisah** (`RegressionResultsView.tsx:4031`, `msma/utils/numerical.ts:121`, `regression-data-processor.ts:964`, `regression-engine.ts:665`).
  - Parser URL Google Sheets + SSRF terduplikasi antara `src/lib/google-sheets.ts` dan `src/features/multi-source-accuracy/utils/gsheet-url.ts`.
  - Helper DOCX/XLSX/PDF/SVG terduplikasi di seluruh modul Regresi, Panel Opsi 1–3, dan Opsi 4.
  - Workflow keepalive duplikat di `docs/supabase-keepalive-workflow.yml` (dengan nama secret berbeda) vs `.github/workflows/supabase-keepalive.yml`.
- **Sampah Root & Media Membengkak (~18.8 MB di Git):**
  - File prototipe legacy Google Apps Script dilacak di root: `gs.txt` (27 KB — **mengandung Google Spreadsheet ID pribadi di baris 3 & 9**), `index.html.txt` (54 KB), `json.txt` (410 B).
  - Folder `Image/` (7,38 MB) dilacak di git tanpa satu pun referensi kode.
  - Empat file identik 2,86 MB (total **11,45 MB**) di `public/`: `favicon.ico`, `favicon.png`, `logo.png`, `new-logo.png` (SHA-256 identik; `favicon.ico` adalah PNG 2,86 MB yang di-rename menjadi `.ico`!).

---

## 3. Baseline Kualitas Kode Statis (`aislop`)

Pemindaian `aislop scan src --json` (161 file) sebelum remediasi menghasilkan skor **47 / 100 (Critical)**:
- **Errors (2):**
  1. `ai-slop/swallowed-exception` di `src/lib/pdf-parser.ts:69` (blok `catch {}` kosong).
  2. `security/dangerously-set-innerhtml` di `src/app/layout.tsx:32` (script tema statis pre-hydration — risiko rendah, perlu dicatat untuk CSP).
- **Warnings (755, 190 auto-fixable):** `duplicate-block` (205), `narrative-comment` (173), `unicorn/no-new-array` (111), `no-unused-vars` (76), `file-too-large` (62), `function-too-long` (36), `unsafe-type-assertion` (26), `no-empty` (20), `unused-import` (17), `unused-css` (5), `hidden-fallback` (3), `double-type-assertion` (2), `meta-comment` (2).
- **Kompilasi TypeScript Tersembunyi:** `tsc --noEmit` keluar `0` karena `tsconfig.json:8` memakai `"strict": false` dan `src/global.d.ts` menimpa tipe `react`, `next/server`, `@supabase/supabase-js`, dan `lucide-react` menjadi `any`; `tsc --noEmit --strict` mengungkap **64 error strict** termasuk dereference nullable tanpa guard di `PanelTab.tsx:2161` dan `RegressionResultsView.tsx:1335,1740,2787`.
