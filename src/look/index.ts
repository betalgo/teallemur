// `look`: a picture of every design in every version, for the agent that made
// them to look at, and a list of what a picture shows is broken: text cut off,
// a page that scrolls sideways. With older pictures to compare with, it also
// says how much each one differs, and where.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UsageError } from '../build/index.ts';
import { readPages } from '../build/pages.ts';
import { checkRepo } from '../check/index.ts';
import { copyFile, isFile } from '../files.ts';
import { COPIED_DIRS } from '../layout.ts';
import type { Finding } from '../model.ts';
import { writePages } from '../pieces/build.ts';
import { COMMAND } from '../product.ts';
import { Browser, removeTemporary, type Tab } from './browser.ts';

export interface LookOptions {
  repo: string;
  /** Where the pictures go. */
  out: string;
  /** A folder of older pictures with the same names. */
  compare?: string;
  /** Only the pages of these pieces, or for a repo of screens the ones whose name starts so. */
  only?: string[];
}

export interface LookResult {
  /** What the check found; when there is any, no pictures are taken. */
  findings: Finding[];
  /** Names of the pictures written, without .png. */
  pictures: string[];
  /** One line each: what is broken, starting with the picture's name. */
  problems: string[];
  /** Pictures longer than the window they are shown in. */
  long: string[];
  /** With `compare`: one line per picture. */
  compared: { name: string; same: boolean; text: string }[];
}

interface Shot {
  name: string;
  file: string;
  width: number;
  height: number;
}

const TABS = 4;

