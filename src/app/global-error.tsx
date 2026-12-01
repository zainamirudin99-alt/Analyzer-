'use client';

import React from 'react';

export default function GlobalError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="id">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: '40px 20px', background: '#0b1220', color: '#f1f5f9' }}>
        <div style={{ maxWidth: '640px', margin: '0 auto', background: '#111827', border: '1px solid #263449', borderRadius: '14px', padding: '24px' }}>
          <h2 style={{ margin: '0 0 10px' }}>ANALYZER(?) — Pemulihan Gangguan Sistem</h2>
          <p style={{ color: '#cbd5e1', fontSize: '14px', lineHeight: 1.6 }}>
            Terjadi kesalahan fatal pada tingkat aplikasi. Silakan muat ulang halaman untuk melanjutkan.
          </p>
          {error?.message && (
            <pre style={{ padding: '10px', borderRadius: '8px', background: '#050811', color: '#fb7185', fontSize: '12px', overflowX: 'auto' }}>
              {error.message}
            </pre>
          )}
          <button
            type="button"
            onClick={() => reset()}
            style={{
              marginTop: '14px',
              padding: '10px 18px',
              borderRadius: '8px',
              border: 'none',
              background: '#2563eb',
              color: '#ffffff',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            Coba Lagi
          </button>
        </div>
      </body>
    </html>
  );
}
