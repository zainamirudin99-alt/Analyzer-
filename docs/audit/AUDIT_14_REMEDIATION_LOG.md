# AUDIT 14 — Comprehensive Remediation Log (Phase 14 & Phase 16 Follow-Up)

**Application**: ANALYZER(?) (`analyzerpdf`)  
**Base Commit**: `5983fbb`  
**Date**: 2026-12-01  

Every modification below targeted a confirmed root cause verified against source code and/or automated test evidence. Zero existing features were removed; zero destructive database migrations were created.

---

## Batch A — Security, Authentication, Supabase RLS & SSRF Hardening

| File | Root Cause Fixed |
|---|---|
| `src/lib/url-guard.ts` *(new)* | Shared HTTPS-only SSRF guard blocking private/loopback/link-local/CGNAT IPv4, integer/hex/octal IPs, IPv6 (`::1`, `fc/fd`, `fe80`, `fec0`, `ff`, NAT64 `64:ff9b::`, IPv4-translated `::ffff:0:`, IPv4-mapped `::ffff:`), DNS-rebinding (`assertExternalUrlDnsSafe` via `dns/promises`), Google export host allowlist, and streaming byte cap (`readResponseBufferWithLimit`). |
| `supabase/migrations/20261201_security_rls_hardening.sql` *(new)* | Non-destructive migration revoking `anon`/`authenticated` privileges on `app_users`, `app_settings`, `ced_results`, `ced_heartbeat`, dropping legacy public policies (including granular `Public Select/Insert/Update/Delete CED Results`), scoping RLS strictly `TO service_role`, and pinning `SET search_path = public` on `SECURITY DEFINER` `keepalive_ping()`. |
| `schema.sql`, `.env.example`, `src/components/SettingsTab.tsx` | Synchronized schema, embedded SQL setup script (including `custom_indicator_presets` & `custom_ai_skills`), and `.env.example` (`AUTH_SECRET`, `KEY_ENCRYPTION_SECRET`, `CRON_SECRET`, `DEFAULT_GEMINI_MODEL`). |
| `src/lib/supabase.ts` | Validated `x-supabase-url` against `*.supabase.co`/`*.supabase.in` HTTPS; blocked pairing server `SUPABASE_SERVICE_ROLE_KEY` with custom URLs; exported `isSupabaseServerConfigured` so service-role-only server deployments don't false-negative. |
| `src/lib/auth-token.ts` | Removed public `NEXT_PUBLIC_SUPABASE_ANON_KEY`/`API_ANON` from HMAC secret derivation; fail-closed in production when no server secret exists; enforced strict 2-part token parsing. |
| `src/lib/auth-server.ts` | Scoped all auth DB calls to server `getSupabaseServerClient()` (no `req` header injection); hardened `clearSessionCookie` attributes; stopped creating blank-hash rows; preserved legacy read-only decryption fallback. |
| `src/app/api/auth/{login,register,me,settings}/route.ts` | Single session signing; parameterized `.eq()` lookups instead of `.or()` string interpolation; rejected revoked/deleted users with `401` + cleared cookie on both `/api/auth/me` and `/api/auth/settings` (`GET`/`PUT`), stopping zombie `app_settings` creation. |
| `src/app/api/results/route.ts` | Required verified session; ignored spoofable `?owner=` query param; enforced row ownership verification on `DELETE ?code=&year=`. |
| `src/app/api/analyze/route.ts` | Derived `ownerUsername` exclusively from verified `session.username` (eliminated cross-tenant owner spoofing via `formData`); gated server AI env keys & shared `ced_results` DB writes on authentication; added 40 MB + `%PDF-` magic-byte checks; clamped standard scores to `0..5`; removed silent heuristic fallback masquerading as AI success; returned HTTP 422 on scanned empty PDFs for OpenAI/Claude. |
| `src/lib/google-sheets.ts`, `src/app/api/indicators/import-link/route.ts`, `src/app/api/msma/import-link/route.ts`, `src/features/multi-source-accuracy/utils/gsheet-url.ts` | Unified manual redirect allowlist (`MAX_REDIRECT_HOPS=5`) rejecting non-443 ports & userinfo, streaming byte limits (`readResponseBufferWithLimit` inside active timeout), strict `validateFileSignature` blocking `.xlsm` macros. |
| `src/app/api/skills/parse/route.ts` | Added 2 MB upload cap before `arrayBuffer()`, 200-entry cap, and cumulative archive `totalInflatedBytes <= 2 MB` budget (prevents multi-entry ZIP bomb OOM). |
| `src/lib/spss-stata-parser.ts` | Added strict bounds checks, non-negative `labelLen`/`count`/`size` validation, monotonic `offset` advance assertion, and record iteration cap (`100_000`) to eliminate deterministic infinite-loop DoS on malformed `.sav` files. |
| `src/lib/file-signature.ts` | Full-buffer `Buffer.includes` scan for `vbaProject.bin`/`xl/`; rejected HTML/SVG/script spoofed as CSV; enforced `AGENTS.md §5` formula neutralization on strings starting with `=`, `+`, `-`, `@`, `\t`, `\r`. |
| `src/app/api/extract/route.ts`, `src/app/api/translate/route.ts`, `src/app/api/regression/{upload,import-link}/route.ts`, `src/app/api/engine/{inspect,validate}/route.ts` | Enforced payload caps, `%PDF-` & `extraction.success` error propagation (HTTP 422), `finally { clearTimeout }`, spreadsheet format/sheet-existence guards before `XLSX.read`, and omitted unused `fileBase64` from regression upload responses. |
| `src/app/api/cron/keepalive/route.ts`, `src/hooks/useSupabaseKeepalive.ts`, `.github/workflows/supabase-keepalive.yml` | Hardened cron auth with timing-safe `CRON_SECRET` Bearer + fail-closed production default (while permitting authenticated user sessions for 6h passive browser heartbeat) and aligned GitHub Actions to use `SUPABASE_SERVICE_ROLE_KEY` + `CRON_SECRET`. |

