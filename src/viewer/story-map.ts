// A story drawn as a map: every step is the real page, in its place, with a
// line from the button someone presses to the page it opens. On phones the
// steps stand under each other, each with the ways that lead on.

import type { ProjectData, ProjectMap, ProjectPage } from '../model.ts';
import { debounce, h, icon, media, px } from './dom.ts';
import { mapLines, roundedPath, type MapStep, type Point } from './map-lines.ts';
import { mapLinks, pageFor, readStep, stepName, type Versions } from './places.ts';

/** Pages on a map: wide ones this wide, tall ones this tall, so both can be recognised. */
const PAGE = { width: 250, height: 320 };
const NAME = 26;
/** Below this the steps stand under each other and no lines are drawn. */
const PHONE = '(max-width: 767px)';
/** Room between rows for a line, its words and the next row's names. */
const ROW_GAP = 96;
const COLUMN_GAP = { least: 110, most: 190 };

export interface StoryMap {
  el: HTMLElement;
  /** Shows one walk's lines and quiets the others; null shows them all. */
  highlight(play: number | null): void;
  /** Stops drawing: the map has left the page. */
  close(): void;
}

export function pictureSize(page: ProjectPage): { w: number; h: number } {
  const scale = Math.min(1, PAGE.width / page.width, PAGE.height / page.height);
  return { w: page.width * scale, h: page.height * scale };
}

