// Voice input (Web Speech API), Ukrainian by default. Results are only ever put into the
// answer field for the learner to edit; a recognition error never counts as an answer.

const Impl = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

export function supported() { return !!Impl; }

/**
 * Start one recognition. Callbacks: onInterim(text), onFinal(text), onError(code), onEnd().
 * Error codes: 'not-allowed' (permission), 'no-speech', 'audio-capture', 'network',
 * 'unsupported', 'other'. Returns a stop() function.
 */
export function listen({ lang = 'uk-UA', onInterim, onFinal, onError, onEnd } = {}) {
  if (!Impl) { if (onError) onError('unsupported'); if (onEnd) onEnd(); return () => {}; }
  const rec = new Impl();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  let failed = false;
  rec.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    if (interim && onInterim) onInterim((finalText + ' ' + interim).trim());
  };
  rec.onerror = e => {
    failed = true;
    const code = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'not-allowed'
      : ['no-speech', 'audio-capture', 'network', 'aborted'].includes(e.error) ? e.error : 'other';
    if (code !== 'aborted' && onError) onError(code);
  };
  rec.onend = () => {
    if (!failed && finalText.trim() && onFinal) onFinal(finalText.trim());
    else if (!failed && !finalText.trim() && onError) onError('no-speech');
    if (onEnd) onEnd();
  };
  try { rec.start(); } catch (e) { if (onError) onError('other'); if (onEnd) onEnd(); }
  return () => { try { rec.stop(); } catch (e) { /* already stopped */ } };
}
