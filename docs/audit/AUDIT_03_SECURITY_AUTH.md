# AUDIT 03 — Security & Authentication Audit

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** Autentikasi, siklus sesi, matriks Route × Gate (seluruh 34 Next.js API routes + 1 Python serverless route), OWASP Top 10, manajemen secret, keamanan unggahan & SSRF, security headers, dan dependensi (`npm audit`).

---

## 1. Ringkasan Eksekutif & Status Keamanan

**Status Awal (Sebelum Remediasi): CRITICAL RISK (FAIL).**

1. Hanya **2 dari 34** Next.js API routes (`/api/auth/me` dan `/api/auth/settings`) yang mewajibkan verifikasi sesi server secara tegas. Tidak terdapat `src/middleware.ts`; proteksi aplikasi selama ini hanya mengandalkan `AuthGate.tsx` (client-side React wrapper di `src/app/page.tsx:68`).
2. Tiga jalur **CRITICAL** memungkinkan penyerang tanpa login untuk: (a) mengekstrak `SUPABASE_SERVICE_ROLE_KEY` server melalui header `x-supabase-url` (`src/lib/supabase.ts:41-68`), (b) mengekstrak `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` server dan memicu SSRF melalui `baseUrl` bebas (`src/app/api/settings/route.ts:96-142`, `src/app/api/analyze/route.ts:50,130-158`), dan (c) membaca seluruh `ced_results` lintas akun serta menghapus baris pengguna lain lewat `GET/DELETE /api/results` (`src/app/api/results/route.ts:14-111`).
3. Kebijakan RLS database pada tabel aktif (`app_users`, `app_settings`, `ced_results`) membuka `GRANT ALL` dan `USING (true) WITH CHECK (true)` bagi peran publik `anon` (`schema.sql:73,100-104,166-170`, `supabase/migrations/20261103_app_users.sql:26-46`).
4. Penandatanganan HMAC sesi (`src/lib/auth-token.ts:19-30`) dan enkripsi pengaturan (`src/lib/auth-server.ts:103-111`) memiliki rantai fallback ke `NEXT_PUBLIC_SUPABASE_ANON_KEY` (kunci publik browser) dan literal hardcoded `'analyzer-hmac-secret-key-2026'`.
5. `npm audit` mencatat **4 kerentanan** (`1 critical`, `3 high`): `next` (critical, EOL Next.js 14), `postcss` (high, via `next`), `vite` (high, devDependency), dan `xlsx@0.18.5` (high — CVE-2023-30533 Prototype Pollution & CVE-2024-22363 ReDoS).

---

## 2. Matriks Cakupan Route × Gate (34 API Routes + 1 Python Route)