---

## Batch B — AI Multi-Provider, CED Engine & Safe Export I/O

| File | Root Cause Fixed |
|---|---|
| `src/lib/number-parser.ts` *(new)* | Shared `parseLocalizedNumber` supporting US (`1,500`, `1,234,567.89`), EU/ID (`1.500,25`, `12,5`), scientific notation, currency signs (`-$1,500`, `-Rp 1.500`), accounting negatives (`($1,500)`), and strict `NaN` on missing tokens. |
| `src/lib/gemini.ts` | Header-only `x-goog-api-key` (zero `?key=` in URLs); fail-fast on 401/403; fixed 404 v1 fallback; string-aware JSON brace extractor; `maxOutputTokens: 4096` + `finishReason` truncation warning; removed alias spoofing & heuristic fallback callers. |
| `src/lib/openai.ts`, `src/lib/claude.ts` | Added `redirect: 'manual'` (rejecting 3xx) + `assertExternalUrlDnsSafe` DNS-rebinding guard on custom base URLs; never send server API keys to custom base URLs; `AbortController` timeouts; OpenAI `o1`/`o3`/`gpt-5` `max_completion_tokens` + `developer` role; fixed Claude `isExtendedThinkingModel` regex (`3-7-sonnet` vs legacy `3-opus`/`3-5-sonnet`) and disabled thinking on connection ping. |
| `src/app/api/settings/route.ts` | Stopped attaching server env keys to custom `baseUrl`; capped Gemini `testQueue` to 3; removed alias spoofing. |
| `src/app/api/msma/ai-interpret/route.ts`, `src/features/multi-source-accuracy/components/MsmaFinalReportStep.tsx` | Authenticated server key guard + 200 KB cap; `x-goog-api-key` header; `try/catch` inside model loop enabling real failover to `gemini-2.5-flash`; case-insensitive JSON extraction returning HTTP 502 on empty prose; fixed frontend `custom_gemini_key` read. |
| `src/lib/pdf-parser.ts`, `src/components/ResultsTab.tsx`, `src/lib/results-export-builder.ts`, `src/lib/regression-export-xlsx.ts` | Emitted `--- HALAMAN N ---` page markers and logged raw fallback catch (eliminated `aislop` empty-catch error); awaited `DELETE` before event dispatch; added `escapeHtml()` & `sanitizeClipboardCell()` (stripping embedded `\t\r\n`, sanitizing Excel/CSV headers & crosstab `rowVar`); browser-safe `Packer.toBlob(doc)`. |

---

## Batch C — SPSS Statistical Regression Engine

