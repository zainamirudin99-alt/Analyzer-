# AUDIT 04 — Backend Architecture & API Audit

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** Topologi backend (Vercel Serverless + Supabase PostgreSQL), kontrak seluruh 34 Next.js API Route Handlers + 1 Python Serverless Route (`/api/py/validate`), konsistensi FE↔BE, batas payload & timeout Vercel Free, *concurrency* / *race conditions*, dan pola arsitektur (*fit vs over-engineering*).

---

## 1. Profil Topologi Backend (Tier T1 — Modular Serverless Monolith)

- **Deployable unit:** 1 aplikasi Next.js 14 App Router di Vercel (`vercel.json`) + 1 Python Serverless Function opsional (`api/py/validate.py`) + 1 database Supabase PostgreSQL.
- **Tidak ada** message broker, container fleet, gRPC, atau Kubernetes.
- **Keputusan arsitektur (Fit > Presence):** Pola T3 seperti Service Mesh, CQRS, Event Sourcing, Cell-based, dan Saga **N/A / Defer (premature)** pada skala aplikasi ini. Masalah aktual berada pada lapisan **T1 fundamental**:
  1. Ketiadaan lapis keamanan/validasi terpusat di boundary API.
  2. Pelanggaran batas **4.5 MB** request/response body Vercel Serverless.
  3. Ketiadaan `maxDuration` pada 10 route berat (default 10 detik pada Vercel Hobby).
  4. Inkonsistensi kontrak respons error dan lemahnya proteksi `res.json()` pada consumer frontend.

---

## 2. Inventaris & Audit Kontrak API (Per Domain)