| # | Route | Metode | Akses Seharusnya | Cek Auth Server? | Cek Ownership / AuthZ? | Backstop RLS DB? | Status / Severity |
|---|---|---|---|---|---|---|---|
| 1 | `/api/auth/login` | `POST` | Publik | N/A | N/A | **TIDAK** (`app_users` `USING(true)`) | **CRITICAL** — SSRF & auth bypass via `x-supabase-url`, tanpa rate limit |
| 2 | `/api/auth/register` | `POST` | Publik | N/A | N/A | **TIDAK** | **HIGH** — Tanpa rate limit, username enumeration (`409`), `x-supabase-url` SSRF |
| 3 | `/api/auth/logout` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **HIGH** — Hanya hapus cookie; tanpa pencabutan token di server |
| 4 | `/api/auth/me` | `GET` | Autentikasi | **YA** (`401`) | Self (`session.uid`) | **TIDAK** | **HIGH** — Menerima akun terhapus (`L39`), interpolasi `.or()` (`L24`), tulis `password_hash: ''` (`L31`) |
| 5 | `/api/auth/settings` | `GET, PUT` | Autentikasi | **YA** (`401`) | Self (`session.uid`) | **TIDAK** | **CRITICAL** — `x-supabase-url` leak service key; `settings_encrypted` dapat dibaca `anon` |
| 6 | `/api/results` | `GET, DELETE` | Autentikasi | **RUSAK** (opsional + `?owner=`) | **DAPAT DI-BYPASS** (`GET` dump semua; `DELETE ?code=&year=` tanpa owner) | **TIDAK** (`ced_results` `USING(true)`) | **CRITICAL** — Cross-tenant dump & delete tanpa login |
| 7 | `/api/settings` | `GET, POST` | Autentikasi | **TIDAK** | **TIDAK** | **TIDAK** | **CRITICAL** — `x-supabase-url` leak service key; `baseUrl` leak OpenAI/Claude keys + SSRF |
| 8 | `/api/analyze` | `GET, OPTIONS, POST` | Autentikasi / CED | **RUSAK** (opsional + `ownerUsername` form) | **DAPAT DI-BYPASS** | **TIDAK** | **CRITICAL** — `baseUrl` SSRF/key exfil, owner spoofing, server LLM quota abuse |
| 9 | `/api/cron/keepalive` | `GET, POST` | Cron (`CRON_SECRET`) | **TIDAK** | **TIDAK** | **TIDAK** | **MEDIUM** — Tidak memverifikasi `CRON_SECRET` bearer token |
| 10 | `/api/msma/ai-interpret` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **HIGH** — Abuse kuota `GEMINI_API_KEY` server tanpa auth; key di query URL (`L48`) |
| 11 | `/api/extract` | `POST` | Autentikasi / CED | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — PDF DoS tanpa batas ukuran & tanpa cek magic bytes `%PDF-` |
| 12 | `/api/indicators/import-link` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **HIGH** — `redirect: 'follow'` (SSRF), tanpa batas ukuran pada Docs `docRes.text()`, `xlsx@0.18.5` |
| 13 | `/api/msma/import-link` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **HIGH** — Tanpa auth, `xlsx@0.18.5`, tanpa blok `.xlsm` makro, buffer penuh sebelum cek 10 MB |
| 14 | `/api/msma/export` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **LOW** — Tanpa auth; amplifikasi CPU/memori |
| 15 | `/api/regression/upload` | `POST` | Autentikasi (AGENTS.md §2B) | **TIDAK** | **TIDAK** | **TIDAK** | **HIGH** — Melanggar I9/login, buffer sebelum cek 10 MB, `xlsx@0.18.5`, tanpa sanitasi formula |
| 16 | `/api/regression/import-link` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | **TIDAK** | **HIGH** — `redirect: 'follow'` SSRF (melanggar I8), `gid` tidak divalidasi, `xlsx@0.18.5` |
| 17 | `/api/regression/export-docx` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **LOW** — Tanpa auth |
| 18 | `/api/regression/export-xlsx` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — Tanpa auth + celah formula injection (`c.rowVar`) |
| 19 | `/api/engine/health` | `GET` | Publik | N/A | N/A | N/A | **PASS** — Respons kesehatan statis |
| 20 | `/api/engine/inspect` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **HIGH** — Tanpa auth/batas ukuran/cek signature pada `fileBase64` ke `xlsx@0.18.5` |
| 21 | `/api/engine/validate` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **HIGH** — Sama seperti `inspect` (endpoint mati, belum diproteksi) |
| 22 | `/api/engine/fit` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — Tanpa auth (`maxDuration=60` compute abuse) & tanpa validasi I1–I6 |
| 23 | `/api/panel/fit` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — Tanpa auth (`maxDuration=60`) |
| 24–25 | `/api/panel/export-{docx,xlsx}` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **LOW** — Tanpa auth |
| 26–27 | `/api/panel-accuracy/{fit,recommend-preprocessing}` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — Tanpa auth (MCMC/bootstrap `maxDuration=60` CPU abuse) |
| 28–30 | `/api/panel-accuracy/export-{docx,pdf,xlsx}` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **LOW** — Tanpa auth |
| 31–32 | `/api/panel-adv-accuracy/{fit,export}` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — Tanpa auth (Monte Carlo/MCMC compute abuse; CSV unquoted) |
| 33 | `/api/skills/parse` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **HIGH** — Tanpa batas ukuran + **ZIP decompression bomb DoS** (`zlib.inflateRawSync` tanpa `maxOutputLength`) |
| 34 | `/api/translate` | `POST` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — Tanpa auth + array `texts` tanpa batas (`Promise.all` amplifikasi outbound) |
| +1 | `/api/py/validate` (`api/py/validate.py`) | `POST, OPTIONS` | Autentikasi | **TIDAK** | **TIDAK** | N/A | **MEDIUM** — `Access-Control-Allow-Origin: *`, tanpa auth & batas payload |

