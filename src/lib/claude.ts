/**
 * Anthropic Claude AI Integration for CED Analyzer
 * Supports Claude Opus, Sonnet, Haiku, Research/Special series,
 * Extended Thinking workload levels (Low, Medium, Hard, Extra), and custom Base URL endpoints.
 */

import { CEDScores, IndicatorItem, RubricItem, RubricType } from './types';
import { buildAnalysisPrompt, buildCEDPrompt, extractAndParseJSON, normalizeScores, preprocessTextForCED } from './gemini';
import { assertExternalUrlDnsSafe, validateExternalHttpsUrl } from './url-guard';

export type ClaudeEffortLevel = 'low' | 'medium' | 'high' | 'hard' | 'extra';

export interface ClaudeEffortConfig {
  id: ClaudeEffortLevel;
  label: string;
  description: string;
  budgetTokens: number;
  maxTokens: number;
}

export const CLAUDE_EFFORT_CONFIGS: Record<ClaudeEffortLevel, ClaudeEffortConfig> = {
  low: {
    id: 'low',
    label: 'Low (1.024 tokens)',
    description: 'Cepat & hemat token reasoning untuk verifikasi ringkas.',
    budgetTokens: 1024,
    maxTokens: 6144
  },
  medium: {
    id: 'medium',
    label: 'Medium (4.096 tokens)',
    description: 'Keseimbangan ideal antara kedalaman analisis ESG dan kecepatan.',
    budgetTokens: 4096,
    maxTokens: 12288
  },
  high: {
    id: 'high',
    label: 'High (16.384 tokens)',
    description: 'Penalaran mendalam untuk ekstraksi kuantitatif, tabel multi-halaman, dan audit kepatuhan ketat.',
    budgetTokens: 16384,
    maxTokens: 24576
  },
  hard: {
    id: 'hard',
    label: 'High / Hard (16.384 tokens)',
    description: 'Penalaran mendalam untuk ekstraksi kuantitatif, tabel multi-halaman, dan audit kepatuhan ketat.',
    budgetTokens: 16384,
    maxTokens: 24576
  },
  extra: {
    id: 'extra',
    label: 'Extra (32.768 tokens)',
    description: 'Kapasitas penalaran maksimal untuk investigasi multi-indikator intensif.',
    budgetTokens: 32768,
    maxTokens: 40960
  }
};

export interface ClaudeModelCategory {
  category: string;
  models: { id: string; label: string; supportsThinking?: boolean }[];
}

export const CLAUDE_MODEL_CATEGORIES: ClaudeModelCategory[] = [
  {
    category: '1. Claude Opus (Penalaran Ekstrem & Arsitektur Kompleks)',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (Flagship penalaran mendalam & agentic workflow)', supportsThinking: true },
      { id: 'claude-opus-4-6', label: 'Claude Opus 4.6 (Penalaran riset ilmiah & evaluasi multi-tahap)', supportsThinking: true }
    ]
  },
  {
    category: '2. Claude Sonnet (Keseimbangan Terbaik, Coding, & Serbaguna)',
    models: [
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (Standar utama coding lanjutan & tool use)', supportsThinking: true },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 ⭐ (Hybrid reasoning & audit dokumen seimbang)', supportsThinking: true }
    ]
  },
  {
    category: '3. Claude Haiku (Cepat, Ringan, & Hemat Biaya)',
    models: [
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (Inferensi instan generasi terbaru)', supportsThinking: true },
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 (Klasifikasi teks & otomatisasi skala besar)', supportsThinking: true }
    ]
  },
  {
    category: '4. Seri Khusus / Riset',
    models: [
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (Long-horizon planning & tugas otonom mendalam)', supportsThinking: true }
    ]
  }
];

export const ALL_CLAUDE_MODELS = CLAUDE_MODEL_CATEGORIES.flatMap(cat => cat.models);

export interface ClaudeAnalysisOptions {
  companyCode: string;
  fiscalYear: string;
  pdfText?: string;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  effort?: ClaudeEffortLevel;
  indicators?: IndicatorItem[];
  rubric?: RubricItem[];
  rubricType?: RubricType;
  skillContent?: string;
}

export interface ClaudeAnalysisResult {
  success: boolean;
  scores: Record<string, number>;
  modelUsed: string;
  rawResponse?: string;
  error?: string;
}

const DEFAULT_CLAUDE_BASE_URL = 'https://api.anthropic.com/v1';

export function getCleanClaudeBaseUrl(baseUrl?: string): string {
  let url = (baseUrl || '').trim();
  if (!url) return DEFAULT_CLAUDE_BASE_URL;
  return url.replace(/\/+$/, '');
}

