// Minimal test harness shared by `node --test tests/` and the browser runner tests/index.html.
// In Node it hands over to node:test / node:assert; in the browser it collects results.
const isNode = typeof process !== 'undefined' && !!(process.versions && process.versions.node);

export const results = [];
let nodeTest = null;
let nodeAssert = null;
if (isNode) {
  nodeTest = (await import('node:test')).test;
  nodeAssert = (await import('node:assert/strict')).default;
}

class AssertionError extends Error {}

function fmt(v) { try { return JSON.stringify(v); } catch (e) { return String(v); } }
function deepEq(a, b) { return fmt(a) === fmt(b); }

export const assert = nodeAssert || {
  equal(a, b, msg) { if (a !== b) throw new AssertionError((msg ? msg + ': ' : '') + fmt(a) + ' !== ' + fmt(b)); },
  deepEqual(a, b, msg) { if (!deepEq(a, b)) throw new AssertionError((msg ? msg + ': ' : '') + fmt(a) + ' ≠ ' + fmt(b)); },
  ok(v, msg) { if (!v) throw new AssertionError(msg || 'expected truthy, got ' + fmt(v)); },
  notEqual(a, b, msg) { if (a === b) throw new AssertionError((msg ? msg + ': ' : '') + 'both ' + fmt(a)); },
};

const pending = [];
export function test(name, fn) {
  if (nodeTest) return nodeTest(name, fn);
  const p = (async () => {
    try { await fn(); results.push({ name, ok: true }); }
    catch (e) { results.push({ name, ok: false, error: e && e.message ? e.message : String(e) }); }
  })();
  pending.push(p);
  return p;
}

/** Browser only: wait for every registered test. */
export async function done() { await Promise.all(pending); return results; }
