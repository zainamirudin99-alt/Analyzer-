import React from 'react';
import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="main-container" style={{ maxWidth: '620px', paddingTop: '64px' }}>
      <div className="card" style={{ textAlign: 'center', padding: '32px 24px' }}>
        <div style={{ fontSize: '42px', fontWeight: 900, color: 'var(--primary)', lineHeight: 1 }}>404</div>
        <h2 style={{ margin: '12px 0 8px', fontSize: '20px', color: 'var(--text)' }}>
          Halaman Tidak Ditemukan
        </h2>
        <p style={{ margin: '0 0 20px', fontSize: '13.5px', color: 'var(--text-secondary)' }}>
          Rute yang diminta tidak tersedia pada aplikasi ANALYZER(?).
        </p>
        <Link href="/" className="btn btn-primary">
          Kembali ke Beranda
        </Link>
      </div>
    </div>
  );
}
