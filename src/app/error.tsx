'use client';

import React, { useEffect } from 'react';

export default function ErrorPage({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[App ErrorBoundary]', error);
  }, [error]);

  return (
    <div className="main-container" style={{ maxWidth: '680px', paddingTop: '64px' }}>
      <div className="card" style={{ borderLeft: '4px solid var(--danger)' }}>
        <h2 style={{ margin: '0 0 10px', fontSize: '20px', color: 'var(--text)' }}>
          Terjadi Kesalahan Tampilan Aplikasi
        </h2>
        <p style={{ margin: '0 0 16px', fontSize: '13.5px', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Komponen mengalami gangguan tak terduga. Data tersimpan di browser/database Anda tetap aman.
        </p>
        {error?.message && (
          <pre
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: 'var(--surface-muted)',
              border: '1px solid var(--border)',
              fontSize: '12px',
              color: 'var(--danger)',
              overflowX: 'auto',
              marginBottom: '16px'
            }}
          >
            {error.message}
          </pre>
        )}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={() => reset()}>
            Muat Ulang Modul
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              if (typeof window !== 'undefined') window.location.href = '/';
            }}
          >
            Kembali ke Beranda
          </button>
        </div>
      </div>
    </div>
  );
}
