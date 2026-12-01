import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase';
import { decodeRecordAnalyzerMeta } from '@/lib/types';
import { getSessionFromRequest, normalizeUsername } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

// GET: Ambil daftar hasil analisis terisolasi per akun pengguna aktif
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const code = (searchParams.get('code') || '').trim().toUpperCase();
    const year = (searchParams.get('year') || '').trim();
    const session = await getSessionFromRequest(req);
    // Hanya gunakan identitas sesi terverifikasi; abaikan parameter ?owner= yang dapat dipalsukan
    const activeOwner = session ? normalizeUsername(session.username) : '';

    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Autentikasi diperlukan untuk mengakses riwayat hasil dari server.' },
        { status: 401 }
      );
    }

    const supabase = getSupabaseServerClient(req);
    if (!supabase) {
      return NextResponse.json({
        success: true,
        data: [],
        message: 'Supabase belum dikonfigurasi. Hasil baru akan muncul di browser.'
      });
    }

    let query = supabase
      .from('ced_results')
      .select('*')
      .order('created_at', { ascending: false });

    if (code) {
      query = query.ilike('company_code', `%${code}%`);
    }
    if (year) {
      query = query.eq('fiscal_year', year);
    }

    const { data, error } = await query;

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    const unpackedData = Array.isArray(data) ? data.map(row => decodeRecordAnalyzerMeta(row)) : [];

    // Isolasi ketat per akun terverifikasi (Invarian I9)
    const isolatedData = unpackedData.filter(
      row => normalizeUsername(row.owner_username) === activeOwner
    );

    return NextResponse.json({
      success: true,
      data: isolatedData
    });
  } catch (err: any) {
    return NextResponse.json({
      success: false,
      error: err?.message || 'Gagal memuat hasil.'
    }, { status: 500 });
  }
}

// DELETE: Hapus baris hasil berdasarkan ID atau (company_code + fiscal_year)
export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const code = searchParams.get('code');
    const year = searchParams.get('year');
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Autentikasi diperlukan untuk menghapus data.' },
        { status: 401 }
      );
    }
    const activeOwner = normalizeUsername(session.username);

    const supabase = getSupabaseServerClient(req);
    if (!supabase) {
      return NextResponse.json({
        success: false,
        error: 'Supabase belum dikonfigurasi.'
      }, { status: 400 });
    }

    if (id) {
      const { data: existingRow } = await supabase
        .from('ced_results')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!existingRow) {
        return NextResponse.json({ success: false, error: 'Data tidak ditemukan.' }, { status: 404 });
      }
      const decoded = decodeRecordAnalyzerMeta(existingRow);
      const rowOwner = normalizeUsername(decoded.owner_username);
      if (rowOwner !== activeOwner) {
        return NextResponse.json(
          { success: false, error: 'Anda tidak memiliki akses untuk menghapus data milik akun lain.' },
          { status: 403 }
        );
      }
      const { error } = await supabase.from('ced_results').delete().eq('id', id);
      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
    } else if (code && year) {
      // Verifikasi kepemilikan sebelum hapus berdasarkan (company_code + fiscal_year)
      const { data: matchingRows, error: fetchErr } = await supabase
        .from('ced_results')
        .select('*')
        .eq('company_code', code.toUpperCase())
        .eq('fiscal_year', year);
      if (fetchErr) {
        return NextResponse.json({ success: false, error: fetchErr.message }, { status: 500 });
      }
      const ownedIds = (matchingRows || [])
        .filter(r => normalizeUsername(decodeRecordAnalyzerMeta(r).owner_username) === activeOwner)
        .map(r => r.id)
        .filter(Boolean);

      if (ownedIds.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Data milik akun Anda tidak ditemukan atau Anda tidak berwenang menghapusnya.' },
          { status: 403 }
        );
      }
      const { error } = await supabase.from('ced_results').delete().in('id', ownedIds);
      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
    } else {
      return NextResponse.json({
        success: false,
        error: 'Parameter ID atau (code & year) wajib disertakan.'
      }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      message: 'Data berhasil dihapus dari database.'
    });
  } catch (err: any) {
    return NextResponse.json({
      success: false,
      error: err?.message || 'Gagal menghapus data.'
    }, { status: 500 });
  }
}
