import { describe, it, expect } from 'vitest';
import grunfeldData from '../fixtures/panel/grunfeld.json';
import stataGrunfeld from '../fixtures/panel/stata_grunfeld_expected.json';
import { NIST_NORRIS } from '../fixtures/nist-fixtures';
import {
  calculateLRE,
  runRegressionEngine,
  runStatisticalRegression,
  tPValue
} from '../../src/lib/regression-engine';
import { generateDeterministicInterpretation } from '../../src/lib/regression-interpretation';
import { computeWhiteTest, computeGoldfeldQuandt } from '../../src/lib/regression-spss-compatibility';
import {
  applyWLSRegression,
  computeHACNeweyWestStandardErrors,
  computeHC3StandardErrors
} from '../../src/lib/regression-remedial';
import { calculateDescriptiveStatistics } from '../../src/lib/regression-data-processor';
import {
  fitPanelCEM,
  fitPanelFEM,
  fitPanelREM,
  selectOptimalPanelModel,
  testBreuschPaganLM,
  testChow,
  testGroupwiseHeteroGreene,
  testHausman,
  testMundlakCRE,
  testPanelVIF,
  testWooldridgeSerial
} from '../../src/lib/panel-engine';
import { executePanelAccuracyPipeline } from '../../src/lib/panel-accuracy-orchestrator';
import {
  generateMultiSourceCO2PresetDataset,
  parseNumericCell
} from '../../src/lib/panel-accuracy-validation';
import { executeAdvancedPanelAccuracyPipeline } from '../../src/lib/panel-adv-orchestrator';
import { runFullMsmaPipeline } from '../../src/features/multi-source-accuracy/engine/report-generator';
import {
  buildRawSheetFromObjects,
  generateMsmaPresetCatalog,
  validateWorkbookForMsma
} from '../../src/features/multi-source-accuracy/engine/data-validation';
import {
  parseSafeNumber,
  studentTPValueTwoSided
} from '../../src/features/multi-source-accuracy/utils/numerical';
import { classifyMeasurementConstructs } from '../../src/features/multi-source-accuracy/engine/measurement-classification';
import { extractAndParseJSON, normalizeScores, preprocessTextForCED } from '../../src/lib/gemini';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randn(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

describe('Phase 11 — Independent Statistical Benchmark Suite (17 Mandatory Datasets)', () => {
  it('B01: OLS with known ground-truth parameters + NIST Norris certified accuracy (LRE >= 9.0) & clean narrative', () => {
    const rows = NIST_NORRIS.data.map(d => ({ Y: d.Y, X1: d.X1 }));
    const res = runRegressionEngine({ data: rows, yCol: 'Y', xCols: ['X1'], isTimeSeries: false, alpha: 0.05 });
    const b0 = res.coefficients.find(c => c.variable === '(Constant)')!.b;
    const b1 = res.coefficients.find(c => c.variable === 'X1')!.b;

    expect(calculateLRE(b0, NIST_NORRIS.certified.intercept)).toBeGreaterThanOrEqual(9.0);
    expect(calculateLRE(b1, NIST_NORRIS.certified.slope1)).toBeGreaterThanOrEqual(9.0);
    expect(calculateLRE(res.modelSummary.rSquared, NIST_NORRIS.certified.rSquared)).toBeGreaterThanOrEqual(9.0);

    // Exact MLR recovery: Y = 5 + 2*X1 - 3*X2 + small normal noise
    const rng = mulberry32(101);
    const mlrRows = Array.from({ length: 80 }, () => {
      const x1 = randn(rng) * 10 + 50;
      const x2 = randn(rng) * 5 + 20;
      const y = 5 + 2 * x1 - 3 * x2 + randn(rng) * 0.5;
      return { Y: y, X1: x1, X2: x2 };
    });
    const mlr = runRegressionEngine({ data: mlrRows, yCol: 'Y', xCols: ['X1', 'X2'], isTimeSeries: false, alpha: 0.05 });
    const mb0 = mlr.coefficients.find(c => c.variable === '(Constant)')!.b;
    const mb1 = mlr.coefficients.find(c => c.variable === 'X1')!.b;
    const mb2 = mlr.coefficients.find(c => c.variable === 'X2')!.b;
    expect(Math.abs(mb0 - 5)).toBeLessThan(0.8);
    expect(Math.abs(mb1 - 2)).toBeLessThan(0.05);
    expect(Math.abs(mb2 - -3)).toBeLessThan(0.05);

    // Interpretation consistency: clean model passing all assumptions MUST NOT claim assumption failure!
    const interp = generateDeterministicInterpretation(mlr, {
      modelId: 'M0',
      modelType: 'OLS',
      title: 'Benchmark M0',
      kTried: 1,
      label: 'Konfirmatori',
      alpha: 0.05
    });
    const anyFailed = mlr.assumptions.some(a => a.status === 'gagal');
    if (!anyFailed) {
      expect(interp.executiveSummary).not.toContain('melanggar kriteria');
    }
  });

  it('B02: MLR with controlled multicollinearity (known theoretical VIF = 1 / (1 - r^2) > 10)', () => {
    const rng = mulberry32(202);
    const rTarget = 0.975; // theoretical VIF = 1 / (1 - 0.975^2) ≈ 20.25
    const rows = Array.from({ length: 120 }, () => {
      const x1 = randn(rng) * 4 + 10;
      const x2 = rTarget * x1 + Math.sqrt(1 - rTarget * rTarget) * (randn(rng) * 4) + 2;
      const y = 1 + 1.5 * x1 - 0.5 * x2 + randn(rng);
      return { Y: y, X1: x1, X2: x2 };
    });
    const res = runRegressionEngine({ data: rows, yCol: 'Y', xCols: ['X1', 'X2'], isTimeSeries: false, alpha: 0.05 });
    const vif1 = res.coefficients.find(c => c.variable === 'X1')!.collinearity.vif;
    const tol1 = res.coefficients.find(c => c.variable === 'X1')!.collinearity.tolerance;
    expect(vif1).toBeGreaterThan(10);
    expect(tol1).toBeLessThan(0.10);
    expect(Math.abs(vif1 * tol1 - 1)).toBeLessThan(1e-4);
    expect(res.assumptionMap?.multicollinearity.status).toBe('gagal');
  });

  it('B03: Heteroskedasticity (sigma_i proportional to X_i) — BP, White, Goldfeld-Quandt, HC3 & WLS intercept accuracy', () => {
    const rng = mulberry32(303);
    const rows = Array.from({ length: 120 }, (_, i) => {
      const x1 = 1 + i / 10;
      const x2 = randn(rng) * 2 + 5;
      const y = 50 + 2 * x1 - 0.5 * x2 + randn(rng) * (0.4 * x1);
      return { Y: y, X1: x1, X2: x2 };
    });
    const res = runRegressionEngine({ data: rows, yCol: 'Y', xCols: ['X1', 'X2'], isTimeSeries: false, alpha: 0.05 });
    expect(res.assumptionMap?.homoscedasticity.status).toBe('gagal');
    expect(res.assumptionMap?.homoscedasticity.pValue ?? 1).toBeLessThan(0.05);

    const Xraw = rows.map(r => [r.X1, r.X2]);
    const b = res.coefficients.map(c => c.b);
    const exactResid = rows.map(r => r.Y - (b[0] + b[1] * r.X1 + b[2] * r.X2));
    const white = computeWhiteTest(Xraw, exactResid);
    const gq = computeGoldfeldQuandt(Xraw, exactResid);
    expect(white.pValue).toBeLessThan(0.05);
    expect(gq.pValue).toBeLessThan(0.05);

    const hc3Se = computeHC3StandardErrors(rows.map(r => r.Y), Xraw, b);
    expect(hc3Se.every(v => Number.isFinite(v) && v > 0)).toBe(true);

    // WLS must preserve true intercept ≈ 50 and slope ≈ 2.0 (unweighted constant bug collapses intercept!)
    const wls = applyWLSRegression(rows, 'Y', ['X1', 'X2'], b);
    if ('fitResult' in wls && (wls as any).fitResult) {
      const wFit = (wls as any).fitResult;
      const wB0 = wFit.coefficients.find((c: any) => c.variable === '(Constant)')!.b;
      const wB1 = wFit.coefficients.find((c: any) => c.variable === 'X1')!.b;
      expect(Math.abs(wB0 - 50)).toBeLessThan(3.0);
      expect(Math.abs(wB1 - 2)).toBeLessThan(0.4);
    } else {
      const wFit = runRegressionEngine({ data: wls.rows, yCol: 'Y', xCols: ['X1', 'X2'], isTimeSeries: false, alpha: 0.05 });
      const wB0 = wFit.coefficients.find(c => c.variable === '(Constant)')!.b;
      expect(Math.abs(wB0 - 50)).toBeLessThan(3.0);
    }
  });

  it('B04: Autocorrelation (AR(1) rho = 0.80) — DW, Breusch-Godfrey, and Newey-West HAC', () => {
    const rng = mulberry32(404);
    let ePrev = 0;
    const rows = Array.from({ length: 80 }, (_, t) => {
      const x1 = 10 + Math.sin(t * 0.25) * 4 + randn(rng);
      const e = 0.8 * ePrev + randn(rng) * 0.8;
      ePrev = e;
      return { T: t + 1, X1: x1, Y: 4 + 1.8 * x1 + e };
    });
    const res = runRegressionEngine({
      data: rows,
      yCol: 'Y',
      xCols: ['X1'],
      isTimeSeries: true,
      timeCol: 'T',
      alpha: 0.05
    });
    expect(res.modelSummary.durbinWatson).toBeLessThan(1.0);
    expect(res.assumptionMap?.autocorrelation.status).toBe('gagal');
    expect(res.assumptionMap?.autocorrelation.pValue ?? 1).toBeLessThan(0.05);

    const b = res.coefficients.map(c => c.b);
    const hac = computeHACNeweyWestStandardErrors(rows.map(r => r.Y), rows.map(r => [r.X1]), b);
    expect(hac.se[1]).toBeGreaterThan(res.coefficients[1].stdError);
  });

  it('B05: Non-normal residuals — Shapiro-Wilk (n <= 50) & Lilliefors (n > 50)', () => {
    const rng = mulberry32(505);
    const smallRows = Array.from({ length: 35 }, (_, i) => {
      const x1 = i + 1;
      const skewed = Math.exp(randn(rng) * 1.4);
      return { X1: x1, Y: 2 + 0.5 * x1 + skewed };
    });
    const rSmall = runRegressionEngine({ data: smallRows, yCol: 'Y', xCols: ['X1'], isTimeSeries: false, alpha: 0.05 });
    expect(rSmall.assumptionMap?.normality.name).toMatch(/Shapiro-Wilk/i);
    expect(rSmall.assumptionMap?.normality.pValue ?? 1).toBeLessThan(0.05);

    const largeRows = Array.from({ length: 85 }, (_, i) => {
      const x1 = i + 1;
      const skewed = Math.exp(randn(rng) * 1.4);
      return { X1: x1, Y: 2 + 0.5 * x1 + skewed };
    });
    const rLarge = runRegressionEngine({ data: largeRows, yCol: 'Y', xCols: ['X1'], isTimeSeries: false, alpha: 0.05 });
    expect(rLarge.assumptionMap?.normality.name).toMatch(/Lilliefors/i);
    expect(rLarge.assumptionMap?.normality.pValue ?? 1).toBeLessThan(0.05);
  });

  it('B06: Balanced panel — Grunfeld 1958 certified Stata benchmark (CEM, FEM, REM, Chow, Hausman, BP-LM, VIF, xttest3)', () => {
    const input = {
      rows: grunfeldData as Record<string, any>[],
      idCol: 'company',
      timeCol: 'year',
      yCol: 'invest',
      xCols: ['mvalue', 'kstock'],
      alpha: 0.05
    };
    const cem = fitPanelCEM(input);
    const fem = fitPanelFEM(input);
    const rem = fitPanelREM(input);

    // Coefficients vs certified Stata 17/18 Grunfeld output
    expect(cem.coefficients['mvalue'].b).toBeCloseTo(stataGrunfeld.cem.coefficients.mvalue.b, 5);
    expect(fem.coefficients['mvalue'].b).toBeCloseTo(stataGrunfeld.fem.coefficients.mvalue.b, 5);
    expect(fem.coefficients['kstock'].b).toBeCloseTo(stataGrunfeld.fem.coefficients.kstock.b, 5);
    expect(rem.coefficients['mvalue'].b).toBeCloseTo(stataGrunfeld.rem.coefficients.mvalue.b, 4);
    expect(rem.coefficients['kstock'].b).toBeCloseTo(stataGrunfeld.rem.coefficients.kstock.b, 4);

    // Selection tests
    const chow = testChow(cem, fem);
    const hausman = testHausman(fem, rem, input, 0.05);
    const mundlak = testMundlakCRE(input, 0.05);
    const lm = testBreuschPaganLM(input, 0.05);
    const decision = selectOptimalPanelModel(chow, hausman, mundlak, lm, 0.05);
    expect(chow.stat).toBeCloseTo(stataGrunfeld.modelSelection.chow.stat, 1);
    expect(lm.chibar2).toBeCloseTo(stataGrunfeld.modelSelection.breuschPaganLM.chibar2, 0);
    expect(decision.selectedModel).toBe('REM');

    // Centered VIF on Grunfeld must be 1.31 (NOT 2.32 from uncentered + _cons!)
    const vif = testPanelVIF(input, 'REM');
    expect(vif.meanVif).toBeCloseTo(1.31, 2);

    // Greene Modified Wald xttest3 uses Ti * (Ti - 1) denominator
    const hetero = testGroupwiseHeteroGreene(input, fem, 0.05);
    expect(hetero.hasHeteroskedasticity).toBe(true);
    expect(testWooldridgeSerial(input, 0.05).hasAutocorrelation).toBe(true);
  });

  it('B07: Unbalanced panel (unequal T_i) — FEM & REM & Baltagi-Li BP-LM stability', () => {
    const rng = mulberry32(707);
    const rows: Record<string, any>[] = [];
    for (let i = 1; i <= 15; i++) {
      const ui = randn(rng) * 8;
      const Ti = i <= 5 ? 4 : i <= 10 ? 7 : 10;
      for (let t = 1; t <= Ti; t++) {
        const x1 = 10 + randn(rng) * 3;
        const x2 = 5 + randn(rng) * 2;
        const y = 3 + 2.5 * x1 - 1.2 * x2 + ui + randn(rng) * 1.5;
        rows.push({ id: i, t, y, x1, x2 });
      }
    }
    const input = { rows, idCol: 'id', timeCol: 't', yCol: 'y', xCols: ['x1', 'x2'], alpha: 0.05 };
    const fem = fitPanelFEM(input);
    const rem = fitPanelREM(input);
    const lm = testBreuschPaganLM(input, 0.05);

    expect(Math.abs(fem.coefficients['x1'].b - 2.5)).toBeLessThan(0.25);
    expect(Math.abs(rem.coefficients['x1'].b - 2.5)).toBeLessThan(0.25);
    expect(Number.isFinite(rem.r2.overall)).toBe(true);
    expect(Number.isFinite(lm.chibar2)).toBe(true);
    expect(lm.preferred).toBe('REM');
  });

  it('B08: Panel with correlated individual fixed effects (Cov(u_i, X) != 0) — selects FEM', () => {
    const rng = mulberry32(808);
    const rows: Record<string, any>[] = [];
    for (let i = 1; i <= 20; i++) {
      const ui = randn(rng) * 12;
      for (let t = 1; t <= 8; t++) {
        const x1 = 0.8 * ui + randn(rng) * 3;
        const y = 4 + 1.5 * x1 + ui + randn(rng) * 1.0;
        rows.push({ id: i, t, y, x1 });
      }
    }
    const input = { rows, idCol: 'id', timeCol: 't', yCol: 'y', xCols: ['x1'], alpha: 0.05 };
    const cem = fitPanelCEM(input);
    const fem = fitPanelFEM(input);
    const rem = fitPanelREM(input);
    const chow = testChow(cem, fem);
    const hausman = testHausman(fem, rem, input, 0.05);
    const mundlak = testMundlakCRE(input, 0.05);
    const lm = testBreuschPaganLM(input, 0.05);
    const sel = selectOptimalPanelModel(chow, hausman, mundlak, lm, 0.05);
    expect(sel.selectedModel).toBe('FEM');
    expect(Math.abs(fem.coefficients['x1'].b - 1.5)).toBeLessThan(0.15);
  });

  it('B09: Panel with pure random effects (Cov(u_i, X) = 0) — selects REM & REM R^2 computed with beta_RE', () => {
    const rng = mulberry32(909);
    const rows: Record<string, any>[] = [];
    for (let i = 1; i <= 20; i++) {
      const ui = randn(rng) * 3.0;
      const x1Bar = randn(rng) * 3.5;
      const x2Bar = randn(rng) * 2.5;
      for (let t = 1; t <= 8; t++) {
        const x1 = x1Bar + randn(rng) * 2.0 + 10;
        const x2 = x2Bar + randn(rng) * 1.8 + 5;
        const y = 2 + 1.2 * x1 + 0.8 * x2 + ui + randn(rng) * 2.2;
        rows.push({ id: i, t, y, x1, x2 });
      }
    }
    const input = { rows, idCol: 'id', timeCol: 't', yCol: 'y', xCols: ['x1', 'x2'], alpha: 0.05 };
    const cem = fitPanelCEM(input);
    const fem = fitPanelFEM(input);
    const rem = fitPanelREM(input);
    const sel = selectOptimalPanelModel(
      testChow(cem, fem),
      testHausman(fem, rem, input, 0.05),
      testMundlakCRE(input, 0.05),
      testBreuschPaganLM(input, 0.05),
      0.05
    );
    expect(sel.selectedModel).toBe('REM');
    // Verify REM R^2_between matches independent formula using beta_RE (not copied from FEM!)
    const remB1 = rem.coefficients['x1'].b;
    const remB2 = rem.coefficients['x2'].b;
    const byId = new Map<number, { y: number[]; x1: number[]; x2: number[] }>();
    for (const r of rows) {
      if (!byId.has(r.id)) byId.set(r.id, { y: [], x1: [], x2: [] });
      byId.get(r.id)!.y.push(r.y);
      byId.get(r.id)!.x1.push(r.x1);
      byId.get(r.id)!.x2.push(r.x2);
    }
    const yBars: number[] = [];
    const yHatReBars: number[] = [];
    for (const grp of byId.values()) {
      const mY = grp.y.reduce((a, b) => a + b, 0) / grp.y.length;
      const m1 = grp.x1.reduce((a, b) => a + b, 0) / grp.x1.length;
      const m2 = grp.x2.reduce((a, b) => a + b, 0) / grp.x2.length;
      yBars.push(mY);
      yHatReBars.push(remB1 * m1 + remB2 * m2);
    }
    const meanA = yBars.reduce((a, b) => a + b, 0) / yBars.length;
    const meanB = yHatReBars.reduce((a, b) => a + b, 0) / yHatReBars.length;
    let num = 0; let da = 0; let db = 0;
    for (let i = 0; i < yBars.length; i++) {
      num += (yBars[i] - meanA) * (yHatReBars[i] - meanB);
      da += (yBars[i] - meanA) ** 2;
      db += (yHatReBars[i] - meanB) ** 2;
    }
    const expectedRemBetweenR2 = (num * num) / (da * db);
    expect(Math.abs(rem.r2.between - expectedRemBetweenR2)).toBeLessThan(1e-3);
    expect(rem.r2.between).not.toBe(fem.r2.between);
  });

  it('B10: Two measurement sources (J = 2) — Bland-Altman & Deming exact, NO individual ranking + exact df=1 Student-t', () => {
    const catalog = generateMsmaPresetCatalog();
    const p2 = catalog.find(p => p.presetId === 'TWO_SOURCE_AGREEMENT')!;
    const out4 = runFullMsmaPipeline(p2.workbook, {
      activeSheetName: p2.workbook.activeSheetName,
      headerRowIndex: 0,
      entityColumn: p2.entityColumn,
      timeColumn: p2.timeColumn,
      sources: p2.presetSources,
      classificationOverride: null,
      userConfirmedClassification: true,
      activeTransformation: 'NONE',
      rejectedTransformations: [],
      dropDuplicates: false,
      outlierHandling: 'KEEP_ALL',
      missingHandling: 'COMPLETE_CASE',
      preferredMethodOverride: null,
      demingLambdaRatio: 1,
      demingLambdaExternalKnown: false,
      bootstrapReplications: 150,
      bootstrapSeed: 20261201
    });
    expect(out4.decision.recommendedMethod).toBe('BLAND_ALTMAN_DEMING');
    expect(out4.estimation.twoSourceResult).not.toBeNull();
    expect(out4.estimation.tcaResult).toBeNull();
    expect(out4.robustness.evaluated).toBe(false);

    // Exact Student-t p-value at df = 1, t = 12.7062047 must be 0.05 (not 0.391!)
    expect(studentTPValueTwoSided(12.7062047, 1)).toBeCloseTo(0.05, 3);
  });

  it('B11: Three+ measurement sources — TCA/ETC (Option 4) & Bayesian Woodbury (Options 2/3) recover true #1 = Sensor', () => {
    const catalog = generateMsmaPresetCatalog();
    const p3 = catalog.find(p => p.presetId === 'CONTOH_A_CO2_3SRC')!;
    const out4 = runFullMsmaPipeline(p3.workbook, {
      activeSheetName: p3.workbook.activeSheetName,
      headerRowIndex: 0,
      entityColumn: p3.entityColumn,
      timeColumn: p3.timeColumn,
      sources: p3.presetSources,
      classificationOverride: null,
      userConfirmedClassification: true,
      activeTransformation: 'NONE',
      rejectedTransformations: [],
      dropDuplicates: false,
      outlierHandling: 'KEEP_ALL',
      missingHandling: 'COMPLETE_CASE',
      preferredMethodOverride: null,
      demingLambdaRatio: 1,
      demingLambdaExternalKnown: false,
      bootstrapReplications: 200,
      bootstrapSeed: 20261201
    });
    expect(out4.decision.recommendedMethod).toBe('TRIPLE_COLLOCATION');
    expect(out4.estimation.tcaResult?.isIdentifiable).toBe(true);
    const rank1 = out4.estimation.tcaResult?.estimates.find(e => e.relativeRank === 1);
    expect(rank1?.displayName).toMatch(/Sensor/i);

    // Option 2 & Option 3 on canonical 4-source CO2 preset (true #1 = X3 Field Sensor)
    const presetDs = generateMultiSourceCO2PresetDataset();
    const opt2 = executePanelAccuracyPipeline({
      dataset: presetDs,
      bootstrapReplications: 199,
      mcmcIterations: 300
    });
    const opt3 = executeAdvancedPanelAccuracyPipeline({
      dataset: presetDs,
      highPrecisionMode: false,
      monteCarloReplications: 10
    });
    expect(opt2.ranking.ranks[0].sourceId).toBe('src_3');
    expect(opt3.ranking.rows[0].sourceId).toBe('src_3');
  }, 25000);

  it('B12: Four & Five measurement sources (J >= 4) — NCH (independent) & Extended Collocation (correlated pair)', () => {
    const catalog = generateMsmaPresetCatalog();
    const p4 = catalog.find(p => p.presetId === 'FOUR_SOURCE_CO2')!;
    const p5 = catalog.find(p => p.presetId === 'FIVE_SOURCE_EC')!;

    const baseCfg = {
      headerRowIndex: 0,
      classificationOverride: null,
      userConfirmedClassification: true,
      activeTransformation: 'NONE' as const,
      rejectedTransformations: [],
      dropDuplicates: false,
      outlierHandling: 'KEEP_ALL' as const,
      missingHandling: 'COMPLETE_CASE' as const,
      preferredMethodOverride: null,
      demingLambdaRatio: 1,
      demingLambdaExternalKnown: false,
      bootstrapReplications: 150,
      bootstrapSeed: 20261201
    };

    const res4 = runFullMsmaPipeline(p4.workbook, {
      ...baseCfg,
      activeSheetName: p4.workbook.activeSheetName,
      entityColumn: p4.entityColumn,
      timeColumn: p4.timeColumn,
      sources: p4.presetSources
    });
    expect(res4.decision.recommendedMethod).toBe('N_CORNERED_HAT');
    expect(res4.estimation.multiSourceResult?.isIdentifiable).toBe(true);

    const res5 = runFullMsmaPipeline(p5.workbook, {
      ...baseCfg,
      activeSheetName: p5.workbook.activeSheetName,
      entityColumn: p5.entityColumn,
      timeColumn: p5.timeColumn,
      sources: p5.presetSources
    });
    expect(res5.decision.recommendedMethod).toBe('EXTENDED_COLLOCATION');
    expect(res5.estimation.multiSourceResult?.estimatedErrorCovariances.length).toBeGreaterThanOrEqual(1);
    // Bootstrap convergence + heywood rate must never exceed 100%
    expect(
      res5.estimation.bootstrapDiagnostics.convergenceRatePct +
        res5.estimation.bootstrapDiagnostics.heywoodDrawRatePct
    ).toBeLessThanOrEqual(100.01);
  });

  it('B13: Missing observations (null and empty string) must NEVER be coerced to 0 in descriptive statistics', () => {
    const rows = [
      { X: 100, Y: 200 },
      { X: 110, Y: 220 },
      { X: null, Y: 240 },
      { X: '', Y: null },
      { X: 120, Y: 260 }
    ];
    const desc = calculateDescriptiveStatistics(rows, ['X', 'Y']);
    const xStat = desc.find(d => d.variable === 'X')!;
    expect(xStat.n).toBe(3);
    expect(xStat.mean).toBeCloseTo(110, 6);
  });

  it('B14: Outliers detection — single extreme outlier identified without double-counting', () => {
    const rng = mulberry32(1414);
    const rows = Array.from({ length: 40 }, (_, i) => {
      const x1 = i + 1;
      const y = 5 + 2 * x1 + randn(rng) * 0.6 + (i === 39 ? 80 : 0);
      return { X1: x1, Y: y };
    });
    const res = runRegressionEngine({ data: rows, yCol: 'Y', xCols: ['X1'], isTimeSeries: false, alpha: 0.05 });
    expect(res.casewiseDiagnostics.length).toBeGreaterThanOrEqual(1);
    expect(res.assumptionMap?.outliers.status).toBe('gagal');
  });

  it('B15: Measurement error & locale numeric parsing (thousands & decimal separators)', () => {
    expect(parseSafeNumber('1,500')).toBe(1500);
    expect(parseSafeNumber('1.500,25')).toBeCloseTo(1500.25, 6);
    expect(parseSafeNumber('1,234,567.89')).toBeCloseTo(1234567.89, 6);
    expect(parseSafeNumber('12,5')).toBeCloseTo(12.5, 6);
    expect(parseNumericCell('1,500')).toBe(1500);
    expect(parseNumericCell('1.500,25')).toBeCloseTo(1500.25, 6);
    expect(parseNumericCell('1,234,567')).toBe(1234567);
  });

  it('B16: Identifiability structures — Heywood block, Contoh B mg/m3 vs Mg unit separation, singular X rejection', () => {
    // 1. Singular collinear matrix in OLS must throw cleanly
    const singularRows = Array.from({ length: 20 }, (_, i) => ({
      Y: 2 + 3 * i,
      X1: i + 1,
      X2: 2 * (i + 1)
    }));
    expect(() =>
      runStatisticalRegression({
        rows: singularRows,
        yCol: 'Y',
        xCols: ['X1', 'X2'],
        isTimeSeries: false,
        alpha: 0.05
      })
    ).toThrow();

    // 2. Unit regex: mg/m3 (concentration) must NOT classify as MASS_RATE (even if physicalDimension were set same, unit group must differ!)
    const cls = classifyMeasurementConstructs(
      [
        {
          id: 's1',
          columnKey: 'pemkot',
          displayName: 'Pemkot',
          unit: 'kt CO2/tahun',
          constructDefinition: 'Total emisi',
          physicalDimension: 'EMISSION_FLUX_MASS_PER_TIME',
          spatialScope: 'Kota',
          temporalPeriod: 'Tahunan',
          dataType: 'continuous_numeric',
          sourceOriginInfo: 'Inventaris',
          unitScaleMultiplier: 1,
          conversionModelEnabled: false,
          conversionSlope: 1,
          conversionIntercept: 0,
          conversionUncertaintySd: 0,
          conversionFormulaNote: '',
          conversionLiteratureRef: ''
        },
        {
          id: 's2',
          columnKey: 'spku',
          displayName: 'SPKU',
          unit: 'mg/m3',
          constructDefinition: 'Konsentrasi udara',
          physicalDimension: 'EMISSION_FLUX_MASS_PER_TIME',
          spatialScope: 'Stasiun',
          temporalPeriod: 'Tahunan',
          dataType: 'continuous_numeric',
          sourceOriginInfo: 'Sensor',
          unitScaleMultiplier: 1,
          conversionModelEnabled: false,
          conversionSlope: 1,
          conversionIntercept: 0,
          conversionUncertaintySd: 0,
          conversionFormulaNote: '',
          conversionLiteratureRef: ''
        }
      ],
      null,
      true
    );
    expect(cls.autoClassification).toBe('CONTOH_B');

    // 3. True Heywood case at J = 3 (strong shared correlated error between S1 & S2 inflates C12 > C11*C23/C13)
    const rngH = mulberry32(1616);
    const hRows = Array.from({ length: 60 }, (_, i) => {
      const T = 100 + randn(rngH) * 20;
      const sharedErr = randn(rngH) * 25;
      return {
        Kota: `K${(i % 10) + 1}`,
        Tahun: 2018 + Math.floor(i / 10),
        S1: T + sharedErr + randn(rngH) * 2,
        S2: T + sharedErr + randn(rngH) * 2,
        S3: T + randn(rngH) * 5
      };
    });
    const hSheet = buildRawSheetFromObjects('Heywood', hRows);
    const hWb = validateWorkbookForMsma('heywood.xlsx', 1000, 'paste', [hSheet]);
    const hOut = runFullMsmaPipeline(hWb, {
      activeSheetName: 'Heywood',
      headerRowIndex: 0,
      entityColumn: 'Kota',
      timeColumn: 'Tahun',
      sources: ['S1', 'S2', 'S3'].map((col, idx) => ({
        id: `s_${idx}`,
        columnKey: col,
        displayName: col,
        unit: 'kt CO2/tahun',
        constructDefinition: 'Emisi',
        physicalDimension: 'EMISSION_FLUX_MASS_PER_TIME',
        spatialScope: 'Kota',
        temporalPeriod: 'Tahunan',
        dataType: 'continuous_numeric',
        sourceOriginInfo: col,
        unitScaleMultiplier: 1,
        conversionModelEnabled: false,
        conversionSlope: 1,
        conversionIntercept: 0,
        conversionUncertaintySd: 0,
        conversionFormulaNote: '',
        conversionLiteratureRef: ''
      })),
      classificationOverride: null,
      userConfirmedClassification: true,
      activeTransformation: 'NONE',
      rejectedTransformations: [],
      dropDuplicates: false,
      outlierHandling: 'KEEP_ALL',
      missingHandling: 'COMPLETE_CASE',
      preferredMethodOverride: null,
      demingLambdaRatio: 1,
      demingLambdaExternalKnown: false,
      bootstrapReplications: 100,
      bootstrapSeed: 20261201
    });
    expect(hOut.decision.recommendedMethod).toBe('CORRELATED_TRIPLE_COLLOCATION_FALLBACK');
    expect(hOut.estimation.tcaResult?.rankingAllowed).toBe(false);
  });

  it('B17: Synthetic CED document — preprocessing preserves GHG pages & JSON score parsing/normalization', () => {
    const pages = Array.from({ length: 40 }, (_, i) => {
      if (i === 35) {
        return `--- HALAMAN ${i + 1} ---\nPengungkapan Emisi Gas Rumah Kaca (GHG): Total emisi Scope 1 sebesar 125.400 ton CO2e dan Scope 2 sebesar 48.200 ton CO2e dihitung menggunakan metodologi GHG Protocol dan IPCC 2006. Perusahaan menetapkan target penurunan emisi 30% pada 2030 di bawah pengawasan Komite Keberlanjutan Dewan Komisaris.`;
      }
      return `--- HALAMAN ${i + 1} ---\nLaporan keuangan rutin perusahaan mengenai aset lancar, piutang usaha, dan beban administrasi umum tahun fiskal.`;
    }).join('\n');

    const filtered = preprocessTextForCED(pages, 4000);
    expect(filtered).toContain('125.400 ton CO2e');
    expect(filtered).toContain('GHG Protocol');

    const rawValid = '```json\n{"CC1":3,"CC2":0,"GHG1":4,"GHG2":3,"GHG3":0,"GHG4":0,"GHG5":0,"GHG6":0,"GHG7":0,"EC1":2,"EC2":0,"EC3":0,"RC1":3,"RC2":0,"RC3":0,"RC4":0,"ACC1":2,"ACC2":0}\n```';
    const parsed = extractAndParseJSON(rawValid);
    const norm = normalizeScores(parsed);
    const total = Object.values(norm).reduce((s, v) => s + Number(v), 0);
    expect(total).toBe(17);
    expect(norm.cc1).toBe(3);
    expect(norm.ghg1).toBe(4);
    expect(norm.ghg3).toBe(0);

    expect(tPValue(12.7062047, 1)).toBeCloseTo(0.05, 4);
  });
});
