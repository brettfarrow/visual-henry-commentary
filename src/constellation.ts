import type { Bible } from "./data";

// Recursive cross-reference expansion. Each expanded verse grows a ring (root)
// or a fan (descendants) of its strongest references, each drawn smaller than
// its parent. Because the tree is anchored in world space and shrinks by a
// constant ratio, "going deeper" is just zooming in: the same camera handles
// one level or twelve.
export const CARD_W = 100;
export const CARD_H = 60;
export const RING_R = 125;
export const CHILD_SCALE = 0.45;
export const MAX_CHILDREN = 10;
/** Henry's citations per node; they sit on an outer arc so the two kinds stay apart */
export const MAX_HENRY = 8;
const HENRY_R = 1.6;
const ROOT_SCALE = 1;

export interface CNode {
  id: number;
  verse: number;
  edge: number; // CSR edge index from parent (-1 for root and Henry links)
  kind: "x" | "h"; // reached by a cross reference (OpenBible) or by Matthew Henry citing it
  parent: CNode | null;
  children: CNode[];
  expanded: boolean;
  /** Henry's branches are in (false while his text for the verse's book is still downloading) */
  henryDone: boolean;
  hidden: number; // references not shown in the fan
  x: number; y: number; s: number; angle: number;
  depth: number;
  born: number; // ms timestamp for bloom / decode animation
  dying: number; // ms timestamp when collapse started, or 0
}

let nextId = 1;

export class Constellation {
  root: CNode | null = null;
  focus: CNode | null = null;
  closing = 0;

  /** verses Henry cites in his comment on a verse; null while his text for that book is still loading */
  henryTargets: ((verse: number) => number[] | null) | null = null;
  /** when false, cards grow only Henry's branches, no OpenBible cross references */
  showXrefs = true;

  open(bible: Bible, verse: number, x: number, y: number, now: number): CNode {
    this.root = {
      id: nextId++, verse, edge: -1, kind: "x", parent: null, children: [], expanded: false, henryDone: false, hidden: 0,
      x, y, s: ROOT_SCALE, angle: -Math.PI / 2, depth: 0, born: now, dying: 0,
    };
    this.closing = 0;
    this.expand(bible, this.root, now);
    this.focus = this.root;
    return this.root;
  }

  close(now: number) { if (this.root && !this.closing) this.closing = now; }

  expand(bible: Bible, node: CNode, now: number) {
    if (node.expanded) return;
    node.expanded = true;
    const a = bible.xOffsets[node.verse], z = bible.xOffsets[node.verse + 1];
    // skip references that point back up the current path, they'd draw a loop
    const ancestors = new Set<number>();
    for (let p: CNode | null = node; p; p = p.parent) ancestors.add(p.verse);
    const edges: number[] = [];
    if (this.showXrefs) for (let e = a; e < z && edges.length < MAX_CHILDREN; e++) if (!ancestors.has(bible.xTarget[e])) edges.push(e);
    node.hidden = this.showXrefs ? z - a - edges.length : 0;
    const isRoot = node.parent === null;
    const n = edges.length;
    const fan = isRoot ? Math.PI * 2 : Math.min(Math.PI * 0.85, 0.36 * Math.max(1, n));
    const r = RING_R * node.s;
    node.children = edges.map((e, i) => {
      const ang = isRoot
        ? node.angle + (i / n) * fan
        : node.angle - fan / 2 + (n === 1 ? fan / 2 : (i / (n - 1)) * fan);
      return {
        id: nextId++, verse: bible.xTarget[e], edge: e, kind: "x" as const, parent: node, children: [], expanded: false, henryDone: false, hidden: 0,
        x: node.x + Math.cos(ang) * r, y: node.y + Math.sin(ang) * r, s: node.s * CHILD_SCALE, angle: ang,
        depth: node.depth + 1, born: now + 60 + i * 55, dying: 0,
      };
    });
    node.henryDone = false;
    this.growHenry(node, now);
  }

  /** Henry's citations: an outer arc, offset half a step so they sit between the inner cards.
   *  Returns false while his text for the verse's book hasn't arrived; call again once it has. */
  growHenry(node: CNode, now: number): boolean {
    if (node.henryDone) return true;
    const targets = this.henryTargets ? this.henryTargets(node.verse) : [];
    if (targets === null) return false;
    node.henryDone = true;
    const ancestors = new Set<number>();
    for (let p: CNode | null = node; p; p = p.parent) ancestors.add(p.verse);
    const xSet = new Set(node.children.filter((c) => c.kind === "x").map((c) => c.verse));
    const henry = targets.filter((v) => !ancestors.has(v) && !xSet.has(v) && v !== node.verse).slice(0, MAX_HENRY);
    const isRoot = node.parent === null;
    const n = node.children.filter((c) => c.kind === "x").length;
    const r = RING_R * node.s;
    const m = henry.length;
    const hfan = isRoot ? Math.PI * 2 : Math.min(Math.PI * 0.85, 0.3 * Math.max(1, m));
    const hr = r * HENRY_R;
    henry.forEach((v, i) => {
      const ang = isRoot
        ? node.angle + ((i + 0.5) / m) * hfan
        : node.angle - hfan / 2 + (m === 1 ? hfan / 2 : (i / (m - 1)) * hfan);
      node.children.push({
        id: nextId++, verse: v, edge: -1, kind: "h", parent: node, children: [], expanded: false, henryDone: false, hidden: 0,
        x: node.x + Math.cos(ang) * hr, y: node.y + Math.sin(ang) * hr, s: node.s * CHILD_SCALE, angle: ang,
        depth: node.depth + 1, born: now + 140 + (n + i) * 45, dying: 0,
      });
    });
    return true;
  }

  /** grow Henry's branches on every open card that was waiting for his text; true if any grew */
  growPendingHenry(now: number): boolean {
    let grew = false;
    for (const n of this.walk()) {
      if (!n.expanded || n.dying || n.henryDone) continue;
      const before = n.children.length;
      if (this.growHenry(n, now) && n.children.length > before) grew = true;
    }
    return grew;
  }

  collapse(node: CNode, now: number) {
    node.expanded = false;
    const kill = (c: CNode) => { c.dying = now; c.children.forEach(kill); };
    node.children.forEach(kill);
  }

  /** drop nodes whose fade-out finished */
  sweep(now: number) {
    const prune = (n: CNode) => {
      n.children = n.children.filter((c) => !(c.dying && now - c.dying > 260));
      n.children.forEach(prune);
    };
    if (this.root) prune(this.root);
    if (this.closing && now - this.closing > 320) { this.root = null; this.focus = null; this.closing = 0; }
  }

  *walk(): Generator<CNode> {
    if (!this.root) return;
    const stack: CNode[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      yield n;
      for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
    }
  }

  /** world-space bounds of a node and its fan, for camera framing */
  bounds(node: CNode): { x: number; y: number; w: number; h: number } {
    let x0 = node.x - (CARD_W * node.s) / 2, x1 = node.x + (CARD_W * node.s) / 2;
    let y0 = node.y - (CARD_H * node.s) / 2, y1 = node.y + (CARD_H * node.s) / 2;
    for (const c of node.children) {
      x0 = Math.min(x0, c.x - (CARD_W * c.s) / 2); x1 = Math.max(x1, c.x + (CARD_W * c.s) / 2);
      y0 = Math.min(y0, c.y - (CARD_H * c.s) / 2); y1 = Math.max(y1, c.y + (CARD_H * c.s) / 2);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  path(node: CNode | null): CNode[] {
    const out: CNode[] = [];
    for (let p = node; p; p = p.parent) out.unshift(p);
    return out;
  }
}
