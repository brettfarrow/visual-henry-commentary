import { THEME } from "./theme";

// Verse text is wrapped once, at a reference size, and then drawn scaled.
// Because glyphs scale linearly, the wrap stays valid at every zoom level, so
// zooming never re-measures text (the expensive part of canvas typography).
export const REF_FONT = 10;
export const REF_LINE = 13.5;
export const REF_WIDTH = 180;

export interface Word { t: string; it: boolean; w: number; x: number }
export interface Line { words: Word[]; chars: number }

const cache = new Map<number, Line[]>();
let measureCtx: CanvasRenderingContext2D | null = null;

const roman = `${REF_FONT}px ${THEME.serif}`;
const italic = `italic ${REF_FONT}px ${THEME.serif}`;
export const fontRoman = roman;
export const fontItalic = italic;

// KJV marks translators' supplied words with [brackets]; render them in italic,
// the way printed KJVs do.
function tokenize(text: string): { t: string; it: boolean }[] {
  const out: { t: string; it: boolean }[] = [];
  let it = false;
  for (const raw of text.split(" ")) {
    let w = raw;
    const open = w.startsWith("[");
    if (open) { it = true; w = w.slice(1); }
    const close = w.includes("]");
    if (close) w = w.replace("]", "");
    if (w) out.push({ t: w, it });
    if (close) it = false;
  }
  return out;
}

export function wrapVerse(id: number, text: string): Line[] {
  const hit = cache.get(id);
  if (hit) return hit;
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d")!;
  const ctx = measureCtx;
  ctx.font = roman;
  const space = ctx.measureText(" ").width;
  const lines: Line[] = [];
  let cur: Word[] = [];
  let x = 0, chars = 0;
  for (const tok of tokenize(text)) {
    ctx.font = tok.it ? italic : roman;
    const w = ctx.measureText(tok.t).width;
    if (cur.length && x + w > REF_WIDTH) {
      lines.push({ words: cur, chars });
      cur = []; x = 0; chars = 0;
    }
    cur.push({ t: tok.t, it: tok.it, w, x });
    x += w + space;
    chars += tok.t.length + 1;
  }
  if (cur.length) lines.push({ words: cur, chars });
  if (cache.size > 4000) cache.delete(cache.keys().next().value!);
  cache.set(id, lines);
  return lines;
}

const GLYPHS = "01░▒▓<>/\\|=+*#%$&@ABCDEF0123456789";
export function scramble(word: string, revealed: number, seed: number): string {
  if (revealed >= word.length) return word;
  let s = word.slice(0, Math.max(0, revealed));
  for (let i = s.length; i < word.length; i++) {
    const h = Math.imul(seed ^ (i * 2654435761), 1597334677) >>> 0;
    s += GLYPHS[h % GLYPHS.length];
  }
  return s;
}

/**
 * Draw wrapped verse text into a box (screen px). `reveal` in [0,1] drives the
 * decode effect; returns true if text overflowed the box.
 */
export function drawVerseText(
  ctx: CanvasRenderingContext2D,
  lines: Line[],
  x: number, y: number, boxW: number, boxH: number,
  color: string, italicColor: string,
  reveal = 1, seed = 0,
): boolean {
  const k = boxW / REF_WIDTH;
  const fontPx = REF_FONT * k;
  if (fontPx < 4.5) return true;
  const maxLines = Math.floor(boxH / (REF_LINE * k));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.textBaseline = "top";
  const totalChars = lines.reduce((a, l) => a + l.chars, 0);
  let budget = reveal >= 1 ? Infinity : Math.floor(totalChars * reveal);
  const frameSeed = reveal >= 1 ? 0 : (seed + Math.floor(performance.now() / 50)) | 0;
  const n = Math.min(lines.length, maxLines);
  for (let li = 0; li < n; li++) {
    const line = lines[li];
    const fade = li === n - 1 && n < lines.length ? 0.45 : 1;
    ctx.globalAlpha = fade;
    for (const w of line.words) {
      ctx.font = w.it ? italic : roman;
      ctx.fillStyle = w.it ? italicColor : color;
      const shown = budget === Infinity ? w.t : scramble(w.t, budget, frameSeed + li * 31 + w.x);
      ctx.fillText(shown, w.x, li * REF_LINE);
      if (budget !== Infinity) budget -= w.t.length + 1;
    }
  }
  ctx.restore();
  return n < lines.length;
}
