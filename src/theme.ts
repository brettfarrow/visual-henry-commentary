// Visual language: "phosphor terminal over a printed codex".
// Original palette: deep ink background, cyan phosphor for structure, amber for
// commentary (Henry's voice), signal magenta for cross-reference traces.
export const THEME = {
  bg: "#04060b",
  bgGrid: "rgba(64, 214, 255, 0.045)",
  bgGridMajor: "rgba(64, 214, 255, 0.09)",
  ink: "#d9f6ff", // primary text on dark
  inkDim: "rgba(190, 230, 245, 0.55)",
  inkFaint: "rgba(160, 210, 230, 0.28)",
  cyan: "#3fe0ff", // structure, selection, verse cells
  cyanRGB: [63, 224, 255] as const,
  amber: "#ffb547", // Henry commentary layer
  amberRGB: [255, 181, 71] as const,
  signal: "#ff3d81", // cross-reference traces
  signalRGB: [255, 61, 129] as const,
  lime: "#9dff6a", // recursion depth accents
  panel: "rgba(6, 14, 24, 0.86)",
  panelEdge: "rgba(63, 224, 255, 0.55)",
  mono: `"JetBrains Mono", "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`,
  serif: `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`,
};

// Heat ramp for out-degree (how many cross references leave a verse).
// ink-blue -> cyan -> white-hot.
export function heat(t: number, alpha = 1): string {
  const x = Math.max(0, Math.min(1, t));
  let r: number, g: number, b: number;
  if (x < 0.5) {
    const k = x / 0.5;
    r = 14 + (63 - 14) * k; g = 40 + (224 - 40) * k; b = 70 + (255 - 70) * k;
  } else {
    const k = (x - 0.5) / 0.5;
    r = 63 + (235 - 63) * k; g = 224 + (252 - 224) * k; b = 255;
  }
  return `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
}

export const rgba = (c: readonly [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
