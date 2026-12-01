// ============================================================
// Shared SSRF & External URL Guard (HTTPS-only, Private IP Block)
// ============================================================

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

function isPrivateOrReservedIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some(n => n < 0 || n > 255)) return true;

  const [a, b] = nums;
  if (a === 0) return true;                          // 0.0.0.0/8
  if (a === 10) return true;                         // 10.0.0.0/8
  if (a === 127) return true;                        // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true;           // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;  // 172.16.0.0/12
  if (a === 192 && b === 168) return true;           // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true;                         // Multicast / reserved
  return false;
}

function isPrivateOrReservedIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host.includes(':')) return false;
  if (host === '::' || host === '::1') return true;
  if (host.startsWith('fc') || host.startsWith('fd')) return true;     // ULA fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;                    // link-local fe80::/10
  if (/^fe[c-f][0-9a-f]:/.test(host)) return true;                     // deprecated site-local fec0::/10
  if (host.startsWith('ff')) return true;                              // multicast ff00::/8
  if (host.startsWith('64:ff9b::') || host.startsWith('64:ff9b:1::')) return true; // NAT64 RFC 6052 / 8215
  if (host.startsWith('::ffff:0:')) return true;                       // IPv4-translated RFC 2765
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice(7);
    if (isPrivateOrReservedIpv4(mapped)) return true;
    // Also block hex-encoded IPv4-mapped IPv6 addresses
    if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(mapped)) return true;
  }
  return false;
}

export function isBlockedInternalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  // Block single-integer / hex / octal IP representations (e.g. 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) return true;
  if (isPrivateOrReservedIpv4(host)) return true;
  if (isPrivateOrReservedIpv6(host)) return true;
  return false;
}

export function validateExternalHttpsUrl(
  rawUrl: string,
  options?: { allowSubdomainOf?: string[]; allowCustomPort?: boolean }
): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'URL tidak boleh kosong.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Format URL tidak valid.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'URL wajib menggunakan protokol https://.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URL dengan kredensial userinfo tidak diizinkan.' };
  }

  if (!options?.allowCustomPort && parsed.port && parsed.port !== '443') {
    return { valid: false, error: 'Port kustom tidak diizinkan demi keamanan SSRF.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (isBlockedInternalHost(host)) {
    return { valid: false, error: `Host internal/privat '${host}' ditolak demi perlindungan SSRF.` };
  }

  if (options?.allowSubdomainOf && options.allowSubdomainOf.length > 0) {
    const allowed = options.allowSubdomainOf.some(
      domain => host === domain || host.endsWith(`.${domain}`)
    );
    if (!allowed) {
      return {
        valid: false,
        error: `Host '${host}' berada di luar domain resmi yang diizinkan (${options.allowSubdomainOf.join(', ')}).`
      };
    }
  }

  return { valid: true, normalized: parsed.toString().replace(/\/+$/, '') };
}

/**
 * Resolves DNS for a validated external HTTPS URL and rejects hostnames
 * that resolve to loopback, link-local, RFC1918, or reserved IPv4/IPv6 ranges
 * (mitigates DNS-rebinding / nip.io SSRF bypasses).
 */
export async function assertExternalUrlDnsSafe(
  rawUrl: string
): Promise<{ valid: boolean; error?: string }> {
  const baseCheck = validateExternalHttpsUrl(rawUrl);
  if (!baseCheck.valid || !baseCheck.normalized) return baseCheck;
  if (typeof window !== 'undefined') {
    return { valid: true };
  }
  try {
    const parsed = new URL(baseCheck.normalized);
    const dnsPromisesMod = 'dns/promises';
    const { lookup } = (await import(/* webpackIgnore: true */ dnsPromisesMod)) as typeof import('dns/promises');
    const records = await lookup(parsed.hostname, { all: true });
    if (!records || records.length === 0) {
      return { valid: false, error: `Host '${parsed.hostname}' tidak dapat diresolusi via DNS.` };
    }
    for (const rec of records) {
      if (isBlockedInternalHost(rec.address)) {
        return {
          valid: false,
          error: `Host '${parsed.hostname}' meresolusi ke alamat IP privat/internal yang diblokir demi proteksi SSRF.`
        };
      }
    }
    return { valid: true };
  } catch (err: any) {
    return {
      valid: false,
      error: `Gagal memverifikasi DNS host eksternal: ${err?.code || err?.message || 'DNS error'}`
    };
  }
}

export function isAllowedGoogleExportHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (
    host === 'docs.google.com' ||
    host === 'drive.google.com' ||
    host === 'accounts.google.com' ||
    host === 'googleusercontent.com'
  ) {
    return true;
  }
  return (
    host.endsWith('.googleusercontent.com') ||
    host.endsWith('.docs.google.com') ||
    host.endsWith('.drive.google.com')
  );
}

export async function readResponseBufferWithLimit(
  response: Response,
  maxBytes: number
): Promise<{ ok: boolean; buffer?: Buffer; error?: string }> {
  const contentLength = response.headers.get('content-length');
  if (contentLength && Number.parseInt(contentLength, 10) > maxBytes) {
    return { ok: false, error: `Ukuran file melebihi batas maksimal ${Math.round(maxBytes / (1024 * 1024))} MB.` };
  }

  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      return { ok: false, error: `Ukuran file melebihi batas maksimal ${Math.round(maxBytes / (1024 * 1024))} MB.` };
    }
    return { ok: true, buffer: buf };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, error: `Ukuran file melebihi batas maksimal ${Math.round(maxBytes / (1024 * 1024))} MB.` };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return { ok: true, buffer: Buffer.concat(chunks.map(c => Buffer.from(c))) };
}
