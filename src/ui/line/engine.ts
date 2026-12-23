/** OS-L109 · the line of the new look: dots in, one closed line out (the kolam). Dots stand on whole numbers. If the loops
 *  around them do not join into one line, `weave` opens the crossing nearest the middle until they do.
 *  The same output as the design's own line-engine.mjs; tests/unit/line/engine.test.ts holds both to 1–60. */
export type Dot = readonly [number, number];
type Step = {i: number; a: number; b: number; o: number; n: number};
type Vector = [number, number];
const U: Vector[] = [[1, 0], [0, -1], [-1, 0], [0, 1]]; // E N W S, y down
const round = (n: number) => +n.toFixed(2);

export type WeaveOptions = {unit?: number; r?: number; single?: boolean; cx?: number; cy?: number; k?: number; k2?: number; th?: number};
export type Weave = {paths: string[]; loops: number; first: number; opened: number};

export function weave(dots: readonly Dot[], {unit = 40, r = .4, single = true, cx = 0, cy = 0, k = .27, k2 = .2, th = 53}: WeaveOptions = {}): Weave {
  const key = (x: number, y: number) => x + ',' + y, at = new Map(dots.map((d, i) => [key(d[0], d[1]), i]));
  const open = new Set<string>();
  const edge = (a: number, b: number) => Math.min(a, b) + '-' + Math.max(a, b);
  const next = (i: number, side: number) => {
    const n = at.get(key(dots[i][0] + U[side][0], dots[i][1] + U[side][1]));
    return n === undefined || open.has(edge(i, n)) ? -1 : n;
  };
  const trace = () => {
    const seen = new Set<string>(), loops: Step[][] = [], owner = new Map<string, Set<number>>();
    for (let i = 0; i < dots.length; i++) {
      const sides = [0, 1, 2, 3].filter(side => next(i, side) >= 0);
      if (!sides.length) { loops.push([{i, a: -1, b: 0, o: 0, n: 0}]); continue; }
      for (const side of sides) for (const turn of [1, -1]) {
        let ci = i, cs = side, co = turn;
        const steps: Step[] = [];
        if (seen.has(ci + '|' + cs + '|' + co)) continue;
        while (!seen.has(ci + '|' + cs + '|' + co)) {
          seen.add(ci + '|' + cs + '|' + co);
          let b = (cs + co + 4) % 4, n = 1;
          while (next(ci, b) < 0) { b = (b + co + 4) % 4; n++; }
          seen.add(ci + '|' + b + '|' + (-co)); // the same stretch walked the other way
          steps.push({i: ci, a: cs, b, o: co, n});
          const to = next(ci, b), e = edge(ci, to);
          if (!owner.has(e)) owner.set(e, new Set());
          owner.get(e)!.add(loops.length);
          ci = to; cs = (b + 2) % 4; co = -co;
        }
        loops.push(steps);
      }
    }
    return {loops, owner};
  };
  let traced = trace(), guard = 0;
  const middle = (e: string): Vector => { const [a, b] = e.split('-').map(Number); return [(dots[a][0] + dots[b][0]) / 2, (dots[a][1] + dots[b][1]) / 2]; };
  const first = traced.loops.length;
  while (single && traced.loops.length > 1 && guard++ < 200) {
    const crossings = [...traced.owner].filter(([, loops]) => loops.size > 1).map(([e]) => e);
    if (!crossings.length) break;
    const mx = dots.reduce((s, d) => s + d[0], 0) / dots.length, my = dots.reduce((s, d) => s + d[1], 0) / dots.length;
    crossings.sort((p, q) => {
      const P = middle(p), Q = middle(q);
      return Math.hypot(P[0] - mx, P[1] - my) - Math.hypot(Q[0] - mx, Q[1] - my) || P[1] - Q[1] || P[0] - Q[0];
    });
    open.add(crossings[0]);
    traced = trace();
  }
  const point = (i: number, v: Vector, m: number): Vector => [cx + (dots[i][0] + v[0] * m) * unit, cy + (dots[i][1] + v[1] * m) * unit];
  const co = Math.cos(th * Math.PI / 180), si = Math.sin(th * Math.PI / 180);
  const paths = traced.loops.map(steps => {
    if (steps[0].a === -1) {
      const [x, y] = point(steps[0].i, [0, 0], 0), R = r * unit;
      return `M${round(x + R)} ${round(y)}A${round(R)} ${round(R)} 0 1 0 ${round(x - R)} ${round(y)}A${round(R)} ${round(R)} 0 1 0 ${round(x + R)} ${round(y)}Z`;
    }
    let d = '';
    steps.forEach((s, j) => {
      const pts: Vector[] = [], tan: Vector[] = [];
      const ua = U[s.a], un = U[(s.a + s.o + 4) % 4];
      pts.push(point(s.i, ua, .5)); tan.push([-ua[0] * co + un[0] * si, -ua[1] * co + un[1] * si]);
      for (let m = 1; m < s.n; m++) {
        const c = (s.a + s.o * m + 8) % 4;
        pts.push(point(s.i, U[c], r)); tan.push(U[(c + s.o + 4) % 4]);
      }
      const ub = U[s.b], up = U[(s.b - s.o + 4) % 4];
      pts.push(point(s.i, ub, .5)); tan.push([ub[0] * co - up[0] * si, ub[1] * co - up[1] * si]);
      if (!j) d += `M${round(pts[0][0])} ${round(pts[0][1])}`;
      for (let m = 0; m + 1 < pts.length; m++) {
        const h1 = (m === 0 ? k : k2) * unit, h2 = (m + 2 === pts.length ? k : k2) * unit, a = pts[m], b = pts[m + 1];
        if (s.n === 1 && th === 45) { d += `L${round(b[0])} ${round(b[1])}`; continue; }
        d += `C${round(a[0] + tan[m][0] * h1)} ${round(a[1] + tan[m][1] * h1)} ${round(b[0] - tan[m + 1][0] * h2)} ${round(b[1] - tan[m + 1][1] * h2)} ${round(b[0])} ${round(b[1])}`;
      }
    });
    return d + 'Z';
  });
  return {paths, loops: traced.loops.length, first, opened: open.size};
}

/** Every dot within `size` steps of the middle. */
export const diamond = (size: number): Dot[] => {
  const dots: Dot[] = [];
  for (let y = -size; y <= size; y++) for (let x = -size; x <= size; x++) if (Math.abs(x) + Math.abs(y) <= size) dots.push([x, y]);
  return dots;
};
export const rect = (w: number, h: number): Dot[] => {
  const dots: Dot[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dots.push([x - (w - 1) / 2, y - (h - 1) / 2]);
  return dots;
};
/** `count` dots in the order a day fills them, from the middle out (up to 85). */
export const spiral = (count: number): Dot[] => diamond(6).sort((a, b) =>
  (Math.abs(a[0]) + Math.abs(a[1])) - (Math.abs(b[0]) + Math.abs(b[1])) || Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0])).slice(0, count);
/** `count` dots in rows, left to right. */
export const row = (count: number, rows = 1): Dot[] => {
  const cols = Math.ceil(count / rows), dots: Dot[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (dots.length < count) dots.push([x, y]);
  return dots;
};
