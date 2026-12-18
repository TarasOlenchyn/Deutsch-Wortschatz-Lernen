// The only import of ts-fsrs in the browser (ADR 0002). Parameters come from the module the
// Edge Functions use (supabase/functions/_shared/fsrs-params.js), so previews and anonymous
// scheduling match the server. With fuzz on, the server's interval may differ by about a
// day: previews are shown with "≈".
import { fsrs, generatorParameters, createEmptyCard } from 'ts-fsrs';
import { fsrsParams, LEARNED_STABILITY } from '../../supabase/functions/_shared/fsrs-params.js';
import { cardFromRow, cardToJson } from '../../supabase/functions/_shared/cards.js';

export const scheduler = fsrs(generatorParameters(fsrsParams()));
export { LEARNED_STABILITY };

/**
 * Next card for a rating. `card` is a stored JSON card (ISO dates) or null for a new word.
 * Returns a JSON card; first_reviewed_at is carried over (or set for a new word).
 */
export function next(card, at, rating) {
  const base = card ? cardFromRow(card) : createEmptyCard(at);
  const out = cardToJson(scheduler.next(base, at, rating).card);
  out.first_reviewed_at = (card && card.first_reviewed_at) || at.toISOString();
  return out;
}

/** Due date per rating 1–4, for the interval preview on the rating buttons. */
export function preview(card, at) {
  const base = card ? cardFromRow(card) : createEmptyCard(at);
  const rec = scheduler.repeat(base, at);
  const out = {};
  for (const r of [1, 2, 3, 4]) out[r] = rec[r].card.due;
  return out;
}

export function isLearned(card) {
  return !!card && card.state === 2 && card.stability >= LEARNED_STABILITY;
}