export async function look(options: LookOptions, browserPath: string): Promise<LookResult> {
  const repo = resolve(options.repo);
  const out = resolve(options.out);
  if (options.compare !== undefined && resolve(options.compare) === out) throw new UsageError('--compare and --out name the same folder; the new pictures would replace the older ones before they are compared');
  const { findings, project, loaded, files } = checkRepo(repo);
  const result: LookResult = { findings, pictures: [], problems: [], long: [], compared: [] };
  if (findings.length > 0) return result;

  const site = mkdtempSync(join(tmpdir(), `${COMMAND}-pages-`));
  let browser: Browser | null = null;
  // Stopped from outside, it still takes its browser and folders with it.
  const stopped = (): void => {
    void (async () => {
      await browser?.close();
      removeTemporary(site);
      process.exit(130);
    })();
  };
  const signals = ['SIGINT', 'SIGTERM'] as const;
  for (const s of signals) process.once(s, stopped);
  try {
    let shots: Shot[];
    if (project) {
      writePages(repo, site, files, project);
      shots = project.pages.filter((p) => !options.only || options.only.includes(p.piece)).map((p) => ({ name: p.path.replace(/^pages\/|\.html$/g, ''), file: p.path, width: p.width, height: p.height }));
    } else {
      const design = loaded.design as NonNullable<typeof loaded.design>;
      for (const f of files) if (COPIED_DIRS.some((d) => f.startsWith(`${d}/`))) copyFile(join(repo, f), join(site, f));
      shots = readPages(repo, files, design).pages.flatMap((p) => {
        const name = p.path.replace(/^screens\/|\.html$/g, '').replace(/\//g, '--');
        if (options.only && !options.only.some((o) => name.startsWith(o))) return [];
        return design.viewports.filter((v) => p.viewports.includes(v.id)).map((v) => ({ name: `${name}--${v.id}`, file: p.path, width: v.width, height: v.height }));
      });
    }

    if (shots.length === 0) throw new UsageError(options.only ? `--only names no design of this repo: ${options.only.join(', ')}` : 'there is no design to take a picture of');
    mkdirSync(out, { recursive: true });
    browser = await Browser.open(browserPath);
    const open = browser;
    const queue = [...shots];
    const seen = new Map<string, { problems: string[]; long: string | null; compared: LookResult['compared'][number] | null }>();
    await Promise.all(
      Array.from({ length: Math.min(TABS, queue.length) }, async () => {
        const tab = await open.tab();
        // Pictures are compared in a tab of their own, so no design's page is in the way.
        const bench = options.compare === undefined ? null : await open.tab();
        for (let s = queue.shift(); s; s = queue.shift()) {
          await tab.open(pathToFileURL(join(site, s.file)).href, s.width, s.height);
          const { height, broken } = await tab.run(settle);
          const picture = await tab.picture(s.width, height);
          writeFileSync(join(out, `${s.name}.png`), picture);
          seen.set(s.name, {
            problems: broken.map((b) => `${s.name}: ${b}`),
            long: height > s.height ? `${s.name} is ${height} tall in a window of ${s.height}` : null,
            compared: bench && options.compare !== undefined ? await compareWith(bench, s.name, out, resolve(options.compare)) : null,
          });
        }
      }),
    );
    for (const { name } of shots) {
      const s = seen.get(name);
      if (!s) continue;
      result.pictures.push(name);
      result.problems.push(...s.problems);
      if (s.long) result.long.push(s.long);
      if (s.compared) result.compared.push(s.compared);
    }
    return result;
  } finally {
    for (const s of signals) process.removeListener(s, stopped);
    await browser?.close();
    removeTemporary(site);
  }
}

/** Runs in the page. Waits until it looks as it will, then says how tall it is and what is broken. */
async function settle(): Promise<{ height: number; broken: string[] }> {
  await document.fonts.ready;
  // Events, not decode(): that waits for a frame, which a tab in the background never draws.
  await Promise.all(
    [...document.images].map((i) => {
      i.loading = 'eager';
      return i.complete ? undefined : new Promise((done) => ['load', 'error'].forEach((e) => i.addEventListener(e, done)));
    }),
  );
  for (const a of document.getAnimations()) {
    try {
      a.finish();
    } catch {
      // An animation without an end can't be finished; its first moment will do.
      a.cancel();
    }
  }
  const [width, height] = [innerWidth, innerHeight];
  const root = document.documentElement;
  const hides = (el: Element): boolean => /hidden|clip/.test(getComputedStyle(el).overflowY);
  const still = hides(root) || hides(document.body);
  const broken: string[] = [];
  const over = root.scrollWidth - width;
  if (over > 1 && !still) broken.push(`scrolls sideways, by ${over} px`);
  const cut = new Set<string>();
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    if (el.closest('svg, [hidden], select, script, style')) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent?.trim());
    if (own.length === 0) continue;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    let clipped = false;
    let scrolls = false;
    for (let p: HTMLElement | null = el; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      const box = p.getBoundingClientRect();
      // Text kept for screen readers stands in a box of a pixel; an ellipsis or a line limit is a choice.
      if (box.width < 2 || box.height < 2 || s.clipPath !== 'none' || s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none') {
        clipped = false;
        scrolls = true;
        break;
      }
      if (/auto|scroll/.test(s.overflowX + s.overflowY)) scrolls = true;
      if (/hidden|clip/.test(s.overflowX) && (r.right > box.right + 1 || r.left < box.left - 1)) clipped = true;
    }
    if (clipped && !scrolls) cut.add(`cuts off “${text}”`);
    else if (!scrolls && (r.right > width + 1 || r.left < -1)) cut.add(`runs “${text}” off the ${r.left < -1 ? 'left' : 'right'} edge`);
  }
  broken.push(...[...cut].slice(0, 10));
  return { height: still ? height : Math.max(height, root.scrollHeight), broken };
}

async function compareWith(bench: Tab, name: string, out: string, older: string): Promise<LookResult['compared'][number]> {
  const [now, was] = [join(out, `${name}.png`), join(older, `${name}.png`)];
  if (!isFile(was)) return { name, same: false, text: `there is no older picture ${name}.png` };
  const data = (f: string): string => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
  const r = await bench.run(difference, data(now), data(was));
  if (r.marked) writeFileSync(join(out, `${name}--differs.png`), Uint8Array.from(atob(r.marked), (c) => c.charCodeAt(0)));
  return { name, same: r.same, text: r.text };
}

