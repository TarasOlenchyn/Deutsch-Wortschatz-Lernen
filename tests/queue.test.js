import { test, assert } from './harness.js';
import { buildQueue, queueCounts, LEARN_AHEAD_MS } from '../js/learn/queue.js';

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

test('order: overdue, due today, learning, then new by rank', () => {
  const cards = [
    card(1, 2, dayStart + 20 * H),            // due later today
    card(2, 2, dayStart - 2 * D),             // overdue
    card(3, 1, now + 5 * 60e3),               // learning within 20 min
    card(4, 2, dayEnd + H),                   // tomorrow: not in queue
    card(7, 3, now + LEARN_AHEAD_MS + 60e3),  // relearning, later than learn-ahead: not in queue
  ];
  const q = buildQueue({ cards, words, now, dayStart, dayEnd, newLimit: 10 });
  assert.deepEqual(q.map(x => [x.vocab_id, x.kind]), [
    [2, 'overdue'], [1, 'due'], [3, 'learning'], [6, 'new'], [8, 'new'], [5, 'new'],
  ]);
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
  assert.deepEqual(q.map(x => x.vocab_id), [6]);
  const c = queueCounts({ cards, words, now, dayStart, dayEnd, newLimit: 3 });
  assert.equal(c.newToday, 2);
  assert.equal(c.newLeft, 1);
});

test('new words: rank nulls last, ties by id; limit applies', () => {
  const ws = [{ id: 9, freq_rank: null }, { id: 3, freq_rank: 1 }, { id: 2, freq_rank: 1 }, { id: 1, freq_rank: null }];
  const q = buildQueue({ cards: [], words: ws, now, dayStart, dayEnd, newLimit: 10, limit: 3 });
  assert.deepEqual(q.map(x => x.vocab_id), [2, 3, 1]);
});

test('cards outside the corpus are not queued', () => {
  const q = buildQueue({ cards: [card(99, 2, dayStart - D)], words, now, dayStart, dayEnd, newLimit: 0 });
  assert.equal(q.length, 0);
});

test('two users with different cards get different queues', () => {
  const a = buildQueue({ cards: [card(1, 2, dayEnd + 5 * D)], words, now, dayStart, dayEnd, newLimit: 1 });
  const b = buildQueue({ cards: [card(1, 1, now + 60e3)], words, now, dayStart, dayEnd, newLimit: 1 });
  assert.deepEqual(a.map(x => [x.vocab_id, x.kind]), [[6, 'new']]);
  assert.deepEqual(b.map(x => [x.vocab_id, x.kind]), [[1, 'learning'], [6, 'new']]);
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