| File | Root Cause Fixed |
|---|---|
| `src/lib/regression-engine.ts` | Exact weighted QR WLS via `__wlsWeight` + GLS AR(1) intercept scaling via `__glsInterceptScale`; unweighted `meanYOrig` for `descriptiveStatistics`; weighted `Ywork` Ramsey RESET; explicit `[1, X_raw]` intercept design matrix for Breusch-Pagan Koenker; `mse === 0` / `sst === 0` / Prais-Winsten guards in ANOVA & S3 checks; externally studentized deleted residual denominator clamp; Jarque-Bera MLE divisor $n$; deduplicated outliers; exact P-P plot coordinates; exposed full-precision `rawResiduals`. |
| `src/lib/regression-remedial.ts` | Strictly gated time-series remedials on `isTimeSeries`; Box-Cox positive shift guard; `normalInv(1 - alpha/2)` in Wilson/MDES; singular `invertMatrix` throw; `applyWLSRegression` row-count guard & `__wlsWeight` tagging; `applyCochraneOrcuttAR1` `__glsInterceptScale` tagging. |
| `src/lib/regression-spss-compatibility.ts` | Full pairwise cross-terms + collinear column pruning + removed fake `0.05` in White test; removed fake `0.5/0.6` in Glejser; sorted two-subsample OLS in Goldfeld-Quandt; exact recursive residuals in Harvey-Collier. |
| `src/lib/regression-data-processor.ts`, `src/lib/regression-validator.ts`, `src/lib/regression-interpretation.ts`, `src/lib/regression-recommendation-engine.ts` | Wired `parseLocalizedNumber` (stopping `null`/`""` -> `0` coercion); exact `tPValue` in correlations; finite `alpha` & constant-$Y$ validation; fixed `.includes("tidak")` bug in executive summary; fixed Breusch-Godfrey mislabeled as DW. |
| `src/app/api/engine/fit/route.ts`, `src/components/RegressionTab.tsx`, `src/components/RegressionResultsView.tsx` | Server-side `validateRegressionConfig`; wired `entryMethod` (`forward`/`backward`/`stepwise`) to `runStepwiseVariableSelection`; replaced fake self-comparison `validateAgainstSPSS(r, r)` with honest QR-vs-SVD verification (`activeResult.scores.checks`); fed full-precision `rawResiduals` into White/Glejser/ARCH-LM; numeric time sorting; gated Auto-Optimize AR(1) on `isTimeSeries`; fixed HC3/HAC CI alpha (`1 - ciLevelUsed`); reset stale results on dataset switch; fixed 54+ Light Mode contrast violations. |
| `requirements.txt` | Removed unused `openpyxl` dependency to reduce Vercel Python serverless footprint. |

---

## Batch D — Stata Panel Data Engines (Options 1–4 & Comparator)

