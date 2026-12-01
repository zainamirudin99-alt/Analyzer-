import { NextRequest, NextResponse } from 'next/server';
import { runStatisticalRegression } from '../../../../lib/regression-engine';
import { runStepwiseVariableSelection } from '../../../../lib/regression-spss-compatibility';
import { validateRegressionConfig } from '../../../../lib/regression-validator';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rows = body.rows || [];
    const yCol = body.yCol || body.y_col;
    const xCols = body.xCols || body.x_cols || [];
    const isTimeSeries = Boolean(body.isTimeSeries ?? body.is_time_series);
    const timeCol = body.timeCol || body.time_col;
    const frequency = body.frequency;
    const alpha = body.alpha !== undefined ? Number(body.alpha) : 0.05;
    const ciLevel = body.ciLevel !== undefined ? Number(body.ciLevel) : 0.95;
    const missingPolicy = body.missingPolicy || body.missing_policy || 'listwise';
    const refCategories = body.refCategories || body.ref_categories || {};
    const rawEntry = String(body.entryMethod || body.entry_method || 'enter').toLowerCase();
    const entryMethod = (['enter', 'forward', 'backward', 'stepwise'].includes(rawEntry)
      ? rawEntry
      : 'enter') as 'enter' | 'forward' | 'backward' | 'stepwise';

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Data baris (rows) wajib disertakan.' },
        { status: 400 }
      );
    }
    if (!yCol) {
      return NextResponse.json(
        { success: false, error: 'Variabel dependen yCol wajib disertakan.' },
        { status: 400 }
      );
    }
    if (!Array.isArray(xCols) || xCols.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Variabel independen xCols minimal 1 kolom.' },
        { status: 400 }
      );
    }

    // Penegakan Invarian I1–I6 di sisi server sebelum estimasi OLS
    const validation = validateRegressionConfig(rows, {
      yCol,
      xCols,
      isTimeSeries,
      timeCol,
      frequency,
      alpha,
      missingPolicy
    });
    if (!validation.isValid) {
      return NextResponse.json(
        {
          success: false,
          error: validation.errors.join(' '),
          validationErrors: validation.errors
        },
        { status: 400 }
      );
    }

    // Eksekusi estimasi regresi OLS (Enter / Forward / Backward / Stepwise) & diagnostik asumsi
    let result;
    if (entryMethod !== 'enter' && xCols.length > 1) {
      const stepwise = runStepwiseVariableSelection({
        rows,
        yCol,
        candidateXCols: xCols,
        method: entryMethod,
        alpha,
        ciLevel,
        isTimeSeries,
        timeCol
      });
      result = stepwise.finalFit;
    } else {
      result = runStatisticalRegression({
        rows,
        yCol,
        xCols,
        isTimeSeries,
        timeCol,
        frequency,
        alpha,
        ciLevel,
        missingPolicy,
        refCategories
      });
    }

    return NextResponse.json({
      success: true,
      data: result
    });
  } catch (err: any) {
    console.error('[Engine Fit Error]:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Terjadi kesalahan saat mengeksekusi estimasi OLS.' },
      { status: 500 }
    );
  }
}
