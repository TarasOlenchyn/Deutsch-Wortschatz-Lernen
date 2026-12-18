// Small inline-SVG charts for "My Progress" (no library, ADR 0003). Each function returns
// an SVG string; hover tooltips come from data-tip attributes (bindTips). Colours are CSS
// variables (css/style.css, .viz-*): categorical slots 1/2 of the validated reference
// palette for correct / "Again", one-hue blue ramp for the calendar, the app's state colours
// for card states. Every chart on the page also has a table view (the caller adds it).
import { esc } from '../core/dom.js';

const W = 640;

function niceMax(v) {
  if (!(v > 0)) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Rectangle with a 4px rounded top (data end), square at the baseline. */
function topRounded(x, y, w, h) {
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

const fmtNum = n => Number(n).toLocaleString();

/**
 * Stacked columns. items: [{ label, values: [..per series], tip }], series: [{ cls, name }],
 * ref: { value, label } (dashed reference line, e.g. the daily goal).
 */
export function columnChart({ items, series, ref = null, height = 190, ariaLabel = '' }) {
  const H = height, L = 36, R = ref ? 64 : 8, T = 12, B = 22;
  const pw = W - L - R, ph = H - T - B;
  const totals = items.map(i => i.values.reduce((s, v) => s + v, 0));
  const max = niceMax(Math.max(ref ? ref.value : 0, ...totals));
  const y = v => T + ph - (v / max) * ph;
  const band = pw / Math.max(1, items.length);
  const bw = Math.max(2, Math.min(24, band * 0.72));
  const every = Math.max(1, Math.ceil(items.length / 8));
  let s = `<svg class="viz" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaLabel)}">`;
  for (const v of [0, max / 2, max]) {
    s += `<line class="viz-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    s += `<text class="viz-tick" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmtNum(Math.round(v))}</text>`;
  }
  items.forEach((it, i) => {
    const x = L + i * band + (band - bw) / 2;
    let base = 0;
    const segs = it.values.map((v, k) => ({ v, k })).filter(p => p.v > 0);
    segs.forEach((p, j) => {
      const top = y(base + p.v), bottom = y(base);
      const gap = j > 0 ? 2 : 0; // 2px surface gap between stacked segments
      const h = bottom - top - gap;
      const last = j === segs.length - 1;
      if (h > 0) {
        s += last
          ? `<path class="${series[p.k].cls}" d="${topRounded(x, top, bw, h)}"/>`
          : `<rect class="${series[p.k].cls}" x="${x}" y="${top}" width="${bw}" height="${h}"/>`;
      }
      base += p.v;
    });
    if ((items.length - 1 - i) % every === 0) { // labels anchored to the newest item, never overlapping
      s += `<text class="viz-tick" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(it.label)}</text>`;
    }
    s += `<rect class="viz-hit" x="${L + i * band}" y="${T}" width="${band}" height="${ph}" data-tip="${esc(it.tip)}"/>`;
  });
  if (ref && ref.value > 0) {
    s += `<line class="viz-ref" x1="${L}" x2="${W - R}" y1="${y(ref.value)}" y2="${y(ref.value)}"/>`;
    s += `<text class="viz-ref-label" x="${W - R + 6}" y="${y(ref.value) + 4}">${esc(ref.label)}</text>`;
  }
  return s + '</svg>';
}

/** One line (0..max), gaps where value is null; per-point hover with a crosshair. */
export function lineChart({ points, max = 100, unit = '%', height = 170, ariaLabel = '' }) {
  const H = height, L = 36, R = 44, T = 12, B = 22;
  const pw = W - L - R, ph = H - T - B;
  const n = points.length;
  const x = i => L + (n <= 1 ? pw / 2 : (i * pw) / (n - 1));
  const y = v => T + ph - (v / max) * ph;
  const every = Math.max(1, Math.ceil(n / 8));
  let s = `<svg class="viz" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaLabel)}">`;
  for (const v of [0, max / 2, max]) {
    s += `<line class="viz-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    s += `<text class="viz-tick" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmtNum(v)}${unit}</text>`;
  }
  let d = '';
  let pen = false;
  points.forEach((p, i) => {
    if (p.value == null) { pen = false; return; }
    d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.value).toFixed(1);
    pen = true;
  });
  if (d) s += `<path class="viz-line" d="${d}"/>`;
  // Lone points (no neighbour) still need a visible mark.
  points.forEach((p, i) => {
    const prev = points[i - 1], next = points[i + 1];
    if (p.value != null && (!prev || prev.value == null) && (!next || next.value == null)) {
      s += `<circle class="viz-dot" cx="${x(i)}" cy="${y(p.value)}" r="4"/>`;
    }
  });
  const lastIdx = points.map(p => p.value != null).lastIndexOf(true);
  if (lastIdx >= 0) {
    const lv = points[lastIdx].value;
    s += `<circle class="viz-dot" cx="${x(lastIdx)}" cy="${y(lv)}" r="4"/>`;
    s += `<text class="viz-end" x="${x(lastIdx) + 8}" y="${y(lv) + 4}">${fmtNum(Math.round(lv))}${unit}</text>`;
  }
  points.forEach((p, i) => {
    if ((n - 1 - i) % every === 0) s += `<text class="viz-tick" x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`;
    const hw = n <= 1 ? pw : pw / (n - 1);
    s += `<g class="viz-hover"><line class="viz-cross" x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${T + ph}"/>` +
      (p.value != null ? `<circle class="viz-dot" cx="${x(i)}" cy="${y(p.value)}" r="5"/>` : '') +
      `<rect class="viz-hit" x="${x(i) - hw / 2}" y="${T}" width="${hw}" height="${ph}" data-tip="${esc(p.tip)}"/></g>`;
  });
  return s + '</svg>';
}

