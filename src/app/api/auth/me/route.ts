import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse, clearSessionCookie, findUserById, getSessionFromRequest } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ success: false, user: null }, { status: 401 });
    }
    const user = await findUserById(session.uid, session.username);

    // Jika Supabase utama terkonfigurasi dan user tidak ditemukan di DB maupun local store,
    // tolak sesi yang telah dicabut/dihapus daripada merekonstruksi akun kosong.
    const { getSupabaseServerClient, isSupabaseServerConfigured } = await import('@/lib/supabase');
    const supabase = isSupabaseServerConfigured ? getSupabaseServerClient() : null;

    if (!user && supabase) {
      const res = NextResponse.json({ success: false, user: null, error: 'Akun tidak ditemukan.' }, { status: 401 });
      return clearSessionCookie(res);
    }

    // Self-heal aman: hanya sinkronkan ke public.app_users jika user memang punya password_hash sah
    if (user && user.password_hash && supabase) {
      try {
        const { data: existingById } = await supabase
          .from('app_users')
          .select('id')
          .eq('id', user.id)
          .maybeSingle();

        const { data: existingByName } = !existingById
          ? await supabase
              .from('app_users')
              .select('id')
              .eq('username', user.username)
              .maybeSingle()
          : { data: existingById };

        if (!existingById && !existingByName) {
          await supabase.from('app_users').upsert({
            id: user.id,
            username: user.username,
            password_hash: user.password_hash,
            settings_encrypted: user.settings_encrypted || null
          }, { onConflict: 'username' });
        }
      } catch (healErr) {
        console.warn('[auth/me self-heal notice]:', healErr);
      }
    }

    const resolvedUser = user || { id: session.uid, username: session.username };
    return NextResponse.json({
      success: true,
      user: { id: resolvedUser.id, username: resolvedUser.username }
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
