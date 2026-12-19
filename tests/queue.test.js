import { test, assert } from './harness.js';
import { buildQueue, queueCounts, pickNew, mixQueue, LEARN_AHEAD_MS } from '../js/learn/queue.js';

const H = 3600e3, D = 24 * H;
const dayStart = Date.parse('2026-12-18T00:00:00Z');
const dayEnd = dayStart + D;
const now = dayStart + 10 * H;
const iso = t => new Date(t).toISOString();

const words = [
  { id: 1, freq_rank: 10 }, { id: 2, freq_rank: 20 }, { id: 3, freq_rank: 30 }, { id: 4, freq_rank: 40 },
  { id: 5, freq_rank: null }, { id: 6, freq_rank: 5 }, { id: 7, freq_rank: 60 }, { id: 8, freq_rank: 70 },
];
const old = iso(dayStart - 30 * D);
const card = (vocab_id, state, due, extra = {}) => ({ vocab_id, state, due: iso(due), first_reviewed_at: old, source: 'review', stability: 5, ...extra });

test('order: overdue, due today, learning, then new', () => {
  const cards = [
    card(1, 2, dayStart + 20 * H),            // due later today
    card(2, 2, dayStart - 2 * D),             // overdue
    card(3, 1, now + 5 * 60e3),               // learning within 20 min
    card(4, 2, dayEnd + H),                   // tomorrow: not in queue
    card(7, 3, now + LEARN_AHEAD_MS + 60e3),  // relearning, later than learn-ahead: not in queue
  ];
  const q = buildQueue({ cards, words, now, dayStart, dayEnd, newLimit: 10 });
  assert.deepEqual(q.slice(0, 3).map(x => [x.vocab_id, x.kind]), [[2, 'overdue'], [1, 'due'], [3, 'learning']]);
  assert.deepEqual(q.slice(3).map(x => x.vocab_id).sort(), [5, 6, 8]);
  assert.ok(q.slice(3).every(x => x.kind === 'new'));
});

test('reviews sorted by due, most overdue first', () => {
  const cards = [card(1, 2, dayStart - D), card(2, 2, dayStart - 3 * D), card(3, 2, dayStart + H)];
  const q = buildQueue({ cards, words, now, dayStart, dayEnd, newLimit: 0 });
  assert.deepEqual(q.map(x => x.vocab_id), [2, 1, 3]);
});

test('new words: daily limit minus new cards introduced today; migration does not count', () => {
  const today = iso(dayStart + H);
  const cards = [
    card(1, 1, dayEnd + D, { first_reviewed_at: today }),
    card(2, 2, dayEnd + D, { first_reviewed_at: today }),
    card(3, 2, dayEnd + D, { first_reviewed_at: today, source: 'migration' }),
  ];
  const q = buildQueue({ cards, words, now, dayStart, dayEnd, newLimit: 3 });
  assert.equal(q.length, 1);
  assert.equal(q[0].kind, 'new');
  const c = queueCounts({ cards, words, now, dayStart, dayEnd, newLimit: 3 });
  assert.equal(c.newToday, 2);
  assert.equal(c.newLeft, 1);
});

test('more: the next portion of newLimit new words after today\'s limit, never a started word', () => {
  const today = iso(dayStart + H);
  const cards = [1, 2, 3].map(id => card(id, 1, dayEnd + D, { first_reviewed_at: today }));
  assert.equal(buildQueue({ cards, words, now, dayStart, dayEnd, newLimit: 3 }).length, 0);
  const q = buildQueue({ cards, words, now, dayStart, dayEnd, newLimit: 3, more: true });
  assert.equal(q.length, 3);
  assert.ok(q.every(x => x.kind === 'new' && ![1, 2, 3].includes(x.vocab_id)));
  const all = buildQueue({ cards, words, now, dayStart, dayEnd, newLimit: 50, more: true });
  assert.equal(all.length, 5); // only the 5 unseen words remain
});

