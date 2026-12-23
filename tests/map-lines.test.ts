import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { mapLines, overlap, roundedPath, runsThrough, type Box, type MapLine, type MapLink, type MapStep, type Point } from '../src/viewer/map-lines.ts';

type At = Record<string, [column: number, row: number]>;

/** A map laid out as the viewer lays it out: names above pages, lanes between them. */
function layout(at: At, page = { w: 250, h: 156 }, gap = { x: 130, y: 96 }): Map<string, MapStep> {
  return new Map(
    Object.entries(at).map(([id, [c, r]]) => {
      const [x, y] = [c * (page.w + gap.x), r * (page.h + 26 + gap.y)];
      return [id, { name: { x, y, w: 40 + id.length * 7, h: 20 }, page: { x, y: y + 26, ...page } }];
    }),
  );
}

/** A link from a button at a share of the page's width and height. */
function link(steps: Map<string, MapStep>, from: string, to: string, share: [number, number] | null = [0.5, 0.6], words = 90): MapLink {
  const p = steps.get(from)?.page as Box;
  return { from, to, press: share && { x: p.x + p.w * share[0], y: p.y + p.h * share[1] }, words: words ? { w: words, h: 20 } : null };
}

const pieces = (l: MapLine): { a: Point; b: Point }[] => l.points.slice(1).map((b, i) => ({ a: l.points[i] as Point, b }));

/** What the design promises of every line on every map. */
function keepsThePromises(steps: Map<string, MapStep>, links: MapLink[], lines: MapLine[]): void {
  const words: Box[] = [];
  lines.forEach((line, i) => {
    const { from, to, press, words: size } = links[i] as MapLink;
    const name = `${from} → ${to}`;
    assert.ok(line.points.length >= 2, `${name} has no line`);
    // The dot stays whole on the page, so on a button at its very edge it sits up to 6 px in.
    const start = line.points[0] as Point;
    if (press) assert.ok(Math.abs(start.x - press.x) <= 6.1 && Math.abs(start.y - press.y) <= 6.1, `${name} starts on the button`);
    for (const s of pieces(line)) {
      assert.ok(s.a.x === s.b.x || s.a.y === s.b.y, `${name} runs level or upright`);
      for (const [id, step] of steps) {
        if (id !== from) assert.ok(!runsThrough(s, step.page), `${name} crosses the page ${id}`);
        assert.ok(!runsThrough(s, step.name), `${name} crosses the name ${id}`);
      }
    }
    const end = line.points[line.points.length - 1] as Point;
    const target = steps.get(to)?.page as Box;
    assert.ok(overlap({ x: end.x - 11, y: end.y - 11, w: 22, h: 22 }, target), `${name} ends at the page it opens`);
    if (!size || !line.words) return;
    const box = { x: line.words.x - size.w / 2, y: line.words.y - size.h / 2, ...size };
    for (const [id, step] of steps) assert.ok(!overlap(box, step.page) && !overlap(box, step.name), `the words of ${name} cover ${id}`);
    for (const other of words) assert.ok(!overlap(box, other), `the words of ${name} cover other words`);
    words.push(box);
  });
}

describe('the lines of a story map', () => {
  test('a button leads straight to the page beside it, with its words between them', () => {
    const steps = layout({ a: [0, 0], b: [1, 0] });
    const links = [link(steps, 'a', 'b')];
    const lines = mapLines(steps, links);
    keepsThePromises(steps, links, lines);
    assert.equal(lines[0]?.points.length, 2);
    const x = lines[0]?.words?.x ?? 0;
    assert.ok(x > 250 && x < 380);
  });

  test('goes around a page that stands in between', () => {
    const steps = layout({ a: [0, 0], between: [1, 0], b: [2, 0] });
    const links = [link(steps, 'a', 'b')];
    const lines = mapLines(steps, links);
    keepsThePromises(steps, links, lines);
    assert.ok((lines[0]?.points.length ?? 0) > 2);
  });

  test('two results from one button are two lines that do not run on top of each other', () => {
    const steps = layout({ a: [0, 0], b: [1, 0], c: [1, 1] });
    const links = [link(steps, 'a', 'b'), link(steps, 'a', 'c')];
    const lines = mapLines(steps, links);
    keepsThePromises(steps, links, lines);
    const [end, other] = lines.map((l) => l.points[l.points.length - 1]);
    assert.ok(end && other && Math.abs(end.x - other.x) + Math.abs(end.y - other.y) > 20);
  });

  test('without a button the line starts at the page’s edge', () => {
    const steps = layout({ a: [0, 0], b: [1, 0] });
    const lines = mapLines(steps, [link(steps, 'a', 'b', null)]);
    assert.equal(lines[0]?.points[0]?.x, 250);
  });

  test('a button below the part of the page that shows starts at its lower edge', () => {
    const steps = layout({ a: [0, 0], b: [0, 1] });
    const lines = mapLines(steps, [link(steps, 'a', 'b', [0.5, 3])]);
    assert.ok((lines[0]?.points[0]?.y ?? 0) <= 26 + 156);
  });

  test('a story with a branch, a way back and a shortcut', () => {
    const steps = layout({ create: [0, 0], signin: [0, 1], wrong: [0, 2], workspace: [1, 0], empty: [2, 0], choose: [3, 1], connected: [4, 0], home: [5, 0] });
    const links = [
      link(steps, 'create', 'workspace', [0.5, 0.75]),
      link(steps, 'signin', 'wrong', [0.5, 0.55]),
      link(steps, 'signin', 'create', [0.53, 0.8], 120),
      link(steps, 'wrong', 'workspace', [0.5, 0.55]),
      link(steps, 'wrong', 'home', [0.5, 0.55]),
      link(steps, 'workspace', 'empty', [0.35, 0.45], 110),
      link(steps, 'empty', 'connected', [0.4, 0.6]),
      link(steps, 'empty', 'choose', [0.6, 0.6], 110),
      link(steps, 'choose', 'connected', [0.5, 0.4]),
      link(steps, 'choose', 'empty', [0.4, 0.6], 120),
      link(steps, 'connected', 'home', [0.05, 0.05]),
      link(steps, 'home', 'create', [0.9, 0.05]),
    ];
    keepsThePromises(steps, links, mapLines(steps, links));
  });

  test('keeps its promises on any map', () => {
    // The same made-up maps every run.
    let seed = 7;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 60; round++) {
      const at: At = {};
      for (let i = 0; i < 4 + random(8); i++) at[`step-${i}`] = [random(6), random(4)];
      const taken = new Set<string>();
      for (const [id, place] of Object.entries(at)) taken.has(place.join()) ? delete at[id] : taken.add(place.join());
      const steps = layout(at, random(2) ? { w: 250, h: 156 } : { w: 148, h: 320 });
      const ids = Object.keys(at);
      const links: MapLink[] = [];
      for (let i = 0; i < ids.length * 1.4; i++) {
        const [from, to] = [ids[random(ids.length)] as string, ids[random(ids.length)] as string];
        if (from !== to && !links.some((l) => l.from === from && l.to === to)) links.push(link(steps, from, to, [random(100) / 100, random(100) / 100], 40 + random(90)));
      }
      keepsThePromises(steps, links, mapLines(steps, links));
    }
  });

  test('corners are rounded, and never by more than there is room for', () => {
    assert.equal(roundedPath([{ x: 0, y: 0 }, { x: 40, y: 0 }]), 'M0 0L40 0');
    assert.equal(roundedPath([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 8 }]), 'M0 0L36 0Q40 0 40 4L40 8');
    assert.equal(roundedPath([]), '');
  });
});
