# AUDIT 13 — Automated Testing Strategy & Quality Gate Audit (Phase 13)

**Application**: ANALYZER(?) (`analyzerpdf`)  
**Test Runner**: Vitest `5.0.3` + TypeScript `5.7.3` + Next.js `14.2.35` build compiler  
**Date**: 2026-12-01  

---

## 1. Test Suite Inventory (51 Test Files, 329 Test Cases)

| Layer / Directory | Files | Tests | Scope Covered |
|---|---:|---:|---|
| `tests/benchmark/` | 3 | 27 | NIST StRD Norris (`s1-benchmark`), $n=10{,}000$ scalability (`performance`), and new Phase 11 17-dataset independent statistical benchmark (`independent-statistical-benchmark`) |
| `tests/integration/` | 4 | 12 | Panel fit & DOCX API routes (`panel-api`), Word export route (`export-docx`), keepalive loop (`keepalive-loop`), RLS 2-user isolation (`rls-two-users`) |
| `tests/regression/` | 3 | 17 | CED zero-regression Invariant I7 (`ced-behavior`), Option 1/2 SHA-256 baseline & Option 2 vs 3 comparator (`panel-option2-baseline-guard`), full 12-step panel E2E (`panel-regression-complete`) |
| `tests/unit/` | 41 | 273 | Auth/scrypt (`auth-server`), AI providers (`ai-provider`, `claude-provider`), Google Sheets SSRF (`google-sheets`), file magic-bytes & formula injection (`file-signature`, `results-export`, `account-isolation-and-exports`), OLS/MRA/Contingency/Remedial/Interpretation (`ols-engine`, `assumptions`, `remedial`, `regression-tahap2/3/6`, `advanced-statistical-suite`, `engine-fit-route`, `validation`, `correlation-and-normality`, `diagnostic-plots`, `interpretation`, `robust-comparison`), Stata Panel Options 1–4 (`panel-engine`, `panel-model-selection`, `panel-assumptions-robust`, `panel-interpretation`, `panel-p1..p6`, `panel-accuracy-engine`, `panel-adv-accuracy-engine`, `multi-source-accuracy`), UI/responsive conformance (`navigation-drawer`, `panel-ui`, `viewport-layout`) |
| **TOTAL** | **51** | **329** | **100% passing (51/51 files, 329/329 tests in 9.77s)** |

---

## 2. Baseline Test Debt Found & Resolved

At initial audit discovery (`HEAD 5983fbb`, BEFORE remediation):
- Existing suite (`50` files / `312` tests): **41/50 files passed**, **296/312 tests passed**, **16 failures**:
  1. **1 genuine production mathematical failure** (`tests/integration/panel-api.test.ts:37`): `POST /api/panel/fit` returned uncentered `meanVif = 2.32` instead of Stata centered `1.31` on Grunfeld. **Root cause fixed in `src/lib/panel-engine.ts`**.
  2. **15 stale UI/string-snapshot failures** across `navigation-drawer.test.ts` (4), `panel-ui.test.ts` (1), `panel-interpretation.test.ts` (3), `panel-p2` (1), `panel-p3` (1), `panel-p4` (2), `panel-p5` (2), `panel-p6` (1) caused by earlier bilingual i18n updates and Step 9–12 UI evolution.
     - During remediation, 4 of those (`panel-interpretation.test.ts` & `panel-p4/p5/p6`) also revealed **real production bugs** in `src/lib/panel-interpretation.ts` (hardcoded fake fallback numbers when normality fields were absent; `vce(robust)` emitted on `reg` instead of `vce(cluster id_num)`). Fixed in production code first; only purely obsolete UI label snapshots were aligned without weakening any numeric or behavioral assertion.
- **New Benchmark Suite Added**: `tests/benchmark/independent-statistical-benchmark.test.ts` (+17 independent tests) exposed **8 production statistical bugs** (`B03`, `B06`, `B09`, `B10`, `B12`, `B13`, `B15`, `B16`) before remediation, all 8 now passing.
- **Baseline Protection Guard Updated**: `tests/regression/panel-option2-baseline-guard.test.ts` SHA-256 hashes were explicitly re-baselined only for the 5 files modified by verified statistical/runtime fixes (`PanelTab.tsx`, `panel-engine.ts`, `PanelAccuracyTab.tsx`, `panel-accuracy-latent.ts`, `panel-accuracy-ranking.ts`), while preserving byte-for-byte hashes on untouched files (`PanelAccuracyStepStataPanel.tsx`, `PanelAccuracyCharts.tsx`, `panel-accuracy-orchestrator.ts`, `panel-accuracy-types.ts`).

---

## 3. Testing Gaps Remaining (Honest Disclosure)

1. **No Headless Browser E2E Suite (Playwright/Cypress)**: Current UI tests verify component source structure and engine logic, not live DOM rendering, click flows, or visual contrast in Chromium across `360px`/`768px`/`1440px` viewports.
2. **No Live Network AI / Supabase Integration Tests**: Gemini, OpenAI, Claude, and live Supabase RLS execution cannot be exercised in the offline audit sandbox (`BLOCKED`). Dedicated staging smoke tests are required post-deploy (see `AUDIT_17_DEPLOYMENT_READINESS.md`).
3. **No Dedicated Unit Tests for New Phase 16 Security Controls**: While existing auth/SSRF/export tests (46/46) pass, adding explicit Vitest unit tests for malformed `.sav` negative counts, multi-entry ZIP bombs, `assertExternalUrlDnsSafe`, and `/api/analyze` unauthenticated owner-spoofing rejection is recommended as a follow-up CI guard.
4. **No Configured ESLint Config (`.eslintrc.*`)**: `npm run lint` prompts interactively (`next lint` uninitialized), so `eslint.ignoreDuringBuilds: true` remains in `next.config.js`. Meanwhile, `typescript.ignoreBuildErrors` has been tightened to **`false`**, so every `next build` now enforces strict TypeScript compilation.
