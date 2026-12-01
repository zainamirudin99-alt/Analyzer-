/**
 * OpenAI / ChatGPT & Compatible AI Integration for CED Analyzer
 * Supports custom models (e.g. GPT Luna, GPT Pro, gpt-4o, etc.) and custom Base URL endpoints.
 */

import { CEDScores, IndicatorItem, RubricItem, RubricType } from './types';
import { buildAnalysisPrompt, buildCEDPrompt, extractAndParseJSON, normalizeScores, preprocessTextForCED } from './gemini';
import { assertExternalUrlDnsSafe, validateExternalHttpsUrl } from './url-guard';

export interface OpenAIAnalysisOptions {
  companyCode: string;
  fiscalYear: string;
  pdfText?: string;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  indicators?: IndicatorItem[];
  rubric?: RubricItem[];
  rubricType?: RubricType;
  skillContent?: string;
}

export interface OpenAIAnalysisResult {
  success: boolean;
  scores: Record<string, number>;
  modelUsed: string;
  rawResponse?: string;
  error?: string;
}

export const DEFAULT_OPENAI_MODELS = [
  { id: 'gpt-5-mini', label: 'gpt-5-mini ⚡ (Fast & Efficient Reasoning)' },
  { id: 'gpt-5', label: 'gpt-5 ⭐ (Flagship Reasoning)' },
  { id: 'gpt-4.1', label: 'gpt-4.1 (High Precision Document Extraction)' },
  { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini (Fast & Low-Cost)' },
  { id: 'gpt-4o', label: 'gpt-4o (Flagship Multimodal & Fast)' },
  { id: 'gpt-4o-mini', label: 'gpt-4o-mini (Hemat Kuota & Ringan)' }
];

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

export function getCleanBaseUrl(baseUrl?: string): string {
  let url = (baseUrl || '').trim();
  if (!url) return DEFAULT_OPENAI_BASE_URL;
  return url.replace(/\/+$/, '');
}

function validateProviderBaseUrl(rootUrl: string): { valid: boolean; error?: string } {
  if (rootUrl === DEFAULT_OPENAI_BASE_URL) return { valid: true };
  // Izinkan localhost hanya saat development lokal (misal Ollama), tolak di production untuk cegah SSRF
  if (process.env.NODE_ENV !== 'production') {
    try {
      const u = new URL(rootUrl);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
        return { valid: true };
      }
    } catch {
      return { valid: false, error: 'Format Base URL tidak valid.' };
    }
  }
  const check = validateExternalHttpsUrl(rootUrl);
  return { valid: check.valid, error: check.error };
}

function isReasoningStyleOpenAIModel(model: string): boolean {
  return /^(o1|o3|o4|gpt-5)/i.test(model.trim());
}

