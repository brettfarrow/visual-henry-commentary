import { GUTTER, HEADER, type Layout } from "./layout";
import type { Camera, View } from "./camera";

export interface Box { left: number; top: number; right: number; bottom: number }

/** The screen box of the chip buttons themselves (the nav around them spans the full width). */
export function buttonsBox(nav: HTMLElement): Box | null {
  let box: Box | null = null;
  for (const el of Array.from(nav.children)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    box = box
      ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) }
      : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  return box;
}

/** True while any book's drawn content sits under the box (by more than a hairline). */
export function isCovered(L: Layout, cam: Camera, box: Box): boolean {
  const s = cam.scale, m = -2;
  // header text and gutter (chapter numbers, brackets) start drawing just past the overview zoom
  const extras = s > 0.21;
  for (let b = 0; b < L.books.length; b++) {
    const r = L.books[b];
    const x0 = cam.toScreenX(r.x + (extras ? GUTTER * 0.3 : GUTTER));
    const y0 = cam.toScreenY(extras ? r.y + HEADER * 0.25 : L.rowY[L.rowStart[b]]);
    const x1 = cam.toScreenX(r.x + r.w), y1 = cam.toScreenY(r.y + r.h);
    if (x0 < box.right + m && x1 > box.left - m && y0 < box.bottom + m && y1 > box.top - m) return true;
  }
  return false;
}

/**
 * The home view: the whole canon, framed in whichever part of the screen beside or
 * below the chip buttons gives the larger map, so the chips never sit on a book there.
 */
export function homeView(L: Layout, cam: Camera, box: Box | null, floor = cam.h): View {
  // floor: the screen y where the bottom buttons start; the map stays above it
  const x = -40, y = -40, W = L.width + 80, H = L.height + 80, pad = 0.94;
  const areas = box
    ? [
        { x: box.right + 12, y: 0, w: cam.w - box.right - 12, h: floor }, // right of the chips
        { x: 0, y: box.bottom + 10, w: cam.w, h: floor - box.bottom - 10 }, // below them
      ].filter((a) => a.w > 0 && a.h > 0)
    : [];
  if (!areas.length) areas.push({ x: 0, y: 0, w: cam.w, h: floor });
  let best: View | null = null;
  for (const a of areas) {
    const scale = Math.max(cam.minScale, Math.min((a.w * pad) / W, (a.h * pad) / H, cam.maxScale));
    if (best && scale <= best.scale) continue;
    best = {
      cx: x + W / 2 - (a.x + a.w / 2 - cam.w / 2) / scale,
      cy: y + H / 2 - (a.y + a.h / 2 - cam.h / 2) / scale,
      scale,
    };
  }
  return best!;
}