test('new words: picked from the next max(3n, 30) by rank, order depends on the seed', () => {
  const ws = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, freq_rank: i + 1 }));
  const a = pickNew(ws.slice(), 5, 'u1:2026-12-18').map(w => w.id);
  const b = pickNew(ws.slice(), 5, 'u1:2026-12-18').map(w => w.id);
  assert.deepEqual(a, b, 'same seed, same order');
  assert.ok(a.every(id => id <= 30), 'only from the first 30 by rank');
  assert.equal(new Set(a).size, 5);
  const seeds = ['u1:2026-12-18', 'u1:2026-12-19', 'u2:2026-12-18', 'u3:2026-12-18', 'u4:2026-12-18'];
  const firsts = new Set(seeds.map(sd => pickNew(ws.slice(), 5, sd)[0].id));
  assert.ok(firsts.size > 1, 'the first new word differs between users/days');
  const big = pickNew(ws.slice(), 20, 'x');
  assert.ok(big.every(w => w.freq_rank <= 60), 'window is 3 × n when that is more than 30');
});

test('new words: rank nulls are last in the window; limit applies', () => {
  const ws = [{ id: 9, freq_rank: null }, { id: 3, freq_rank: 1 }, { id: 2, freq_rank: 1 }, { id: 1, freq_rank: null }];
  const q = buildQueue({ cards: [], words: ws, now, dayStart, dayEnd, newLimit: 10, limit: 3 });
  assert.equal(q.length, 3);
  const many = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, freq_rank: i + 1 })).concat([{ id: 99, freq_rank: null }]);
  const q2 = buildQueue({ cards: [], words: many, now, dayStart, dayEnd, newLimit: 5, seed: 's' });
  assert.ok(q2.every(x => x.vocab_id !== 99 && x.vocab_id <= 30));
});

test('mixQueue: learning first, new cards spread between reviews', () => {
  const r = n => ({ vocab_id: n, kind: 'due' }), nw = n => ({ vocab_id: n, kind: 'new' });
  const q = [r(1), r(2), r(3), r(4), r(5), { vocab_id: 9, kind: 'learning' }, nw(11), nw(12)];
  const m = mixQueue(q);
  assert.equal(m.length, q.length);
  assert.equal(m[0].vocab_id, 9);
  assert.deepEqual(m.filter(x => x.kind === 'due').map(x => x.vocab_id), [1, 2, 3, 4, 5], 'reviews keep their order');
  const pos = m.map((x, i) => x.kind === 'new' ? i : -1).filter(i => i >= 0);
  assert.ok(pos[pos.length - 1] < m.length - 1, 'not all new cards at the end');
  assert.deepEqual(mixQueue([nw(1), nw(2)]).map(x => x.vocab_id), [1, 2]);
  assert.deepEqual(mixQueue([r(1)]).map(x => x.vocab_id), [1]);
});

test('cards outside the corpus are not queued', () => {
  const q = buildQueue({ cards: [card(99, 2, dayStart - D)], words, now, dayStart, dayEnd, newLimit: 0 });
  assert.equal(q.length, 0);
});

test('two users with different cards get different queues', () => {
  const a = buildQueue({ cards: [card(1, 2, dayEnd + 5 * D)], words, now, dayStart, dayEnd, newLimit: 1 });
  const b = buildQueue({ cards: [card(1, 1, now + 60e3)], words, now, dayStart, dayEnd, newLimit: 1 });
  assert.deepEqual(a.map(x => x.kind), ['new']);
  assert.notEqual(a[0].vocab_id, 1);
  assert.deepEqual(b.map(x => x.kind), ['learning', 'new']);
  assert.equal(b[0].vocab_id, 1);
});

test('queueCounts buckets', () => {
  const cards = [
    card(1, 2, dayStart - D), card(2, 2, dayStart + H), card(3, 1, now + 60e3),
    card(4, 2, dayEnd + D, { stability: 30 }), card(5, 3, now + 2 * H),
  ];
  const c = queueCounts({ cards, words, now, dayStart, dayEnd, newLimit: 10 });
  assert.equal(c.overdue, 1);
  assert.equal(c.due, 1);
  assert.equal(c.learning, 2);
  assert.equal(c.learningNow, 1);
  assert.equal(c.learned, 1);
  assert.equal(c.studied, 5);
  assert.equal(c.unstudied, 3);
  assert.equal(c.newLeft, 3);
});
