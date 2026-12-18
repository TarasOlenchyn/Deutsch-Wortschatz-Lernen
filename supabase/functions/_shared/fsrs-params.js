// The one FSRS configuration (ADR 0002), shared by the browser (js/learn/fsrs.js imports
// this file from GitHub Pages) and the Edge Functions (submit-review, import-local-progress).
// Plain data, no imports. Changing a value here changes both sides in the same commit.
// The ts-fsrs version is pinned in index.html (importmap) and in the Edge Functions
// (npm:ts-fsrs@5.4.2): bump all three together.

export const FSRS_VERSION = '5.4.2';

export function fsrsParams() {
  return {
    request_retention: 0.9,
    maximum_interval: 36500,
    enable_fuzz: true,
    enable_short_term: true,
    learning_steps: ['1m', '10m'],
    relearning_steps: ['10m'],
  };
}

// "Learned" = Review state with stability of at least 21 days (ADR 0002).
export const LEARNED_STABILITY = 21;
export const STATE = { New: 0, Learning: 1, Review: 2, Relearning: 3 };
export const RATING = { Again: 1, Hard: 2, Good: 3, Easy: 4 };
