// Shared helpers for the Edge Functions: CORS, JSON responses, service-role client,
// caller authentication (JWT → user → active profile).
// Keys come only from the function environment that Supabase injects; nothing is
// stored in the repository.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.1';

const ALLOWED_ORIGINS = [
  'https://tarasolenchyn.github.io',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
];

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

export function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/** Service-role client (bypasses RLS). Legacy env name first, new secret keys as fallback. */
export function adminClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  let key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!key) {
    try { key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? ''; } catch { key = ''; }
  }
  if (!url || !key) throw new Error('function environment is missing SUPABASE_URL / service key');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type Caller = {
  admin: SupabaseClient;
  userId: string;
  profile: { id: string; status: string; tz: string; daily_new_limit: number; local_migrated_at: string | null };
};

/** Verify the caller's access token with Supabase Auth and require an active profile. */
export async function authenticate(req: Request): Promise<Caller | { error: string; status: number }> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.replace(/^Bearer\s+/i, '').trim();
  if (!token) return { error: 'not_signed_in', status: 401 };
  const admin = adminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return { error: 'not_signed_in', status: 401 };
  const { data: profile, error: pErr } = await admin
    .from('profiles')
    .select('id, status, tz, daily_new_limit, local_migrated_at')
    .eq('id', data.user.id)
    .maybeSingle();
  if (pErr) return { error: 'profile_unavailable', status: 500 };
  if (!profile) return { error: 'no_profile', status: 403 };
  if (profile.status !== 'active') return { error: 'account_inactive', status: 403 };
  return { admin, userId: data.user.id, profile };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