### A. Autentikasi & Pengaturan (`/api/auth/*`, `/api/settings`, `/api/cron/keepalive`)
- `/api/auth/login`, `/api/auth/register`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/settings`:
  - Menggunakan format `{ success: boolean, user?, settings?, error? }`.
  - **Temuan:** `/api/auth/me` melakukan interpolasi string `.or(\`id.eq.${session.uid},username.eq.${session.username}\`)` (`L24`) dan menulis ulang record dengan `password_hash: ''` (`L31`).
  - **Temuan:** `/api/settings` `POST` tidak memiliki `export const maxDuration` namun dapat memicu antrian uji 15–30 model Gemini (`settings/route.ts:169`), melebihi timeout 10s Vercel Hobby.
- `/api/cron/keepalive`:
  - Menerima `GET` dan `POST` tanpa memverifikasi header `Authorization: Bearer ${CRON_SECRET}`.

### B. CED Document Pipeline (`/api/extract`, `/api/analyze`, `/api/results`, `/api/indicators/import-link`, `/api/skills/parse`, `/api/translate`)
- `/api/analyze` (`maxDuration = 60`):
  - **BUG Kritis Kontrak (`analyze/route.ts:228`):** Memanggil `getSupabaseServerClient()` **tanpa `req`**, sehingga header kredensial kustom dari `SettingsTab` diabaikan saat menyimpan hasil (berbeda dengan `/api/results` & `/api/settings`).
  - **BUG Kritis Integritas (`analyze/route.ts:174-185`):** `catch` menyembunyikan seluruh error AI provider dan mengembalikan HTTP 200 `{ success: true }` dengan skor heuristik lokal palsu.
- `/api/extract`: Tidak memiliki `maxDuration`, tidak membatasi ukuran upload sebelum `arrayBuffer()`, dan tidak memeriksa magic bytes `%PDF-`.
- `/api/translate`: Tidak mengembalikan field `success`, tidak memiliki `dynamic = 'force-dynamic'` maupun `maxDuration`, serta menjalankan `Promise.all(texts.map(...))` tanpa batas panjang array terhadap endpoint tidak resmi `translate.googleapis.com/translate_a/single?client=gtx`.
- `/api/skills/parse`: Tidak memiliki batas ukuran file, tanpa `maxDuration`, dan rentan ZIP bomb (`zlib.inflateRawSync` tanpa `maxOutputLength`).

### C. Statistical Regression & Python Engine (`/api/regression/*`, `/api/engine/*`, `/api/py/validate`)
- **Realitas Arsitektur `/api/engine/*`:** Seluruh 4 route di `src/app/api/engine/*` berjalan **100% di TypeScript/Node.js** — `python_engine/` telah diarsipkan dan tidak pernah dipanggil. Hanya `/api/engine/fit` yang dipakai frontend (`RegressionTab.tsx:494`); `/api/engine/inspect`, `/api/engine/validate`, dan `/api/engine/health` adalah **route yatim (0 pemanggil di `src/`)**.
- **Pelanggaran Invarian Server (`src/app/api/engine/fit/route.ts:16-52`):** Tidak memanggil `validateRegressionConfig`, sehingga Invarian I1–I6 (`alpha ∈ (0,1)`, `Y` numerik kontinu, `Y ∉ X`, `timeCol ∉ X∪{Y}`) tidak ditegakkan di server.
- **Pelanggaran Batas 4.5 MB Vercel (`src/app/api/regression/upload/route.ts:85,98`, `import-link/route.ts:69,81`):** Kedua route mengembalikan `allRows` (JSON lengkap) **sekaligus** `fileBase64` mentah yang tidak dipakai consumer frontend — menggandakan ukuran respons JSON dan memicu error batas 4.5 MB pada file Excel > 1.5–2 MB.
- **Inkonsistensi Envelop Error:** `/api/regression/export-docx` (`L33,39,46,79`) dan `/api/regression/export-xlsx` (`L27,33,40,67`) mengembalikan `{ error }` tanpa `success: false`, serta tidak mengekspor `dynamic = 'force-dynamic'` dan `maxDuration`.
- **`api/py/validate.py`:** Hanya dipanggil on-demand lewat tombol `"Verifikasi Python/QR"` (`regression-python-parity.ts:55`); `requirements.txt` menyertakan `openpyxl` yang tidak pernah diimpor sehingga membebani ukuran bundel Lambda Python.

### D. Panel Data Stata (`/api/panel/*`, `/api/panel-accuracy/*`, `/api/panel-adv-accuracy/*`, `/api/msma/*`)
- `/api/panel/fit`: Tidak memiliki pemanggil frontend aktif (`PanelTab.tsx` menghitung langsung di browser melalui `panel-engine.ts`), tidak memanggil `validatePanelMappingConfig`, dan sebelumnya memicu auto-orthogonalisasi palsu karena bug uncentered VIF.
- `/api/panel-adv-accuracy/fit`:
  - **Mismatch Kontrak Payload (`PanelMethodologyComparisonPanel.tsx:244` vs `panel-adv-accuracy/fit/route.ts:40`):** UI mengirim `highPrecision`, backend membaca `highPrecisionMode`!
  - Risiko timeout 10 detik Vercel Hobby saat `mode: 'compare_2_and_3'` menjalankan Option 2 + Option 3 + Monte Carlo secara sinkron dalam 1 request.
- `/api/msma/import-link`: Mengembalikan `fileBase64` hingga 10 MB (~13.3 MB JSON), melampaui batas 4.5 MB response body Vercel untuk file > ~3.3 MB.
- `/api/msma/export` & `/api/panel-adv-accuracy/export`: Nilai `format` tak dikenal diam-diam jatuh ke cabang PDF daripada mengembalikan HTTP `400`.
- `/api/msma/ai-interpret`: `clearTimeout(timer)` berada di luar blok `finally` (`L64`), dan `JSON.parse(rawText)` (`L75`) tidak toleran terhadap blok Markdown ` ```json `.

---

## 3. Concurrency, Race Conditions & Consumer Resilience

1. **Delete Resurrection Race (`src/components/ResultsTab.tsx:248-259`):** `handleDelete` memicu event `analyzer_records_changed` (memicu `GET /api/results`) **sebelum** `await fetch(DELETE /api/results)` selesai, sehingga baris yang baru dihapus muncul kembali dari database.
2. **Risiko Duplikasi DB pada Retry 504 (`src/components/UploadTab.tsx:540-544`):** Melakukan retry otomatis `POST /api/analyze` pada HTTP 502–505 tanpa idempotency key; jika eksekusi pertama telah menulis ke `ced_results` sebelum gateway timeout, retry menghasilkan baris duplikat.
3. **Concurrent Settings Sync (`src/components/SettingsTab.tsx:1511`):** Tombol `"Simpan & Sinkronkan"` tidak dinonaktifkan selama `isCloudSyncing`, memungkinkan dua `PUT /api/auth/settings` berjalan paralel.
4. **Pemanggilan `res.json()` Tanpa Guard:** Minimal 8 komponen utama (`RegressionTab`, `PanelTab`, `PanelAccuracyTab`, `PanelAdvancedAccuracyTab`, `MultiSourceAccuracyTab`, `GuideTab`, `SettingsTab`, `MsmaFinalReportStep`) langsung memanggil `await res.json()`, yang melempar `SyntaxError` mentah bila Vercel mengembalikan halaman teks/HTML `413 Payload Too Large` atau `504 Gateway Timeout`.

---

## 4. Matriks Kematangan Pola Arsitektur (Tier T1)

| Pola | Status | Keputusan | Bukti / Alasan |
|---|---|---|---|
| API Gateway / Auth Boundary terpusat | **Missing** | **Adopt now** | 29/34 route tanpa verifikasi sesi; validasi input tersebar & duplikat. |
| Timeout & AbortController pada panggilan eksternal | **Partial** | **Adopt now** | `openai.ts`, `claude.ts`, dan query Supabase tidak memiliki timeout; `gemini.ts` worst-case 294s. |
| Input/Output Size Bounds (4.5 MB Vercel limit) | **Partial** | **Adopt now** | `regression/upload` & `import-link` mengembalikan `fileBase64` ganda; `skills/parse` tanpa batas ukuran. |
| Idempotency pada mutasi lambat (`/api/analyze`) | **Missing** | **Adopt when / Mitigate now** | Hentikan blind retry 504 pada POST non-idempoten atau gunakan kunci unik `(owner, company_code, fiscal_year, file_name)`. |
| Cache-aside | **N/A (T1 low-traffic)** | **Defer** | Tidak ada beban baca panas lintas pengguna; `GET /api/results` per-user sudah cukup setelah difilter di SQL. |
| Outbox / Saga / CQRS / Mesh / Cell-based | **N/A (T1)** | **Defer** | Tidak ada multi-service broker atau beban baca/tulis divergen; menambahnya adalah over-engineering. |
