// Auth state: session, user and own profile. UI convenience only;
// every read and write is checked again by RLS in the database.
import { supabase } from './supabase.js';

const state = { ready: false, session: null, user: null, profile: null, profileError: null };
const listeners = new Set();

export const PROFILE_FIELDS = 'id, display_name, role, status, leaderboard_visible, corpus_size, ui_language, translation_language, daily_new_limit, daily_goal, tz, local_migrated_at, created_at';
// Columns a user may write (matches the column grants in the profiles migration).
export const EDITABLE = ['display_name', 'leaderboard_visible', 'corpus_size', 'ui_language', 'translation_language', 'daily_new_limit', 'daily_goal', 'tz', 'prefs'];

export function getState() { return state; }
export function isLoggedIn() { return !!state.session; }
export function isAdminHint() { return !!(state.profile && state.profile.role === 'admin' && state.profile.status === 'active'); }

/** fn({ userChanged }) is called after every auth or profile change. */
export function onAuthChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(userChanged) { listeners.forEach(fn => { try { fn({ userChanged }); } catch (e) { console.error(e); } }); }

export async function loadProfile() {
  if (!state.user) { state.profile = null; return null; }
  const { data, error } = await supabase.from('profiles').select(PROFILE_FIELDS).eq('id', state.user.id).maybeSingle();
  state.profileError = error || (data ? null : { code: 'PGRST116' });
  state.profile = data || null;
  return state.profile;
}

async function applySession(session) {
  const prevId = state.user ? state.user.id : null;
  state.session = session || null;
  state.user = session ? session.user : null;
  const userChanged = (state.user ? state.user.id : null) !== prevId;
  if (userChanged) {
    state.profile = null;
    if (state.user) await loadProfile();
  }
  return userChanged;
}

export async function initAuth({ onRecovery } = {}) {
  const { data } = await supabase.auth.getSession();
  await applySession(data.session);
  state.ready = true;
  supabase.auth.onAuthStateChange((event, session) => {
    // Never await Supabase calls inside this callback (supabase-js lock); defer.
    setTimeout(async () => {
      if (event === 'INITIAL_SESSION') return;
      if (event === 'PASSWORD_RECOVERY' && onRecovery) onRecovery();
      const changed = await applySession(session);
      emit(changed);
    }, 0);
  });
}

export async function updateProfile(patch) {
  const clean = {};
  for (const k of EDITABLE) if (k in patch) clean[k] = patch[k];
  const { data, error } = await supabase.from('profiles').update(clean).eq('id', state.user.id).select(PROFILE_FIELDS).maybeSingle();
  if (error) throw error;
  if (!data) throw { code: '42501' }; // RLS filtered the row (e.g. deactivated account)
  state.profile = data;
  emit(false);
  return data;
}

/** Sign out on this device only, so other browsers stay logged in. */
export async function signOut() {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) console.warn(error);
}