function validateClaudeBaseUrl(rootUrl: string): { valid: boolean; error?: string } {
  if (rootUrl === DEFAULT_CLAUDE_BASE_URL) return { valid: true };
  const check = validateExternalHttpsUrl(rootUrl);
  return { valid: check.valid, error: check.error };
}

async function fetchClaudeWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const isDefaultEndpoint = url.startsWith(`${DEFAULT_CLAUDE_BASE_URL}/`) || url === DEFAULT_CLAUDE_BASE_URL;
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
      throw new Error(`Redirect HTTP ${res.status} dari endpoint Claude ditolak demi perlindungan SSRF.`);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export function isExtendedThinkingModel(modelId: string): boolean {
  const model = ALL_CLAUDE_MODELS.find(m => m.id === modelId);
  if (model) return Boolean(model.supportsThinking);
  // Default heuristik untuk model baru/kustom yang mendukung extended thinking (tidak termasuk Claude 3.0/3.5 legacy)
  return /3-7-sonnet|opus-4|opus-5|sonnet-4|sonnet-5|haiku-4|haiku-5|fable/i.test(modelId);
}

/**
 * Uji koneksi API Key Claude ke endpoint Anthropic /v1/messages (ringan tanpa membakar kuota thinking token)
 */
export async function testClaudeConnection(params: {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  effort?: ClaudeEffortLevel;
}): Promise<{ success: boolean; message: string; activeModel?: string }> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    return { success: false, message: 'API Key Claude belum diisi. Masukkan API Key dari Anthropic Console.' };
  }

  const model = (params.model || 'claude-sonnet-4-6').trim();
  const rootUrl = getCleanClaudeBaseUrl(params.baseUrl);
  const urlCheck = validateClaudeBaseUrl(rootUrl);
  if (!urlCheck.valid) {
    return { success: false, message: `Base URL Claude ditolak: ${urlCheck.error}` };
  }
  const endpoint = `${rootUrl}/messages`;
  const effortLevel = params.effort || 'medium';
  const effortConfig = CLAUDE_EFFORT_CONFIGS[effortLevel] || CLAUDE_EFFORT_CONFIGS.medium;

  try {
    const res = await fetchClaudeWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cleanKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Ping test. Balas singkat dengan kata OK.' }]
        })
      },
      15000
    );

    if (res.ok) {
      return {
        success: true,
        message: `Koneksi ke Anthropic Claude (${model}) BERHASIL 100%! 🚀 Model aktif dan siap menganalisis dokumen CED (Tingkat Kerja: ${effortConfig.label}).`,
        activeModel: model
      };
    }

    const errJson = await res.json().catch(() => null);
    const errMsg = errJson?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    return {
      success: false,
      message: `Gagal koneksi ke Claude (${model}): ${errMsg}`
    };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'Koneksi timeout (>15 detik).' : err.message;
    return {
      success: false,
      message: `Gagal menghubungi endpoint Anthropic (${rootUrl}): ${msg}`
    };
  }
}

/**
 * Eksekusi analisis dokumen CED menggunakan model Anthropic Claude
 */
