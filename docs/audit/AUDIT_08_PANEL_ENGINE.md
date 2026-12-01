# AUDIT 08 — Panel Data Stata Engines Audit (Options 1–4 & Comparator)

**Aplikasi:** ANALYZER(?) (`analyzerpdf`)  
**Tanggal Audit:** 2026-12-01  
**Lingkup:** Audit independen atas seluruh 4 Opsi di menu *Regresi Data Panel Stata* + *Komparator Opsi 2 vs Opsi 3*.

---

## 1. Option 1 — Regresi Data Panel (`panel-engine.ts`, `panel-interpretation.ts`, `api/panel/fit`)

### Terverifikasi Akurat
- Pooled OLS (`CEM`), Within Estimator (`FEM`: $\hat\beta$, $df_{\text{res}} = N - G - K$, konstanta Stata $\bar y - \hat\beta'\bar X$, $R^2$ within/between/overall, Chow $F$), serta Wooldridge AR(1) 2-tahap Drukker (2003) cocok terhadap benchmark Stata Grunfeld (`<= 1e-6`).

### Temuan Kritis & Tinggi
1. **[CRITICAL] Uncentered VIF Menyertakan `_cons` → Akar Kegagalan `panel-api.test.ts` (`panel-engine.ts:2151-2199, 2277-2280`, `api/panel/fit/route.ts:132-168`):**
   - `testPanelVIF` memilih `uncentered` dan membentuk matriks `[...xCols, 1]` pada data mentah. Ini menghasilkan $\text{VIF}_{\text{unc}} \ge 1 + (\mu/\sigma)^2$ (menghasilkan `meanVif = 2.32` pada Grunfeld alih-alih `1.31`, dan $> 10$ untuk hampir semua variabel ber-CV $< 33\%$), lalu `api/panel/fit` **secara otomatis** mengganti prediktor asli dengan variabel Gram-Schmidt `orth_*`!
2. **[CRITICAL] REM Menyalin $R^2$ FEM (`panel-engine.ts:1614-1622`):** `fitPanelREM` mengembalikan `fem.r2` mentah-mentah tanpa menghitung $R^2_{\text{within/between/overall}}$ memakai $\hat\beta_{\text{RE}}$.
3. **[HIGH] P-Value Lilliefors Fiktif (`panel-engine.ts:3094`):** `ksPVal * 0.85` (melanggar `AGENTS.md` §3 & §6.3); `swilk` memakai skor Blom (Shapiro-Francia) dengan fallback `0.985`.
4. **[HIGH] Output Konsol Stata Hardcoded (`panel-interpretation.ts:169,171,174,328`):** Mencetak `'corr(u_i, Xb) = -0.1517'` dan `'Missing values summary: None (0 rows dropped)'` untuk **semua dataset**.
5. **[HIGH] Bug Hausman, Mundlak CRE, Breusch-Pagan LM, Modified Wald, & Critical Values (`panel-engine.ts`):**
   - Hausman (`1827-1855`): `rem.theta || 0.8614` mengganti $\theta = 0$ menjadi `0.8614`; cek non-PD hanya melihat diagonal `V_diff[i][i] <= 0` bukan nilai eigen penuh.
   - Mundlak CRE (`1962-1993`): memakai SE Pooled OLS homoskedastik (inflasi Type I error masif).
   - Breusch-Pagan LM (`2042-2045`): memakai rumus balanced pada unbalanced panel dan $\chi^2(1)$ dua-sisi sehingga menolak CEM bahkan saat implied $\hat\sigma_u^2 < 0$.
   - Modified Wald `xttest3` (`2495`): membagi $V_i$ oleh `Ti * Ti` alih-alih `Ti * (Ti - 1)` (menggelembungkan $\chi^2$ +50% di $T=3$, +100% di $T=2$).
   - CI & Cluster `tCrit` (`1107,1387,1590,2818`): hardcode `1.95996` dan formula buatan `2.0 + 2.0 / dfCluster` (untuk $df=1$ memberi `4.0` alih-alih $12.706$), mengabaikan `alpha`.
   - REM (`1500-1503, 2746`): tidak menjaga `dfBetween <= 0`, memakai `avgT` aritmetika alih-alih harmonik, dan Cluster SE REM unbalanced memakai skalar `theta`.

---

## 2. Option 2 — Model Pengukuran Laten & Akurasi Panel (`panel-accuracy-*.ts`)

### Kekuatan
- Sampler 3-rantai adaptif Random-Walk Metropolis-Hastings pada likelihood Woodbury marginal asli (`panel-accuracy-latent.ts:163-523`), Lin's CCC terkoreksi Lin (2000), serta gerbang batas identifikasi tanpa Ground Truth ($J < 3$ diblokir; peringatan common-mode bias).

### Temuan Utama
1. **[HIGH] Korupsi Angka Koma (`panel-accuracy-validation.ts:41-44`):** `"1,234"` → `1.234` (1000× salah), `"1.234,56"` → `1.23456`, `"1,234,567"` → `NaN`.
2. **[HIGH] ISO 5725 Total Latent MSE (`panel-accuracy-latent.ts:509-515, 623-626`):** Menghilangkan suku cross-term $(\lambda_j - 1)\mu_\theta^*$ dan menghitung `totalLatentMse = (E[RMSE])^2` alih-alih `E[MSE]`.
3. **[HIGH] Pair FE Self-Inclusion & Copy-Paste DK SE (`panel-accuracy-fixed-effects.ts:100-122, 246`):** Pair FE memakai `sharedLatentTheta` in-sample (bias inklusi-diri); sumber baseline menyalin `seDriscollKraay: baseCluster.seCluster`.
4. **[MEDIUM] Prior Jacobian, R-hat `lambda`, & Wild Bootstrap (`panel-accuracy-latent.ts:231-232,606-609`, `panel-accuracy-bootstrap.ts:47-87`):** Tambahan `+0.5*log(varTheta)` pada prior log-normal menggeser mean prior $\sim 22.8\times$; `maxRhat`/`minEss` tidak mengecek `lambda`/`totalRmse`; Wild Bootstrap tidak memakai `rawSum` ($H_0$ WCR).

---

## 3. Option 3 — Advanced Latent Measurement Model (`panel-adv-*.ts`) — Uji Kejujuran Kritis

Audit baris-per-baris mengungkap kesenjangan serius antara klaim metodologi UI/laporan dengan kode aktual di `panel-adv-estimation.ts` dan `panel-adv-montecarlo.ts`:

1. **[CRITICAL] WAIC, PSIS-LOO ELPD & Pareto-$\hat{k}$ Bukan Komputasi Posterior Asli (`panel-adv-estimation.ts:937-978`):**
   - Tidak ada penyimpanan log-likelihood per draw MCMC. Kode hanya mengevaluasi log-likelihood **satu kali** pada posterior mean, menghardcode `pWaicMarg = 2*J + 1` (sehingga WAIC sebenarnya adalah **AIC**), `psisLooElpd = ll - pWaicMarg`, dan menghitung `maxParetoKHat = min(0.85, margQuad / (J * 12))` (proksi Mahalanobis buatan, bukan PSIS-LOO Vehtari 2017!).
2. **[CRITICAL] Model Dependensi M2 (AR1), M3 (Entity-Source RE), M4 (Correlated), Struktur Hierarkis, & FIML Tidak Pernah Di-Fit (`panel-adv-estimation.ts:622-625, 979-1073, 1297-1298`):**
   - M2/M3/M4 hanya diberi offset WAIC heuristik (dan `ppcPValue + 0.02`); seluruh parameter, sinyal laten, dan peringkat tetap 100% **M1 i.i.d. pooled congeneric**.
   - `config.missingStrategy === 'AVAILABLE_CASE_FIML_WEIGHTED'` memakai ternary mati yang mengembalikan `completeObservations` pada **kedua cabang** (`L622-625`).
3. **[CRITICAL] Simulasi Monte Carlo 7-Keluarga Tidak Menguji Engine MCMC Opsi 3 (`panel-adv-montecarlo.ts:35-270`):**
   - Menjalankan estimator Method-of-Triads terpisah dengan faktor CI `* 1.25`, proksi probabilitas `tanh(gap * 0.65)`, dan uji $t$ unclustered `> 2.04` (tidak pernah memanggil `runMarginalizedWoodburySampler`, Wild Bootstrap, atau Holm FWER), namun hasilnya diklaim sebagai validasi engine Opsi 3.
4. **[HIGH] Pelanggaran Detailed Balance MH, Bug Wild Bootstrap & Omnibus F, dan Dead Code:**
   - Move 3 (`panel-adv-estimation.ts:474-507`) merenormalisasi `lambda` dan menskalakan `muTheta`/`alpha` tanpa Jacobian.
   - `panel-adv-validation.ts:189-193, 477-486`: `denB` lupa mengurangi `n_g * meanBoot`; `pairFeOmnibusF = maxContrastT^2 / 1.25`; `pairFeOmnibusP` mengalikan `J - 1` alih-alih $J(J-1)/2$.
   - `panel-adv-auto-engine.ts:74-78`: `TWO_WAY_ENTITY_TIME` tidak pernah terjangkau (*dead code* tertutup `T >= 6 && G >= 5`).
   - **Terverifikasi Akurat:** `applyHolmStepDownCorrection` (`panel-adv-validation.ts:200-214`) tepat sesuai Holm (1979), dan sampler Woodbury MH (`panel-adv-estimation.ts:215-613`) benar-benar melakukan sampling multi-chain MH dengan Vehtari split-$\hat{R}$ & Bulk/Tail-ESS.

---

## 4. Komparator Opsi 2 vs Opsi 3 (`panel-methodology-comparison.ts`)

- **[PASS] Isolasi State:** `PanelTabHub.tsx:186-192` dan `cloneDatasetImmutable` menjaga nol kontaminasi state antaropsi.
- **[HIGH] Klaim 19 Dimensi Tidak Akurat & Putusan Bias (`169-284, 376, 401-415`):** Salah melabeli Opsi 2 sebagai `"Conditional Gibbs"` dan `"Σ α = 0"` (padahal Opsi 2 sudah memakai Woodbury MH & jangkar median), mengkreditkan fitur M2–M4/FIML yang tidak di-fit di Opsi 3, dan syarat `OPTION_2_MORE_DEFENSIBLE` secara aljabar hanya mungkin terpenuhi pada tepat 1 titik ($G=12, T=2, P=24$).
- **[HIGH] Ketidaksetaraan Parsing & Mismatch API (`PanelMethodologyComparisonPanel.tsx:244`):** Parser koma Opsi 2 (`"1,234"` → `1.234`) berbeda dengan Opsi 3 (`"1,234"` → `1234`), sehingga kedua opsi menerima angka berbeda dari data mentah yang sama! UI mengirim `highPrecision` sementara `/api/panel-adv-accuracy/fit` membaca `highPrecisionMode`.

---

## 5. Option 4 — Multi-Source Measurement Accuracy Analysis (`src/features/multi-source-accuracy/`)

### Kekuatan
- Alur Step 0–10 utuh; **$J=2$** (Repeated-Measures Bland-Altman & Deming) tegas melarang peringkat absolut; **$J=3$** (TCA/ETC simetris invarian urutan + Heywood guard + correlated fallback); **$J \ge 4$** (NCH + Extended Collocation dengan rumus varians nol kuartet eksak & batas derajat bebas ketat); Contoh A/B + Step 4 Conversion Advisor + propagasi $\sigma^2_{\text{conv}}$.

### Temuan Kritis, Tinggi & Sedang
1. **[CRITICAL] Regex Satuan `mg` vs `Mg` ($10^9\times$ Salah) & `mg/m3` Dead Code (`measurement-classification.ts:17,27,39`, `conversion-advisor.ts:38,45,63`):** Lowercase sebelum pencocokan membuat `mg` (miligram) dianggap `Mg` (ton) dan `mg/m3` salah masuk `MASS_RATE` (`0.001 kt`) sehingga cabang `CONCENTRATION_DENSITY` untuk `mg/m3` tidak pernah terjangkau.
2. **[CRITICAL] Kesalahan Sintaks Stata `.do` & Diskoneksi Step 7→8 (`stata-code-generator.ts:68,119,182,223`, `transformation.ts:732,742,752,762`):** Baris `119` memakai `r(b)[1,1]` setelah `reg` (sintaks ilegal Stata `r(198)`); baris `68` memakai `entityColumn` tanpa sanitasi; Step 7 menghardcode `city_id`/`tahun` alih-alih `panel_entity_id`/`${timeVar}`; Step 8 selalu memakai `harm_*` mengabaikan transformasi Step 7.
3. **[HIGH] `studentTPValueTwoSided` Salah 8× pada `df=1` (`utils/numerical.ts:139-149`) & Bug Koma `parseSafeNumber` (`17-20`):** Untuk `df=1, t=12.706` mengembalikan `p = 0.391` bukan `0.05` dan berbalik tanda pada $t$ besar.
4. **[HIGH] `n-cornered-hat-ec.ts` (`374-376, 471-477, 659`):** `alphasRef1` basi setelah update `ecBetasRef1`; bootstrap menghitung ganda draw Heywood di `validBoot` (`convergence + heywood > 100%`); `isPositiveSemidefinite` mengecek kovarians sampel mentah bukan $\hat\Sigma_\varepsilon$.
5. **[MEDIUM] Edge Cases:** SD negatif saat Heywood (`triple-collocation.ts:327`), regex tahun `/(19|20)\d{2}/` meleburkan `"2021-Q1..Q4"` jadi duplikat `2021` (`panel-detection.ts:64`), header PDF dengan UTF-8 em-dash `—` mojibake (`export-service.ts:710`), dan key `localStorage` salah di `MsmaFinalReportStep.tsx:103`.
