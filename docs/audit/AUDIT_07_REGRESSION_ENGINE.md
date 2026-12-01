# AUDIT 07 — Statistical Regression SPSS Engine & `/api/engine/*` Audit

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** `src/lib/regression-*.ts` (14 modul), `src/app/api/engine/*`, `python_engine/*`, `api/py/validate.py`, `RegressionTab.tsx`, `RegressionResultsView.tsx`, `MRAResultView.tsx`, `ContingencyResultView.tsx`, `AdvancedStatisticalSuitePanel.tsx`, dan `DiagnosticPlots.tsx`.

---

## 1. Realitas Eksekusi Mesin (`/api/engine/*` vs Python)

1. **Seluruh `/api/engine/*` berjalan 100% di TypeScript/Node.js.** `python_engine/engine/{fit,inspect,validate,plot,health}.py` sudah diarsipkan dan tidak pernah dipanggil.
2. Dari 4 endpoint `/api/engine/*`, hanya `POST /api/engine/fit` yang dipakai frontend (`RegressionTab.tsx:494`) untuk fit awal SLR/MLR. MRA, Contingency, seluruh remedial, dan seluruh `AdvancedStatisticalSuitePanel` dijalankan di browser. `/api/engine/{inspect,validate,health}` adalah endpoint mati (0 pemanggil).
3. `api/py/validate.py` adalah fungsi Python Vercel yang hanya dipanggil on-demand lewat tombol `"Verifikasi Python/QR"` (`regression-python-parity.ts:55`). **Bug paritas (`RegressionResultsView.tsx:1366-1374`):** Saat pengguna melihat model remedial (`M1+`), tombol ini tetap mengirim `allRows` mentah (M0) ke Python lalu membandingkannya dengan koefisien `activeResult` tertransformasi, menghasilkan deviasi palsu.

---

## 2. Verifikasi Formula Matematika & Uji Asumsi

### A. Terverifikasi Akurat
- **OLS Inti (`regression-engine.ts:282-473, 669-889, 1254-1367`):** Dekomposisi Householder QR, verifikasi One-Sided Jacobi SVD, distribusi eksak ($t$, $t_{\text{crit}}$, $F$, $\chi^2$, $\Phi^{-1}$), SE, $t$, $p$, CI, $\beta$ standar, korelasi zero-order/partial/part, dan Belsley Condition Index + variance proportions sesuai teori & NIST Norris (`LRE >= 9.0`).
- **Normalitas Utama:** Shapiro-Wilk ($n \le 50$, Royston AS R94 untuk $n \ge 4$), Lilliefors K-S ($n > 50$, Dallal–Wilkinson 1986 — **bukan** KS biasa), Anderson-Darling ($A^{*2}$), Koenker Breusch-Pagan, BG(1), ARCH(1), serta Green (1991) sample adequacy.
- **MRA & Contingency Inti:** Hierarchical 3-model MRA, mean-centering, conditional SE, Sharma taxonomy; Contingency Pearson $\chi^2$, $G^2$, Yates, Fisher's Exact hypergeometric, Haberman adjusted residuals, Haldane-Anscombe OR/RR/RD, dan aturan Cochran.

### B. Cacat Matematis & Metodologis Kritis/Tinggi