/**
 * Calendar heatmap, weeks as columns (Monday first). days: [{ d: 'YYYY-MM-DD', level 0–4, tip }].
 * monthLabel(d) gives the label shown above the first week of a month.
 */
export function calendar({ days, monthLabel, dayLabels, ariaLabel = '' }) {
  if (!days.length) return '';
  const cell = 11, gap = 2, L = 26, T = 16;
  const first = new Date(days[0].d + 'T12:00:00Z');
  const offset = (first.getUTCDay() + 6) % 7; // Monday = 0
  const weeks = Math.ceil((days.length + offset) / 7);
  const Wc = L + weeks * (cell + gap), Hc = T + 7 * (cell + gap);
  let s = `<svg class="viz viz-cal" viewBox="0 0 ${Wc} ${Hc}" role="img" aria-label="${esc(ariaLabel)}">`;
  [0, 2, 4].forEach(r => { s += `<text class="viz-tick" x="${L - 4}" y="${T + r * (cell + gap) + 9}" text-anchor="end">${esc(dayLabels[r])}</text>`; });
  let lastMonth = '';
  let lastLabelCol = -99;
  days.forEach((p, i) => {
    const k = i + offset, col = Math.floor(k / 7), row = k % 7;
    const x = L + col * (cell + gap), y = T + row * (cell + gap);
    const m = p.d.slice(0, 7);
    if (m !== lastMonth) {
      lastMonth = m;
      // Label a month above its first full week; skip it when too close to the previous label.
      const labelCol = row === 0 ? col : col + 1;
      if (labelCol - lastLabelCol >= 3 && labelCol < weeks) {
        s += `<text class="viz-tick" x="${L + labelCol * (cell + gap)}" y="${T - 5}">${esc(monthLabel(p.d))}</text>`;
        lastLabelCol = labelCol;
      }
    }
    s += `<rect class="viz-cal-${p.level}" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" data-tip="${esc(p.tip)}"/>`;
  });
  return s + '</svg>';
}

/** One horizontal stacked bar (parts of a whole). parts: [{ cls, value, tip }]. */
export function stackBar({ parts, ariaLabel = '' }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const H = 24;
  let x = 0;
  let s = `<svg class="viz viz-stack" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(ariaLabel)}">`;
  const shown = parts.filter(p => p.value > 0);
  shown.forEach((p, i) => {
    const w = (p.value / total) * W;
    const gap = i < shown.length - 1 ? 2 : 0;
    // Non-zero parts stay visible (at least 3 units wide) even when tiny next to the rest.
    s += `<rect class="${p.cls}" x="${x}" y="0" width="${Math.max(3, w - gap)}" height="${H}" data-tip="${esc(p.tip)}"/>`;
    x += w;
  });
  return s + '</svg>';
}

/** Tooltip for every [data-tip] inside root. Returns an unbind function. */
export function bindTips(root) {
  const tip = document.createElement('div');
  tip.className = 'viz-tip';
  tip.hidden = true;
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  const move = e => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el || !root.contains(el) || !el.getAttribute('data-tip')) { tip.hidden = true; return; }
    tip.textContent = el.getAttribute('data-tip');
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = e.clientX + 14, top = e.clientY + 14;
    if (left + r.width > window.innerWidth - 8) left = e.clientX - r.width - 14;
    if (top + r.height > window.innerHeight - 8) top = e.clientY - r.height - 14;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  };
  const hide = () => { tip.hidden = true; };
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerleave', hide);
  window.addEventListener('scroll', hide, { passive: true });
  return () => {
    root.removeEventListener('pointermove', move);
    root.removeEventListener('pointerleave', hide);
    window.removeEventListener('scroll', hide);
    tip.remove();
  };
}
