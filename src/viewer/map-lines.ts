// The lines of a story map. Each starts on the button someone presses and ends
// at the edge of the page it opens. A line may cross the page it starts on,
// never another page or a name. Pure geometry: what goes in are boxes, what
// comes out are corners and a place for the button's words.
//
// A line follows a grid made from the free lanes beside and between the pages.
// The cheapest way through it wins: short, few corners, clear of other lines.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface MapStep {
  /** The page's picture. */
  page: Box;
  /** Its name, as wide as its words. */
  name: Box;
}

export interface MapLink {
  from: string;
  to: string;
  /** The middle of the button; null when no button leads there. */
  press: Point | null;
  /** The size of the button's words on the line; null without words. */
  words: { w: number; h: number } | null;
}

export interface MapLine {
  points: Point[];
  /** The middle of the button's words; null when there are none or no room. */
  words: Point | null;
}

/** How far a line stays from pages and names, and where its arrowhead stops short of a page. */
const CLEAR = 7;
const HEAD = 10;
const LANES = [20, 32, 44, 56];
const CORNER_COST = 70;
const CROSS_COST = 120;
/** Per pixel two lines would run on top of each other. */
const SHARE_COST = 30;
/** Per pixel over the page a line starts on. */
const COVER_COST = 0.6;
const SAME_END_COST = 160;
/** How many comparisons a map may take, about a quarter of a second. Lines after that go straight to their page. */
const WORK = 60_000_000;

type Side = 'left' | 'right' | 'top' | 'bottom';
interface Segment {
  a: Point;
  b: Point;
}

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });
/** Whether a level or upright segment runs through the inside of a box. */
export function runsThrough(s: Segment, b: Box): boolean {
  const [x0, x1] = [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)];
  const [y0, y1] = [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)];
  return x0 < b.x + b.w && x1 > b.x && y0 < b.y + b.h && y1 > b.y;
}
export function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

const segments = (points: Point[]): Segment[] => points.slice(1).map((b, i) => ({ a: points[i] as Point, b }));
const isLevel = (s: Segment): boolean => s.a.y === s.b.y;

/** How far two parallel segments run along each other, closer than a lane apart. */
function shared(s: Segment, t: Segment): number {
  if (isLevel(s) !== isLevel(t)) return 0;
  const [along, across] = isLevel(s) ? (['x', 'y'] as const) : (['y', 'x'] as const);
  if (Math.abs(s.a[across] - t.a[across]) > 8) return 0;
  return Math.max(0, Math.min(Math.max(s.a[along], s.b[along]), Math.max(t.a[along], t.b[along])) - Math.max(Math.min(s.a[along], s.b[along]), Math.min(t.a[along], t.b[along])));
}

function crosses(s: Segment, t: Segment): boolean {
  if (isLevel(s) === isLevel(t)) return false;
  const [level, upright] = isLevel(s) ? [s, t] : [t, s];
  const x = upright.a.x;
  const y = level.a.y;
  return x > Math.min(level.a.x, level.b.x) && x < Math.max(level.a.x, level.b.x) && y > Math.min(upright.a.y, upright.b.y) && y < Math.max(upright.a.y, upright.b.y);
}

const unique = (list: number[]): number[] => [...new Set(list.map((n) => Math.round(n * 10) / 10))].sort((a, b) => a - b);
const inside = (n: number, from: number, size: number, edge = 6): number => Math.min(from + size - edge, Math.max(from + edge, n));

export function mapLines(steps: Map<string, MapStep>, links: MapLink[]): MapLine[] {
  const all = [...steps.values()];
  const drawn: { points: Point[]; words: Box | null }[] = [];
  const ends: Point[] = [];
  const out: MapLine[] = links.map(() => ({ points: [], words: null }));
  const work = { left: WORK };

  // Short ways first: a long one has more freedom to go around them.
  const distance = (l: MapLink): number => {
    const [a, b] = [steps.get(l.from)?.page, steps.get(l.to)?.page];
    return a && b ? Math.abs(a.x - b.x) + Math.abs(a.y - b.y) : 0;
  };
  const order = links.map((_, i) => i).sort((i, j) => distance(links[i] as MapLink) - distance(links[j] as MapLink) || i - j);

  for (const i of order) {
    const link = links[i] as MapLink;
    const from = steps.get(link.from);
    const to = steps.get(link.to);
    if (!from || !to || from === to) continue;
    const p = from.page;
    const start = link.press ? { x: inside(link.press.x, p.x, p.w), y: inside(link.press.y, p.y, p.h) } : { x: p.x + p.w, y: p.y + p.h / 2 };
    const points = work.left > 0 ? way(start, from, to, all, drawn.flatMap((d) => segments(d.points)), drawn.flatMap((d) => (d.words ? [d.words] : [])), ends, work) : straight(start, to.page);
    const end = points[points.length - 1];
    if (end) ends.push(end);
    out[i] = { points, words: null };
    drawn.push({ points, words: null });
  }

  // The words go on last, when every line is known.
  const placed: Box[] = [];
  links.forEach((link, i) => {
    const line = out[i] as MapLine;
    if (!link.words || line.points.length < 2) return;
    const others = out.flatMap((l, j) => (j === i ? [] : segments(l.points)));
    line.words = wordsOn(line.points, link.words, all, others, placed);
    if (line.words) placed.push({ x: line.words.x - link.words.w / 2, y: line.words.y - link.words.h / 2, ...link.words });
  });
  return out;
}

