import type { Bible } from "./data";
import { refLabel, targetLabel, outDegree } from "./data";
import type { Layout } from "./layout";
import { CELL_W, CELL_H, PX, PY, GUTTER, HEADER, heatOf, verseCenter } from "./layout";
import { type Henry, henryBookIfReady, findSection, sectionTargets } from "./henry";
import type { Camera } from "./camera";
import type { CNode, Constellation } from "./constellation";
import { CARD_W, CARD_H } from "./constellation";
import { THEME, heat, rgba } from "./theme";
import { wrapVerse, drawVerseText } from "./text";

export interface Settings { links: boolean; henry: boolean; reducedMotion: boolean }

export interface Scene {
  bible: Bible;
  henry: Henry | null;
  L: Layout;
  cam: Camera;
  con: Constellation;
  hoverVerse: number;
  hoverNode: CNode | null;
  selectedVerse: number;
  traceStart: number;
  boot: number; // ms timestamp of boot
  settings: Settings;
}

const HEAT_BUCKETS = 12;
const bucketColors = Array.from({ length: HEAT_BUCKETS }, (_, i) => heat((i + 0.5) / HEAT_BUCKETS, 0.9));
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smoothstep = (v: number) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
/** Zoom range over which a book's code moves from the overview label into its header. */
const LABEL_S0 = 0.2, LABEL_S1 = 0.6;
/** Label colour from the overview's near-white ink (t=0) to the header's cyan (t=1). */
const mixInk = (t: number) => `rgb(${Math.round(217 + (63 - 217) * t)},${Math.round(246 + (224 - 246) * t)},255)`;
const easeOutBack = (t: number) => { const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** Draws one frame. Returns true if something is still animating. */
export function render(ctx: CanvasRenderingContext2D, S: Scene, now: number): boolean {
  const { cam } = S;
  let animating = false;
  ctx.fillStyle = THEME.bg;
  ctx.fillRect(0, 0, cam.w, cam.h);
  drawGrid(ctx, cam);

  const conActive = !!S.con.root;
  const closeT = S.con.closing ? clamp01((now - S.con.closing) / 320) : 0;
  const dim = conActive ? 0.22 + 0.78 * closeT : 1;
  const bootT = S.settings.reducedMotion ? 1 : clamp01((now - S.boot) / 1400);
  if (bootT < 1) animating = true;

  drawMap(ctx, S, dim, bootT, now);
  const cellPx = CELL_W * cam.scale;
  if (!conActive && S.settings.links && cellPx < 7) animating = drawBookLinks(ctx, S, now, bootT) || animating;
  if (!conActive && S.hoverVerse >= 0 && cellPx >= 1.5) {
    if (S.settings.henry) animating = drawHenryTraces(ctx, S, S.hoverVerse, now) || animating;
    if (S.settings.links) animating = drawTraces(ctx, S, S.hoverVerse, now) || animating;
  }
  if (conActive) animating = drawConstellation(ctx, S, now) || animating;
  if (S.hoverVerse >= 0 && !conActive) drawReticle(ctx, S, S.hoverVerse);
  return animating;
}

function drawGrid(ctx: CanvasRenderingContext2D, cam: Camera) {
  const g = Math.pow(2, Math.ceil(Math.log2(36 / cam.scale)));
  const minorPx = g * cam.scale;
  const x0 = Math.floor(cam.toWorldX(0) / g) * g;
  const y0 = Math.floor(cam.toWorldY(0) / g) * g;
  const fade = clamp01((minorPx - 36) / 36);
  ctx.lineWidth = 1;
  for (const [step, style, a] of [[g, THEME.bgGrid, fade], [g * 8, THEME.bgGridMajor, 1]] as const) {
    ctx.strokeStyle = style;
    ctx.globalAlpha = a;
    ctx.beginPath();
    const sx0 = Math.floor(x0 / step) * step, sy0 = Math.floor(y0 / step) * step;
    for (let x = sx0; cam.toScreenX(x) < cam.w; x += step) { const sx = Math.round(cam.toScreenX(x)) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, cam.h); }
    for (let y = sy0; cam.toScreenY(y) < cam.h; y += step) { const sy = Math.round(cam.toScreenY(y)) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(cam.w, sy); }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawMap(ctx: CanvasRenderingContext2D, S: Scene, alpha: number, bootT: number, now: number) {
  const { bible, L, cam } = S;
  const s = cam.scale;
  const cellPx = CELL_W * s;
  const wx0 = cam.toWorldX(0), wx1 = cam.toWorldX(cam.w);
  const wy0 = cam.toWorldY(0), wy1 = cam.toWorldY(cam.h);
  const paths = Array.from({ length: HEAT_BUCKETS }, () => new Path2D());
  const textCells: number[] = [];
  const labels: number[] = [];
  // 0 = big centred code over the block (overview), 1 = code sits in the book header.
  // Eased in log-zoom so the label travels and shrinks smoothly instead of switching.
  const labelT = smoothstep((Math.log(s) - Math.log(LABEL_S0)) / (Math.log(LABEL_S1) - Math.log(LABEL_S0)));
  const bookCount = bible.books.length;
  const showText = cellPx >= 90;

  ctx.globalAlpha = alpha;
  for (let b = 0; b < bookCount; b++) {
    const r = L.books[b];
    if (r.x > wx1 || r.x + r.w < wx0 || r.y > wy1 || r.y + r.h < wy0) continue;
    // boot sweep: books "compile" in canonical order
    const bookReveal = clamp01((bootT * 1.3 - b / bookCount) * 4);
    if (bookReveal <= 0) continue;

    const bx = cam.toScreenX(r.x), by = cam.toScreenY(r.y);
    const bw = r.w * s;
    // header: book name and rule fade in as the code label (drawn below) settles into place
    const hs = Math.min(HEADER * s * 0.42, 30);
    if (labelT > 0 && hs * 0.55 >= 3) {
      ctx.globalAlpha = alpha * labelT;
      ctx.fillStyle = THEME.inkDim;
      ctx.font = `${hs * 0.55}px ${THEME.mono}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(`${bible.books[b].name.toUpperCase()}  //  ${bible.books[b].chapters.length} CH`, bx + GUTTER * s + hs * 2.6, by + HEADER * s * 0.55);
      ctx.strokeStyle = rgba(THEME.cyanRGB, 0.35);
      ctx.beginPath();
      ctx.moveTo(bx + GUTTER * s, by + HEADER * s * 0.72);
      ctx.lineTo(bx + bw, by + HEADER * s * 0.72);
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }
    labels.push(b);

    // rows (binary search the first visible one)
    let lo = L.rowStart[b], hi = L.rowStart[b + 1] - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (L.rowY[m] + PY < wy0) lo = m + 1; else hi = m; }
    const rEnd = L.rowStart[b + 1];
    for (let row = lo; row < rEnd; row++) {
      const y = L.rowY[row];
      if (y > wy1) break;
      const sy = cam.toScreenY(y);
      const count = L.rowCount[row];
      if (cellPx < 2.5) {
        const bk = Math.min(HEAT_BUCKETS - 1, (L.rowHeat[row] * 1.6 * HEAT_BUCKETS) | 0);
        paths[bk].rect(cam.toScreenX(L.vx[L.rowFirst[row]]), sy, (count * PX - (PX - CELL_W)) * s * bookReveal, Math.max(1, CELL_H * s));
      } else {
        const first = L.rowFirst[row];
        for (let k = 0; k < count; k++) {
          const v = first + k;
          const sx = cam.toScreenX(L.vx[v]);
          if (sx > cam.w || sx + cellPx < 0) continue;
          if (showText) { textCells.push(v); continue; }
          const bk = Math.min(HEAT_BUCKETS - 1, (heatOf(bible, v) * HEAT_BUCKETS) | 0);
          paths[bk].rect(sx, sy, cellPx * bookReveal, CELL_H * s);
        }
      }
    }

    // gutter: chapter numbers + Henry commentary brackets (one per section)
    if (PY * s >= 2) drawGutter(ctx, S, b, bx, wy0, wy1);
  }

  for (let i = 0; i < HEAT_BUCKETS; i++) { ctx.fillStyle = bucketColors[i]; ctx.fill(paths[i]); }

  if (textCells.length) drawTextCells(ctx, S, textCells);
  else if (cellPx >= 24) drawVerseNumbers(ctx, S, wy0, wy1, wx0, wx1);

  if (S.selectedVerse >= 0) {
    const v = S.selectedVerse;
    const pulse = 0.6 + 0.4 * Math.sin(now / 180);
    ctx.strokeStyle = rgba(THEME.cyanRGB, pulse);
    ctx.lineWidth = 2;
    const sx = cam.toScreenX(L.vx[v]), sy = cam.toScreenY(L.vy[v]);
    ctx.strokeRect(sx - 2, sy - 2, Math.max(4, cellPx) + 4, Math.max(3, CELL_H * s) + 4);
  }

  // book codes on top of the blocks, moving from the overview spot into the header
  if (labels.length) {
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (const b of labels) {
      const r = L.books[b];
      const code = bible.books[b].code;
      // overview: centred on the block, sized to its width
      const fsA = Math.max(7, Math.min(r.w * s * 0.26, 34));
      const cxA = cam.toScreenX(r.x + r.w / 2 + GUTTER / 2), cyA = cam.toScreenY(r.y + Math.min(r.h / 2, 30 * PY));
      // header: left-aligned after the gutter, on the header baseline
      const fsB = Math.min(HEADER * s * 0.42, 30);
      const xB = cam.toScreenX(r.x + GUTTER), cyB = cam.toScreenY(r.y + HEADER * 0.55) - fsB * 0.36;
      const fs = fsA + (fsB - fsA) * labelT;
      if (fs < 4) continue;
      ctx.font = `${labelT < 0.5 ? 700 : 600} ${fs}px ${THEME.mono}`;
      const tw = ctx.measureText(code).width;
      const x = (cxA - tw / 2) + (xB - (cxA - tw / 2)) * labelT;
      const cy = cyA + (cyB - cyA) * labelT;
      if (labelT < 1) {
        ctx.fillStyle = `rgba(4,6,11,${0.72 * (1 - labelT)})`;
        ctx.fillRect(x - 4, cy - fs * 0.62, tw + 8, fs * 1.24);
      }
      ctx.fillStyle = labelT < 1 ? mixInk(labelT) : THEME.cyan;
      ctx.fillText(code, x, cy);
    }
  }
  ctx.globalAlpha = 1;
}

/** The Henry section the reader is looking at: the hovered verse's, else the selected one's. */
function activeSection(S: Scene): number {
  const H = S.henry;
  if (!H) return -1;
  const v = S.hoverVerse >= 0 && !S.con.root ? S.hoverVerse : S.selectedVerse;
  return v >= 0 ? H.sectionOf[v] : -1;
}

/** Chapter numbers and one amber bracket per Henry section. */
function drawGutter(ctx: CanvasRenderingContext2D, S: Scene, b: number, bx: number, wy0: number, wy1: number) {
  const { L, cam } = S;
  const s = cam.scale;
  const H = S.henry;
  const chs = L.chapterY[b];
  const chh = L.chapterH[b];
  const gx = bx + (GUTTER - 6) * s;
  const tick = Math.min(6, 3 * s);
  const active = activeSection(S);
  const lw = Math.max(1, Math.min(2, s * 0.6));

  if (!S.settings.henry) {
    // Henry layer off: chapter numbers only
  } else if (H && H.bookFirst[b + 1] > H.bookFirst[b]) {
    const k0 = H.bookFirst[b], k1 = H.bookFirst[b + 1];
    // alternate two lanes so sections that meet mid-row stay distinct
    const lanes = [new Path2D(), new Path2D()];
    let activeBox: [number, number, number] | null = null;
    for (let k = k0; k < k1; k++) {
      const ya = L.vy[H.start[k]], yb = L.vy[H.end[k]] + CELL_H;
      if (ya > wy1 || yb < wy0) continue;
      const lane = (k - k0) & 1;
      const x = gx - lane * Math.min(4, 2.2 * s);
      const y0 = cam.toScreenY(ya) + 0.5, y1 = cam.toScreenY(yb) - 0.5;
      if (k === active) { activeBox = [x, y0, y1]; continue; }
      const p = lanes[lane];
      p.moveTo(x + tick, y0); p.lineTo(x, y0); p.lineTo(x, y1); p.lineTo(x + tick * 0.5, y1);
    }
    ctx.lineWidth = lw;
    ctx.strokeStyle = rgba(THEME.amberRGB, 0.5);
    ctx.stroke(lanes[0]);
    ctx.strokeStyle = rgba(THEME.amberRGB, 0.32);
    ctx.stroke(lanes[1]);
    if (activeBox) {
      const [x, y0, y1] = activeBox;
      ctx.fillStyle = rgba(THEME.amberRGB, 0.08);
      ctx.fillRect(x, y0, bx + L.books[b].w * s - x, y1 - y0);
      ctx.strokeStyle = THEME.amber;
      ctx.lineWidth = lw + 1;
      ctx.beginPath();
      ctx.moveTo(x + tick, y0); ctx.lineTo(x, y0); ctx.lineTo(x, y1); ctx.lineTo(x + tick, y1);
      ctx.stroke();
    }
    // a notch before each section's first verse, where a boundary falls mid-row
    const cellPx = CELL_W * s;
    if (cellPx >= 5) {
      ctx.fillStyle = rgba(THEME.amberRGB, 0.85);
      for (let k = k0; k < k1; k++) {
        const v = H.start[k];
        const y = L.vy[v];
        if (y > wy1 || y + CELL_H < wy0) continue;
        const sx = cam.toScreenX(L.vx[v]);
        if (sx < -10 || sx > cam.w) continue;
        ctx.fillRect(sx - Math.max(1.5, (PX - CELL_W) * s * 0.55), cam.toScreenY(y), Math.max(1.5, s * 0.7), CELL_H * s);
      }
    }
  } else {
    // no commentary index: one bracket per chapter
    ctx.strokeStyle = rgba(THEME.amberRGB, 0.55);
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (let c = 0; c < chs.length; c++) {
      if (chs[c] > wy1 || chs[c] + chh[c] < wy0) continue;
      const y0 = cam.toScreenY(chs[c]), y1 = cam.toScreenY(chs[c] + chh[c]);
      ctx.moveTo(gx + tick, y0); ctx.lineTo(gx, y0); ctx.lineTo(gx, y1); ctx.lineTo(gx + tick, y1);
    }
    ctx.stroke();
  }

  if (PY * s >= 7) {
    // at least 9px where the row has room, so chapter numbers stay legible on a phone
    const fs = Math.min(Math.max(PY * s * 0.75, 9), PY * s, 15);
    ctx.font = `${fs}px ${THEME.mono}`;
    ctx.fillStyle = THEME.inkDim;
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    for (let c = 0; c < chs.length; c++) {
      if (chs[c] > wy1 || chs[c] + chh[c] < wy0) continue;
      ctx.fillText(String(c + 1), gx - 7 * s, cam.toScreenY(chs[c]));
    }
    ctx.textAlign = "left";
  }
}

/** Amber traces from a Henry section to the verses he cites in it (once the book's text has loaded). */
function drawHenryTraces(ctx: CanvasRenderingContext2D, S: Scene, src: number, now: number): boolean {
  const { bible, L, cam, henry: H } = S;
  if (!H) return false;
  const k = H.sectionOf[src];
  if (k < 0) return false;
  const code = bible.books[H.bookOfSection[k]].code;
  const book = henryBookIfReady(code);
  if (!book) return false;
  const found = findSection(bible, H, book, k);
  if (!found) return false;
  const targets = sectionTargets(bible, found.section).filter(([a]) => a < H.start[k] || a > H.end[k]).slice(0, 80);
  if (!targets.length) return false;
  // traces leave from the section's bracket in the gutter
  const midV = H.start[k];
  const x0 = cam.toScreenX(L.books[H.bookOfSection[k]].x + GUTTER - 6);
  const y0 = cam.toScreenY((L.vy[midV] + L.vy[H.end[k]] + CELL_H) / 2);
  let animating = false;
  ctx.save();
  ctx.lineCap = "round";
  ctx.setLineDash([1.5, 4]);
  targets.forEach(([t], i) => {
    const tt = S.settings.reducedMotion ? 1 : clamp01((now - S.traceStart - 120 - i * 10) / 420);
    if (tt < 1) animating = true;
    if (tt <= 0) return;
    const [tx, ty] = verseCenter(L, t);
    const x1 = cam.toScreenX(tx), y1 = cam.toScreenY(ty);
    const c = quad(x0, y0, x1, y1, -0.14);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    let hx = x0, hy = y0;
    for (let j = 1; j <= 24; j++) {
      [hx, hy] = qpt((j / 24) * easeOut(tt), x0, y0, c.cx, c.cy, x1, y1);
      ctx.lineTo(hx, hy);
    }
    ctx.strokeStyle = rgba(THEME.amberRGB, 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = THEME.amber;
    ctx.fillRect(hx - 1.5, hy - 1.5, 3, 3);
  });
  ctx.restore();
  return animating;
}

function drawVerseNumbers(ctx: CanvasRenderingContext2D, S: Scene, wy0: number, wy1: number, wx0: number, wx1: number) {
  const { bible, L, cam } = S;
  const s = cam.scale;
  const fs = Math.min(Math.max(CELL_H * s * 0.62, 9), CELL_H * s * 0.9, 13);
  ctx.font = `${fs}px ${THEME.mono}`;
  ctx.textBaseline = "middle";
  for (let b = 0; b < bible.books.length; b++) {
    const r = L.books[b];
    if (r.x > wx1 || r.x + r.w < wx0 || r.y > wy1 || r.y + r.h < wy0) continue;
    for (let row = L.rowStart[b]; row < L.rowStart[b + 1]; row++) {
      const y = L.rowY[row];
      if (y + PY < wy0) continue;
      if (y > wy1) break;
      for (let k = 0; k < L.rowCount[row]; k++) {
        const v = L.rowFirst[row] + k;
        const sx = cam.toScreenX(L.vx[v]);
        if (sx > cam.w || sx < -40) continue;
        ctx.fillStyle = heatOf(bible, v) > 0.5 ? "rgba(4,6,11,0.85)" : "rgba(217,246,255,0.8)";
        ctx.fillText(String(bible.verseOf[v]), sx + 3, cam.toScreenY(y + CELL_H / 2));
      }
    }
  }
}

function drawTextCells(ctx: CanvasRenderingContext2D, S: Scene, cells: number[]) {
  const { bible, L, cam } = S;
  const s = cam.scale;
  const w = CELL_W * s, h = CELL_H * s;
  const pad = w * 0.05;
  for (const v of cells) {
    const x = cam.toScreenX(L.vx[v]), y = cam.toScreenY(L.vy[v]);
    if (y > cam.h || y + h < 0) continue;
    ctx.fillStyle = "rgba(8,18,30,0.92)";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = heat(heatOf(bible, v), 1);
    ctx.fillRect(x, y, Math.max(2, w * 0.012), h);
    ctx.strokeStyle = rgba(THEME.cyanRGB, 0.22);
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    const fs = Math.min(w * 0.035, 14);
    ctx.font = `${fs}px ${THEME.mono}`;
    ctx.fillStyle = THEME.cyan;
    ctx.textBaseline = "top";
    ctx.fillText(`${refLabel(bible, v)}`, x + pad, y + pad * 0.7);
    const deg = outDegree(bible, v);
    if (deg) {
      ctx.fillStyle = THEME.signal;
      ctx.textAlign = "right";
      ctx.fillText(`${deg}↗`, x + w - pad, y + pad * 0.7);
      ctx.textAlign = "left";
    }
    const lines = wrapVerse(v, bible.text[v]);
    drawVerseText(ctx, lines, x + pad, y + pad * 0.7 + fs * 1.6, w - pad * 2, h - pad * 1.4 - fs * 1.6, THEME.ink, THEME.inkDim);
  }
}

function quad(x0: number, y0: number, x1: number, y1: number, bend: number) {
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const dx = x1 - x0, dy = y1 - y0;
  return { cx: mx - dy * bend, cy: my + dx * bend };
}
function qpt(t: number, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number): [number, number] {
  const u = 1 - t;
  return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
}

function drawBookLinks(ctx: CanvasRenderingContext2D, S: Scene, now: number, bootT: number): boolean {
  const { bible, L, cam } = S;
  const top = bible.bookLinks.slice(0, 160);
  if (!top.length) return false;
  const maxW = top[0].w;
  ctx.save();
  ctx.lineCap = "round";
  ctx.setLineDash([2, 9]);
  ctx.lineDashOffset = S.settings.reducedMotion ? 0 : -now / 45;
  const appear = clamp01((bootT - 0.6) / 0.4);
  for (const link of top) {
    const a = L.books[link.a], b = L.books[link.b];
    const x0 = cam.toScreenX(a.x + a.w / 2), y0 = cam.toScreenY(a.y + Math.min(a.h / 2, 30 * PY));
    const x1 = cam.toScreenX(b.x + b.w / 2), y1 = cam.toScreenY(b.y + Math.min(b.h / 2, 30 * PY));
    const k = Math.sqrt(link.w / maxW);
    const c = quad(x0, y0, x1, y1, 0.22);
    ctx.strokeStyle = rgba(THEME.signalRGB, (0.08 + 0.5 * k) * appear);
    ctx.lineWidth = 0.6 + 2.2 * k;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(c.cx, c.cy, x1, y1);
    ctx.stroke();
  }
  ctx.restore();
  return !S.settings.reducedMotion;
}

/** Cross-reference traces from one verse to where its targets live on the map. */
function drawTraces(ctx: CanvasRenderingContext2D, S: Scene, src: number, now: number): boolean {
  const { bible, L, cam } = S;
  const a = bible.xOffsets[src], z = Math.min(bible.xOffsets[src + 1], a + 48);
  if (a === z) return false;
  const [wx, wy] = verseCenter(L, src);
  const x0 = cam.toScreenX(wx), y0 = cam.toScreenY(wy);
  const maxV = bible.xVotes[a] || 1;
  let animating = false;
  const labelOK = CELL_W * cam.scale >= 9;
  ctx.save();
  ctx.lineCap = "round";
  for (let e = a; e < z; e++) {
    const i = e - a;
    const t = S.settings.reducedMotion ? 1 : clamp01((now - S.traceStart - i * 14) / 380);
    if (t < 1) animating = true;
    if (t <= 0) continue;
    const [tx, ty] = verseCenter(L, bible.xTarget[e]);
    const x1 = cam.toScreenX(tx), y1 = cam.toScreenY(ty);
    const c = quad(x0, y0, x1, y1, 0.18);
    const k = bible.xVotes[e] / maxV;
    const steps = 28;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    let hx = x0, hy = y0;
    for (let j = 1; j <= steps; j++) {
      const tt = (j / steps) * easeOut(t);
      [hx, hy] = qpt(tt, x0, y0, c.cx, c.cy, x1, y1);
      ctx.lineTo(hx, hy);
    }
    ctx.strokeStyle = rgba(THEME.signalRGB, 0.15 + 0.2 * k);
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = rgba(THEME.signalRGB, 0.55 + 0.45 * k);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillRect(hx - 1.5, hy - 1.5, 3, 3);
    if (t >= 1) {
      if (!S.settings.reducedMotion) {
        const p = ((now / 1600 + i * 0.137) % 1);
        const [px, py] = qpt(p, x0, y0, c.cx, c.cy, x1, y1);
        ctx.fillStyle = THEME.signal;
        ctx.fillRect(px - 2, py - 2, 4, 4);
        animating = true;
      }
      if (labelOK && i < 24) {
        ctx.font = `10px ${THEME.mono}`;
        ctx.textBaseline = "middle";
        const lbl = targetLabel(bible, e);
        const tw = ctx.measureText(lbl).width;
        ctx.fillStyle = "rgba(4,6,11,0.8)";
        ctx.fillRect(x1 + 6, y1 - 7, tw + 6, 14);
        ctx.fillStyle = THEME.signal;
        ctx.fillText(lbl, x1 + 9, y1);
      }
    }
  }
  ctx.restore();
  return animating;
}

function cutRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: number) {
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

/** On desktop the selected card draws this much larger so its verse is easy to read.
 * 1.8 still clears the ring of references around it (RING_R vs. card half-widths). */
const FOCUS_GROW = 1.8;
const DESKTOP_MIN_W = 721;
let focusId = -1, focusT = 0;

/** Scale factor for a node's card: 1, or growing toward FOCUS_GROW for the selected card on desktop. */
function growOf(S: Scene, n: CNode, now: number) {
  const f = S.con.focus;
  if (!f || f !== n || S.cam.w < DESKTOP_MIN_W) return 1;
  if (f.id !== focusId) { focusId = f.id; focusT = now; }
  const t = S.settings.reducedMotion ? 1 : clamp01((now - focusT) / 320);
  return 1 + (FOCUS_GROW - 1) * (1 - Math.pow(1 - t, 3));
}

export function nodeScreenRect(S: Scene, n: CNode, now: number) {
  const { cam } = S;
  const e = S.settings.reducedMotion ? 1 : easeOutBack(clamp01((now - n.born) / 380));
  const g = growOf(S, n, now);
  const w = CARD_W * n.s * cam.scale * e * g, h = CARD_H * n.s * cam.scale * e * g;
  const x = cam.toScreenX(n.x) - w / 2, y = cam.toScreenY(n.y) - h / 2;
  return { x, y, w, h, e, g };
}

function nodeAlpha(S: Scene, n: CNode, now: number) {
  let a = clamp01((now - n.born) / 160);
  if (n.dying) a *= 1 - clamp01((now - n.dying) / 260);
  if (S.con.closing) a *= 1 - clamp01((now - S.con.closing) / 320);
  return a;
}

function drawConstellation(ctx: CanvasRenderingContext2D, S: Scene, now: number): boolean {
  const { bible, L, cam, con } = S;
  let animating = false;
  const focusPath = new Set(con.path(con.focus).map((n) => n.id));
  // edges first
  ctx.save();
  ctx.lineCap = "round";
  for (const n of con.walk()) {
    if (!n.parent) continue;
    const p = n.parent;
    const t = S.settings.reducedMotion ? 1 : clamp01((now - n.born + 60) / 320);
    let a = n.dying ? 1 - clamp01((now - n.dying) / 260) : 1;
    if (S.con.closing) a *= 1 - clamp01((now - S.con.closing) / 320);
    if (t < 1 || n.dying) animating = true;
    if (t <= 0) continue;
    const x0 = cam.toScreenX(p.x), y0 = cam.toScreenY(p.y);
    const x1 = cam.toScreenX(n.x), y1 = cam.toScreenY(n.y);
    const ex = x0 + (x1 - x0) * easeOut(t), ey = y0 + (y1 - y0) * easeOut(t);
    const onPath = focusPath.has(n.id);
    const lw = Math.max(0.6, Math.min(3, n.s * cam.scale * 0.06));
    const kindRGB = n.kind === "h" ? THEME.amberRGB : THEME.signalRGB;
    ctx.globalAlpha = a;
    ctx.strokeStyle = rgba(onPath ? THEME.cyanRGB : kindRGB, 0.18);
    ctx.lineWidth = lw * 4;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.strokeStyle = onPath ? THEME.cyan : rgba(kindRGB, 0.85);
    ctx.lineWidth = lw;
    if (n.kind === "h" && !onPath) ctx.setLineDash([lw * 3, lw * 2.5]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (t >= 1 && !S.settings.reducedMotion && n.depth <= (con.focus?.depth ?? 0) + 1) {
      const q = ((now / 1300 + n.id * 0.173) % 1);
      ctx.fillStyle = "#fff";
      const sz = Math.max(2, lw * 1.6);
      ctx.fillRect(x0 + (x1 - x0) * q - sz / 2, y0 + (y1 - y0) * q - sz / 2, sz, sz);
      animating = true;
    }
  }
  ctx.restore();

  // ghost line to the hovered node's home on the map
  const hn = S.hoverNode;
  if (hn) {
    const [hx, hy] = verseCenter(L, hn.verse);
    const sx = cam.toScreenX(hx), sy = cam.toScreenY(hy);
    ctx.save();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = rgba(THEME.cyanRGB, 0.6);
    ctx.beginPath(); ctx.moveTo(cam.toScreenX(hn.x), cam.toScreenY(hn.y)); ctx.lineTo(sx, sy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeRect(sx - 6, sy - 6, 12, 12);
    ctx.restore();
  }

  // nodes, with the selected card drawn last so its larger desktop size sits on top
  const order = [...con.walk()];
  const fi = con.focus ? order.indexOf(con.focus) : -1;
  if (fi >= 0) order.push(order.splice(fi, 1)[0]);
  for (const n of order) {
    const a = nodeAlpha(S, n, now);
    if (a <= 0) { if (now < n.born) animating = true; continue; }
    const r = nodeScreenRect(S, n, now);
    if (r.e < 1 || a < 1 || (r.g > 1 && r.g < FOCUS_GROW)) animating = true;
    if (r.x > cam.w || r.y > cam.h || r.x + r.w < 0 || r.y + r.h < 0) continue;
    ctx.globalAlpha = a;
    const isFocus = con.focus === n;
    const color = isFocus || n.expanded ? THEME.cyanRGB : n.kind === "h" ? THEME.amberRGB : THEME.signalRGB;
    if (r.w < 16) {
      ctx.fillStyle = rgba(color, 0.95);
      ctx.beginPath(); ctx.arc(r.x + r.w / 2, r.y + r.h / 2, Math.max(1.8, r.w / 5), 0, Math.PI * 2); ctx.fill();
      continue;
    }
    if (r.w < 70) {
      ctx.fillStyle = rgba(color, 0.95);
      ctx.fillRect(r.x + r.w / 2 - 2.5, r.y + r.h / 2 - 2.5, 5, 5);
      ctx.font = `${Math.max(9, Math.min(11, r.w / 5))}px ${THEME.mono}`;
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      ctx.fillStyle = THEME.ink;
      ctx.fillText(refLabel(bible, n.verse), r.x + r.w / 2, r.y + r.h / 2 + 5);
      ctx.textAlign = "left";
      continue;
    }
    const c = r.w * 0.06;
    cutRect(ctx, r.x, r.y, r.w, r.h, c);
    ctx.fillStyle = THEME.panel;
    ctx.fill();
    if (isFocus) {
      ctx.strokeStyle = rgba(THEME.cyanRGB, 0.25); ctx.lineWidth = 6; ctx.stroke();
    }
    ctx.strokeStyle = rgba(color, isFocus ? 1 : 0.7);
    ctx.lineWidth = isFocus ? 1.6 : 1;
    ctx.stroke();
    // header strip
    const hh = r.h * 0.2;
    ctx.fillStyle = rgba(color, 0.12);
    ctx.fillRect(r.x + c, r.y + 1, r.w - c - 1, hh);
    const fs = Math.min(hh * 0.62, 16);
    ctx.font = `600 ${fs}px ${THEME.mono}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = rgba(color, 1);
    ctx.fillText(refLabel(bible, n.verse), r.x + c + fs * 0.4, r.y + hh / 2 + 1);
    ctx.textAlign = "right";
    ctx.fillStyle = THEME.inkDim;
    ctx.font = `${fs * 0.8}px ${THEME.mono}`;
    ctx.fillText(`${n.kind === "h" ? "MH · " : ""}D${n.depth} · ${outDegree(bible, n.verse)}↗`, r.x + r.w - fs * 0.5, r.y + hh / 2 + 1);
    ctx.textAlign = "left";
    // body
    const pad = r.w * 0.05;
    const reveal = S.settings.reducedMotion ? 1 : clamp01((now - n.born - 140) / 700);
    if (reveal < 1) animating = true;
    drawVerseText(ctx, wrapVerse(n.verse, bible.text[n.verse]), r.x + pad, r.y + hh + pad * 0.8, r.w - pad * 2, r.h - hh - pad * 1.6, THEME.ink, THEME.inkDim, reveal, n.id * 7919);
    if (n.expanded && n.hidden > 0 && r.w > 160) {
      ctx.font = `${fs * 0.75}px ${THEME.mono}`;
      ctx.fillStyle = THEME.inkFaint;
      ctx.textBaseline = "top";
      ctx.fillText(`+${n.hidden} MORE REFS`, r.x, r.y + r.h + 4);
    }
  }
  ctx.globalAlpha = 1;
  return animating;
}

function drawReticle(ctx: CanvasRenderingContext2D, S: Scene, v: number) {
  const { cam, L, bible } = S;
  const x = cam.toScreenX(L.vx[v]), y = cam.toScreenY(L.vy[v]);
  const w = Math.max(6, CELL_W * cam.scale), h = Math.max(5, CELL_H * cam.scale);
  const g = 5, k = Math.min(10, w / 3);
  ctx.save();
  ctx.strokeStyle = THEME.cyan;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const [cx, cy, dx, dy] of [[x - g, y - g, 1, 1], [x + w + g, y - g, -1, 1], [x - g, y + h + g, 1, -1], [x + w + g, y + h + g, -1, -1]] as const) {
    ctx.moveTo(cx + dx * k, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * k);
  }
  ctx.stroke();
  ctx.strokeStyle = rgba(THEME.cyanRGB, 0.12);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, y + h / 2); ctx.lineTo(x - g - 4, y + h / 2);
  ctx.moveTo(x + w + g + 4, y + h / 2); ctx.lineTo(cam.w, y + h / 2);
  ctx.moveTo(x + w / 2, 0); ctx.lineTo(x + w / 2, y - g - 4);
  ctx.moveTo(x + w / 2, y + h + g + 4); ctx.lineTo(x + w / 2, cam.h);
  ctx.stroke();
  const label = `${refLabel(bible, v)} // ${outDegree(bible, v)}↗`;
  ctx.font = `11px ${THEME.mono}`;
  ctx.textBaseline = "bottom";
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = "rgba(4,6,11,0.85)";
  ctx.fillRect(x + w + g + 2, y - g - 18, tw + 8, 16);
  ctx.fillStyle = THEME.cyan;
  ctx.fillText(label, x + w + g + 6, y - g - 4);
  ctx.restore();
}

/** The card under a point. With slop (touch), a near miss within that many px picks the closest card. */
export function pickNode(S: Scene, sx: number, sy: number, now: number, slop = 0): CNode | null {
  let hit: CNode | null = null;
  let near: CNode | null = null, nearD = slop;
  for (const n of S.con.walk()) {
    if (n.dying || now < n.born) continue;
    const r = nodeScreenRect(S, n, now);
    const pad = r.w < 16 ? 8 : 0;
    if (sx >= r.x - pad && sx <= r.x + r.w + pad && sy >= r.y - pad && sy <= r.y + r.h + pad) hit = n;
    else if (slop) {
      const d = Math.hypot(Math.max(r.x - sx, 0, sx - r.x - r.w), Math.max(r.y - sy, 0, sy - r.y - r.h));
      if (d <= nearD) { near = n; nearD = d; }
    }
  }
  return hit ?? near;
}
