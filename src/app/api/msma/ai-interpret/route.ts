import { NextRequest, NextResponse } from 'next/server';
import { extractAndParseJSON } from '@/lib/gemini';
import { getSessionFromRequest } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_SUMMARY_PAYLOAD_CHARS = 200_000;

/**
 * Optional AI Explanation & Academic Prose Polisher (Section N).
 * Strictly receives validated computation JSON and returns structured explanation prose ONLY;
 * NEVER computes or modifies numerical statistics, p-values, CIs, or rankings.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const summaryPayload = body?.summaryPayload;
    const providedApiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    const session = await getSessionFromRequest(req);

    // Server GEMINI_API_KEY hanya boleh digunakan oleh sesi terautentikasi agar tidak dieksploitasi publik
    if (!providedApiKey && !session) {
      return NextResponse.json(
        {
          success: false,
          error: 'Autentikasi akun diperlukan untuk menggunakan kuota AI server, atau masukkan API Key pribadi di Pengaturan.'
        },
        { status: 401 }
      );
    }
    const clientApiKey = providedApiKey || (process.env.GEMINI_API_KEY || '').trim();

    if (!summaryPayload) {
      return NextResponse.json(
        { success: false, error: 'Ringkasan hasil komputasi tervalidasi wajib disertakan.' },
        { status: 400 }
      );
    }

    const serializedSummary = JSON.stringify(summaryPayload, null, 2);
    if (serializedSummary.length > MAX_SUMMARY_PAYLOAD_CHARS) {
      return NextResponse.json(
        { success: false, error: 'Payload ringkasan terlalu besar (maksimal 200 KB).' },
        { status: 413 }
      );
    }

    if (!clientApiKey) {
      return NextResponse.json(
        {
          success: false,
          error:
            'GEMINI_API_KEY belum dikonfigurasi pada Pengaturan atau server. Laporan jurnal deterministik tetap siap diedit dan diekspor tanpa AI.'
        },
        { status: 400 }
      );
    }

    const prompt = [
      'Anda adalah Profesor Ekonometrika Data Panel dan Measurement Error Models.',
      'Tugas Anda HANYA menyusun penjelasan akademik Bahasa Indonesia yang jernih dan objektif berdasarkan angka komputasi aktual di bawah ini.',
      'ATURAN KERAS ANTI-HALUSINASI:',
      '1. DILARANG mengarang angka statistik, p-value, confidence interval, atau sumber referensi baru.',
      '2. DILARANG membuat klaim peringkat apabila rankingAllowed bernilai false atau J = 2.',
      '3. DILARANG menyatakan korelasi tinggi berarti akurasi tinggi.',
      '4. Kembalikan JSON murni dengan kunci: {"discussion": "...", "conclusion": "...", "simpleSummary": "..."}.',
      '',
      'DATA HASIL KOMPUTASI TERVALIDASI:',
      serializedSummary
    ].join('\n');

    const candidateModels = [
      (typeof body?.model === 'string' && body.model.trim()) || process.env.DEFAULT_GEMINI_MODEL || 'gemini-3.8-flash',
      'gemini-2.5-flash'
    ];
    let responseJson: any = null;
    let lastStatus = 504;
    let lastErrMsg = '';
    for (const model of Array.from(new Set(candidateModels))) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      try {
        const attemptRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': clientApiKey
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.15,
              maxOutputTokens: 2048,
              responseMimeType: 'application/json'
            }
          }),
          signal: controller.signal
        });
        lastStatus = attemptRes.status;
        if (attemptRes.ok) {
          responseJson = await attemptRes.json();
          break;
        }
        if (attemptRes.status === 401 || attemptRes.status === 403) {
          break;
        }
      } catch (fetchErr: any) {
        lastErrMsg = fetchErr?.name === 'AbortError' ? 'Timeout' : (fetchErr?.message || 'Network error');
        // Lanjut ke model kandidat berikutnya (mis. gemini-2.5-flash)
      } finally {
        clearTimeout(timer);
      }
    }

    if (!responseJson) {
      return NextResponse.json(
        {
          success: false,
          error: `Layanan AI gagal merespons (HTTP ${lastStatus}${lastErrMsg ? ` — ${lastErrMsg}` : ''}).`
        },
        { status: 502 }
      );
    }

    const rawText: string = responseJson?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const parsed = extractAndParseJSON(rawText, ['discussion', 'conclusion', 'simpleSummary']);
    const pickStr = (key: string): string | null => {
      const val = parsed[key] ?? parsed[key.toUpperCase()] ?? parsed[key.toLowerCase()];
      return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
    };
    const discussion = pickStr('discussion');
    const conclusion = pickStr('conclusion');
    const simpleSummary = pickStr('simpleSummary');

    if (!discussion && !conclusion && !simpleSummary) {
      return NextResponse.json(
        {
          success: false,
          error: 'Respons AI tidak memuat narasi terstruktur yang valid (discussion/conclusion/simpleSummary kosong).'
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      data: { discussion, conclusion, simpleSummary }
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memproses lapisan interpretasi AI.';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