---

## 3. Audit Siklus Hidup Autentikasi & Sesi

- **Hashing Password (`src/lib/auth-server.ts:28-29, 66-83`)**: Menggunakan Node `crypto.scrypt` (salt 16 byte, key 64 byte) dan `timingSafeEqual` — kuat secara kriptografi. Kekurangan: `MIN_PASSWORD_LENGTH = 6` (di bawah standar 8 karakter), tanpa batas panjang maksimum password (risiko DoS CPU scrypt), serta alur self-heal di `auth/me/route.ts:31` & `auth-server.ts:610,635,669` menulis `password_hash: ''`.
- **`.data/users.json` (Audit Struktural — Tanpa Nilai Sensitif)**: File ada di disk lokal (22 record; skema `id, username, password_hash, settings_encrypted, created_at, last_login_at`). Diabaikan oleh `.gitignore:29` dan terverifikasi **tidak pernah dilacak di Git** (`git ls-files` & `git log` kosong). Risiko: `auth-server.ts:440-441,526-527,659-675` tetap melakukan write-through hash password ke disk lokal meski Supabase aktif.
- **Kelemahan Token & Cookie (`src/lib/auth-token.ts`, `src/lib/account-sync.ts`)**:
  - Cookie `analyzer_session` diset `HttpOnly`, `SameSite=Lax`, `Secure` di production (`maxAge` 30 hari), **tetapi** `/api/auth/login` (`L27`) dan `/api/auth/register` (`L26`) juga mengembalikan `token` mentah di JSON yang disimpan ke `localStorage['analyzer_auth_token']` (`AuthGate.tsx:139`) dan dikirim lewat `x-analyzer-token`, meniadakan proteksi `HttpOnly` terhadap XSS.
  - `ACCOUNT_SYNC_KEYS` (`src/lib/account-sync-keys.ts:3-17`) menyimpan `custom_supabase_service_key` dan API key AI secara plaintext di `localStorage`.
  - `/api/auth/logout` tidak mencabut token di sisi server; token yang dicuri tetap aktif 30 hari.
  - `clearSessionCookie` (`auth-server.ts:709`) tidak menyertakan `sameSite` dan `secure`.

---

## 4. Audit OWASP, SSRF, Secret & Dependency CVEs

1. **SSRF & Eksfiltrasi Secret Server**:
   - `src/lib/supabase.ts:41-68`: Jika request mengirim `x-supabase-url` tanpa `x-supabase-service-key`, server memasangkan URL penyerang dengan `defaultSupabaseServiceKey` (milik server!).
   - `src/lib/openai.ts:37-70,94-153` & `src/lib/claude.ts:122-178,218-293`: Menerima `baseUrl` bebas dari body request tanpa validasi host/IP dan mengirimkan `OPENAI_API_KEY`/`ANTHROPIC_API_KEY` server ke URL tersebut.
   - `src/lib/google-sheets.ts:90` & `src/app/api/indicators/import-link/route.ts:77`: Menggunakan `redirect: 'follow'` (melanggar Invariant I8), `gid` tidak divalidasi numerik, dan membaca `arrayBuffer()`/`text()` sebelum batas 10 MB.
2. **Kebocoran Secret pada Log**:
   - `src/lib/gemini.ts:592,599,639`: Menyisipkan `?key=<API_KEY>` pada `attempt.url` dan mencetak `attempt.url` penuh lewat `console.warn` saat exception.
   - `src/app/api/msma/ai-interpret/route.ts:48`: Meletakkan API key di query URL `?key=...` bukan header `x-goog-api-key`.
3. **ZIP Bomb, Upload & Parser**:
   - `src/app/api/skills/parse/route.ts:114,117,164,167`: `zlib.inflateRawSync`/`inflateSync` tanpa `maxOutputLength` dan tanpa batas ukuran file.
   - `src/lib/file-signature.ts:37-49,115-121`: Deteksi makro `.xlsm` hanya memindai 100 KB pertama; ZIP apa pun dengan `[Content_Types].xml` dianggap `.xlsx`; teks HTML/JS dianggap `.csv`.
