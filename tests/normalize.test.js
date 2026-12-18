import { test, assert } from './harness.js';
import { normalize, splitAlternatives, variants, checkAnswer, expectedFor, distance } from '../js/learn/normalize.js';

test('normalize: trim, spaces, case', () => {
  assert.equal(normalize('  Великий   Будинок  '), 'великий будинок');
  assert.equal(normalize('ДІМ'), 'дім');
});

test('normalize: punctuation removed, hyphen spacing', () => {
  assert.equal(normalize('дім!'), 'дім');
  assert.equal(normalize('«дім»…'), 'дім');
  assert.equal(normalize('будь - ласка'), 'будь-ласка');
});

test('normalize: apostrophe variants unified', () => {
  const ref = normalize("п'ять");
  for (const s of ['п’ять', 'пʼять', 'п`ять', 'п‘ять']) assert.equal(normalize(s), ref, s);
});

test('normalize: ґ/г and і/ї are not folded', () => {
  assert.notEqual(normalize('ґанок'), normalize('ганок'));
  assert.notEqual(normalize('їх'), normalize('іх'));
  assert.equal(checkAnswer('ганок', ['ґанок']).result === 'correct', false);
});

test('normalize: English articles and "to" are dropped, Ukrainian untouched', () => {
  assert.equal(normalize('to go', 'en'), 'go');
  assert.equal(normalize('The house', 'en'), 'house');
  assert.equal(normalize('a', 'en'), 'a');
  assert.equal(normalize('to', 'uk'), 'to');
});

test('splitAlternatives: ; , / outside brackets', () => {
  assert.deepEqual(splitAlternatives('дім; будинок, хата / оселя'), ['дім', 'будинок', 'хата', 'оселя']);
  assert.deepEqual(splitAlternatives('робити (щось, комусь); діяти'), ['робити (щось, комусь)', 'діяти']);
  assert.deepEqual(splitAlternatives(''), []);
});

test('variants: bracket content optional', () => {
  const v = variants('робити (щось)');
  assert.ok(v.includes('робити'));
  assert.ok(v.includes('робити щось'));
});

test('checkAnswer: correct for any alternative', () => {
  assert.equal(checkAnswer('будинок', ['дім, будинок']).result, 'correct');
  assert.equal(checkAnswer('Дім!', ['дім, будинок']).result, 'correct');
  assert.equal(checkAnswer('оселя', ['дім', 'оселя']).result, 'correct');
  assert.equal(checkAnswer('дім, будинок', ['дім; будинок']).result, 'correct');
});

test('checkAnswer: near miss is close, never auto-accepted', () => {
  const r = checkAnswer('будинак', ['будинок']);
  assert.equal(r.result, 'close');
  assert.equal(r.match, 'будинок');
  assert.equal(checkAnswer('великий будинок', ['будинок']).result, 'close');
});

test('checkAnswer: wrong and empty', () => {
  assert.equal(checkAnswer('кіт', ['собака']).result, 'wrong');
  assert.equal(checkAnswer('   ', ['собака']).result, 'empty');
  assert.equal(checkAnswer('дім', []).result, 'wrong');
  assert.equal(checkAnswer('кіт', ['кит']).result, 'wrong', 'short words get no typo tolerance');
});

test('checkAnswer: English', () => {
  assert.equal(checkAnswer('to go', ['go'], 'en').result, 'correct');
  assert.equal(checkAnswer('go', ['to go; to walk'], 'en').result, 'correct');
});

test('expectedFor: language choice and fallback', () => {
  const w = { uk: 'дім', alt_uk: ['будинок'], en: 'house', alt_en: [] };
  assert.deepEqual(expectedFor(w, 'uk'), { list: ['дім', 'будинок'], lang: 'uk' });
  assert.deepEqual(expectedFor(w, 'en'), { list: ['house'], lang: 'en' });
  assert.deepEqual(expectedFor({ uk: 'дім' }, 'en'), { list: ['дім'], lang: 'uk' });
  assert.equal(expectedFor(w, 'both').list.length, 3);
});

test('distance', () => {
  assert.equal(distance('abc', 'abc'), 0);
  assert.equal(distance('abc', 'abd'), 1);
  assert.equal(distance('kitten', 'sitting', 5), 3);
  assert.ok(distance('a', 'abcdef', 2) > 2);
});
