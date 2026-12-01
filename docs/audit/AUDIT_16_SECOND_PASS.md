# AUDIT 16 — Mandatory Independent Second-Pass Verification (Phase 16)

**Application**: ANALYZER(?) (`analyzerpdf`)  
**Auditors**: Two independent read-only adversarial verification passes (`Second-Pass Security Auth API AI Auditor` + `Second-Pass Statistical Engines & UIUX Auditor`) examining actual post-remediation source files on disk.  
**Date**: 2026-12-01  

---

## 1. Independent Verification Summary

After completing Batches A–E, two fresh read-only auditors independently inspected all 20 audit domains directly against the codebase without relying on Round 1 claims. Every confirmed CRITICAL and HIGH defect uncovered in Round 2 was fixed immediately and re-verified via `tsc --noEmit`, `vitest run` (51/51 files, 329/329 tests), and `next build`.

---

## 2. Confirmed Round-2 Findings & Immediate Resolution Status

### A. Security, Auth, DB, API & AI (Second-Pass Auditor A)

| Severity | Finding & Location | Second-Pass Resolution Status |
|---|---|---|
| **HIGH** | Unauthenticated cross-tenant `ownerUsername` spoofing & unauthenticated server AI key usage on `POST /api/analyze` (`src/app/api/analyze/route.ts:54-56, 239`) | **FIXED & VERIFIED** — `ownerUsername` strictly derived from `session.username`; unauthenticated calls blocked from server env AI keys (`401`) and shared `ced_results` DB writes. |
| **HIGH** | SSRF redirect bypass (`redirect: 'follow'`) & DNS rebinding (`127.0.0.1.nip.io`) on custom OpenAI/Claude `baseUrl` (`src/lib/openai.ts:69-77`, `src/lib/claude.ts:132-140`, `src/lib/url-guard.ts`) | **FIXED & VERIFIED** — Added `redirect: 'manual'` (rejects 3xx) + async DNS IP verification (`assertExternalUrlDnsSafe`) + expanded IPv6 blocklist (`fec0::`, `ff00::`, `64:ff9b::`, `::ffff:0:`). |
| **HIGH** | Keepalive CI/production breakage after RLS migration (`supabase-keepalive.yml` using `SUPABASE_ANON_KEY` + missing `CRON_SECRET` Bearer; `cron/keepalive` fail-open) | **FIXED & VERIFIED** — Updated `.github/workflows/supabase-keepalive.yml` to use `SUPABASE_SERVICE_ROLE_KEY` + `Authorization: Bearer $CRON_SECRET`; hardened `/api/cron/keepalive` fail-closed in prod while accepting verified user sessions for browser heartbeat. |
| **HIGH** | Unauthenticated Gemini proxy, uncaught fetch exception bypassing `gemini-2.5-flash` failover, and uppercase key mismatch in `POST /api/msma/ai-interpret` | **FIXED & VERIFIED** — Required auth for server `GEMINI_API_KEY` + 200 KB cap; wrapped candidate loop in `try/catch`; case-insensitive key extraction returning HTTP 502 if empty. |
| **HIGH** | `POST /api/msma/import-link` post-header timeout clear, unbounded `arrayBuffer()`, `.xlsm` macro bypass, & overbroad `*.google.com` redirect allowlist | **FIXED & VERIFIED** — Replaced with shared `safeFetchGoogleUrl` + `readResponseBufferWithLimit` (timeout held through body read) + `validateFileSignature` (`format === 'xlsx'`) + tightened `gsheet-url.ts`. |
| **HIGH** | Multi-entry ZIP bomb memory DoS on `POST /api/skills/parse` (200 entries × 2 MB = 400 MB) | **FIXED & VERIFIED** — Enforced cumulative archive budget `totalInflatedBytes <= MAX_INFLATE_BYTES (2 MB)` and early exit on `SKILL.md`. |
| **HIGH** | Deterministic infinite-loop DoS on malformed SPSS `.sav` (`count = -2` rewinding `offset`) in `src/lib/spss-stata-parser.ts:46-127` | **FIXED & VERIFIED** — Added strict bounds checks, non-negative `labelLen`/`count`/`size`, monotonic `offset > prevOffset` assertion, and record cap (`100_000`). |
| **MEDIUM** | Revoked/deleted user still authorized on `/api/auth/settings` (`GET`/`PUT`), creating zombie `app_settings` rows | **FIXED & VERIFIED** — Added `isSupabaseServerConfigured && !user` -> `401` + `clearSessionCookie` guard on both `GET` and `PUT`. |
| **MEDIUM** | `isSupabaseConfigured` false-negative when only `SUPABASE_SERVICE_ROLE_KEY` is configured | **FIXED & VERIFIED** — Exported `isSupabaseServerConfigured` in `src/lib/supabase.ts` and wired across `/api/auth/me`, `/api/auth/settings`, `/api/cron/keepalive`. |
| **MEDIUM** | Residual formula/CSV/TSV injection in Excel Sheet 1/3 headers, unquoted CSV headers, embedded `\t\r\n` in clipboard TSV, and crosstab `c.rowVar` | **FIXED & VERIFIED** — Sanitized all headers & metadata (`sanitizeString`/`sanitizeCellValue`), RFC-4180 quoted CSV headers, and flattened `\t\r\n` in `sanitizeClipboardCell`. |
| **LOW** | Embedded SQL public policies (`SettingsTab.tsx`), missing legacy `DROP POLICY` names (`20261201_security_rls_hardening.sql`), `/api/extract` masking `extraction.success === false`, `/api/engine/{inspect,validate}` missing sheet/format guard | **FIXED & VERIFIED** — All 4 patched cleanly. |
| **MEDIUM (Deferred)** | Session token echoed in JSON & stored in `localStorage` (`analyzer_auth_token`) alongside `httpOnly` cookie; `AUTH_SECRET`/`KEY_ENCRYPTION_SECRET` fallback precedence; no distributed rate limiter (Upstash/WAF) | **DOCUMENTED AS RESIDUAL RISK** — Removing `localStorage` bearer fallback requires coordinated multi-tab/custom-header refactor; rate limiting requires external state store (Redis/Vercel WAF) outside free-tier repo code. |

