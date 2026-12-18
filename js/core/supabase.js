// Supabase client and auth helpers. The only place that imports supabase-js.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js';

// Captured before the client reads and clears #access_token=… (default Supabase links).
const INITIAL_HASH = location.hash;

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // Our own email templates use ?token_hash=…&type=… (handled by consumeAuthLink).
    // Default Supabase links put tokens in the #hash; supabase-js reads and clears them.
    detectSessionInUrl: true,
    flowType: 'implicit',
    storageKey: 'dwl.auth',
  },
});

/** The app's base URL (no query, no hash): target of email links. Must be in the redirect allow list. */
export function appUrl() {
  return location.origin + location.pathname;
}

const OTP_TYPES = ['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email'];

/**
 * Consume ?token_hash=…&type=… from an email link before the router starts.
 * Returns { type, error } or null when the URL carries no auth link.
 */
export async function consumeAuthLink() {
  const q = new URLSearchParams(location.search);
  const tokenHash = q.get('token_hash');
  const type = q.get('type');
  if (!tokenHash || !type) return null;

  // Remove the token from the address bar and history right away.
  q.delete('token_hash'); q.delete('type');
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);

  if (!OTP_TYPES.includes(type)) return { type, error: { code: 'bad_link' } };
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  return { type, error };
}

/**
 * Error from a default (non-token_hash) Supabase link, e.g.
 * #error=access_denied&error_code=otp_expired&error_description=…
 */
export function consumeHashError() {
  const h = location.hash.slice(1);
  if (!/(^|&)error(_code)?=/.test(h)) return null;
  const p = new URLSearchParams(h);
  history.replaceState(null, '', location.pathname + location.search);
  return { code: p.get('error_code') || p.get('error') || 'unknown', message: p.get('error_description') || '' };
}

/** Type of a default-template link that arrived as #access_token=…&type=… (null otherwise). */
export function hashLinkType() {
  if (!/(^#|&)access_token=/.test(INITIAL_HASH)) return null;
  const type = new URLSearchParams(INITIAL_HASH.slice(1)).get('type') || 'signup';
  if (/(^#|&)access_token=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  return type;
}
