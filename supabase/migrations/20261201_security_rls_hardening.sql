-- ============================================================
-- Non-Destructive Security & RLS Hardening Migration
-- Date: 2026-12-01
-- Target: Supabase PostgreSQL (ANALYZER / analyzerpdf)
-- Purpose:
--   1. Revoke anonymous/authenticated direct access to credential
--      tables (public.app_users & public.app_settings). All access
--      must pass through Next.js API routes using service_role.
--   2. Lock down public.ced_heartbeat writes to service_role and
--      SECURITY DEFINER keepalive_ping() with explicit search_path.
--   3. Preserve existing rows (ZERO DROP / ZERO TRUNCATE).
-- IMPORTANT: Ensure SUPABASE_SERVICE_ROLE_KEY is set on Vercel before
-- applying this migration in Supabase SQL Editor.
-- ============================================================

-- 1. Lock down public.app_users (contains password_hash & settings_encrypted)
REVOKE ALL ON TABLE public.app_users FROM anon, authenticated;
GRANT ALL ON TABLE public.app_users TO postgres, service_role;

ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "App Server Access Users" ON public.app_users;
DROP POLICY IF EXISTS "Service Role Only App Users" ON public.app_users;
CREATE POLICY "Service Role Only App Users"
  ON public.app_users
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 2. Lock down public.app_settings (contains user_account:* & user_settings:* fallbacks)
REVOKE ALL ON TABLE public.app_settings FROM anon, authenticated;
GRANT ALL ON TABLE public.app_settings TO postgres, service_role;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public Access App Settings" ON public.app_settings;
DROP POLICY IF EXISTS "Service Role Only App Settings" ON public.app_settings;
CREATE POLICY "Service Role Only App Settings"
  ON public.app_settings
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 3. Restrict public.ced_results to server-managed service_role access
--    (Next.js /api/results & /api/analyze enforce per-account isolation)
REVOKE ALL ON TABLE public.ced_results FROM anon, authenticated;
GRANT ALL ON TABLE public.ced_results TO postgres, service_role;

ALTER TABLE public.ced_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public All Access" ON public.ced_results;
DROP POLICY IF EXISTS "Public Select CED Results" ON public.ced_results;
DROP POLICY IF EXISTS "Public Insert CED Results" ON public.ced_results;
DROP POLICY IF EXISTS "Public Update CED Results" ON public.ced_results;
DROP POLICY IF EXISTS "Public Delete CED Results" ON public.ced_results;
DROP POLICY IF EXISTS "Service Role Only CED Results" ON public.ced_results;
CREATE POLICY "Service Role Only CED Results"
  ON public.ced_results
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 4. Restrict public.ced_heartbeat direct table mutation; allow keepalive_ping() RPC
REVOKE ALL ON TABLE public.ced_heartbeat FROM anon, authenticated;
GRANT ALL ON TABLE public.ced_heartbeat TO postgres, service_role;

ALTER TABLE public.ced_heartbeat ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public Access Heartbeat" ON public.ced_heartbeat;
DROP POLICY IF EXISTS "Service Role Only Heartbeat" ON public.ced_heartbeat;
CREATE POLICY "Service Role Only Heartbeat"
  ON public.ced_heartbeat
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 5. Harden SECURITY DEFINER RPC with fixed search_path
CREATE OR REPLACE FUNCTION public.keepalive_ping()
RETURNS TABLE(last_ping TIMESTAMPTZ, ping_count BIGINT, status TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    INSERT INTO public.ced_heartbeat (id, last_ping, ping_count, status)
    VALUES ('primary', NOW(), 1, 'active_keepalive')
    ON CONFLICT (id) DO UPDATE
    SET last_ping = NOW(),
        ping_count = public.ced_heartbeat.ping_count + 1,
        status = 'active_keepalive'
    RETURNING public.ced_heartbeat.last_ping, public.ced_heartbeat.ping_count, public.ced_heartbeat.status;
END;
$$;

REVOKE ALL ON FUNCTION public.keepalive_ping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.keepalive_ping() TO service_role;

-- 6. Optional performance indexes for frequent filters
CREATE INDEX IF NOT EXISTS idx_ced_results_fiscal_year ON public.ced_results(fiscal_year);
CREATE INDEX IF NOT EXISTS idx_app_users_id ON public.app_users(id);