| ID | Severity | File:Line | Temuan & Dampak |
|---|---|---|---|
| **REG-01** | **CRITICAL** | `RegressionResultsView.tsx:369-399,1859` | **Self-Comparison Validasi SPSS Palsu:** `validateAgainstSPSS(activeResult, activeResult)` membandingkan output mesin terhadap dirinya sendiri sehingga selalu mencetak badge palsu **`100% EXACT_MATCH (LRE 15.0)`**. |
| **REG-02** | **CRITICAL** | `regression-remedial.ts:987-1047` + `RegressionResultsView.tsx:713-722` | **Bug Matematis WLS:** Mengalikan $Y, X$ dengan $\sqrt{w_i}$ lalu memanggil `runRegressionEngine` yang menambahkan kolom intersep tak terbobot `1.0` (seharusnya $\sqrt{w_i}$ tanpa konstanta `1.0`), sehingga mengestimasi model salah $Y_i = \gamma_0\hat\sigma_i + \beta_1 X_i + \varepsilon_i$. |
| **REG-03** | **CRITICAL** | `regression-remedial.ts:889-947` + `RegressionResultsView.tsx:819-828` | **Bug Matematis Cochrane-Orcutt / Prais-Winsten:** Baris tertransformasi dimasukkan ke OLS dengan konstanta `1.0` tak tertransformasi (merusak bobot $t=0$ Prais-Winsten $\sqrt{1-\rho^2}$, tidak memulihkan $\hat\beta_0 = \hat\beta_0^*/(1-\rho)$, dan hanya 1 langkah). |
| **REG-04** | **CRITICAL** | `regression-interpretation.ts:135,189` | **Executive Summary 100% Gagal Palsu:** Baris `189` mencari `.includes("tidak") \|\| .includes("gagal")` pada teks asumsi — padahal MLR yang lulus berbunyi `"tidak terjadi multikolinearitas"`, dan SLR `tidak_berlaku` dipetakan jadi `"gagal"` (`L135`). |
| **REG-05** | **CRITICAL** | `regression-recommendation-engine.ts:454-476` | **Salah Label Breusch-Godfrey sebagai Durbin-Watson:** Pada Time Series, statistik BG LM (mis. `0.08` atau `5.2`) dilabeli `Durbin-Watson (d)` dan diuji terhadap `[1.5, 2.5]`, bertolak belakang dengan `status: 'LULUS'`. |
| **REG-06** | **CRITICAL** | `regression-spss-compatibility.ts:174-255,332-366,434-509` | **Tiga Uji Asumsi Lanjutan Rusak:** (1) White Test hanya memakai 1 cross-term `X[0]*X[1]` untuk $k>2$ dan diam-diam memalsukan `r2=0.05` saat singular (dummy); (2) Goldfeld-Quandt tidak pernah memakai `Xraw` (tidak mengurutkan data & tidak fit dua submodel OLS); (3) Harvey-Collier membagi residual OLS penuh, bukan residual rekursif $y_r - x_r'\hat\beta_{r-1}$. |
| **REG-07** | **CRITICAL** | `regression-advanced-models.ts:531-662,765-795,931-937` | **Bug GLM Lanjutan:** Ordinal Logistic memalsukan `llFull = llNull + 0.5*sum(wald)`; Quantile Regression SE mengalikan `(X'WX)^{-1}` dengan `scaleVar` (dimensi salah $|u|^{1.5}/X$); Negative Binomial memakai rumus likelihood/deviance/AIC/BIC milik Poisson. |
| **REG-08** | **CRITICAL** | `RegressionResultsView.tsx:495-501,539-545,943-958` | **Time Series Crash (`n=0`) saat Remedial:** Outlier removal, transformasi, dan Auto-Scan membangun ulang baris tanpa `timeCol`, menyebabkan `runRegressionEngine` membuang 100% baris pada data Time Series. |
| **REG-09** | **CRITICAL** | `RegressionResultsView.tsx:922-1100`, `regression-model-comparison.ts:551-581` | **Pelanggaran Anti P-Hacking & Fallacy Lintas-Skala:** Auto-Scan membandingkan $R^2$ langsung antara `ln(Y)` vs `Y` dan otomatis menerapkan pemenang; `buildModelComparisonReport` menobatkan BIC/RMSE terendah lintas skala $Y$ dan $n$ berbeda. |
| **REG-10** | **HIGH** | `api/engine/fit/route.ts:7-53`, `regression-validator.ts:85,136,245-269` | `/api/engine/fit` melewati `validateRegressionConfig` (I1, I3, I5, I6 tidak dicek server); validator UI tidak mengecek rank matriks (I2), $Y$ konstan, biner `1/2`, dan `alpha = NaN`. |
| **REG-11** | **HIGH** | `regression-engine.ts:1738-1774`, `regression-time-series-diagnostics.ts:61-182,328-382` | ADF pada `regression-engine.ts` menjalankan DF tanpa konstanta/lag dengan `df=n-3`, ambang with-constant MacKinnon, dan p-value diskrit hardcoded (`0.008/0.035/0.085`); Engle-Granger menghardcode nilai kritis $k=1$ (`-3.37`) untuk seluruh $k$. |
| **REG-12** | **HIGH** | `regression-engine.ts:1701`, `regression-remedial.ts:203` | DW pada cross-section diberi `status: 'gagal'` di luar `[1.5, 2.5]` sehingga menawarkan remedial time-series (HAC, Cochrane-Orcutt, First-Diff) pada data cross-section. |
| **REG-13** | **HIGH** | `RegressionResultsView.tsx:206-226,342`, `AdvancedStatisticalSuitePanel.tsx:85-94,139,149` | Prediktor kategorikal (`col[cat]`) membuat `validDataRows` kosong `[]`; pengurutan waktu memakai `localeCompare` bukan kronologis; residual dibulatkan 2 desimal (`plots.resVsFit`) sebelum masuk JB/White/Glejser/GQ/BP/ARCH/MSE/MAE. |
| **REG-14** | **HIGH** | `regression-remedial.ts:612-656` | `invertMatrix` diam-diam menambah `1e-12` pada pivot nol alih-alih melempar error, sehingga draw bootstrap singular menyuntikkan koefisien $\sim 10^{12}$ ke CI/SE. |
| **REG-15** | **HIGH** | `regression-data-processor.ts:450-452,700,926,992`, `regression-advanced-models.ts:988` | `Number(null) === 0` dan `Number("") === 0` berjalan sebelum cek missing — mengubah nilai kosong menjadi nol pada statistik deskriptif, imputasi, korelasi, dan polinomial. |
| **REG-16** | **HIGH** | `regression-data-processor.ts:814,898,949`, `RegressionResultsView.tsx:588,594,781,787` | Korelasi (Pearson/Partial/Point-Biserial) dan HC3/HAC terapan memakai Normal CDF & hardcoded `1.96` alih-alih `tPValue(t, df)` & `tCriticalValue(df, 1-ciLevel)`. |
| **REG-17** | **HIGH** | `RegressionTab.tsx:146,281-308,494-509,1084-1093` | `entryMethod` (`forward`/`backward`/`stepwise`) diabaikan; pindah ke Time Series di Step 3 membiarkan Step 4 terkunci di `Contingency`; ganti dataset/sheet tidak mereset `fitResult`/`validationSummary`/MRA state. |
| **REG-18..22** | **MEDIUM/LOW** | `regression-moderation-mra.ts`, `regression-engine.ts`, `regression-contingency-chisquare.ts`, `DiagnosticPlots.tsx` | J-N mismatch `ciLevel` vs `alpha`, plot MRA mengabaikan kovariat, JB pakai $n-1$ SD, P-P plot terbalik `observed`/`expected`, double-count outlier, `studDelResid` salah clamp denominator, Contingency mengabaikan Fisher/MC di narasi keputusan, `box_cox` tanpa guard `<=0`, MDES & Wilson abaikan `alpha`. |
