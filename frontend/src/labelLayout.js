// Map label placement. Works purely in screen pixels so it can be reasoned about
// (and run) without a map.

export const FONT_SIZE = 11;  // px — must match layer text-size
const LINE_H     = 13.5; // px — mapbox's default line height (1.2em), rounded up
const MAX_LINE_W = 160;  // px — names wider than this wrap
const PADDING    = 3;    // gap between labels
const DOT_R      = 9;    // marker radius
const DOT_PAD    = 2;    // gap between a label and someone else's dot
const GAP        = 13;   // dot centre to the label edge that faces it
const STEP       = 12;   // how far each successive ring of candidates moves out
const NEAR_REACH = 36;   // "all on screen" labels stay within this of their dot
const FAR_REACH  = 168;  // origin, hand-picked and in-range labels may go this far
const CROWD_R    = 60;   // dots closer than this make a label harder to place

// Mapbox draws in Open Sans; the canvas measures Arial. WIDTH_SCALE maps one to
// the other, checked against rendered labels (rounded up so boxes never run small).
const WIDTH_SCALE = 1.02;
let measureCtx;
const widthCache = new Map();
function textWidth(text) {
  if (!widthCache.has(text)) {
    measureCtx ??= document.createElement("canvas").getContext("2d");
    measureCtx.font = `${FONT_SIZE}px Arial, sans-serif`;
    widthCache.set(text, measureCtx.measureText(text).width * WIDTH_SCALE);
  }
  return widthCache.get(text);
}

// Wrap onto as few lines as fit MAX_LINE_W, choosing the most even two-line break.
// We insert the breaks ourselves so the reserved box matches what is drawn.
export function wrapLabel(name, measure = textWidth) {
  const words = name.trim().split(/\s+/);
  const fit = (lines) => ({
    text: lines.join("\n"),
    w: Math.max(...lines.map(measure)),
    h: lines.length * LINE_H,
  });
  if (words.length === 1 || measure(words.join(" ")) <= MAX_LINE_W) return fit([words.join(" ")]);

  let best = null;
  for (let i = 1; i < words.length; i++) {
    const two = fit([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
    if (!best || two.w < best.w) best = two;
  }
  if (best.w <= MAX_LINE_W) return best;

  const lines = [];
  for (const word of words) {
    const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && measure(joined) <= MAX_LINE_W) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return fit(lines);
}

// Directions a label can sit in: unit vector, the mapbox anchor (the label edge or
// corner facing the dot), how much the label slides sideways, and a small cost
// expressing which spots read best.
const DIAG = Math.SQRT1_2;
const DIRS = [
  [0, 1, "top", 0, 0], [0, -1, "bottom", 0, 1],
  [1, 0, "left", 0, 2], [-1, 0, "right", 0, 3],
  [DIAG, DIAG, "top-left", 0, 5], [-DIAG, DIAG, "top-right", 0, 5],
  [DIAG, -DIAG, "bottom-left", 0, 5], [-DIAG, -DIAG, "bottom-right", 0, 5],
  [0, 1, "top", 0.25, 4], [0, 1, "top", -0.25, 4],
  [0, -1, "bottom", 0.25, 4], [0, -1, "bottom", -0.25, 4],
];

function candidates({ x, y, w, h }, reach) {
  const out = [];
  for (let d = 0; d <= reach; d += STEP) {
    for (const [ux, uy, anchor, slide, pref] of DIRS) {
      const ax = x + ux * (GAP + d) + slide * w;
      const ay = y + uy * (GAP + d);
      const lx = anchor.includes("left") ? ax : anchor.includes("right") ? ax - w : ax - w / 2;
      const ly = anchor.includes("top") ? ay : anchor.includes("bottom") ? ay - h : ay - h / 2;
      out.push({ ax, ay, anchor, d, pref, lx, ly, rx: lx + w, ry: ly + h });
    }
  }
  return out;
}

const overlaps = (a, b, pad) =>
  a.lx < b.rx + pad && a.rx > b.lx - pad && a.ly < b.ry + pad && a.ry > b.ly - pad;

const distToBox = (x, y, b) =>
  Math.hypot(Math.max(b.lx - x, 0, x - b.rx), Math.max(b.ly - y, 0, y - b.ry));

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Does segment a→b cross or touch box r? (sampled; leaders are short)
function segmentHitsBox(x1, y1, x2, y2, r) {
  const n = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 4));
  for (let i = 0; i <= n; i++) {
    const px = x1 + ((x2 - x1) * i) / n, py = y1 + ((y2 - y1) * i) / n;
    if (px > r.lx && px < r.rx && py > r.ly && py < r.ry) return true;
  }
  return false;
}

// items: [{ id, x, y, w, h, rank, forced }] — labels to place; lower rank goes first.
// dots:  [{ id, x, y }] — every visible marker, labelled or not.
// Returns [{ id, ax, ay, anchor, leader }]; labels with no room are left out unless forced.
export function layoutLabels(items, dots) {
  const ordered = items
    .map((it) => {
      const near = dots.filter((o) =>
        o.id !== it.id && Math.abs(o.x - it.x) < it.w + FAR_REACH + 40 && Math.abs(o.y - it.y) < it.h + FAR_REACH + 40);
      const crowd = near.filter((o) => Math.hypot(o.x - it.x, o.y - it.y) < CROWD_R).length;
      return { ...it, near, crowd };
    })
    // Hardest-to-place labels pick first within each rank
    .sort((a, b) => a.rank - b.rank || b.crowd - a.crowd);

  const boxes = [];
  const leaders = [];
  const result = [];

  for (const it of ordered) {
    const all = candidates(it, it.rank === 3 ? NEAR_REACH : FAR_REACH);
    let best = null, bestCost = Infinity;

    for (const c of all) {
      let cost = c.d + c.pref;
      if (cost >= bestCost) continue;
      if (boxes.some((b) => overlaps(c, b, PADDING))) continue;
      if (leaders.some((l) => segmentHitsBox(...l, c))) continue;
      const own = distToBox(it.x, it.y, c);
      let blocked = false;
      for (const o of it.near) {
        const dist = distToBox(o.x, o.y, c);
        if (dist < DOT_R + DOT_PAD) { blocked = true; break; }
        if (dist <= own + 2) cost += 10; // reads as belonging to the other dot
        if (c.d > 0 && distToSegment(o.x, o.y, it.x, it.y, c.ax, c.ay) < DOT_R) cost += 40; // leader runs through another dot
      }
      if (blocked || cost >= bestCost) continue;
      if (c.d > 0 && boxes.some((b) => segmentHitsBox(it.x, it.y, c.ax, c.ay, b))) continue;
      best = c;
      bestCost = cost;
    }

    if (!best) {
      if (!it.forced) continue; // skip rather than pile on
      best = all[0];
    }
    boxes.push(best);
    const leader = best.d > 0;
    if (leader) leaders.push([it.x, it.y, best.ax, best.ay]);
    result.push({ id: it.id, ax: best.ax, ay: best.ay, anchor: best.anchor, leader });
  }
  return result;
}
