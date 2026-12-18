// Small DOM helpers shared by the new modules.

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer;
export function toast(msg, ms = 3200) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/** One-shot message carried across a navigation (e.g. "link expired" shown on the login page). */
const FLASH_KEY = 'dwl.flash';
export function setFlash(kind, text) {
  try { sessionStorage.setItem(FLASH_KEY, JSON.stringify({ kind, text })); } catch (e) { /* ignore */ }
}
export function takeFlash() {
  try {
    const v = sessionStorage.getItem(FLASH_KEY);
    sessionStorage.removeItem(FLASH_KEY);
    return v ? JSON.parse(v) : null;
  } catch (e) { return null; }
}

/** Render a message box (kind: 'error' | 'ok' | 'info') into el, or clear it. */
export function showMsg(el, kind, text) {
  if (!el) return;
  if (!text) { el.hidden = true; el.textContent = ''; return; }
  el.className = 'msg msg-' + kind;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = text;
  el.hidden = false;
}

/** Disable a form's controls while an async action runs. */
export async function busy(form, fn) {
  const controls = [...form.querySelectorAll('button, input, select, textarea')];
  const was = controls.map(c => c.disabled);
  controls.forEach(c => { c.disabled = true; });
  form.setAttribute('aria-busy', 'true');
  try { return await fn(); } finally {
    controls.forEach((c, i) => { c.disabled = was[i]; });
    form.removeAttribute('aria-busy');
  }
}