### B. Statistical Computing, Econometrics & UI/UX (Second-Pass Auditor B)

| Severity | Finding & Location | Second-Pass Resolution Status |
|---|---|---|
| **CRITICAL** | Double-subtraction of `meanDiff` & unbalanced cluster variance bug in Option 3 Wild Cluster Bootstrap (`src/lib/panel-adv-validation.ts:155, 195, 202`) | **FIXED & VERIFIED** — Removed duplicate `- clusters[g].length * meanDiff`; fixed unbalanced cluster-size recentering `(clusters[g].length / P) * numB`; replaced Wallace t-approx with exact `tPValue`. |
| **CRITICAL** | WLS/GLS Ramsey RESET unweighted `Y`/`zHat`, BP Koenker missing intercept under WLS/GLS, & S3 `mse === 0`/`sst === 0`/Prais-Winsten identity edge cases (`src/lib/regression-engine.ts:1629-1686, 1917-1960`) | **FIXED & VERIFIED** — Weighted RESET on `Ywork`, explicit `[1, X_raw]` intercept BP design matrix, unweighted `meanYOrig` for descriptives, and guarded S3 checks. |
| **HIGH** | Panel Shapiro-Wilk used `lnN` instead of `n` for $4 \le n \le 11$ & omitted Royston AS R94 endpoint weights (`src/lib/panel-engine.ts:3160-3188`) | **FIXED & VERIFIED** — Delegated `swilk` W and p-value directly to exact Royston AS R94 `computeShapiroWilk`. |
| **HIGH** | Unbalanced REM scalar $\bar\theta$ reused in `testHausman` & `computeClusterRobustSE` (`src/lib/panel-engine.ts:1898, 2866`) | **FIXED & VERIFIED** — Computed exact entity-specific $\theta_i = 1 - \sqrt{\sigma_e^2 / (\sigma_e^2 + T_i\sigma_u^2)}$ in both routines. |
| **HIGH** | `RegressionResultsView` fed 2-decimal rounded `resVsFit` residuals to White/Glejser/ARCH-LM, sorted `timeCol` lexicographically, ran Auto-Optimize AR(1) on cross-section, and used `alpha` instead of `1 - ciLevelUsed` in HC3/HAC | **FIXED & VERIFIED** — Exposed full-precision `rawResiduals`, numeric time sort, `isTimeSeries` gate on Auto-Optimize AR(1), exact `1 - ciLevelUsed` in HC3/HAC, and honest QR-vs-SVD table header. |
| **HIGH** | Light Mode pale-hex contrast failures (`RegressionResultsView.tsx`, 54 instances) & Dark Mode switcher bar (`PanelTab.tsx:2232-2299`, `MsmaCharts.tsx:197,715`) + `<44px` header touch targets | **FIXED & VERIFIED** — Replaced 54 pale hex colors with semantic tokens, fixed Step 8 switcher & MSMA dark-mode labels, and raised `.nav-hamburger-btn` & `.theme-toggle-btn` to `44px`. |
| **HIGH** | Dead `entryMethod` (`forward`/`backward`/`stepwise`) selector in `RegressionTab.tsx` / `/api/engine/fit` | **FIXED & VERIFIED** — Wired `entryMethod` through POST payload to `runStepwiseVariableSelection`. |
| **MEDIUM** | `number-parser.ts` failing `-$1,500`/`($1,500)`; Option 3 missing `(lambda-1)*E[theta]` in `totRmse` & per-draw `muThetaDraws`/`varThetaDraws` in WAIC; MSMA `geoBeta` conversion-variance scale mismatch; `LOG1P` missing in `stata-code-generator.ts`; stale `customTransformMap` dep in `PanelTab.tsx`; `applyWLSRegression` empty-row guard; Stata `ksmirnov`/`estat vif`/`xttest3` prerequisite lines | **FIXED & VERIFIED** — All 7 resolved cleanly in Sweep 2. |
| **MEDIUM (Deferred)** | Categorical dummy predictor pass-through into client-side `RegressionResultsView` remedials (`validDataRows`); Option 3 `AVAILABLE_CASE_FIML_WEIGHTED` currently listwise; remaining hardcoded `#fff` pills in `PanelAccuracyTab`/`PanelAdvancedAccuracyTab` Dark Mode; `xlsx` lazy-import inside Option 4 `MultiSourceAccuracyTab` | **DOCUMENTED AS RESIDUAL RISK** — Tracked with concrete follow-up steps in `AUDIT_FINAL_REPORT.md` (zero regression on existing functionality). |
