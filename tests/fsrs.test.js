// Browser only (needs the ts-fsrs import map of tests/index.html).
import { test, assert } from './harness.js';
import { next, preview, isLearned } from '../js/learn/fsrs.js';
import { leitnerToCard, dayRange, localDate } from '../supabase/functions/_shared/cards.js';
import { fsrsParams, FSRS_VERSION } from '../supabase/functions/_shared/fsrs-params.js';

const at = new Date('2026-12-18T10:00:00Z');

test('params: ts-fsrs 5.4.2, retention 0.9, max interval 36500', () => {
  const p = fsrsParams();
  assert.equal(FSRS_VERSION, '5.4.2');
  assert.equal(p.request_retention, 0.9);
  assert.equal(p.maximum_interval, 36500);
});

test('new card: Good and Again give different dues; card JSON shape', () => {
  const good = next(null, at, 3);
  const again = next(null, at, 1);
  assert.equal(good.reps, 1);
  assert.equal(again.reps, 1);
  assert.ok(Date.parse(good.due) > Date.parse(again.due), 'Good is later than Again');
  for (const k of ['due', 'stability', 'difficulty', 'elapsed_days', 'scheduled_days', 'learning_steps', 'reps', 'lapses', 'state', 'last_review']) {
    assert.ok(k in good, 'field ' + k);
  }
  assert.equal(typeof good.due, 'string');
});

test('preview: four ratings, increasing intervals', () => {
  const p = preview(null, at);
  const t = [1, 2, 3, 4].map(r => p[r].getTime());
  assert.ok(t[0] <= t[1] && t[1] <= t[2] && t[2] <= t[3], t.join(' '));
});

test('repeated Easy reaches review state; learned = state 2 and stability >= 21', () => {
  let c = null;
  let when = at;
  for (let i = 0; i < 6; i++) { c = next(c, when, 4); when = new Date(Date.parse(c.due) + 1000); }
  assert.equal(c.state, 2);
  assert.equal(isLearned(c), c.stability >= 21);
});

test('Leitner mapping (ARCHITECTURE §2.6)', () => {
  const card = leitnerToCard({ n: 5, s: 4, f: 1, d: '2026-12-10' }, null, 'Europe/Berlin');
  assert.equal(card.state, 2);
  assert.equal(card.reps, 4);
  assert.equal(card.lapses, 1);
  assert.ok(card.difficulty > 5 && card.difficulty <= 10);
  const early = leitnerToCard({ n: 6, s: 1, f: 0, d: '2026-12-17' }, null, 'Europe/Berlin');
  assert.equal(early.state, 1);
  assert.ok(early.stability >= 1);
});

test('local day in a time zone', () => {
  assert.equal(localDate(new Date('2026-12-18T23:30:00Z'), 'Europe/Berlin'), '2026-12-19');
  const r = dayRange(new Date('2026-12-18T12:00:00Z'), 'Europe/Berlin');
  assert.equal(r.date, '2026-12-18');
  assert.equal(new Date(r.start).toISOString(), '2026-12-17T23:00:00.000Z');
});
