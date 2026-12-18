// Edge Function import-local-progress (ARCHITECTURE §2.6, ADR 0005): one-time import of
// a device's offline progress into the signed-in account. Awards no points.
// POST {
//   leitner: { progress: { [id]: { s, d, f, first } }, intervals: [6 numbers], newPerDay? },
//   log:     [ { vocab_id, rating 1–4, reviewed_at } ]   // anonymous ts-fsrs review log
// }
// The server never trusts local cards: Leitner stages are mapped with the documented
// mapping (supabase/functions/_shared/cards.js), anonymous logs are replayed through
// ts-fsrs (starting from the mapped Leitner card when there is one). apply_migration()
// writes the cards with source = 'migration' (existing server cards are kept) and sets
// profiles.local_migrated_at, so it runs once per account.
import { fsrs, generatorParameters, createEmptyCard } from 'npm:ts-fsrs@5.4.2';
import { fsrsParams } from '../_shared/fsrs-params.js';
import { cardFromRow, cardToJson, leitnerCards, CUSTOM_ID_BASE, validTz } from '../_shared/cards.js';
import { authenticate, corsHeaders, json } from '../_shared/edge.ts';

const scheduler = fsrs(generatorParameters(fsrsParams()));
const MAX_LEITNER = 20000;
const MAX_LOG = 50000;

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);

  let caller;
  try { caller = await authenticate(req); } catch (e) { console.error(e); return json({ error: 'server_config' }, 500, cors); }
  if ('error' in caller) return json({ error: caller.error }, caller.status, cors);
  if (caller.profile.local_migrated_at) {
    return json({ status: 'already', at: caller.profile.local_migrated_at }, 409, cors);
  }

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'bad_json' }, 400, cors); }
  const leitner = body?.leitner && typeof body.leitner === 'object' ? body.leitner : {};
  const progress = leitner.progress && typeof leitner.progress === 'object' ? leitner.progress : {};
  const log = Array.isArray(body?.log) ? body.log : [];
  if (Object.keys(progress).length > MAX_LEITNER || log.length > MAX_LOG) {
    return json({ error: 'too_large', max_leitner: MAX_LEITNER, max_log: MAX_LOG }, 413, cors);
  }

  const tz = validTz(caller.profile.tz) ? caller.profile.tz : 'Europe/Berlin';
  const now = Date.now();
  const cards = leitnerCards(progress, leitner.intervals, tz);
  const fromLeitner = cards.size;

  // Group the anonymous review log by word, oldest first.
  const byWord = new Map<number, { t: number; rating: number }[]>();
  for (const e of log) {
    const id = Number(e?.vocab_id);
    const rating = Number(e?.rating);
    const t = Date.parse(e?.reviewed_at);
    if (!Number.isInteger(id) || id < 1 || id > CUSTOM_ID_BASE) continue;
    if (!Number.isInteger(rating) || rating < 1 || rating > 4 || Number.isNaN(t)) continue;
    if (!byWord.has(id)) byWord.set(id, []);
    byWord.get(id)!.push({ t: Math.min(t, now), rating });
  }

  let replayed = 0;
  for (const [id, entries] of byWord) {
    entries.sort((a, b) => a.t - b.t);
    const start = cards.get(id);
    let card = start ? cardFromRow(start) : createEmptyCard(new Date(entries[0].t));
    let last = start ? Date.parse(start.last_review) : -Infinity;
    const first = start ? start.first_reviewed_at : new Date(entries[0].t).toISOString();
    for (const e of entries) {
      const t = Math.min(Math.max(e.t, last), now);
      card = scheduler.next(card, new Date(t), e.rating as 1 | 2 | 3 | 4).card;
      last = t;
    }
    cards.set(id, { ...cardToJson(card), first_reviewed_at: first });
    replayed++;
  }

  const newPerDay = Number(leitner.newPerDay);
  const { data, error } = await caller.admin.rpc('apply_migration', {
    p_user: caller.userId,
    p_cards: [...cards].map(([vocab_id, c]) => ({ vocab_id, ...c })),
    p_new_limit: Number.isFinite(newPerDay) && newPerDay > 0 ? Math.round(newPerDay) : null,
  });
  if (error) {
    console.error('apply_migration', error);
    return json({ error: error.code === '42501' ? 'account_inactive' : 'import_failed' }, error.code === '42501' ? 403 : 500, cors);
  }
  if (data?.status === 'already') return json(data, 409, cors);
  return json({ ...data, from_leitner: fromLeitner, replayed_words: replayed }, 200, cors);
});
