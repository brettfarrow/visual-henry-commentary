import type { Bible } from "./data";
import { refLabel, targetLabel, outDegree } from "./data";
import type { Layout } from "./layout";
import { CELL_W, CELL_H, PX, PY, GUTTER, HEADER, heatOf, verseCenter } from "./layout";
import type { Camera } from "./camera";
import type { CNode, Constellation } from "./constellation";
import { CARD_W, CARD_H } from "./constellation";
import { THEME, heat, rgba } from "./theme";
import { wrapVerse, drawVerseText } from "./text";

export interface Settings { links: boolean; reducedMotion: boolean }

export interface Scene {
  bible: Bible;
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
  if (!conActive && S.hoverVerse >= 0 && cellPx >= 1.5) animating = drawTraces(ctx, S, S.hoverVerse, now) || animating;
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
  const overviewLabels: number[] = [];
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
    // header
    if (HEADER * s >= 12) {
      const hs = Math.min(HEADER * s * 0.42, 30);
      ctx.fillStyle = THEME.cyan;
      ctx.font = `600 ${hs}px ${THEME.mono}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(bible.books[b].code, bx + GUTTER * s, by + HEADER * s * 0.55);
      ctx.fillStyle = THEME.inkDim;
      ctx.font = `${hs * 0.55}px ${THEME.mono}`;
      ctx.fillText(`${bible.books[b].name.toUpperCase()}  //  ${bible.books[b].chapters.length} CH`, bx + GUTTER * s + hs * 2.6, by + HEADER * s * 0.55);
      ctx.strokeStyle = rgba(THEME.cyanRGB, 0.35);
      ctx.beginPath();
      ctx.moveTo(bx + GUTTER * s, by + HEADER * s * 0.72);
      ctx.lineTo(bx + bw, by + HEADER * s * 0.72);
      ctx.stroke();
    } else if (bw < 260) {
      overviewLabels.push(b);
    }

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

    // gutter: chapter numbers + Henry commentary brackets (one per chapter)
    if (PY * s >= 2) {
      const chs = L.chapterY[b];
      const chh = L.chapterH[b];
      const gx = bx + (GUTTER - 6) * s;
      ctx.strokeStyle = rgba(THEME.amberRGB, 0.55);
      ctx.lineWidth = Math.max(1, Math.min(2, s * 0.6));
      ctx.beginPath();
      for (let c = 0; c < chs.length; c++) {
        if (chs[c] > wy1 || chs[c] + chh[c] < wy0) continue;
        const y0 = cam.toScreenY(chs[c]), y1 = cam.toScreenY(chs[c] + chh[c]);
        const tick = Math.min(6, 3 * s);
        ctx.moveTo(gx + tick, y0); ctx.lineTo(gx, y0); ctx.lineTo(gx, y1); ctx.lineTo(gx + tick, y1);
      }
      ctx.stroke();
      if (PY * s >= 7) {
        const fs = Math.min(PY * s * 0.75, 15);
        ctx.font = `${fs}px ${THEME.mono}`;
        ctx.fillStyle = THEME.inkDim;
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        for (let c = 0; c < chs.length; c++) {
          if (chs[c] > wy1 || chs[c] + chh[c] < wy0) continue;
          ctx.fillText(String(c + 1), gx - 4 * s, cam.toScreenY(chs[c]));
        }
        ctx.textAlign = "left";
      }
    }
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

  // overview labels on top of the blocks
  if (overviewLabels.length) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const b of overviewLabels) {
      const r = L.books[b];
      const w = r.w * s;
      const fs = Math.max(7, Math.min(w * 0.26, 34));
      const cx = cam.toScreenX(r.x + r.w / 2 + GUTTER / 2), cy = cam.toScreenY(r.y + Math.min(r.h / 2, 30 * PY));
      ctx.font = `700 ${fs}px ${THEME.mono}`;
      const tw = ctx.measureText(bible.books[b].code).width;
      ctx.fillStyle = "rgba(4,6,11,0.72)";
      ctx.fillRect(cx - tw / 2 - 4, cy - fs * 0.62, tw + 8, fs * 1.24);
      ctx.fillStyle = THEME.ink;
      ctx.fillText(bible.books[b].code, cx, cy);
    }
    ctx.textAlign = "left";
  }
  ctx.globalAlpha = 1;
}

function drawVerseNumbers(ctx: CanvasRenderingContext2D, S: Scene, wy0: number, wy1: number, wx0: number, wx1: number) {
  const { bible, L, cam } = S;
  const s = cam.scale;
  const fs = Math.min(CELL_H * s * 0.62, 13);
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

export function nodeScreenRect(S: Scene, n: CNode, now: number) {
  const { cam } = S;
  const e = S.settings.reducedMotion ? 1 : easeOutBack(clamp01((now - n.born) / 380));
  const w = CARD_W * n.s * cam.scale * e, h = CARD_H * n.s * cam.scale * e;
  const x = cam.toScreenX(n.x) - w / 2, y = cam.toScreenY(n.y) - h / 2;
  return { x, y, w, h, e };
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
    ctx.globalAlpha = a;
    ctx.strokeStyle = rgba(onPath ? THEME.cyanRGB : THEME.signalRGB, 0.18);
    ctx.lineWidth = lw * 4;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.strokeStyle = onPath ? THEME.cyan : rgba(THEME.signalRGB, 0.85);
    ctx.lineWidth = lw;
    ctx.stroke();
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

  // nodes
  for (const n of con.walk()) {
    const a = nodeAlpha(S, n, now);
    if (a <= 0) { if (now < n.born) animating = true; continue; }
    const r = nodeScreenRect(S, n, now);
    if (r.e < 1 || a < 1) animating = true;
    if (r.x > cam.w || r.y > cam.h || r.x + r.w < 0 || r.y + r.h < 0) continue;
    ctx.globalAlpha = a;
    const isFocus = con.focus === n;
    const color = isFocus ? THEME.cyanRGB : n.expanded ? THEME.cyanRGB : THEME.signalRGB;
    if (r.w < 16) {
      ctx.fillStyle = rgba(color, 0.95);
      ctx.beginPath(); ctx.arc(r.x + r.w / 2, r.y + r.h / 2, Math.max(1.8, r.w / 5), 0, Math.PI * 2); ctx.fill();
      continue;
    }
    if (r.w < 70) {
      ctx.fillStyle = rgba(color, 0.95);
      ctx.fillRect(r.x + r.w / 2 - 2.5, r.y + r.h / 2 - 2.5, 5, 5);
      ctx.font = `${Math.max(8, Math.min(11, r.w / 5))}px ${THEME.mono}`;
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
    ctx.fillText(`D${n.depth} · ${outDegree(bible, n.verse)}↗`, r.x + r.w - fs * 0.5, r.y + hh / 2 + 1);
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

export function pickNode(S: Scene, sx: number, sy: number, now: number): CNode | null {
  let hit: CNode | null = null;
  for (const n of S.con.walk()) {
    if (n.dying || now < n.born) continue;
    const r = nodeScreenRect(S, n, now);
    const pad = r.w < 16 ? 8 : 0;
    if (sx >= r.x - pad && sx <= r.x + r.w + pad && sy >= r.y - pad && sy <= r.y + r.h + pad) hit = n;
  }
  return hit;
}
