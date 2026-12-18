// Edge Function submit-review (ADR 0005): the only scheduler for signed-in users.
// POST { reviews: [ { client_review_id, vocab_id, rating 1–4, reviewed_at, typed_answer?,
//                     was_correct?, answer_mode } ] }  (1–100 items, processed in order)
// → { results: [ { client_review_id, status: ok | duplicate | conflict | invalid | error,
//                  reason?, card?, reviewed_at? } ] }
// Per item: load the card, clamp reviewed_at to [last_review or now − 7 days, now],
// ts-fsrs next(), then apply_review() (one transaction, optimistic lock on reps,
// idempotent by client_review_id). On a lock conflict the card is reloaded once.
import { fsrs, generatorParameters, createEmptyCard } from 'npm:ts-fsrs@5.4.2';
import { fsrsParams } from '../_shared/fsrs-params.js';
import { cardFromRow, cardToJson } from '../_shared/cards.js';
import { authenticate, corsHeaders, json, UUID_RE } from '../_shared/edge.ts';

const scheduler = fsrs(generatorParameters(fsrsParams()));
const MAX_BATCH = 100;
const BACKDATE_MS = 7 * 86400000;
const MODES = ['typed', 'voice', 'none'];

type Review = {
  client_review_id: string; vocab_id: number; rating: number; reviewed_at: number;
  typed_answer: string | null; was_correct: boolean | null; answer_mode: string;
};

function validate(raw: any): Review | string {
  if (!raw || typeof raw !== 'object') return 'bad_item';
  if (typeof raw.client_review_id !== 'string' || !UUID_RE.test(raw.client_review_id)) return 'bad_client_review_id';
  const vocab = Number(raw.vocab_id);
  if (!Number.isInteger(vocab) || vocab < 1) return 'bad_vocab_id';
  const rating = Number(raw.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 4) return 'bad_rating';
  const at = Date.parse(raw.reviewed_at);
  if (Number.isNaN(at)) return 'bad_reviewed_at';
  const mode = MODES.includes(raw.answer_mode) ? raw.answer_mode : 'none';
  const typed = typeof raw.typed_answer === 'string' && raw.typed_answer.trim()
    ? raw.typed_answer.trim().slice(0, 200) : null;
  const correct = typeof raw.was_correct === 'boolean' ? raw.was_correct : null;
  return { client_review_id: raw.client_review_id.toLowerCase(), vocab_id: vocab, rating, reviewed_at: at,
    typed_answer: typed, was_correct: correct, answer_mode: mode };
}

async function processOne(admin: any, userId: string, raw: any) {
  const v = validate(raw);
  const id = raw && typeof raw.client_review_id === 'string' ? raw.client_review_id : null;
  if (typeof v === 'string') return { client_review_id: id, status: 'invalid', reason: v };

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: row, error } = await admin
      .from('user_word_progress').select('*')
      .eq('user_id', userId).eq('vocab_id', v.vocab_id).maybeSingle();
    if (error) return { client_review_id: id, status: 'error', reason: 'load_failed' };

    const now = Date.now();
    const lower = row && row.last_review ? Date.parse(row.last_review) : now - BACKDATE_MS;
    const at = new Date(Math.min(Math.max(v.reviewed_at, lower), now));
    const card = row ? cardFromRow(row) : createEmptyCard(at);
    const next = scheduler.next(card, at, v.rating as 1 | 2 | 3 | 4).card;

    const { data, error: rpcErr } = await admin.rpc('apply_review', {
      p_user: userId,
      p_vocab_id: v.vocab_id,
      p_expected_reps: row ? row.reps : 0,
      p_card: cardToJson(next),
      p_review: {
        client_review_id: v.client_review_id,
        reviewed_at: at.toISOString(),
        rating: v.rating,
        typed_answer: v.typed_answer,
        was_correct: v.was_correct,
        answer_mode: v.answer_mode,
      },
    });
    if (rpcErr) {
      return { client_review_id: id, status: rpcErr.code === '42501' ? 'forbidden' : 'error', reason: rpcErr.code || 'rpc_failed' };
    }
    if (data?.status === 'conflict' && attempt === 0) continue;
    return { client_review_id: id, status: data?.status ?? 'error', reason: data?.reason, card: data?.card ?? null,
      reviewed_at: at.toISOString() };
  }
  return { client_review_id: id, status: 'conflict' };
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);

  let caller;
  try { caller = await authenticate(req); } catch (e) { console.error(e); return json({ error: 'server_config' }, 500, cors); }
  if ('error' in caller) return json({ error: caller.error }, caller.status, cors);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'bad_json' }, 400, cors); }
  const items = Array.isArray(body?.reviews) ? body.reviews : null;
  if (!items || items.length < 1 || items.length > MAX_BATCH) return json({ error: 'bad_batch', max: MAX_BATCH }, 400, cors);

  const results = [];
  for (const raw of items) {
    const r = await processOne(caller.admin, caller.userId, raw);
    results.push(r);
    if (r.status === 'forbidden') break; // account deactivated meanwhile
  }
  return json({ results }, 200, cors);
});
