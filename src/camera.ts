// World <-> screen camera with an "optimal" zoom-pan flight
// (van Wijk & Nuij, "Smooth and efficient zooming and panning", 2003):
// the camera zooms out while it travels and back in on arrival, which reads
// as a jump through hyperspace instead of a slide across the page.
export interface View { cx: number; cy: number; scale: number }

export class Camera {
  cx = 0; cy = 0; scale = 1;
  w = 1; h = 1;
  minScale = 0.01; maxScale = 20000;
  private flight: { from: View; to: View; t0: number; dur: number; path: (t: number) => View } | null = null;

  toScreenX(x: number) { return (x - this.cx) * this.scale + this.w / 2; }
  toScreenY(y: number) { return (y - this.cy) * this.scale + this.h / 2; }
  toWorldX(sx: number) { return (sx - this.w / 2) / this.scale + this.cx; }
  toWorldY(sy: number) { return (sy - this.h / 2) / this.scale + this.cy; }

  get flying() { return this.flight !== null; }

  zoomAt(sx: number, sy: number, factor: number) {
    this.flight = null;
    const wx = this.toWorldX(sx), wy = this.toWorldY(sy);
    this.scale = clamp(this.scale * factor, this.minScale, this.maxScale);
    this.cx = wx - (sx - this.w / 2) / this.scale;
    this.cy = wy - (sy - this.h / 2) / this.scale;
  }

  panBy(dx: number, dy: number) {
    this.flight = null;
    this.cx -= dx / this.scale;
    this.cy -= dy / this.scale;
  }

  fit(x: number, y: number, w: number, h: number, pad = 0.9): View {
    const scale = clamp(Math.min((this.w * pad) / w, (this.h * pad) / h), this.minScale, this.maxScale);
    return { cx: x + w / 2, cy: y + h / 2, scale };
  }

  set(v: View) { this.flight = null; this.cx = v.cx; this.cy = v.cy; this.scale = v.scale; }

  flyTo(to: View, now: number, reducedMotion = false) {
    const from: View = { cx: this.cx, cy: this.cy, scale: this.scale };
    if (reducedMotion) { this.set(to); return; }
    const { path, S } = smoothZoom(from, to, this.w);
    const dur = clamp(S * 420, 350, 2200);
    this.flight = { from, to, t0: now, dur, path };
  }

  /** advance; returns true while animating */
  tick(now: number): boolean {
    const f = this.flight;
    if (!f) return false;
    // clamp at both ends: a frame timestamp can come in before t0, and a negative t
    // runs the path backwards past its start (far enough back, the scale overflows)
    const t = Math.max(0, Math.min(1, (now - f.t0) / f.dur));
    const v = f.path(easeInOut(t));
    this.cx = v.cx; this.cy = v.cy; this.scale = v.scale;
    if (t >= 1) { this.set(f.to); return false; }
    return true;
  }
}

function smoothZoom(a: View, b: View, viewportW: number) {
  const rho = 1.42;
  const w0 = viewportW / a.scale, w1 = viewportW / b.scale;
  const dx = b.cx - a.cx, dy = b.cy - a.cy;
  const u1 = Math.hypot(dx, dy);
  if (u1 < 1e-6 * Math.max(w0, w1)) {
    const S = Math.abs(Math.log(w1 / w0)) / rho;
    return {
      S,
      path: (t: number) => {
        const w = w0 * Math.exp(Math.log(w1 / w0) * t);
        return { cx: a.cx + dx * t, cy: a.cy + dy * t, scale: viewportW / w };
      },
    };
  }
  const b0 = (w1 * w1 - w0 * w0 + rho ** 4 * u1 * u1) / (2 * w0 * rho * rho * u1);
  const b1 = (w1 * w1 - w0 * w0 - rho ** 4 * u1 * u1) / (2 * w1 * rho * rho * u1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  return {
    S,
    path: (t: number) => {
      const s = t * S;
      const u = (w0 / (rho * rho)) * Math.cosh(r0) * Math.tanh(rho * s + r0) - (w0 / (rho * rho)) * Math.sinh(r0);
      const w = (w0 * Math.cosh(r0)) / Math.cosh(rho * s + r0);
      return { cx: a.cx + (dx * u) / u1, cy: a.cy + (dy * u) / u1, scale: viewportW / w };
    },
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