| File | Root Cause Fixed |
|---|---|
| `src/lib/panel-types.ts`, `src/lib/panel-engine.ts`, `src/lib/panel-interpretation.ts`, `src/app/api/panel/fit/route.ts` | Exact `tCriticalValue`/`normalInv` CIs; real FEM `corrUiXb`; independent REM `within`/`between`/`overall` $R^2$; entity-specific $\theta_i$ in REM, Hausman, and Cluster-Robust SE; Cholesky PD check in Hausman; entity-clustered Mundlak CRE; Baltagi-Li unbalanced BP-LM with one-sided $\bar\chi^2(01)$; centered VIF (`estat vif`) primary; Greene `Ti*(Ti-1)` `xttest3`; Royston AS R94 `computeShapiroWilk` (fixing `lnN` vs `n` for $4 \le n \le 11$); authentic `computeLillieforsKS`; eliminated hardcoded fake normality fallback numbers (`n/a`); aligned executable Stata commands (`quietly reg` + `estat vif`, `quietly summarize` + `ksmirnov`, `quietly xtreg, fe` + `xttest3`, `vce(cluster id_num)`); server-side I3/I5/I6 validation. |
| `src/lib/panel-accuracy-{validation,latent,fixed-effects,ranking}.ts`, `src/components/PanelAccuracyTab.tsx`, `src/lib/panel-accuracy-export-csv.ts` *(new)* | Wired `parseLocalizedNumber`; ISO 5725 `effAlphaNorm = alpha + (lambda - 1) * E[theta]`; real baseline Driscoll-Kraay SE; null guard in ranking; stopped infinite Step 3 error retry loop; decoupled lightweight CSV export from SheetJS (`xlsx`) client bundle. |
| `src/lib/panel-adv-{preprocessing,estimation,validation,auto-engine,export}.ts`, `src/app/api/panel-adv-accuracy/fit/route.ts` | Computed real posterior marginal WAIC using per-draw `muThetaDraws[s]`/`varThetaDraws[s]`; included `(lambda - 1) * E[theta]` in `totRmse`; honestly labeled M2–M4 as first-order screening approximations; fixed **CRITICAL** double-subtraction of `meanDiff` & unbalanced cluster recentering in studentized Wild Cluster Bootstrap; replaced Wallace t-approx with exact `tPValue`; fixed omnibus $F$ (`/(J-1)`) and `TWO_WAY_ENTITY_TIME` precedence; accepted both `highPrecisionMode` and `highPrecision`; arbitrary-length PDF `pushMono` wrapping. |
| `src/lib/panel-methodology-comparison.ts`, `src/components/PanelMethodologyComparisonPanel.tsx` | Corrected Option 2 methodology labels ("Marginalized Woodbury MCMC", `median(alpha_j) = 0`); made `OPTION_2_MORE_DEFENSIBLE` reachable; fixed duplicate label rendering. |
| `src/features/multi-source-accuracy/` (`numerical.ts`, `measurement-classification.ts`, `conversion-advisor.ts`, `n-cornered-hat-ec.ts`, `stata-code-generator.ts`, `transformation.ts`, `export-service.ts`, `MultiSourceAccuracyTab.tsx`, `MsmaCharts.tsx`) | Wired `parseLocalizedNumber` & exact Cauchy/beta `studentTPValueTwoSided`; fixed `mg/m3` vs `Mg` Contoh B unit classification; fixed EC `ecAlphasRef1`, mutually exclusive bootstrap Heywood/valid counters, `errCovMat` PSD audit, and `geoBeta` conversion-variance scaling; fixed Stata `encode ${entVar}`, `summarize diff_12` `r(mean)`, `panel_entity_id`/`timeVar`, and Step 7 -> Step 8/9 prefix chaining (`LOG1P` included); arbitrary-length PDF `mono` wrapping & ASCII dash; switched Step 3 metadata inputs to `onBlur`/Enter commit (stopped keystroke freeze); dark-mode adaptive SVG charts with clean white-background PNG/SVG export & `img.onerror` cleanup. |

---

## Batch E — Next.js 14 Performance, Error Boundaries, Contrast & Responsive UI

| File | Root Cause Fixed |
|---|---|
| `next.config.js` | Enabled `reactStrictMode: true`, `poweredByHeader: false`, `typescript.ignoreBuildErrors: false`, `optimizePackageImports: ['lucide-react']`, and HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`). |
| `src/app/{error,global-error,loading,not-found}.tsx` *(new)* | Added complete Next.js App Router fault-tolerance boundaries and accessible loading/404 screens. |
| `src/app/page.tsx`, `src/components/PanelTabHub.tsx` | Code-split heavy tabs and all 5 Panel options via `next/dynamic({ ssr: false })` while preserving visited tab state via CSS `display`. Reduced `/` First Load JS by **~85%** (from `~895 kB` to `132 kB`). |
| `src/components/Header.tsx`, `src/components/AuthGate.tsx`, `src/components/UploadTab.tsx`, `src/components/PanelTab.tsx`, `src/components/PanelAdvancedAccuracyCharts.tsx`, `src/app/globals.css` | Fixed Light Mode invisible white user pill in Header; fixed `"ANALYZE(?)"` -> `"ANALYZER(?)"` brand typo; cleaned `syncTimerRef` & `URL.revokeObjectURL` leaks; prevented double initial estimation & added `customTransformMap` dependency + null guard in `PanelTab.tsx`; fixed dark-mode SVG fills in `PanelAdvancedAccuracyCharts.tsx` and Step 8 switcher bar in `PanelTab.tsx`; added missing CSS tokens (`--primary-hover`, `--shadow-sm`, `.drawer-logo-badge`), `overflow-x: clip`, mobile `.app-header`/`.auth-topbar` wrapping, and `44px` touch targets + `16px` mobile input guard. |
