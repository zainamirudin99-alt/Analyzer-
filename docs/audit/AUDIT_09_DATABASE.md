# AUDIT 09 — Database & Supabase Schema Audit

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** `schema.sql`, `supabase/migrations/*.sql` (4 file), `src/lib/supabase.ts`, `src/lib/auth-server.ts`, `src/components/SettingsTab.tsx` (SQL Setup), `/api/cron/keepalive`, `useSupabaseKeepalive.ts`, dan `.github/workflows/supabase-keepalive.yml`.

---

## 1. Inventaris Skema, RLS & Keterhubungan Kode

| Objek DB | File Sumber | RLS Aktif? | Kebijakan / Grant Saat Ini | Dipakai Kode? | Status |
|---|---|---|---|---|---|
| `public.app_users` | `schema.sql:148-170`, `20261103_app_users.sql` | Ya | `GRANT ALL` ke `anon, authenticated, service_role` + **`USING (true) WITH CHECK (true)`** | Ya (`auth-server.ts`, `api/auth/*`) | **CRITICAL** — `anon` dapat membaca seluruh `password_hash` & `settings_encrypted` atau menimpa akun via PostgREST |
| `public.app_settings` | `schema.sql:94-104`, `20261103_app_users.sql` | Ya | `GRANT ALL` ke `anon` + **`USING (true) WITH CHECK (true)`** | Ya (`auth-server.ts`) | **CRITICAL** — Eksposur kredensial/setting terenkripsi penuh ke `anon` |
| `public.ced_results` | `schema.sql:8-73`, `SettingsTab.tsx:27-64` | Ya | **`FOR ALL USING (true) WITH CHECK (true)`**; tanpa kolom `owner_id` (owner disisipkan di komentar HTML `notes`) | Ya (`api/analyze`, `api/results`, `api/settings`) | **CRITICAL** — Nol isolasi tenant di DB; `GET /api/results` memuat seluruh tabel ke memori lalu filter di JS |
| `public.ced_heartbeat` | `schema.sql:76-85`, `20261004_supabase_keepalive_loop.sql` | Ya | **`FOR ALL USING (true) WITH CHECK (true)`** | Ya (`api/cron/keepalive`, `api/settings`) | **MEDIUM** — Akses tulis langsung `anon` tidak diperlukan karena RPC `keepalive_ping()` bertipe `SECURITY DEFINER` |
| `public.custom_indicator_presets`, `custom_ai_skills` | Hanya di `SettingsTab.tsx:139-157` | Ya | `USING (true) WITH CHECK (true)` | **Tidak** | **LOW** — Drift skema antara `SettingsTab.tsx` vs `schema.sql` |
| `public.datasets`, `analyses`, `analysis_events`, `results` + bucket `datasets` | `20261004_regression_foundation.sql`, `20261004_regression_results.sql` | Ya | `auth.uid() = owner_id` (ketat, append-only pada `analysis_events`, limit 10 MB) | **Tidak (0 referensi di `src/`)** | **MEDIUM (Unwired)** — Desain RLS baik, tetapi terputus dari sistem auth HMAC custom (`auth.uid()` bernilai `NULL` pada sesi saat ini); `owner_id` tanpa FK ke `auth.users(id)` |

---

## 2. Cacat Konsistensi Skema, Fungsi, Trigger & Indeks

1. **`SECURITY DEFINER` Tanpa `SET search_path`:** `supabase/migrations/20261004_supabase_keepalive_loop.sql:33-48` dan `SettingsTab.tsx:79-94` tidak menyertakan `SET search_path = public` pada `public.keepalive_ping()` (hanya ada di `schema.sql:115`).
2. **Indeks Duplikat:** `idx_app_users_username` (`schema.sql:164`, `20261103_app_users.sql:23`) menduplikasi indeks unik implisit dari constraint `username VARCHAR(32) NOT NULL UNIQUE`.
3. **Ketiadaan Trigger `updated_at`:** `ced_results` dan `app_users` memiliki kolom `updated_at` tanpa trigger `BEFORE UPDATE`.
4. **Ketiadaan Paginasi & Indeks Kepemilikan pada `ced_results`:** `GET /api/results` mengambil `SELECT *` seluruh baris tanpa `LIMIT` atau kolom terindeks `owner_username`.
5. **Kolom `total_score` Generated vs Preset Kustom:** `ced_results.total_score` adalah `GENERATED ALWAYS AS (cc1+...+acc2) STORED`, selalu `0` untuk preset non-default, dan `CHECK (BETWEEN 0 AND 5)` menggagalkan INSERT kuantitatif pada `default_ced_18`.

---

## 3. Audit Keepalive & Batas Supabase Free Tier

Terdapat **4 mekanisme keepalive tumpang tindih**:
1. `vercel.json:4-13`: 2 jadwal cron identik (`0 0 * * *` dan `0 12 * * *`) ke `/api/cron/keepalive`.
2. `.github/workflows/supabase-keepalive.yml`: berjalan setiap 6 jam (`17 */6 * * *`), memanggil RPC + endpoint app.
3. `pg_cron` di dalam Postgres setiap 6 jam (`schema.sql:138-142`).
4. **Agresif (`src/hooks/useSupabaseKeepalive.ts:10-40`, dipasang di `page.tsx:16`):** Mengirim `GET /api/cron/keepalive` **3 detik setelah setiap buka halaman (bahkan sebelum login di `AuthGate`)** lalu mengulang tiap **15 menit** per tab browser terbuka — membakar kuota invocation Vercel Hobby tanpa manfaat.
5. **Drift Dokumentasi (`docs/supabase-keepalive-workflow.yml:16-18`):** Nama secret berbeda dari workflow aktif dan menyarankan `SUPABASE_SERVICE_ROLE_KEY` untuk ping heartbeat.

**Rekomendasi Supabase Free:** Supabase Free mem-pause proyek setelah 7 hari tanpa aktivitas. **Satu** cron terjadwal harian (`0 0 * * *` di Vercel dengan `CRON_SECRET`, atau 1 workflow harian) sudah memadai dan etis; hentikan polling 15-menit dari browser.

---

## 4. Penanganan Database Paused / Terputus

- Tidak ada timeout (`AbortController`) pada panggilan Supabase di `auth-server.ts`, `/api/results`, `/api/settings`, dan `/api/cron/keepalive`.
- Ketika DB terputus/paused, `findUserByUsername` (`auth-server.ts:226-260`) menelan error Supabase lalu jatuh ke `.data/users.json` lokal yang kosong di Vercel, mengakibatkan `POST /api/auth/login` mengembalikan **`401 Username atau password salah`** (menyesatkan) alih-alih **`503 Layanan database sementara tidak tersedia`**.
- `createUser` (`auth-server.ts:434`) membocorkan pesan error mentah DB dan secara berbahaya menyarankan `"Silakan pastikan RLS dinonaktifkan"`.

---

## 5. Catatan Proteksi Produksi (Strict Preservation Rule §21)

Perubahan migrasi SQL pada database produksi **tidak** dieksekusi langsung tanpa persetujuan pemilik. Remediasi kode akan menyediakan skrip migrasi hardening SQL non-destruktif (`supabase/migrations/20261201_security_rls_hardening.sql`), memperbaiki SQL di `schema.sql` & `SettingsTab.tsx`, menghentikan polling 15-menit browser, mengamankan `/api/cron/keepalive` dengan `CRON_SECRET`, dan memblokir override `x-supabase-url` + kebocoran `SUPABASE_SERVICE_ROLE_KEY` di `src/lib/supabase.ts`.
