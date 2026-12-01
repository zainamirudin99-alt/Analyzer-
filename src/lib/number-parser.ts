// ============================================================
// Shared Locale-Aware Numeric Parser
// Safely parses US ("1,500", "1,234,567.89") and ID/EU ("1.500,25", "12,5")
// numbers without coercing empty/null/missing cells to 0.
// ============================================================

const MISSING_TOKENS = new Set([
  '',
  '-',
  '--',
  '—',
  '.',
  'na',
  'n/a',
  'nan',
  'null',
  'none',
  'nil',
  'undefined',
  '#n/a',
  '#value!',
  '#ref!',
  '#div/0!'
]);

export function parseLocalizedNumber(value: unknown): number {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return Number.NaN;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (typeof value !== 'string') {
    return Number.NaN;
  }

  const trimmed = value.trim();
  if (!trimmed || MISSING_TOKENS.has(trimmed.toLowerCase())) {
    return Number.NaN;
  }

  // Strip whitespace & trailing percent first, then detect accounting parens/sign BEFORE stripping currency prefixes
  let cleaned = trimmed
    .replace(/[\u00A0\s]+/g, '')
    .replace(/%$/, '');

  let isNegative = false;
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    isNegative = true;
    cleaned = cleaned.slice(1, -1);
  } else if (cleaned.startsWith('-')) {
    isNegative = true;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }

  cleaned = cleaned.replace(/^(rp\.?|idr|usd|\$|€|£)/i, '');

  if (cleaned.startsWith('-')) {
    isNegative = !isNegative;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }

  if (isNegative && cleaned) {
    cleaned = `-${cleaned}`;
  }

  if (!cleaned || MISSING_TOKENS.has(cleaned.toLowerCase())) {
    return Number.NaN;
  }

  // Scientific notation (allow comma decimal like "1,5e-3")
  if (/^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(cleaned)) {
    const normalizedSci = cleaned.replace(',', '.');
    const n = Number(normalizedSci);
    return Number.isFinite(n) ? n : Number.NaN;
  }

  // Reject strings with arbitrary non-numeric letters
  if (!/^[+-]?[\d.,]+$/.test(cleaned)) {
    return Number.NaN;
  }

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      // EU/ID format: 1.500,25 -> 1500.25
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US/UK format: 1,234,567.89 -> 1234567.89
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const commaCount = (cleaned.match(/,/g) || []).length;
    if (commaCount > 1) {
      // Multiple commas: 1,234,567 -> thousands separator
      normalized = cleaned.replace(/,/g, '');
    } else if (/^[+-]?[1-9]\d{0,2},\d{3}$/.test(cleaned)) {
      // Single comma with exact 3-digit grouping and non-zero leading group: "1,500" -> 1500
      normalized = cleaned.replace(',', '');
    } else {
      // Decimal comma: "12,5" or "0,500" -> 12.5 / 0.5
      normalized = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    const dotCount = (cleaned.match(/\./g) || []).length;
    if (dotCount > 1) {
      // Multiple dots: 1.234.567 -> EU/ID thousands separator
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : Number.NaN;
}
