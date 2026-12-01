// ============================================================
// Model Pengukuran Laten & Akurasi Panel (ISO 5725)
// Generator CSV ringan (tanpa ketergantungan SheetJS/xlsx di client)
// ============================================================

import { PanelAccuracyFitResult } from './panel-accuracy-types';
import { sanitizeSpreadsheetText } from './panel-accuracy-validation';

export function generatePanelAccuracyCSV(result: PanelAccuracyFitResult): string {
  const headers = [
    'Rank',
    'Source_ID',
    'Source_Name',
    'Source_Label',
    'Total_Latent_RMSE',
    'Error_SD',
    'Reliability_R2',
    'Posterior_Prob_Best',
    'LOSO_MAE',
    'LOSO_RMSE',
    'LOSO_MBE',
    'Lins_CCC',
    'Pearson_r',
    'Within_City_r',
    'WildBoot_p_vs_Top'
  ];

  const rows = result.ranking.ranks.map(r => {
    const m = result.metrics.find(x => x.sourceId === r.sourceId);
    return [
      r.rank,
      r.sourceId,
      r.sourceName,
      `"${sanitizeSpreadsheetText(r.sourceLabel).replace(/"/g, '""')}"`,
      r.totalLatentRmse.toFixed(6),
      r.errorSd.toFixed(6),
      r.reliabilityR2.toFixed(4),
      r.posteriorProbBest.toFixed(4),
      r.mae.toFixed(6),
      r.rmse.toFixed(6),
      r.mbe.toFixed(6),
      r.ccc.toFixed(4),
      r.pearsonR.toFixed(4),
      m ? m.withinCityR.toFixed(4) : '',
      r.pValueVsTopWildBootstrap !== null ? r.pValueVsTopWildBootstrap.toFixed(4) : ''
    ].join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}
