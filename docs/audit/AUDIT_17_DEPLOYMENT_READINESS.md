# AUDIT 17 — Deployment Readiness & Production Rollout Checklist (Phase 17)

**Application**: ANALYZER(?) (`analyzerpdf`)  
**Target Platform**: Vercel Free (Hobby) + Supabase Free (PostgreSQL 15+) + GitHub Actions Keepalive  
**Date**: 2026-12-01  

---

## 1. Platform Compatibility Audit (Vercel Free & Supabase Free)

| Constraint | Platform Limit | Current Repo Status | Verdict |
|---|---|---|---|
| **Next.js Client Bundle** | Target `< 200 kB` First Load JS | `/` = **132 kB** (`44.8 kB` route + `87.7 kB` shared); heavy tabs & `xlsx`/`docx` code-split via `next/dynamic` | **READY** |
| **Vercel Serverless Function Payload** | **4.5 MB** hard request body limit on Vercel Serverless Functions | Multipart routes (`/api/extract`, `/api/analyze`, `/api/regression/upload`) enforce 10–40 MB software caps, but Vercel itself rejects bodies $> 4.5\text{ MB}$ with HTTP `413` unless direct Supabase Storage upload (ADR-02) or client-side extraction is used | **WARNING** |
| **Vercel Serverless Execution Timeout** | Hobby default 10s (configurable up to 60s via `maxDuration`) | `export const maxDuration` explicitly configured (`15`–`60s`) across heavy AI, PDF, import, and statistical routes | **READY** |
| **Vercel Python Runtime (`api/py/validate.py`)** | 250 MB zip / 500 MB uncompressed | Unused `openpyxl` removed from `requirements.txt` (`numpy`, `scipy`, `statsmodels`, `pandas`). Local Python runtime was **not available** in Windows sandbox (`BLOCKED`), so live Vercel Python cold-start & bundle size must be verified on Preview deploy | **BLOCKED (Verify on Preview)** |
| **Supabase Free Tier Hibernation** | Pauses after 7 days of inactivity | 3-tier keepalive: Vercel Cron (`/api/cron/keepalive`), GitHub Actions (`.github/workflows/supabase-keepalive.yml` every 6h using `SUPABASE_SERVICE_ROLE_KEY` + `CRON_SECRET`), and passive 6h authenticated browser heartbeat (`useSupabaseKeepalive.ts`) | **READY (After Secrets Set)** |
| **Supabase RLS & Privilege Isolation** | Public `anon` key exposed in browser | Non-destructive migration `supabase/migrations/20261201_security_rls_hardening.sql` revokes `anon`/`authenticated` from `app_users`, `app_settings`, `ced_results`, `ced_heartbeat`, sets `TO service_role` policies, and pins `search_path = public` on `keepalive_ping()` | **ACTION REQUIRED (Apply in Order)** |

---

## 2. Mandatory Pre-Deployment Cutover Sequence (DO NOT SKIP ORDER!)

> **CRITICAL ORDERING WARNING**: Executing `20261201_security_rls_hardening.sql` BEFORE configuring `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_SECRET`, `KEY_ENCRYPTION_SECRET`, and `CRON_SECRET` in Vercel and GitHub Secrets will immediately break login, `/api/results`, and keepalive!

1. **Step 1 — Configure Vercel Production Environment Variables**:
   - `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase anon key
   - `SUPABASE_SERVICE_ROLE_KEY` — Supabase service_role key *(required before RLS lockdown!)*
   - `AUTH_SECRET` — freshly generated 32+ byte random hex string (`openssl rand -hex 32`)
   - `KEY_ENCRYPTION_SECRET` — separate 32+ byte random hex string (`openssl rand -hex 32`)
   - `CRON_SECRET` — random secret shared with Vercel Cron & GitHub Actions
   - `GEMINI_API_KEY` *(optional server quota)*, `DEFAULT_GEMINI_MODEL` (recommend verified active ID, e.g. `gemini-2.5-flash` or verified GA model)
2. **Step 2 — Update GitHub Actions Repository Secrets**:
   - Add `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` alongside existing `SUPABASE_URL` and `APP_URL` for `.github/workflows/supabase-keepalive.yml`.
3. **Step 3 — Deploy Next.js App to Vercel Preview / Production**:
   - Verify build succeeds cleanly (`next build` with `ignoreBuildErrors: false`).
   - Verify Vercel Python bundle size for `api/py/validate.py` is well below 250 MB zip / 500 MB uncompressed.
4. **Step 4 — Apply Non-Destructive SQL Security Migration in Supabase SQL Editor**:
   - Execute [`supabase/migrations/20261201_security_rls_hardening.sql`](file:///c:/Users/LENOVO/Documents/Zain%202.0/Project%20AI/CED%20Analyzer/supabase/migrations/20261201_security_rls_hardening.sql).
   - Verify with `anon` key that `GET /rest/v1/app_users`, `/app_settings`, `/ced_results`, `/ced_heartbeat` all return empty/401/403 (`permission denied`).
5. **Step 5 — Post-Deploy Live Smoke Tests (Currently `BLOCKED` Offline)**:
   - Register & login two separate accounts; verify `/api/results` strict tenant isolation and deleted-account `401` on `/api/auth/me` and `/api/auth/settings`.
   - Test `SettingsTab` AI connection buttons against live Gemini, OpenAI, and Claude APIs (confirm valid GA model IDs return 200 OK).
   - Trigger `workflow_dispatch` on `.github/workflows/supabase-keepalive.yml` and confirm HTTP 200 from both RPC and `/api/cron/keepalive`.
   - Rotate any previously exposed AI/Supabase keys and trigger re-login/settings save so legacy ciphertexts re-encrypt under `KEY_ENCRYPTION_SECRET`.

---

## 3. Supply-Chain & Repository Hygiene Actions Before Release

1. **`xlsx@0.18.5` Vulnerability**: Known unpatched Prototype Pollution (`CVE-2023-30533`) and ReDoS (`CVE-2024-22363`) in npm registry `xlsx@0.18.5` (parsed server-side in 6 routes). Plan migration to SheetJS CDN tarball (`>= 0.20.x`) or `exceljs` after release.
2. **Online `npm audit`**: Offline audit baseline recorded 4 advisories (`1 critical next` already patched by `next@14.2.35`, `3 high: postcss/vite/xlsx`). Re-run `npm audit` online in CI to verify current lockfile advisory status.
3. **Tracked Legacy Scratch Files**: Review and remove unused root artifacts (`gs.txt`, `index.html.txt`, `json.txt`) in a separate cleanup commit if no longer needed.
4. **External Rate Limiting**: Enable Vercel Firewall / WAF rate-limit rules on `/api/auth/login`, `/api/auth/register`, `/api/analyze`, and `/api/msma/ai-interpret` (application has no in-memory/Redis rate limiter because Vercel serverless instances are stateless).