interface Goal extends Point {
  side: Side;
}

/** The cheapest way from a point on one page to the edge of another. */
function way(start: Point, from: MapStep, to: MapStep, all: MapStep[], lines: Segment[], words: Box[], ends: Point[], work: { left: number }): Point[] {
  const goals: Goal[] = [];
  const t = to.page;
  for (const y of unique([inside(start.y, t.y, t.h, t.h * 0.15), t.y + t.h / 2, t.y + t.h * 0.3, t.y + t.h * 0.7])) {
    goals.push({ x: t.x - HEAD, y, side: 'left' }, { x: t.x + t.w + HEAD, y, side: 'right' });
  }
  for (const x of unique([inside(start.x, t.x, t.w, t.w * 0.15), t.x + t.w / 2, t.x + t.w * 0.3, t.x + t.w * 0.7])) {
    goals.push({ x, y: t.y - HEAD, side: 'top' }, { x, y: t.y + t.h + HEAD, side: 'bottom' });
  }

  const xs = unique([start.x, ...goals.map((g) => g.x), ...all.flatMap(({ page: b }) => LANES.flatMap((l) => [b.x - l, b.x + b.w + l]))]);
  const ys = unique([start.y, ...goals.map((g) => g.y), ...all.flatMap(({ page: b, name }) => LANES.flatMap((l) => [name.y - l, b.y + b.h + l]))]);
  const walls = [...all.filter((s) => s !== from).map((s) => grow(s.page, CLEAR)), ...all.map((s) => grow(s.name, 3))];
  const at = (n: number): Point => ({ x: xs[n % xs.length] as number, y: ys[Math.floor(n / xs.length)] as number });
  const index = (p: Point): number => ys.indexOf(Math.round(p.y * 10) / 10) * xs.length + xs.indexOf(Math.round(p.x * 10) / 10);

  /** The cost of one stretch of the grid; Infinity through a page or a name. */
  const costs = new Map<number, number>();
  const stretch = (a: number, b: number): number => {
    const key = Math.min(a, b) * 4 + (Math.abs(a - b) === 1 ? 0 : 1);
    const known = costs.get(key);
    if (known !== undefined) return known;
    work.left -= walls.length + lines.length;
    const s = { a: at(a), b: at(b) };
    const length = Math.abs(s.a.x - s.b.x) + Math.abs(s.a.y - s.b.y);
    let cost = length;
    if (walls.some((w) => runsThrough(s, w))) cost = Infinity;
    else {
      if (runsThrough(s, from.page)) cost += length * COVER_COST;
      for (const l of lines) cost += shared(s, l) * SHARE_COST + (crosses(s, l) ? CROSS_COST : 0);
      if (words.some((w) => runsThrough(s, w))) cost += CROSS_COST;
    }
    costs.set(key, cost);
    return cost;
  };

  // A* over grid points and the direction a line arrives in: 0 → 1 ← 2 ↓ 3 ↑. What is left is at least the way to the page.
  const goalBox = grow(t, HEAD);
  const ahead = (n: number): number => {
    const p = at(n);
    return Math.max(goalBox.x - p.x, 0, p.x - goalBox.x - goalBox.w) + Math.max(goalBox.y - p.y, 0, p.y - goalBox.y - goalBox.h);
  };
  const size = xs.length * ys.length;
  const moves = [1, -1, xs.length, -xs.length];
  const wanted: Record<Side, number> = { left: 0, right: 1, top: 2, bottom: 3 };
  const goalAt = new Map(goals.map((g) => [index(g) * 4 + wanted[g.side], g]));
  const best = new Float64Array(size * 4).fill(Infinity);
  const before = new Int32Array(size * 4).fill(-1);
  const done = new Uint8Array(size * 4);
  const queue = new Heap();
  const first = index(start);
  for (let d = 0; d < 4; d++) {
    best[first * 4 + d] = 0;
    queue.add(first * 4 + d, ahead(first));
  }
  let end = -1;
  let endCost = Infinity;
  for (let state = queue.take(); state !== undefined; state = queue.take()) {
    const cost = best[state] as number;
    const n = Math.floor(state / 4);
    if (cost + ahead(n) >= endCost) break;
    if (done[state]) continue;
    done[state] = 1;
    const goal = goalAt.get(state);
    if (goal) {
      const near = ends.filter((e) => Math.abs(e.x - goal.x) + Math.abs(e.y - goal.y) < 14).length;
      // Reading order: into a page from its left or its top, given the choice.
      const total = cost + near * SAME_END_COST + (goal.side === 'left' ? 0 : goal.side === 'right' ? 60 : 25);
      if (total < endCost) [end, endCost] = [state, total];
    }
    const direction = state % 4;
    const column = n % xs.length;
    for (let d = 0; d < 4; d++) {
      if ((d ^ 1) === direction || (d === 0 && column === xs.length - 1) || (d === 1 && column === 0)) continue;
      const m = n + (moves[d] as number);
      if (m < 0 || m >= size) continue;
      const step = stretch(n, m);
      if (step === Infinity) continue;
      const total = cost + step + (d === direction ? 0 : CORNER_COST);
      if (total < (best[m * 4 + d] as number)) {
        best[m * 4 + d] = total;
        before[m * 4 + d] = state;
        queue.add(m * 4 + d, total + ahead(m));
      }
    }
  }
  if (end < 0) return [];

  const back: Point[] = [];
  for (let s = end; s >= 0; s = before[s] as number) back.push(at(Math.floor(s / 4)));
  // Only the corners.
  return back.reverse().filter((q, k, list) => {
    const [a, b] = [list[k - 1], list[k + 1]];
    return !a || !b || !((a.x === q.x && q.x === b.x) || (a.y === q.y && q.y === b.y));
  });
}