4. **Security Headers & Versi Next.js**:
   - `package-lock.json` menggunakan `next@14.2.35` (sudah menambal CVE-2025-29927 & CVE-2025-55184), namun Next.js 14 sudah **EOL (Oktober 2025)** dan ditandai `critical` oleh `npm audit`.
   - `next.config.js` tidak mengatur `headers()` (tidak ada `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Strict-Transport-Security`, `Permissions-Policy`, CSP).
   - `src/app/layout.tsx:32`: Satu-satunya `dangerouslySetInnerHTML` di repo (script tema statis tanpa input user; aman dari XSS tetapi perlu diperhatikan untuk CSP).
5. **Formula & HTML Injection**:
   - Celah sanitasi formula (`= + - @ \t \r`) ditemukan pada impor `regression/upload` & `import-link`, ekspor `regression-export-xlsx.ts:582`, header `results-export-builder.ts`, dan CSV `panel-accuracy-export-xlsx.ts:407-409`.
   - `results-export-builder.ts:580-750` menyisipkan string dinamis tanpa HTML escaping ke clipboard `text/html`.

---

## 5. Daftar Temuan Prioritas (SEC-01 s.d. SEC-18)

| ID | Severity | Lokasi | Akar Masalah | Target Remediasi |
|---|---|---|---|---|
| **SEC-01** | CRITICAL | `schema.sql:73,100-104,166-170`, `20261103_app_users.sql`, `SettingsTab.tsx:64,122-136` | `GRANT ALL` + `USING (true)` bagi `anon` pada `app_users`, `app_settings`, `ced_results`. | Siapkan migrasi hardening SQL (`REVOKE` dari `anon` & batasi via `service_role`/RLS) + perbaiki skrip SQL di `SettingsTab.tsx` (eksekusi DB produksi tetap memerlukan persetujuan pemilik). |
| **SEC-02** | CRITICAL | `src/lib/supabase.ts:41-68` | Header `x-supabase-url` dipasangkan dengan `SUPABASE_SERVICE_ROLE_KEY` server. | Jangan pernah memasangkan env key server ke `x-supabase-url` kustom; validasi URL HTTPS `*.supabase.co` ketat; abaikan header override pada alur autentikasi. |
| **SEC-03** | CRITICAL | `src/lib/openai.ts:37-70`, `src/lib/claude.ts:122-178`, `api/settings/route.ts`, `api/analyze/route.ts` | `baseUrl` tak tervalidasi + fallback mengirim API key server ke host penyerang. | Validasi `baseUrl` (HTTPS, tolak IP privat/loopback/metadata) dan larang pengiriman env key server ke `baseUrl` non-default. |
| **SEC-04** | CRITICAL | `src/app/api/results/route.ts:14-111` | `GET`/`DELETE` memercayai `?owner=` & membiarkan `DELETE ?code=&year=` tanpa cek kepemilikan. | Gunakan identitas dari sesi server (`getSessionFromRequest`), abaikan `?owner=` saat tidak terautentikasi/berbeda, dan terapkan filter kepemilikan pada `DELETE ?code=&year=`. |
| **SEC-05** | CRITICAL | `src/lib/auth-token.ts:19-30`, `src/lib/auth-server.ts:103-111` | Fallback secret HMAC/enkripsi ke `NEXT_PUBLIC_SUPABASE_ANON_KEY` dan literal hardcoded. | Hapus `NEXT_PUBLIC_SUPABASE_ANON_KEY`/`API_ANON` dari fallback secret, dokumentasikan `AUTH_SECRET` & `KEY_ENCRYPTION_SECRET` di `.env.example`, dan wajibkan secret valid di production. |
| **SEC-06** | HIGH | 29/34 API routes | Ketiadaan pemeriksaan sesi di layer server (hanya client `AuthGate`). | Terapkan guard sesi pada endpoint berbiaya/sensitif (`settings` POST, `msma/ai-interpret`, `results`, dll.) sambil mempertahankan kompatibilitas test & I7. |
| **SEC-07** | HIGH | `auth/login`, `auth/register`, `auth/logout`, `auth/me:39` | Token dikirim ke `localStorage`, tanpa revokasi logout, `/api/auth/me` menerima akun terhapus. | Perbaiki `auth/me` agar menolak akun tak ditemukan bila DB aktif, samakan cookie flags `clearSessionCookie`, perbaiki double-sign, dan catat rencana revokasi penuh. |
| **SEC-08** | HIGH | `package.json` (`xlsx@0.18.5`), `api/engine/{inspect,validate}` | `xlsx@0.18.5` CVE + endpoint tanpa batas ukuran/cek signature. | Tambahkan batas ukuran & `validateFileSignature` pada `engine/inspect` & `engine/validate`; dokumentasikan migrasi `xlsx` sebagai risiko tersisa terkendali. |
| **SEC-09** | HIGH | `src/lib/google-sheets.ts:50-124`, `api/indicators/import-link`, `api/msma/import-link` | `redirect: 'follow'` (SSRF), `gid` tak tervalidasi, buffer sebelum cek 10 MB. | Terapkan `redirect: 'manual'` + allowlist hop Google + validasi `gid` `/^\d+$/` + batas ukuran streaming 10 MB. |
| **SEC-10** | HIGH | `src/app/api/skills/parse/route.ts:114-212` | Tanpa batas file & ZIP decompression bomb (`maxOutputLength` absen). | Batasi ukuran file 2 MB, batas jumlah entry ZIP, dan `maxOutputLength: 2 * 1024 * 1024`. |
| **SEC-11** | HIGH | `src/lib/gemini.ts:442,592,639`, `api/msma/ai-interpret/route.ts:48` | API key di URL `?key=...` & tercatat di `console.warn`. | Pindahkan autentikasi ke header `x-goog-api-key` dan strip query string sebelum logging. |
| **SEC-12** | HIGH | `src/lib/auth-server.ts:29,434`, `api/auth/{login,register}` | Tanpa rate limit, pesan error membocorkan detail DB & saran matikan RLS. | Tambahkan rate limiter ringan in-memory + hapus pesan saran menonaktifkan RLS. |
| **SEC-13** | MEDIUM | `next.config.js`, `api/py/validate.py` | Tanpa HTTP security headers; wildcard CORS `*` pada Python endpoint; Next.js 14 EOL. | Tambahkan security headers standar di `next.config.js` dan catat upgrade Next.js 15/16 pada roadmap. |
| **SEC-14** | MEDIUM | `api/cron/keepalive`, `useSupabaseKeepalive.ts`, `migrations/20261004_supabase_keepalive_loop.sql` | Tanpa cek `CRON_SECRET`; 4 keepalive tumpang tindih; `keepalive_ping` tanpa `SET search_path`. | Cek `CRON_SECRET` opsional saat env diset, hentikan polling 15-menit agresif browser, dan konsolidasikan jadwal. |
| **SEC-15** | MEDIUM | `api/extract`, `api/analyze`, `api/regression/upload`, `api/translate` | Cek `file.size` sesudah `arrayBuffer()`, tanpa `%PDF-` magic bytes, `texts` unbounded. | Cek `file.size` sebelum buffering, cek magic bytes `%PDF-`, batasi `texts.length <= 50`. |
| **SEC-16** | MEDIUM | `results-export-builder.ts`, `regression-export-xlsx.ts`, `panel-accuracy-export-xlsx.ts`, `file-signature.ts` | Celah sanitasi formula & unescaped HTML clipboard. | Tambah `escapeHtml`, perluas sanitizer (`\t`, `\r`, jaga angka negatif), dan lindungi CSV/XLSX. |
| **SEC-17** | MEDIUM | `api/auth/me:24,31`, `auth-server.ts:610,635` | Interpolasi `.or()`, penulisan `password_hash: ''`, tidak ada timeout Supabase. | Ganti `.or()` menjadi query berparameter `.eq()` dan cegah penimpaan `password_hash` kosong. |
| **SEC-18** | LOW | `results-export-builder.ts:898`, `ResultsTab.tsx:1101`, `schema.sql:164` | `window.open` tanpa `noopener,noreferrer`; indeks duplikat `idx_app_users_username`. | Tambah `'noopener,noreferrer'` pada `window.open`. |
