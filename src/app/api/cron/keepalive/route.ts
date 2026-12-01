import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { getSupabaseServerClient, isSupabaseServerConfigured } from '../../../../lib/supabase';
import { getSessionFromRequest } from '../../../../lib/auth-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

async function isAuthorizedCronRequest(req: NextRequest): Promise<boolean> {
  const configuredSecret = (process.env.CRON_SECRET || '').trim();
  const authHeader = req.headers.get('authorization') || '';
  if (configuredSecret) {
    const expected = `Bearer ${configuredSecret}`;
    const a = Buffer.from(authHeader);
    const b = Buffer.from(expected);
    if (a.length === b.length && timingSafeEqual(a, b)) {
      return true;
    }
    // Izinkan juga pengguna terautentikasi untuk silent heartbeat browser tanpa membocorkan CRON_SECRET
    const session = await getSessionFromRequest(req);
    return Boolean(session);
  }
  if (process.env.NODE_ENV === 'production') {
    // Fail-closed di produksi jika CRON_SECRET belum diset, kecuali sesi terautentikasi
    const session = await getSessionFromRequest(req);
    return Boolean(session);
  }
  return true;
}

/**
 * Keep-Alive Cron Endpoint untuk Mencegah Supabase Free Tier Hibernasi / Pause
 * Mendukung GET dan POST. Dipanggil oleh Vercel Cron, GitHub Actions, dan Client Silent Heartbeat.
 */
async function executeKeepalive() {
  const timestamp = new Date().toISOString();

  if (!isSupabaseServerConfigured) {
    return NextResponse.json({
      success: true,
      message: 'Keepalive dijalankan dalam mode lokal (Supabase belum dikonfigurasi di environment).',
      timestamp,
      data: { status: 'mock_local', ping_count: 1 }
    });
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({
      success: true,
      message: 'Supabase client tidak aktif atau belum siap.',
      timestamp
    });
  }

  try {
    // 1. Coba panggil RPC keepalive_ping() jika sudah dibuat
    const { data: rpcData, error: rpcError } = await supabase.rpc('keepalive_ping');
    if (!rpcError && rpcData && rpcData.length > 0) {
      return NextResponse.json({
        success: true,
        method: 'rpc',
        message: 'Supabase Keepalive via RPC berhasil! Database aktif & terlindungi dari pause 🟢',
        timestamp,
        data: rpcData[0]
      });
    }

    // 2. Fallback: Upsert langsung ke tabel ced_heartbeat
    const { data: upsertData, error: upsertError } = await supabase
      .from('ced_heartbeat')
      .upsert({
        id: 'primary',
        last_ping: timestamp,
        status: 'active_keepalive'
      })
      .select('last_ping, ping_count, status')
      .single();

    if (!upsertError && upsertData) {
      return NextResponse.json({
        success: true,
        method: 'upsert',
        message: 'Supabase Keepalive via Upsert tabel ced_heartbeat berhasil dieksekusi 🟢',
        timestamp,
        data: upsertData
      });
    }

    // 3. Fallback terakhir: Query baca ringan ke ced_results jika tabel ced_heartbeat belum ada
    const { error: queryError } = await supabase.from('ced_results').select('id').limit(1);
    if (!queryError) {
      return NextResponse.json({
        success: true,
        method: 'fallback_read',
        message: 'Keepalive ping via fallback query berhasil dieksekusi! Database tetap aktif 🟢',
        timestamp
      });
    }

    return NextResponse.json({
      success: false,
      message: 'Gagal mengeksekusi keepalive query di Supabase.',
      timestamp,
      error: upsertError?.message || queryError?.message
    }, { status: 500 });
  } catch (err: any) {
    console.error('[Keepalive Error]:', err);
    return NextResponse.json({
      success: false,
      error: err?.message || 'Gagal mengeksekusi keepalive query.'
    }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  if (!(await isAuthorizedCronRequest(req))) {
    return NextResponse.json({ success: false, error: 'Unauthorized cron request.' }, { status: 401 });
  }
  return executeKeepalive();
}

export async function POST(req: NextRequest) {
  if (!(await isAuthorizedCronRequest(req))) {
    return NextResponse.json({ success: false, error: 'Unauthorized cron request.' }, { status: 401 });
  }
  return executeKeepalive();
}
