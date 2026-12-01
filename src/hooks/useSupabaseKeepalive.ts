import { useEffect, useRef } from 'react';

/**
 * useSupabaseKeepalive
 * 
 * Silent client-side background heartbeat.
 * Melakukan ping ringan periodik ke /api/cron/keepalive saat aplikasi dibuka di tab browser.
 * Berjalan tanpa memblokir rendering UI dan sepenuhnya aman dari error/offline.
 */
export function useSupabaseKeepalive(intervalMs: number = 6 * 60 * 60 * 1000) {
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    const STORAGE_KEY = 'analyzer_last_keepalive_ts';

    const triggerPing = async () => {
      try {
        if (typeof window !== 'undefined') {
          const last = Number(localStorage.getItem(STORAGE_KEY) || '0');
          if (Date.now() - last < intervalMs) return;
          localStorage.setItem(STORAGE_KEY, String(Date.now()));
        }
        await fetch('/api/cron/keepalive', {
          method: 'GET',
          headers: { 'x-client-heartbeat': 'web-browser' },
          cache: 'no-store'
        });
      } catch {
        // Silently ignore network errors so user experience is never disturbed
      }
    };

    // Ping pasif maksimal 1x per interval (default 6 jam) agar hemat kuota Vercel Free
    const initialTimer = setTimeout(() => {
      if (isMountedRef.current) {
        triggerPing();
      }
    }, 5000);

    return () => {
      isMountedRef.current = false;
      clearTimeout(initialTimer);
    };
  }, [intervalMs]);
}