export function storyMap(data: ProjectData, map: ProjectMap, versions: Versions, href: (step: string) => string): StoryMap {
  const links = mapLinks(data, map, versions);
  const steps = [...map.at]
    .sort((a, b) => a.column - b.column || a.row - b.row)
    .flatMap((at) => {
      const s = readStep(data, at.step);
      const page = s && pageFor(data, s.piece, s.state, versions);
      return page ? [{ ...at, page, size: pictureSize(page) }] : [];
    });
  const el = h('div', { class: 'map dv-map' });
  const names = new Map<string, HTMLElement>();
  const frames = new Map<string, HTMLIFrameElement>();
  let open = true;

  for (const s of steps) {
    const piece = data.pieces.find((p) => p.id === s.page.piece);
    const state = s.page.state === 'normal' ? null : piece?.states.find((x) => x.id === s.page.state)?.name;
    const words = h('span', { class: 'dv-map__name' }, piece?.name ?? s.step, state ? h('span', { class: 'tag', text: state }) : null);
    const frame = h('iframe', { class: 'dv-iframe', attrs: { src: s.page.path, width: s.page.width, height: s.page.height, tabindex: -1, 'aria-hidden': 'true', title: '' } });
    frame.addEventListener('load', () => redraw());
    const scale = s.size.w / s.page.width;
    const view = h('div', { class: 'dv-view', style: { width: px(s.page.width), height: px(s.page.height), '--dv-scale': String(scale) } }, frame);
    const shot = h('div', { class: 'frame__shot dv-shot', style: { 'aspect-ratio': `${s.page.width} / ${s.page.height}` } }, view);
    // On phones a step is as wide as the screen; its page follows.
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(([e]) => e && e.contentRect.width > 0 && view.style.setProperty('--dv-scale', String(e.contentRect.width / s.page.width))).observe(shot);
    names.set(s.step, words);
    frames.set(s.step, frame);
    el.append(h('a', { class: 'step', attrs: { href: href(s.step), 'data-step': s.step }, style: { '--w': px(s.size.w) } }, h('span', { class: 'step__name' }, words), shot));
    const exits = links.filter((l) => l.from === s.step);
    if (exits.length > 0) {
      el.append(h('ul', { class: 'map__exits' }, ...exits.map((l) => h('li', null, h('a', { attrs: { href: href(l.to) } }, h('b', { text: l.label || 'Then' }), icon('forward'), h('span', { text: stepName(data, l.to, s.page.piece) }))))));
    }
  }

  // Drawn as markup, as the icons are, so the viewer names no address of its own.
  const holder = h('div', null);
  holder.innerHTML = '<svg class="map__lines" aria-hidden="true"></svg>';
  const drawing = holder.firstElementChild as Element;
  const presses = links.map((l) => (l.label ? h('span', { class: 'map__press', text: l.label, attrs: { 'aria-hidden': 'true' } }) : null));
  el.append(drawing, ...presses.filter((p) => p !== null));

  let quiet: (i: number) => boolean = () => false;
  const parts: Element[][] = links.map(() => []);
  const dress = (): void =>
    parts.forEach((list, i) => {
      for (const e of list) {
        e.classList.toggle(`${e.classList[0] ?? ''}--quiet`, quiet(i));
        if (e.classList.contains('map__line')) e.setAttribute('marker-end', `url(#dv-map-head${quiet(i) ? '-quiet' : ''})`);
      }
    });

  // Pages arrive one by one, and each may show where a button is; the lines are laid once they have.
  const redraw = debounce(() => draw(), 120);
  const narrow = media(PHONE);
  narrow.addEventListener('change', () => draw());
  let laid = '';

  function draw(): void {
    if (!open || steps.length === 0 || narrow.matches) return;
    const wide = Math.max(...presses.map((p) => p?.offsetWidth ?? 0));
    const gap = Math.min(COLUMN_GAP.most, Math.max(COLUMN_GAP.least, wide + 40));
    const cell = { w: Math.max(...steps.map((s) => s.size.w)), h: Math.max(...steps.map((s) => s.size.h)) };
    const boxes = new Map<string, MapStep>();
    for (const s of steps) {
      const [x, y] = [s.column * (cell.w + gap), s.row * (cell.h + NAME + ROW_GAP)];
      const step = el.querySelector<HTMLElement>(`[data-step="${s.step}"]`);
      step?.style.setProperty('--x', px(x));
      step?.style.setProperty('--y', px(y));
      boxes.set(s.step, { name: { x, y, w: names.get(s.step)?.offsetWidth || s.size.w, h: NAME - 4 }, page: { x, y: y + NAME, ...s.size } });
    }
    const wanted = links.map((l, i) => ({ from: l.from, to: l.to, press: buttonAt(l.from, l.to), words: presses[i] ? { w: presses[i]?.offsetWidth ?? 0, h: presses[i]?.offsetHeight ?? 0 } : null }));
    const now = JSON.stringify([[...boxes], wanted]);
    if (now === laid) return;
    laid = now;
    const lines = mapLines(boxes, wanted);

    const corners = lines.flatMap((l) => l.points);
    const width = Math.max(...[...boxes.values()].map((b) => b.page.x + b.page.w), ...corners.map((p) => p.x + 8));
    const height = Math.max(...[...boxes.values()].map((b) => b.page.y + b.page.h), ...corners.map((p) => p.y + 12));
    // A line may go above the first row or left of the first column.
    const [left, top] = [Math.min(0, ...corners.map((p) => p.x - 6)), Math.min(0, ...corners.map((p) => p.y - 6))];
    el.style.setProperty('--map-w', px(width - left));
    el.style.setProperty('--map-h', px(height - top));
    el.style.setProperty('--left', px(-left));
    el.style.setProperty('--top', px(-top));

    const at = (p: Point): Point => ({ x: Math.round((p.x - left) * 10) / 10, y: Math.round((p.y - top) * 10) / 10 });
    drawing.innerHTML =
      ARROWHEADS +
      lines
        .map(({ points }, i) => {
          const [start] = points.map(at);
          return start ? `<path class="map__line" data-line="${i}" d="${roundedPath(points.map(at))}"/><circle class="map__spot" data-line="${i}" cx="${start.x}" cy="${start.y}" r="4.5"/>` : '';
        })
        .join('');
    lines.forEach((line, i) => {
      const press = presses[i];
      if (press) {
        press.hidden = line.words === null;
        press.style.left = px((line.words?.x ?? 0) - left);
        press.style.top = px((line.words?.y ?? 0) - top);
      }
      parts[i] = [...drawing.querySelectorAll(`[data-line="${i}"]`), ...(press ? [press] : [])];
    });
    dress();
  }

  /** The middle of the button that leads from one step to another, on the map; null when there is none or its page can't be read. */
  function buttonAt(from: string, to: string): Point | null {
    const s = steps.find((x) => x.step === from);
    const box = s && button(frames.get(from)?.contentDocument ?? null, to);
    if (!s || !box) return null;
    const scale = s.size.w / s.page.width;
    const cell = el.querySelector<HTMLElement>(`[data-step="${from}"]`)?.style;
    const [x, y] = [parseFloat(cell?.getPropertyValue('--x') ?? '0'), parseFloat(cell?.getPropertyValue('--y') ?? '0')];
    return { x: x + (box.left + box.width / 2) * scale, y: y + NAME + (box.top + box.height / 2) * scale };
  }

  draw();
  return {
    el,
    highlight(play) {
      const own = play === null ? undefined : map.plays[play]?.steps;
      quiet = (i) => own !== undefined && !own.some((step, k) => k > 0 && step === links[i]?.to && own[k - 1] === links[i]?.from);
      dress();
    },
    close() {
      open = false;
    },
  };
}

/** Where a page's button to a step is. The one that usually goes there comes first, then one that only sometimes does. */
export function button(doc: Document | null, to: string): DOMRect | null {
  const all = [...(doc?.querySelectorAll?.('[data-goes]') ?? [])].map((el) => ({ el, to: goesTo(el) }));
  const found = all.filter((b) => b.to[0] === to).concat(all.filter((b) => b.to[0] !== to && b.to.includes(to)));
  for (const b of found) {
    const r = b.el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return r;
  }
  return null;
}

export function goesTo(el: Element): string[] {
  return (el.getAttribute('data-goes') ?? '').split(/\s+/).filter(Boolean).map((s) => s.replace(/:normal$/, ''));
}

const ARROWHEADS = `<defs>${['', '-quiet']
  .map((quiet) => `<marker id="dv-map-head${quiet}" viewBox="0 0 10 10" refX="3" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path class="map__head${quiet ? ' map__head--quiet' : ''}" d="M0 0l10 5-10 5z"/></marker>`)
  .join('')}</defs>`;
