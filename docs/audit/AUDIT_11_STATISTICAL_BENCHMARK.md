# AUDIT 11 — Independent Statistical Benchmark Suite (Phase 11)

**Application**: ANALYZER(?) (`analyzerpdf`)  
**Benchmark Harness**: `tests/benchmark/independent-statistical-benchmark.test.ts` (17 mandatory datasets: `B01`–`B17`)  
**Supplementary Certified Suites**: `tests/benchmark/s1-benchmark.test.ts` (NIST StRD Norris & S3 consistency across 8 synthetic datasets), `tests/benchmark/performance.test.ts` ($n = 10{,}000, k = 10$)  
**Date**: 2026-12-01  

---

## 1. Benchmark Methodology & Verification Environment

- **Reference Oracles**:
  1. **NIST StRD Norris** certified values ($\beta_0 = -0.262323073774029$, $\beta_1 = 1.00211681802045$, $R^2 = 0.999993745883712$, $\text{SEE} = 0.884796396144373$) via Log Relative Error ($\text{LRE} \ge 9.0$ target).
  2. **Stata 17/18 Certified Grunfeld (1958)** panel fixture (`tests/fixtures/panel/grunfeld.json` & `tests/fixtures/panel/stata-grunfeld-benchmark.json`, $G = 10, T = 20, N = 200$).
  3. **Exact Analytical / Ground-Truth Synthetic DGPs** with deterministic Mulberry32 PRNG seeds (`101`..`1616`) covering OLS, MLR multicollinearity, heteroskedasticity, AR(1) autocorrelation, non-normal residuals, balanced/unbalanced panels, correlated FE vs pure RE, 2–5 multi-source measurement models without ground truth, missingness, outliers, locale number formats, identifiability boundaries (singular $X$, unit mismatches, Heywood cases), and synthetic CED PDF scoring.
- **Environment Transparency Note**: Local Windows sandbox does **not** have an active `python` executable (`scipy`/`statsmodels` live parity via `api/py/validate.py` is `BLOCKED` locally and documented in `AUDIT_17_DEPLOYMENT_READINESS.md`). All 17 benchmarks were verified directly against exact analytical formulas, certified NIST StRD values, and Stata 17/18 Grunfeld reference outputs in Node/TypeScript via Vitest.

---

## 2. Before vs. After Benchmark Scorecard (17 Mandatory Datasets)

