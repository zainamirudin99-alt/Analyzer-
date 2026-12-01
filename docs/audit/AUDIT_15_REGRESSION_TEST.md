# AUDIT 15 — Post-Remediation Regression & Build Verification (Phase 15)

**Application**: ANALYZER(?) (`analyzerpdf`)  
**Verification Date**: 2026-12-01  
**Build & Runtime Environment**: Node.js `v24.19.0`, Next.js `14.2.35`, TypeScript `5.7.3`, Vitest `5.0.3`  

---

## 1. Automated Verification Gate Results (Exact Verbatim Outputs)

| Quality Gate | Command | BEFORE Audit (`HEAD 5983fbb`) | AFTER Remediation (Post-Phase 16) | Status |
|---|---|---|---|---|
| **TypeScript Typecheck** | `npx.cmd tsc --noEmit` | Bypassed in build (`ignoreBuildErrors: true`) | **Exit 0** — **0 errors** (`ignoreBuildErrors: false` enforced) | **PASS** |
| **Full Vitest Suite** | `npx.cmd vitest run` | 41/50 files, 296/312 tests (16 failed: 1 math bug + 15 stale UI strings) | **51/51 files, 329/329 tests PASSED** in **9.77s** (0 failures, 0 skipped) | **PASS** |
| **Independent Statistical Benchmark** | `tests/benchmark/independent-statistical-benchmark.test.ts` | **9/17 PASSED**, **8/17 FAILED** | **17/17 PASSED (100%)** in **2.72s** | **PASS** |
| **NIST StRD Certified Benchmark** | `tests/benchmark/s1-benchmark.test.ts` | LRE $\ge 13.3$ | **9/9 PASSED** ($\beta_0$ LRE 13.33, $\beta_1$ LRE 14.35, $R^2$ LRE 15.95, SEE LRE 14.04) | **PASS** |
| **Large-$N$ Scalability** | `tests/benchmark/performance.test.ts` | $< 3{,}000\text{ ms}$ | **1/1 PASSED** ($n=10{,}000, k=10$ fit in **1,192 ms**) | **PASS** |
| **Production Next.js Build** | `npm.cmd run build` | `/` First Load JS **~895 kB** (3,154.9 KB raw / 876.5 KB gzipped) | **Exit 0** — `/` Size **44.8 kB**, First Load JS **132 kB** (**−85.2%**), 7/7 static pages, 34 API routes | **PASS** |
| **Static Quality Scan (`aislop`)** | `npx.cmd -y aislop scan src` | **2 errors** (`pdf-parser.ts:69` empty catch + `layout.tsx:32` inline theme script), 755 warnings, score 47/100 | **1 error** (`pdf-parser.ts` fixed; only static anti-FOUC theme script in `layout.tsx:32` remains), 0 formatting issues | **IMPROVED** |

---

## 2. Feature & Invariant Zero-Regression Checklist

| Module / Invariant | Verification Evidence | Status |
|---|---|---|
| **Analyze SR / CED Analyzer (Invariant I7)** | `tests/regression/ced-behavior.test.ts` (3/3), `tests/unit/indicator-custom-rubric.test.ts` (19/19), `tests/unit/results-export.test.ts` (7/7), `tests/unit/account-isolation-and-exports.test.ts` (5/5) — 18 indicators, max 90, 5 disclosure tiers, dynamic presets, DOCX/XLSX/CSV/Google Docs/Sheets exports preserved | **PASS** |
| **Settings, Database & Keepalive** | `tests/unit/auth-server.test.ts` (5/5), `tests/integration/rls-two-users.test.ts` (4/4), `tests/integration/keepalive-loop.test.ts` (3/3), `tests/unit/ai-provider.test.ts` (4/4), `tests/unit/claude-provider.test.ts` (5/5) | **PASS** |
| **Statistical Regression SPSS** | `tests/unit/ols-engine.test.ts` (3/3), `tests/unit/assumptions.test.ts` (5/5), `tests/unit/remedial.test.ts` (12/12), `tests/unit/regression-tahap2-numerical.test.ts` (12/12), `tests/unit/regression-tahap3-recommendation-comparison.test.ts` (13/13), `tests/unit/regression-tahap6-upgrade.test.ts` (7/7), `tests/unit/advanced-statistical-suite.test.ts` (7/7), `tests/unit/engine-fit-route.test.ts` (5/5), `tests/benchmark/independent-statistical-benchmark.test.ts` `B01`–`B05`, `B13`, `B14` | **PASS** |
| **Stata Panel Option 1 (CEM/FEM/REM)** | `tests/integration/panel-api.test.ts` (3/3 — Grunfeld centered VIF 1.31 FIXED!), `tests/regression/panel-regression-complete.test.ts` (11/11), `tests/unit/panel-engine.test.ts` (4/4), `tests/unit/panel-model-selection.test.ts` (5/5), `tests/unit/panel-assumptions-robust.test.ts` (5/5), `tests/unit/panel-interpretation.test.ts` (7/7), `tests/unit/panel-p1..p6` (47/47), `B06`–`B09` | **PASS** |
| **Stata Panel Option 2 (Latent ISO 5725)** | `tests/unit/panel-accuracy-engine.test.ts` (12/12), `tests/regression/panel-option2-baseline-guard.test.ts` (3/3 — re-baselined SHA-256 + zero input mutation + determinism), `B11` | **PASS** |
| **Stata Panel Option 3 (Advanced Woodbury MCMC)** | `tests/unit/panel-adv-accuracy-engine.test.ts` (7/7 — scale-invariant $R_j$, real posterior WAIC, fixed Wild Cluster Bootstrap, Holm FWER, 7-family Monte Carlo), `B11` | **PASS** |
| **Option 2 vs Option 3 Comparator** | `tests/regression/panel-option2-baseline-guard.test.ts` (19-dimension comparison, 10 diagnostic comparisons, J=2 `BOTH_IDENTIFICATION_LIMITED`) | **PASS** |
| **Stata Panel Option 4 (MSMA)** | `tests/unit/multi-source-accuracy.test.ts` (10/10 — Contoh A/B, `mg/m3` vs `Mg`, Deming/Bland-Altman, TCA/ETC, NCH/EC, cluster bootstrap, Stata/Mata codegen, PDF/DOCX/XLSX), `B10`, `B11`, `B12`, `B15`, `B16` | **PASS** |
| **Localization (ID/EN) & Theme (Light/Dark)** | `tests/unit/navigation-drawer.test.ts` (7/7), `tests/unit/panel-ui.test.ts` (4/4), `tests/unit/viewport-layout.test.ts` (5/5); static contrast fixes verified in `Header.tsx`, `RegressionResultsView.tsx`, `PanelTab.tsx`, `MsmaCharts.tsx`, `PanelAdvancedAccuracyCharts.tsx` | **PASS (Static)** *(Live browser visual QA: BLOCKED in headless-free sandbox)* |
