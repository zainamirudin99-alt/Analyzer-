import React from 'react';

export default function Loading() {
  return (
    <div
      className="main-container"
      role="status"
      aria-live="polite"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px', paddingTop: '36px' }}
    >
      <div className="card" style={{ padding: '24px' }}>
        <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text)' }}>
          Memuat ANALYZER(?) ...
        </div>
        <p style={{ marginTop: '6px', fontSize: '13px', color: 'var(--text-secondary)' }}>
          Menyiapkan ruang kerja analisis dokumen AI, regresi statistik, dan ekonometrika data panel.
        </p>
      </div>
    </div>
  );
}