| ID | Dataset / Scenario | BEFORE Status | BEFORE Measured Discrepancy / Root Cause | AFTER Status | AFTER Measured Verification |
|---|---|---|---|---|---|
| **B01** | OLS ground-truth + NIST StRD Norris + clean narrative | **PASS** | Norris LRE $\ge 13.3$; clean narrative passed on `M0` | **PASS** | Norris LRE: $\beta_0 = 13.33$, $\beta_1 = 14.35$, $R^2 = 15.95$, $\text{SEE} = 14.04$; zero false-failure narrative |
| **B02** | MLR controlled multicollinearity ($r = 0.975$, theoretical $\text{VIF} \approx 20.25$) | **PASS** | $\text{VIF} > 10$, $\text{Tol} < 0.10$, $\text{VIF}\cdot\text{Tol} = 1$ | **PASS** | Verified $\text{VIF} > 10$, $\text{Tol} < 0.10$, `multicollinearity.status = 'gagal'` |
| **B03** | Heteroskedasticity ($\sigma_i \propto X_i$) — BP, White, GQ, HC3, **WLS** | **FAIL** | WLS intercept error $|\hat\beta_0 - 50| = 12.0388$ (threshold $< 3.0$) due to unweighted constant column in pre-scaled WLS rows | **PASS** | Exact weighted QR (`__wlsWeight`) recovers $\hat\beta_0 \approx 50$ ($< 3.0$), $\hat\beta_1 \approx 2.0$; BP, White (cross-terms), GQ (sorted two-subsample), HC3 all pass |
| **B04** | AR(1) autocorrelation ($\rho = 0.80$) — DW, Breusch-Godfrey, HAC | **PASS** | $\text{DW} < 1.0$, BG $p < 0.05$, $\text{SE}_{\text{HAC}} > \text{SE}_{\text{OLS}}$ | **PASS** | Verified exact BG LM, DW, and Newey-West HAC inflation |
| **B05** | Non-normal residuals — Shapiro-Wilk ($n=35$) & Lilliefors ($n=85$) | **PASS** | Correct Royston SW ($n \le 50$) and Lilliefors ($n > 50$) dispatch | **PASS** | Both detect log-normal skewness ($p < 0.05$); panel `swilk` also unified to Royston AS R94 |
| **B06** | Balanced panel — Grunfeld 1958 Stata benchmark (CEM, FEM, REM, Chow, Hausman, BP-LM, **VIF**, xttest3) | **FAIL** | `testPanelVIF` returned uncentered `meanVif = 2.32` instead of Stata centered `estat vif = 1.31` | **PASS** | Centered `meanVif = 1.31` ($\pm 0.01$); CEM/FEM/REM slopes match Stata to 4–5 decimals; Chow, Hausman, Baltagi-Li BP-LM, Greene `Ti*(Ti-1)` `xttest3`, Wooldridge all pass |
| **B07** | Unbalanced panel ($T_i \in \{4, 7, 10\}$) — FEM, REM, Baltagi-Li BP-LM | **PASS** | Slopes recovered; however REM Hausman/Cluster SE used scalar $\bar\theta$ | **PASS** | Entity-specific $\theta_i = 1 - \sqrt{\sigma_e^2/(\sigma_e^2 + T_i\sigma_u^2)}$ wired in REM, Hausman, and Cluster-Robust SE; Baltagi-Li denominator exact |
| **B08** | Correlated fixed effects ($\text{Cov}(u_i, X) \ne 0$) | **PASS** | Correctly selected FEM | **PASS** | Selects FEM, $|\hat\beta_{x1} - 1.5| < 0.15$ |
| **B09** | Pure random effects ($\text{Cov}(u_i, X) = 0$) — REM $R^2$ independence | **FAIL** | `rem.r2.between === fem.r2.between === 0.2454` (REM copied FEM's $R^2$ verbatim) | **PASS** | REM computes independent `within`/`between`/`overall` $R^2$ from $\hat\beta_{\text{RE}}$ matching direct analytical check ($< 10^{-3}$) and distinct from FEM |
| **B10** | Two measurement sources ($J = 2$) — Bland-Altman, Deming, **Student-$t$ $df=1$** | **FAIL** | `studentTPValueTwoSided(12.7062047, 1) = 0.39081` instead of exact `0.0500` (broken Cornish-Fisher at $df=1$) | **PASS** | Exact Cauchy formula at $df=1$ returns `0.0500`; exact `tPValue` (`betainc`) for $df \le 120$; no individual ranking at $J=2$ |
| **B11** | Three+ measurement sources ($J=3,4$) — Option 4 TCA/ETC + Option 2/3 Woodbury MCMC | **PASS** | Recovered true #1 = Field Sensor | **PASS** | Option 4 TCA/ETC, Option 2 Woodbury MCMC, and Option 3 Woodbury MCMC (with real posterior WAIC & fixed Wild Cluster Bootstrap) all recover true #1 (`src_3` / Field Sensor) in 1.32s |
| **B12** | Four & Five sources ($J=4$ NCH, $J=5$ Extended Collocation) | **FAIL** | Bootstrap double-counted `heywoodBoot` inside `validBoot`: `convergenceRatePct + heywoodDrawRatePct = 104.67% > 100%` | **PASS** | Mutually exclusive bootstrap counters (`<= 100%`), full PSD audit on $\hat\Sigma_\varepsilon$, `ecAlphasRef1` wired, conversion uncertainty scaled consistently |
| **B13** | Missing values (`null`, `""`) in descriptive statistics | **FAIL** | `calculateDescriptiveStatistics` coerced `null`/`""` via `Number()` to `0`, reporting `n = 4` instead of `3` | **PASS** | Wired `parseLocalizedNumber`; reports exact `n = 3`, `mean = 110.000000` |
| **B14** | Outlier detection & casewise diagnostics | **PASS** | Detected extreme outlier; however overlapping Z-resid/Cook's-D/leverage counts could double-count | **PASS** | Deduplicated via `Set<number>` in `regression-engine.ts`; flags single extreme outlier accurately |
| **B15** | Locale numeric parsing (`"1,500"`, `"1.500,25"`, `"1,234,567.89"`, `"12,5"`) | **FAIL** | `parseSafeNumber('1,500') = 1.5` (misread US thousands comma as decimal separator) | **PASS** | Shared `parseLocalizedNumber` resolves US, EU/ID, scientific notation, currency prefixes, and accounting negatives (`($1,500)` / `-$1,500`) |
| **B16** | Identifiability structures — singular $X$, **`mg/m3` vs `Mg/tahun`**, Heywood $J=3$ | **FAIL** | Case-insensitive regex matched `mg/m3` against `Mg` (megagram) mass flux, misclassifying concentration vs emission flux as `CONTOH_A` | **PASS** | Concentration checked before mass rate + case-sensitive `Mg` vs `mg` classifies as `CONTOH_B`; singular $X$ throws cleanly; $J=3$ correlated-error Heywood blocks blind TCA ranking |
| **B17** | Synthetic 40-page CED document preprocessing & JSON score normalization | **PASS** | Preserved GHG page 36 and normalized 18 indicator scores | **PASS** | Preserves `--- HALAMAN N ---` boundaries, string-aware JSON extractor, exact sum `17` (`cc1=3, ghg1=4, ghg3=0`), exact `tPValue(12.7062047, 1) = 0.0500` |

---

## 3. Summary Metrics

- **BEFORE Remediation**: **9 / 17 PASSED (52.9%)**, **8 / 17 FAILED** (all 8 confirmed production statistical defects).
- **AFTER Remediation (Post-Phase 16)**: **17 / 17 PASSED (100.0%)** in **2.72 seconds**.
- **NIST StRD Norris Precision (`s1-benchmark.test.ts`)**: All LREs between **13.33 and 15.95** (far exceeding the $\text{LRE} \ge 9.0$ certification floor).
- **Large-$N$ Scalability (`performance.test.ts`)**: OLS fit on $n = 10{,}000, k = 10$ completed in **1,192 ms** (under the 3,000 ms SLA).