async function fetchOpenAIWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const isDefaultEndpoint = url.startsWith(`${DEFAULT_OPENAI_BASE_URL}/`) || url === DEFAULT_OPENAI_BASE_URL;
  if (!isDefaultEndpoint) {
    const dnsCheck = await assertExternalUrlDnsSafe(url);
    if (!dnsCheck.valid) {
      throw new Error(`SSRF Guard: ${dnsCheck.error}`);
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`Redirect HTTP ${res.status} dari endpoint AI ditolak demi perlindungan SSRF.`);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export async function testOpenAIConnection(params: {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}): Promise<{ success: boolean; message: string; activeModel?: string }> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    return { success: false, message: 'API Key OpenAI belum diisi. Masukkan API Key dari platform OpenAI/provider terkait.' };
  }

  const model = (params.model || 'gpt-4o-mini').trim();
  const rootUrl = getCleanBaseUrl(params.baseUrl);
  const urlCheck = validateProviderBaseUrl(rootUrl);
  if (!urlCheck.valid) {
    return { success: false, message: `Base URL ditolak: ${urlCheck.error}` };
  }
  const endpoint = `${rootUrl}/chat/completions`;
  const isReasoning = isReasoningStyleOpenAIModel(model);
  const bodyPayload: Record<string, any> = {
    model,
    messages: [{ role: 'user', content: 'Ping test. Reply with OK.' }],
    ...(isReasoning ? { max_completion_tokens: 16 } : { max_tokens: 8, temperature: 0 })
  };

  try {
    const res = await fetchOpenAIWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cleanKey}`
        },
        body: JSON.stringify(bodyPayload)
      },
      15000
    );

    if (res.ok) {
      return {
        success: true,
        message: `Koneksi ke AI Provider (${model}) BERHASIL 100%! 🚀 Model aktif dan siap menganalisis dokumen CED.`,
        activeModel: model
      };
    }

    const errJson = await res.json().catch(() => null);
    const errMsg = errJson?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    return {
      success: false,
      message: `Gagal koneksi ke ${model}: ${errMsg}`
    };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'Koneksi timeout (>15 detik).' : err.message;
    return {
      success: false,
      message: `Gagal menghubungi endpoint (${rootUrl}): ${msg}`
    };
  }
}

export async function analyzeWithOpenAI(options: OpenAIAnalysisOptions): Promise<OpenAIAnalysisResult> {
  const rawBaseUrl = (options.baseUrl || (typeof process !== 'undefined' ? process.env.OPENAI_BASE_URL : '') || '').trim();
  const rootUrl = getCleanBaseUrl(rawBaseUrl);
  const isCustomBaseUrl = rootUrl !== DEFAULT_OPENAI_BASE_URL;

  const urlCheck = validateProviderBaseUrl(rootUrl);
  if (!urlCheck.valid) {
    throw new Error(`OpenAI Base URL ditolak demi keamanan SSRF: ${urlCheck.error}`);
  }

  // Jangan pernah kirimkan OPENAI_API_KEY milik server ke endpoint pihak ketiga kustom
  const envKey = !isCustomBaseUrl && typeof process !== 'undefined' ? process.env.OPENAI_API_KEY || '' : '';
  const apiKey = (options.apiKey || envKey).trim();
  if (!apiKey) {
    throw new Error(
      isCustomBaseUrl
        ? 'API Key wajib diisi saat menggunakan Base URL kustom (kunci server tidak diteruskan ke host pihak ketiga).'
        : 'OPENAI_API_KEY belum dikonfigurasi. Masukkan API Key di tab Pengaturan atau file .env.local.'
    );
  }

  const model = (options.model || (typeof process !== 'undefined' ? process.env.DEFAULT_OPENAI_MODEL : '') || 'gpt-4o-mini').trim();
  const endpoint = `${rootUrl}/chat/completions`;

  const prompt = buildAnalysisPrompt({
    companyCode: options.companyCode,
    fiscalYear: options.fiscalYear,
    indicators: options.indicators,
    rubric: options.rubric,
    rubricType: options.rubricType,
    skillContent: options.skillContent
  });
  const customKeys = options.indicators?.map(i => i.code);
  const processedText = options.pdfText ? preprocessTextForCED(options.pdfText, 45000, options.indicators, options.skillContent) : '';

  const userContent = processedText
    ? `${prompt}\n\n=== TEKS DOKUMEN LAPORAN (${options.companyCode} ${options.fiscalYear}) ===\n${processedText}`
    : prompt;

  const isQuantitative = options.rubricType === 'quantitative_count' || options.rubricType === 'binary_count';
  const keysInstruction =
    customKeys && customKeys.length > 0
      ? `You MUST evaluate ONLY these exact indicator codes: ${customKeys.join(', ')}. Do NOT output default CED codes if they are not in that list.`
      : 'Evaluate the 18 CED indicator codes.';
  const rubricInstruction = isQuantitative
    ? 'For each indicator, return the exact quantitative value and unit found in the report (e.g. "1000000 liter", "25000 ton CO2e"), or "0" if not disclosed.'
    : 'Score each indicator according to the provided rubric scale.';

  const skillDirective = options.skillContent && options.skillContent.trim()
    ? `\n\n=== AI ASSISTANT SKILL DIRECTIVES (HIGHEST PRIORITY) ===\n${options.skillContent.trim()}\nYou must strictly apply all rules, methodology, and extraction directives from the skill above.`
    : '';

  const isReasoning = isReasoningStyleOpenAIModel(model);
  const systemText = `You are an expert auditor for corporate sustainability and disclosure indicators. ${keysInstruction} ${rubricInstruction}${skillDirective} Strictly output a valid JSON object.`;

  const requestPayload: Record<string, any> = isReasoning
    ? {
        model,
        messages: [
          { role: 'developer', content: systemText },
          { role: 'user', content: userContent }
        ],
        response_format: { type: 'json_object' },
        max_completion_tokens: 4096
      }
    : {
        model,
        messages: [
          { role: 'system', content: systemText },
          { role: 'user', content: userContent }
        ],
        response_format: { type: 'json_object' },
        max_tokens: 4096,
        temperature: 0.1
      };

  const res = await fetchOpenAIWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestPayload)
    },
    45000
  );

  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    const msg = errBody?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    throw new Error(`OpenAI Error (${model}): ${msg}`);
  }

  const data = await res.json();
  const rawText = data.choices?.[0]?.message?.content || '';
  if (!rawText.trim()) {
    throw new Error(`Respons dari model ${model} kosong atau gagal diproses.`);
  }

  const parsedRaw = extractAndParseJSON(rawText, customKeys);
  if (Object.keys(parsedRaw).length === 0) {
    throw new Error(`Model OpenAI (${model}) tidak mengembalikan objek JSON indikator yang dapat diparse.`);
  }
  const scores = normalizeScores(parsedRaw, customKeys, options.rubric, options.rubricType);

  return {
    success: true,
    scores,
    modelUsed: model,
    rawResponse: rawText
  };
}
