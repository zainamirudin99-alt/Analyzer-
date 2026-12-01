// ============================================================
// Supabase Client Helper
// Mendukung konfigurasi via Environment Variables (Vercel)
// serta Custom Header dari browser (Settings Tab)
// ============================================================

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { validateExternalHttpsUrl } from './url-guard';

const defaultSupabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  process.env.PROJECT_URL ||
  '';

const defaultSupabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.API_ANON ||
  '';

const defaultSupabaseServiceKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  process.env.SERVICE_ROLE ||
  '';

export const isSupabaseConfigured = Boolean(defaultSupabaseUrl && defaultSupabaseAnonKey);
export const isSupabaseServerConfigured = Boolean(
  defaultSupabaseUrl && (defaultSupabaseServiceKey || defaultSupabaseAnonKey)
);

// Public Client (untuk fetch di client / browser)
export const supabase = isSupabaseConfigured
  ? createClient(defaultSupabaseUrl, defaultSupabaseAnonKey)
  : null;

export interface RequestWithHeaders {
  headers?: {
    get: (name: string) => string | null;
  };
}

export function extractSupabaseCredentials(req?: RequestWithHeaders | null): { url: string; key: string; isCustom: boolean } {
  let url = defaultSupabaseUrl;
  let key = defaultSupabaseServiceKey || defaultSupabaseAnonKey;
  let isCustom = false;

  if (req && req.headers && typeof req.headers.get === 'function') {
    const rawHeaderUrl = (req.headers.get('x-supabase-url') || '').trim();
    const headerServiceKey = (req.headers.get('x-supabase-service-key') || '').trim();
    const headerAnonKey = (req.headers.get('x-supabase-key') || req.headers.get('x-supabase-anon-key') || '').trim();

    if (rawHeaderUrl) {
      const normalizedDefault = defaultSupabaseUrl.trim().replace(/\/+$/, '');
      const check = validateExternalHttpsUrl(rawHeaderUrl, {
        allowSubdomainOf: ['supabase.co', 'supabase.in']
      });
      if (!check.valid || !check.normalized) {
        // Tolak URL kustom tidak valid / SSRF — jangan pernah teruskan kunci server
        return { url: '', key: '', isCustom: true };
      }

      if (check.normalized !== normalizedDefault) {
        // Koneksi ke proyek Supabase kustom: WAJIB membawa kunci milik pengguna sendiri.
        // DILARANG keras memasangkan SUPABASE_SERVICE_ROLE_KEY server ke URL kustom (mencegah eksfiltrasi kunci).
        const userSuppliedKey = headerServiceKey || headerAnonKey;
        if (!userSuppliedKey) {
          return { url: '', key: '', isCustom: true };
        }
        return { url: check.normalized, key: userSuppliedKey, isCustom: true };
      }

      url = check.normalized;
      isCustom = true;
    }

    // Untuk proyek Supabase yang sama dengan server: gunakan headerServiceKey jika diberikan,
    // atau headerAnonKey hanya jika server tidak punya service key.
    if (headerServiceKey) {
      key = headerServiceKey;
      isCustom = true;
    } else if (!defaultSupabaseServiceKey && headerAnonKey) {
      key = headerAnonKey;
      isCustom = true;
    }
  }

  return { url, key, isCustom };
}

export function checkIsSupabaseConfigured(req?: RequestWithHeaders | null): boolean {
  const { url, key } = extractSupabaseCredentials(req);
  return Boolean(url && key);
}

// Admin Server Client (untuk API routes dengan privilege service role atau custom header)
export const getSupabaseServerClient = (req?: RequestWithHeaders | null): SupabaseClient | null => {
  const { url, key } = extractSupabaseCredentials(req);
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
};