/** The plain way to a page: along, then up or down to its nearest edge. */
function straight(start: Point, to: Box): Point[] {
  const middle = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  if (start.y > to.y && start.y < to.y + to.h) return [start, { x: start.x < middle.x ? to.x - HEAD : to.x + to.w + HEAD, y: start.y }];
  return [start, { x: middle.x, y: start.y }, { x: middle.x, y: start.y < middle.y ? to.y - HEAD : to.y + to.h + HEAD }];
}

/** The first place along a line where the button's words touch nothing else. */
function wordsOn(points: Point[], words: { w: number; h: number }, all: MapStep[], others: Segment[], placed: Box[]): Point | null {
  const pages = all.flatMap((s) => [grow(s.page, 2), grow(s.name, 2)]);
  let best: Point | null = null;
  let least = Infinity;
  for (const s of segments(points)) {
    const length = Math.abs(s.a.x - s.b.x) + Math.abs(s.a.y - s.b.y);
    const last = s.b === points[points.length - 1];
    const half = (isLevel(s) ? words.w : words.h) / 2;
    // Room for the arrowhead at the end, and for a bit of line on both sides.
    const [from, to] = [half + 4, length - half - (last ? 12 : 4)];
    const middle = length / 2;
    for (let d = 0; d <= length / 2; d += 4) {
      for (const along of d === 0 ? [middle] : [middle - d, middle + d]) {
        if (along < from || along > to) continue;
        const share = along / length;
        const at = { x: s.a.x + (s.b.x - s.a.x) * share, y: s.a.y + (s.b.y - s.a.y) * share };
        const box = { x: at.x - words.w / 2, y: at.y - words.h / 2, ...words };
        if (pages.some((p) => overlap(box, p)) || placed.some((p) => overlap(box, grow(p, 3)))) continue;
        const cost = others.filter((o) => runsThrough(o, grow(box, 2))).length * 1000 + d;
        if (cost < least) [best, least] = [at, cost];
      }
    }
  }
  return best;
}

/** An SVG path along the corners, rounded. */
export function roundedPath(points: Point[], radius = 10): string {
  const [first, ...rest] = points;
  if (!first) return '';
  const n = (v: number): string => String(Math.round(v * 10) / 10);
  let d = `M${n(first.x)} ${n(first.y)}`;
  rest.forEach((p, i) => {
    const a = i === 0 ? first : (rest[i - 1] as Point);
    const b = rest[i + 1];
    if (!b) {
      d += `L${n(p.x)} ${n(p.y)}`;
      return;
    }
    const r = Math.min(radius, (Math.abs(p.x - a.x) + Math.abs(p.y - a.y)) / 2, (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)) / 2);
    const toward = (q: Point): string => `${n(p.x + Math.sign(q.x - p.x) * r)} ${n(p.y + Math.sign(q.y - p.y) * r)}`;
    d += `L${toward(a)}Q${n(p.x)} ${n(p.y)} ${toward(b)}`;
  });
  return d;
}

/** A binary heap of grid states, cheapest first. */
class Heap {
  private readonly items: [state: number, cost: number][] = [];

  add(state: number, cost: number): void {
    const { items } = this;
    let i = items.push([state, cost]) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if ((items[up] as [number, number])[1] <= cost) break;
      items[i] = items[up] as [number, number];
      i = up;
    }
    items[i] = [state, cost];
  }

  take(): number | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (!top || !last) return undefined;
    if (items.length > 0) {
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= items.length) break;
        if (child + 1 < items.length && (items[child + 1] as [number, number])[1] < (items[child] as [number, number])[1]) child++;
        if ((items[child] as [number, number])[1] >= last[1]) break;
        items[i] = items[child] as [number, number];
        i = child;
      }
      items[i] = last;
    }
    return top[0];
  }
}
