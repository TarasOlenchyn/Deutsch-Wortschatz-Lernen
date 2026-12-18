// Answer normalisation for Active Recall (ROADMAP session 4, "Contradictions resolved" 8).
// Pure functions, no imports: unit-tested in tests/normalize.test.js (node --test or the
// browser runner tests/index.html).
//
// normalize(): NFC, trim, collapse spaces, lower case, punctuation removed, apostrophe
// variants (’ ' ʼ ` ‘ ′) unified, spaces around hyphens removed. Letters are never folded:
// ґ/г, і/ї, е/є, и/і stay distinct (they distinguish Ukrainian words).
// Alternatives: the expected translation is split on ; , / outside brackets; a part like
// "робити (щось)" accepts "робити" and "робити щось".
// No fuzzy auto-accept: a near miss is reported as 'close' and the learner decides.

const APOSTROPHES = /[\u2019\u0027\u02BC\u0060\u2018\u2032\u02B9\uFF07]/g;
const PUNCT = /[.,!?;:"«»„“”‚…()[\]{}<>–—_*~|\\]/g;
const SEPARATORS = new Set([';', ',', '/']);

export function normalize(s, lang = 'uk') {
  let x = String(s == null ? '' : s).normalize('NFC');
  x = x.replace(APOSTROPHES, "'");
  x = x.toLocaleLowerCase(lang === 'en' ? 'en' : 'uk');
  x = x.replace(PUNCT, ' ');
  x = x.replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').trim();
  x = x.replace(/^[-']+|[-']+$/g, '').trim();
  if (lang !== 'uk') x = x.replace(/^(to|a|an|the) (?=\S)/, ''); // 'en' or 'both'
  return x;
}

/** Split on ; , / that are not inside (), [] or {}. */
export function splitAlternatives(s) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of String(s == null ? '' : s)) {
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if ((ch === ')' || ch === ']' || ch === '}') && depth > 0) depth--;
    if (depth === 0 && SEPARATORS.has(ch)) { if (cur.trim()) out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Accepted normalised forms of one expected translation string. */
export function variants(text, lang = 'uk') {
  const set = new Set();
  for (const part of splitAlternatives(text)) {
    const without = normalize(part.replace(/\([^)]*\)|\[[^\]]*\]/g, ' '), lang);
    const withInner = normalize(part.replace(/[()[\]]/g, ' '), lang);
    if (without) set.add(without);
    if (withInner) set.add(withInner);
  }
  return [...set];
}

/** Levenshtein distance, stops early once it exceeds max. */
export function distance(a, b, max = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const A = [...a], B = [...b];
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= B.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[B.length];
}

function closeEnough(input, v) {
  const len = [...v].length;
  const allowed = len >= 8 ? 2 : len >= 4 ? 1 : 0;
  if (allowed && distance(input, v, allowed) <= allowed) return true;
  // One side contains the other as whole words ("великий будинок" vs "будинок").
  if (len >= 3 && [...input].length >= 3) {
    const a = ' ' + input + ' ', b = ' ' + v + ' ';
    if (a.includes(b) || b.includes(a)) return true;
  }
  return false;
}

/**
 * Check an answer against expected translations (array of strings, e.g. [uk, ...alt_uk]).
 * → { result: 'empty' | 'correct' | 'close' | 'wrong', match: expected variant or null }
 * The answer may itself list alternatives ("дім, будинок"): correct if every part matches.
 */
export function checkAnswer(input, expected, lang = 'uk') {
  const whole = normalize(input, lang);
  if (!whole) return { result: 'empty', match: null };
  const all = [];
  for (const e of expected || []) for (const v of variants(e, lang)) if (!all.includes(v)) all.push(v);
  if (!all.length) return { result: 'wrong', match: null };
  if (all.includes(whole)) return { result: 'correct', match: whole };

  const parts = splitAlternatives(input).map(p => normalize(p, lang)).filter(Boolean);
  if (parts.length > 1 && parts.every(p => all.includes(p))) return { result: 'correct', match: parts[0] };

  for (const cand of parts.length > 1 ? [whole, ...parts] : [whole]) {
    const near = all.find(v => closeEnough(cand, v));
    if (near) return { result: 'close', match: near };
  }
  return { result: 'wrong', match: null };
}

/** Expected answers of a vocabulary row for a translation language ('uk' | 'en' | 'both'). */
export function expectedFor(word, trLang = 'uk') {
  const uk = [word.uk, ...(word.alt_uk || [])].filter(Boolean);
  const en = [word.en, ...(word.alt_en || [])].filter(Boolean);
  if (trLang === 'en') return { list: en.length ? en : uk, lang: en.length ? 'en' : 'uk' };
  if (trLang === 'both') return { list: [...uk, ...en], lang: 'both' };
  return { list: uk, lang: 'uk' };
}