/**
 * Runs in the browser. A pixel differs when its red, green or blue is more
 * than 24 of 255 apart. Browsers smooth the edges of letters and shapes in
 * their own ways, so a pixel whose shade lies between the shades around that
 * spot in the other picture doesn't count, and the answer says so. One that
 * goes all the way from the lightest of them to the darkest does: that is a
 * line that moved or got thicker. So does nothing smaller than three pixels
 * together.
 */
async function difference(now: string, was: string): Promise<{ text: string; same: boolean; marked: string | null }> {
  const read = async (src: string): Promise<{ data: ImageData; canvas: HTMLCanvasElement; pen: CanvasRenderingContext2D }> => {
    const image = new Image();
    await new Promise((done) => {
      image.addEventListener('load', done);
      image.src = src;
    });
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
    pen.drawImage(image, 0, 0);
    return { data: pen.getImageData(0, 0, image.width, image.height), canvas, pen };
  };
  const [a, b] = [await read(now), await read(was)];
  const { width, height } = a.data;
  if (width !== b.data.width || height !== b.data.height) return { text: `is ${width} × ${height}, was ${b.data.width} × ${b.data.height}`, same: false, marked: null };
  const [x, y] = [a.data.data, b.data.data];
  const far = (p: Uint8ClampedArray, i: number, q: Uint8ClampedArray, j: number): boolean => {
    for (let k = 0; k < 3; k++) if (Math.abs((p[i + k] as number) - (q[j + k] as number)) > 24) return true;
    return false;
  };
  /** Whether a pixel of one picture is outside the shades at and around its place in the other, or has gone from one end of them to the other. */
  const outside = (p: Uint8ClampedArray, q: Uint8ClampedArray, column: number, row: number): boolean => {
    const i = (row * width + column) * 4;
    for (let k = 0; k < 3; k++) {
      let [low, high] = [255, 0];
      for (let r = Math.max(0, row - 1); r <= Math.min(height - 1, row + 1); r++) {
        for (let c = Math.max(0, column - 1); c <= Math.min(width - 1, column + 1); c++) {
          const v = q[(r * width + c) * 4 + k] as number;
          low = Math.min(low, v);
          high = Math.max(high, v);
        }
      }
      const v = p[i + k] as number;
      if (v < low - 24 || v > high + 24) return true;
      if (Math.abs(v - (q[i + k] as number)) > Math.max(24, (high - low) * 0.8)) return true;
    }
    return false;
  };
  const EDGE = 1;
  const REAL = 2;
  const kind = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const i = row * width + column;
      if (far(x, i * 4, y, i * 4)) kind[i] = outside(x, y, column, row) || outside(y, x, column, row) ? REAL : EDGE;
    }
  }
  const found: number[] = [];
  const box = { left: width, top: height, right: 0, bottom: 0 };
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      if (kind[row * width + column] !== REAL) continue;
      let together = 0;
      for (let r = Math.max(0, row - 1); r <= Math.min(height - 1, row + 1); r++) for (let c = Math.max(0, column - 1); c <= Math.min(width - 1, column + 1); c++) if (kind[r * width + c] === REAL) together++;
      if (together < 3) continue;
      found.push((row * width + column) * 4);
      box.left = Math.min(box.left, column);
      box.top = Math.min(box.top, row);
      box.right = Math.max(box.right, column);
      box.bottom = Math.max(box.bottom, row);
    }
  }
  if (found.length === 0) return { text: kind.some((k) => k !== 0) ? 'the same, but for how edges are smoothed' : 'the same', same: true, marked: null };
  for (let i = 3; i < x.length; i += 4) x[i] = 60;
  for (const i of found) x.set([255, 0, 80, 255], i);
  a.pen.putImageData(a.data, 0, 0);
  const share = (found.length / (width * height)) * 100;
  return { text: `${share < 0.01 ? 'less than 0.01' : share.toFixed(2)}% differs, between ${box.left}, ${box.top} and ${box.right}, ${box.bottom}`, same: false, marked: a.canvas.toDataURL().split(',')[1] ?? null };
}