export async function analyzeWithClaude(options: ClaudeAnalysisOptions): Promise<ClaudeAnalysisResult> {
  const rawBaseUrl = (options.baseUrl || (typeof process !== 'undefined' ? process.env.ANTHROPIC_BASE_URL : '') || '').trim();
  const rootUrl = getCleanClaudeBaseUrl(rawBaseUrl);
  const isCustomBaseUrl = rootUrl !== DEFAULT_CLAUDE_BASE_URL;

  const urlCheck = validateClaudeBaseUrl(rootUrl);
  if (!urlCheck.valid) {
    throw new Error(`Anthropic Base URL ditolak demi keamanan SSRF: ${urlCheck.error}`);
  }

  // Jangan pernah kirimkan ANTHROPIC_API_KEY milik server ke Base URL pihak ketiga
  const envKey = !isCustomBaseUrl && typeof process !== 'undefined' ? process.env.ANTHROPIC_API_KEY || '' : '';
  const apiKey = (options.apiKey || envKey).trim();
  if (!apiKey) {
    throw new Error(
      isCustomBaseUrl
        ? 'API Key Claude wajib diisi saat menggunakan Base URL kustom (kunci server tidak diteruskan ke host pihak ketiga).'
        : 'ANTHROPIC_API_KEY belum dikonfigurasi. Masukkan API Key di tab Pengaturan.'
    );
  }

  const model = (options.model || (typeof process !== 'undefined' ? process.env.DEFAULT_CLAUDE_MODEL : '') || 'claude-sonnet-4-6').trim();
  const endpoint = `${rootUrl}/messages`;

  const effortLevel = options.effort || 'medium';
  const effortConfig = CLAUDE_EFFORT_CONFIGS[effortLevel] || CLAUDE_EFFORT_CONFIGS.medium;

  const prompt = buildAnalysisPrompt({
    companyCode: options.companyCode,
    fiscalYear: options.fiscalYear,
    indicators: options.indicators,
    rubric: options.rubric,
    rubricType: options.rubricType,
    skillContent: options.skillContent
  });
  const customKeys = options.indicators?.map(i => i.code);
  const maxTextChars =
    effortLevel === 'high' || effortLevel === 'hard' || effortLevel === 'extra'
      ? 250000
      : effortLevel === 'low'
      ? 80000
      : 180000;
  const processedText = options.pdfText ? preprocessTextForCED(options.pdfText, maxTextChars, options.indicators, options.skillContent) : '';

  const userContent = processedText
    ? `${prompt}\n\n=== TEKS DOKUMEN LAPORAN (${options.companyCode} ${options.fiscalYear}) ===\n${processedText}`
    : prompt;

  const isQuantitative = options.rubricType === 'quantitative_count' || options.rubricType === 'binary_count';
  const keysInstruction =
    customKeys && customKeys.length > 0
      ? `You MUST evaluate ONLY these exact indicator codes: ${customKeys.join(', ')}. Do NOT use default CED indicator codes unless they are in that list.`
      : 'Evaluate the 18 CED indicator codes.';
  const rubricInstruction = isQuantitative
    ? 'For each indicator, return the exact quantitative value and unit found in the report (e.g. "1000000 liter", "25000 ton CO2e"), or "0" if not disclosed.'
    : 'Score each indicator according to the provided rubric scale.';

  const skillDirective = options.skillContent && options.skillContent.trim()
    ? `\n\n=== AI ASSISTANT SKILL DIRECTIVES (HIGHEST PRIORITY) ===\n${options.skillContent.trim()}\nYou must strictly follow all instructions, extraction guidelines, and domain rules from the skill above.`
    : '';

  const systemPrompt =
    `You are an expert auditor for sustainability and disclosure indicators. ${keysInstruction} ${rubricInstruction}${skillDirective} ` +
    'Return ONLY a valid raw JSON object without markdown codeblock wrappers.';

  const executeRequest = async (useThinking: boolean) => {
    const payload: Record<string, any> = {
      model,
      system: systemPrompt,
      max_tokens: useThinking ? effortConfig.maxTokens : 4096,
      messages: [{ role: 'user', content: userContent }]
    };

    if (useThinking) {
      payload.thinking = {
        type: 'enabled',
        budget_tokens: effortConfig.budgetTokens
      };
    }

    return fetchClaudeWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify(payload)
      },
      50000
    );
  };

  const shouldTryThinking = isExtendedThinkingModel(model);
  let res = await executeRequest(shouldTryThinking);

  // Fallback tanpa extended thinking jika model menolaknya
  if (!res.ok && shouldTryThinking) {
    const errClone = await res.clone().json().catch(() => null);
    const errMsg = errClone?.error?.message || '';
    if (/thinking/i.test(errMsg) || /budget/i.test(errMsg) || /unsupported/i.test(errMsg)) {
      res = await executeRequest(false);
    }
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    const msg = errBody?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    throw new Error(`Claude API Error (${model}): ${msg}`);
  }

  const data = await res.json();

  // Anthropic messages content adalah array blok { type: 'text' | 'thinking', text: '...' }
  let rawText = '';
  if (Array.isArray(data.content)) {
    const textBlocks = data.content.filter((b: any) => b.type === 'text');
    rawText = textBlocks.map((b: any) => b.text).join('\n');
  } else if (typeof data.content === 'string') {
    rawText = data.content;
  }

  if (!rawText.trim()) {
    throw new Error(`Respons teks dari model Claude ${model} kosong atau gagal diproses.`);
  }

  const parsedRaw = extractAndParseJSON(rawText, customKeys);
  if (Object.keys(parsedRaw).length === 0) {
    throw new Error(`Model Claude (${model}) tidak mengembalikan objek JSON indikator yang dapat diparse.`);
  }
  const scores = normalizeScores(parsedRaw, customKeys, options.rubric, options.rubricType);

  return {
    success: true,
    scores,
    modelUsed: `${model} (${effortConfig.label})`,
    rawResponse: rawText
  };
}
