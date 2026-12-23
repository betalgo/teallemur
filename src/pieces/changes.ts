// What an update changes in a project, one line per change. Both sides are
// compared as what people wrote: words, colours, pieces, versions, details,
// stories. Each change then finds the pages it shows on, so a word on forty
// pages is one line that says so. Pages that differ without a line to explain
// them get a line of their own: nothing changes unsaid.

import { join } from 'node:path';
import { cssUrls, scanCss, splitTopLevel } from '../check/css.ts';
import { attrValue, parseHtml } from '../check/html.ts';
import { compare, isFile, readText, sameBytes } from '../files.ts';
import type { ProjectChange } from '../model.ts';
import { parseColour, resolveVars } from '../overview/colour.ts';
import { asStep, bodyWith, isProjectFile, pieceFile, plainText, stateName, statesOf, stylesOf, wordsFor, type Page, type Project } from './project.ts';
import { fillText, type Scope, type Value } from './template.ts';

export interface Side {
  root: string;
  files: string[];
  project: Project;
}

type Place = ProjectChange['places'][number];
/** A change and the pages it reaches, keyed by the page after it, or before it where there is none after. */
interface Found extends Omit<ProjectChange, 'places'> {
  pages: Set<string>;
  /** Only worth a line when no other change explains its pages. */
  minor?: boolean;
}

/** The order people read them in: what is new, what looks different, then what is only said. */
const ORDER = ['New', 'New version', 'New state', 'Gone', 'Design', 'Colour', 'Style', 'Picture', 'Words', 'Story', 'Details', 'Other'];

export function compareProjects(before: Side, after: Side): { changes: ProjectChange[]; unseen: string[] } {
  const [a, b] = [before.project, after.project];
  const was = new Map(a.pages.map((p) => [p.path, p]));
  const pairs = pairPages(a, b);
  /** Each page before the update, with where it is after it. */
  const paired = new Map([...pairs].flatMap(([path, p]) => (p ? [[p.path, path] as const] : [])));
  const now = new Map(b.pages.map((p) => [p.path, p]));
  const differs = new Set(b.pages.filter((p) => pairs.get(p.path) && bodyDiffers(pairs.get(p.path) as Page, p, a, b)).map((p) => p.path));
  const found: Found[] = [];
  const same = (page: Page): Page | null => pairs.get(page.path) ?? null;

  // ------------------------------------------------ designs, states, versions
  const name = (id: string): string => `“${b.design.pieces[id]?.name ?? a.design.pieces[id]?.name ?? id}”`;
  const fresh = new Set(Object.keys(b.design.pieces).filter((id) => !Object.hasOwn(a.design.pieces, id)));
  const pagesOf = (project: Project, test: (p: Page) => boolean): Set<string> => new Set(project.pages.filter(test).map((p) => p.path));
  const word = (project: Project, id: string): string => (project.design.pieces[id]?.part ? 'part' : (project.design.word?.[0] ?? 'design'));
  const removed = new Set(Object.keys(a.design.pieces).filter((id) => !Object.hasOwn(b.design.pieces, id)));
  // One line for a piece that came or went, with every page it is now on or no longer on.
  const holds = (id: string, page: Page, old: Page | null): boolean => old !== null && (page.uses.has(id) || old.uses.has(id));
  for (const id of fresh) found.push({ text: `New ${word(b, id)}: ${name(id)}`, kind: 'New', pages: new Set([...pagesOf(b, (p) => p.piece === id), ...pagesOf(b, (p) => holds(id, p, same(p)))]) });
  for (const id of removed) found.push({ text: `${name(id)} is gone`, kind: 'Gone', pages: new Set([...pagesOf(a, (p) => p.piece === id), ...pagesOf(b, (p) => holds(id, p, same(p)))]) });
  const newOptions = new Set<string>();
  for (const [v, version] of Object.entries(b.design.versions ?? {})) {
    for (const [o, title] of Object.entries(version.options)) {
      const old = a.design.versions?.[v]?.options;
      if (old && Object.hasOwn(old, o)) {
        if (old[o] !== title) found.push({ text: `The ${version.label.toLowerCase()} “${old[o]}” is now called “${title}”`, kind: 'Details', pages: new Set(), was: old[o] ?? null, now: title });
        continue;
      }
      const pages = pagesOf(b, (p) => p.versions[v] === o && !same(p) && !fresh.has(p.piece));
      if (pages.size === 0) continue;
      newOptions.add(o);
      found.push({ text: `New ${version.label.toLowerCase()}: “${title}”`, kind: 'New version', pages });
    }
  }
  for (const [v, version] of Object.entries(a.design.versions ?? {})) {
    for (const [o, title] of Object.entries(version.options)) {
      if (b.design.versions?.[v]?.options && !Object.hasOwn(b.design.versions[v].options, o)) {
        found.push({ text: `The ${version.label.toLowerCase()} “${title}” is gone`, kind: 'Gone', pages: pagesOf(a, (p) => p.versions[v] === o && !paired.has(p.path)) });
      }
    }
  }
  for (const [id, p] of Object.entries(b.design.pieces)) {
    const old = a.design.pieces[id];
    if (!old) continue;
    const mine = pagesOf(b, (q) => q.piece === id && same(q) !== null);
    const fact = (text: string, x: string | null, y: string | null): void => void found.push({ text, kind: 'Details', pages: mine, was: x, now: y });
    if (old.name !== p.name) fact(`“${old.name}” is now called “${p.name}”`, old.name, p.name);
    if (b.design.groups[p.group] !== a.design.groups[old.group]) fact(`${name(id)} moved to “${b.design.groups[p.group]}”`, a.design.groups[old.group] ?? null, b.design.groups[p.group] ?? null);
    for (const s of statesOf(p)) {
      if (!statesOf(old).includes(s)) found.push({ text: `${name(id)} has a new state: “${stateName(p, s)}”`, kind: 'New state', pages: pagesOf(b, (q) => q.piece === id && q.state === s) });
      else if (stateName(old, s) !== stateName(p, s)) fact(`A state of ${name(id)} is now called “${stateName(p, s)}”`, stateName(old, s), stateName(p, s));
    }
    for (const s of statesOf(old)) {
      if (!statesOf(p).includes(s)) found.push({ text: `${name(id)} no longer has the state “${stateName(old, s)}”`, kind: 'Gone', pages: pagesOf(a, (q) => q.piece === id && q.state === s) });
    }
    // The same design in versions it didn't come in, or no longer comes in.
    const more = b.pages.filter((q) => q.piece === id && !same(q) && statesOf(old).includes(q.state) && !Object.values(q.versions).some((o) => newOptions.has(o)));
    if (more.length > 0) found.push({ text: `${name(id)} also comes in ${optionNames(b, more)}`, kind: 'New version', pages: new Set(more.map((q) => q.path)) });
    const less = a.pages.filter((q) => q.piece === id && !paired.has(q.path) && statesOf(p).includes(q.state) && Object.entries(q.versions).every(([v, o]) => b.design.versions?.[v]?.options[o] !== undefined));
    if (less.length > 0) found.push({ text: `${name(id)} no longer comes in ${optionNames(a, less)}`, kind: 'Gone', pages: new Set(less.map((q) => q.path)) });
    const resized = b.pages.filter((q) => q.piece === id && same(q) && (same(q)?.width !== q.width || same(q)?.height !== q.height));
    const [r] = resized;
    if (r) found.push({ text: `${name(id)} is now ${r.width} × ${r.height}, was ${same(r)?.width} × ${same(r)?.height}`, kind: 'Design', pages: new Set(resized.map((q) => q.path)) });
    // Facts are compared as written, so one that only quotes a changed word isn't a change of its own.
    const facts = (piece: typeof p): Map<string, string> =>
      new Map([...Object.entries(piece.details ?? {}), ...Object.entries(piece.states ?? {}).flatMap(([s, d]) => (typeof d === 'object' ? Object.entries(d.details ?? {}).map(([k, v]) => [`${stateName(piece, s)}: ${k}`, v] as const) : []))].map(([k, v]) => [k, plainText(fillText(String(v), piece === p ? b.content : a.content, () => undefined))]));
    const raw = (piece: typeof p): string => JSON.stringify([piece.details ?? {}, Object.entries(piece.states ?? {}).map(([s, d]) => [s, typeof d === 'object' ? d.details : null])]);
    if (raw(old) !== raw(p)) {
      const [x, y] = [facts(old), facts(p)];
      for (const [k, v] of y) if (x.get(k) !== v) fact(x.has(k) ? `“${k}” of ${name(id)} has changed` : `${name(id)} has a new detail: “${k}”`, x.get(k) ?? null, v);
      for (const [k, v] of x) if (!y.has(k)) fact(`${name(id)} no longer says “${k}”`, v, null);
    }
  }

  // ------------------------------------------------ how a piece is written and looks
  /** A piece as written, without the pieces that came or went: those have a line of their own. */
  const ownWords = (side: Side, id: string): string =>
    readText(join(side.root, pieceFile(id)))
      .replace(/<piece\s+name="([\w-]+)"[^>]*\/>/g, (tag, n: string) => (fresh.has(n) || removed.has(n) ? ' ' : tag))
      .replace(/\s+/g, ' ')
      .trim();
  /** The most telling thing about a piece that is written another way: a button or words it gained or lost. */
  function whatIsNew(id: string, pages: Set<string>): string | null {
    for (const path of pages) {
      const page = now.get(path);
      if (!page) continue;
      // The new content on both sides, so only the piece itself makes the difference.
      const written = (own: Project): string => bodyWith(b, page, (n) => (fresh.has(n) || removed.has(n) ? null : ((n === id ? own : b).templates.get(n) ?? null)), b.design.pieces[page.piece]?.sample ?? {});
      const [before, after] = [written(a), written(b)];
      const [oldButtons, newButtons] = [buttonsIn(before), buttonsIn(after)];
      const [more, less] = [newButtons.filter((t) => !oldButtons.some((o) => o.text === t.text)), oldButtons.filter((t) => !newButtons.some((o) => o.text === t.text))];
      const quoted = (list: typeof more): string => list.map((t) => `“${clip(t.text)}”`).join(', ');
      const called = (list: typeof more): string => `${list.every((t) => t.link) ? 'link' : 'button'}${list.length === 1 ? '' : 's'}`;
      if (more.length > 0 && less.length === 0) return `${name(id)} has ${more.length === 1 ? 'a ' : ''}new ${called(more)}: ${quoted(more)}`;
      if (less.length > 0 && more.length === 0) return `${name(id)} no longer has the ${called(less)} ${quoted(less)}`;
      const [oldWords, newWords] = [textsIn(before), textsIn(after)];
      const [added, gone] = [newWords.filter((t) => !oldWords.includes(t)), oldWords.filter((t) => !newWords.includes(t))];
      if (added.length === 1 && gone.length === 0) return `${name(id)} now also says “${clip(added[0] ?? '')}”`;
      if (gone.length === 1 && added.length === 0) return `${name(id)} no longer says “${clip(gone[0] ?? '')}”`;
    }
    return null;
  }
  const css = compareStyles(before, after);
  const facts = new Map<string, PageFacts>();
  const factsOf = (p: Page): PageFacts => {
    const known = facts.get(p.body) ?? pageFacts(p);
    facts.set(p.body, known);
    return known;
  };
  /** Pages after the update that rules in `selectors` can reach, before or after it. */
  const reached = (selectors: string[]): Set<string> =>
    new Set(b.pages.filter((p) => same(p) && selectors.some((s) => matches(s, factsOf(p), p) || matches(s, factsOf(same(p) as Page), same(p) as Page))).map((p) => p.path));
  const looks = new Map<string, string[]>();
  for (const rule of css.rules) {
    const owner = ownerOf(rule, a, b);
    looks.set(owner, [...(looks.get(owner) ?? []), rule]);
  }
  for (const [id, p] of Object.entries(b.design.pieces)) {
    const old = a.design.pieces[id];
    if (!old) continue;
    const written = ownWords(before, id) !== ownWords(after, id);
    const classes = [old.class ?? '', p.class ?? ''].map((c) => c.split(/\s+/).filter(Boolean)) as [string[], string[]];
    // A class whose own rules come with it is told by the line about those rules.
    const dressed = [...classes[0].filter((c) => !classes[1].includes(c)), ...classes[1].filter((c) => !classes[0].includes(c))].some((c) => !css.rules.some((r) => namesClass(r, c)));
    const shown = JSON.stringify(old.sample ?? {}) !== JSON.stringify(p.sample ?? {});
    const styled = looks.get(id);
    if (!written && !dressed && !shown && !styled) continue;
    const pages = styled ? reached(styled) : new Set<string>();
    if (written) {
      for (const page of a.pages) {
        if (!page.uses.has(id)) continue;
        const other = paired.get(page.path);
        if (other && differs.has(other) && bodyWith(a, page, (n) => (n === id ? b : a).templates.get(n) ?? null, a.design.pieces[page.piece]?.sample ?? {}).replace(/\s+/g, ' ') !== page.body.replace(/\s+/g, ' ')) pages.add(other);
      }
    }
    if (dressed || shown) for (const q of b.pages) if (q.piece === id && same(q)) pages.add(q.path);
    found.push({ text: written || dressed || shown ? (written && whatIsNew(id, pages)) || `${name(id)} has changed` : `${name(id)} looks different`, kind: 'Design', pages });
  }
  const shared = looks.get('');
  if (shared) found.push({ text: 'The style everything shares has changed', kind: 'Style', pages: reached(shared) });

  // ------------------------------------------------ colours and other shared values
  for (const t of css.tokens) {
    const pages = new Set([...reached(css.usedBy(t.name)), ...b.pages.filter((p) => same(p) && css.reaches(t.name, p.body)).map((p) => p.path)]);
    const colour = t.colour;
    const plain = t.name.replace(/^--(?:color-|colour-)?/, '').replace(/-/g, ' ');
    const where = t.context === ':root' ? '' : ` (${t.context})`;
    const text = t.now === null ? `“${plain}”${where} is gone` : t.was === null ? `New ${colour ? 'colour' : 'value'}: “${plain}”${where}` : `The ${colour ? 'colour ' : ''}“${plain}”${where} is now ${t.now}, was ${t.was}`;
    found.push({ text, kind: colour ? 'Colour' : 'Style', pages, ...(colour ? { colours: { was: t.was, now: t.now } } : {}), ...(t.was === null || t.now === null ? { minor: true } : {}) });
  }

  // ------------------------------------------------ words
  const options = [...new Set(['', ...a.contents.keys(), ...b.contents.keys()])];
  /** Whether a page says a value in its text, and doesn't only draw with it, as the height of a bar. */
  const isSaid = (path: string, on: Page[]): boolean =>
    on.slice(0, 4).some((page) => {
      const content = structuredClone(wordsFor(b, Object.values(page.versions)));
      const at = path.split('.');
      const holder = at.slice(0, -1).reduce<Value | undefined>((v, k) => (typeof v === 'object' && v !== null ? (v as Record<string, Value>)[k] : undefined), content);
      if (typeof holder !== 'object' || holder === null) return true;
      (holder as Record<string, Value>)[at[at.length - 1] ?? ''] = MARK;
      return textsIn(bodyWith(b, page, (n) => b.templates.get(n) ?? null, b.design.pieces[page.piece]?.sample ?? {}, content)).some((s) => s.includes(MARK));
    });
  for (const option of options) {
    const only = option ? ` in ${optionTitle(b, option) ?? optionTitle(a, option) ?? option}` : '';
    const words = compareWords(a.contents.get(option) ?? {}, b.contents.get(option) ?? {}).map((w) => {
      const pages = b.pages.filter((p) => {
        const old = same(p);
        if (!old || !differs.has(p.path)) return false;
        const mine = Object.values(p.versions);
        if (option ? !mine.includes(option) : mine.some((o) => has(a.contents.get(o), w.path) && has(b.contents.get(o), w.path))) return false;
        return reads(p, w.path) || reads(old, w.path);
      });
      const written = (project: Project, v: Value | undefined): string | null => (v === undefined || (typeof v === 'object' && v !== null) ? null : plainText(fillText(String(v), wordsFor(project, option ? [option] : []), () => undefined)));
      const list = Array.isArray(w.now) || Array.isArray(w.was);
      const [x, y] = [written(a, w.was), written(b, w.now)];
      const number = !list && !/\p{L}/u.test(`${x ?? ''}${y ?? ''}`);
      return { ...w, x, y, list, number, pages: new Set(pages.map((p) => p.path)), drawn: number && pages.length > 0 && w.now !== undefined && !isSaid(w.path, pages) };
    });
    // Many values of one list are one change, and so are numbers a design only draws with.
    const alike = new Map<string, number>();
    for (const w of words) if (listOf(w.path) && !w.list && w.pages.size > 0) alike.set(kindOf(w.path), (alike.get(kindOf(w.path)) ?? 0) + 1);
    const folded = new Map<string, typeof words>();
    const alone: typeof words = [];
    for (const w of words) {
      const list = listOf(w.path);
      if (list && !w.list && w.pages.size > 0 && (w.drawn || (alike.get(kindOf(w.path)) ?? 0) > FEW)) folded.set(list, [...(folded.get(list) ?? []), w]);
      else alone.push(w);
    }
    // A list inside a list that has a line too is told by that line.
    for (const [list, inside] of [...folded]) {
      const outer = [...folded.keys()].find((k) => list.startsWith(`${k}.`));
      if (!outer) continue;
      folded.set(outer, [...(folded.get(outer) ?? []), ...inside]);
      folded.delete(list);
    }
    for (const { path, was, now, x, y, list, number, pages } of alone) {
      const [short, long] = x !== null && y !== null ? aroundTheChange(x, y) : [x, y];
      const of = nameBeside(b.contents.get(option), path) ?? nameBeside(b.contents.get(''), path);
      const text = list
        ? `The list “${path.split('.').pop()}”${only} has ${lengthOf(now)}, had ${Array.isArray(was) ? was.length : 'none'}`
        : !y
          ? `“${clip(x ?? '')}”${only} is gone`
          : !x
            ? `New words${only}: “${clip(y)}”`
            : !number
              ? `“${short}”${only} is now “${long}”`
              : // A number alone doesn't say what it is; its name does.
                `The ${spoken(path)}${of ? ` of “${clip(plainText(fillText(of, wordsFor(b, option ? [option] : []), () => undefined)))}”` : ''}${only} is now ${long}, was ${short}`;
      found.push({ text, kind: 'Words', pages, ...(list ? {} : { words: { was: x, now: y } }), ...(!list && (x === null || y === null) ? { minor: true } : {}) });
    }
    for (const [list, inside] of folded) {
      const what = inside.every((w) => w.number) ? 'number' : inside.some((w) => w.number) ? 'value' : 'text';
      const pages = new Set(inside.flatMap((w) => [...w.pages]));
      found.push({ text: `${inside.length} ${what}${inside.length === 1 ? ' in' : 's in'} “${spoken(list)}”${only} ${inside.length === 1 ? 'has' : 'have'} changed`, kind: 'Words', pages });
    }
  }

  // ------------------------------------------------ stories and what leads where
  const line = (p: Project, c: { from: string; to: string }): string => `“${called(p, c.from)}” ${'→'} “${called(p, c.to)}”`;
  const links = (p: Project): Map<string, string> => new Map((p.design.connections ?? []).map((c) => [`${asStep(c.from)} ${asStep(c.to)}`, line(p, c)]));
  const [oldLinks, newLinks] = [links(a), links(b)];
  for (const [k, text] of newLinks) if (!oldLinks.has(k)) found.push({ text: `New connection: ${text}`, kind: 'Story', pages: new Set() });
  for (const [k, text] of oldLinks) if (!newLinks.has(k)) found.push({ text: `No longer connected: ${text}`, kind: 'Story', pages: new Set() });
  const [oldMaps, newMaps] = [a.design.maps ?? {}, b.design.maps ?? {}];
  for (const [id, m] of Object.entries(newMaps)) {
    const old = oldMaps[id];
    if (!old) found.push({ text: `New story: “${m.name}”`, kind: 'Story', pages: new Set(), map: id });
    else if (JSON.stringify(old) !== JSON.stringify(m)) found.push({ text: `The story “${m.name}” has changed`, kind: 'Story', pages: new Set(), map: id });
  }
  for (const [id, m] of Object.entries(oldMaps)) if (!newMaps[id]) found.push({ text: `The story “${m.name}” is gone`, kind: 'Gone', pages: new Set() });

  // ------------------------------------------------ pictures and fonts
  const files = [...new Set([...before.files, ...after.files])].filter((f) => isProjectFile(f) && !f.endsWith('.css')).sort(compare);
  for (const f of files) {
    const [x, y] = [isFile(join(before.root, f)), isFile(join(after.root, f))];
    if (x && y && sameBytes(join(before.root, f), join(after.root, f))) continue;
    const file = f.slice(f.lastIndexOf('/') + 1);
    const handed = b.pages.filter((p) => p.downloads?.some((d) => d.path === f));
    if (handed.length > 0) {
      // Usually made again from a design that changed; then that line says it all.
      found.push({ text: `The file ${file} to download ${x ? 'has changed' : 'is new'}`, kind: 'Picture', pages: new Set(handed.map((p) => p.path)), minor: true });
      continue;
    }
    const font = /\.(woff2?|ttf|otf)$/i.test(f);
    const pages = b.pages.filter((p) => same(p) && (p.body.includes(encodeURI(file)) || p.body.includes(file) || (css.files.has(file) && (font || reached(css.files.get(file) ?? []).has(p.path)))));
    found.push({ text: !x ? `New ${font ? 'font' : 'picture'}: ${file}` : !y ? `The ${font ? 'font' : 'picture'} ${file} is gone` : `The ${font ? 'font' : 'picture'} ${file} has changed`, kind: 'Picture', pages: new Set(pages.map((p) => p.path)), ...(!x || !y ? { minor: true } : {}) });
  }

  // ------------------------------------------------ what is worth a line
  const saidAlready = ['Details', 'Story', 'Gone'];
  const all = mergeSame(found);
  const lines = all.filter((c) => c.pages.size > 0 || saidAlready.includes(c.kind));
  const major = new Set(lines.filter((c) => !c.minor && c.kind !== 'Details').flatMap((c) => [...c.pages]));
  const kept = lines.filter((c) => !c.minor || [...c.pages].some((p) => !major.has(p)));
  const explained = new Set(kept.filter((c) => c.kind !== 'Details').flatMap((c) => [...c.pages]));
  const rest = [...differs].filter((p) => !explained.has(p));
  if (rest.length > 0) kept.push({ text: 'Something else has changed', kind: 'Other', pages: new Set(rest) });

  /** How many designs a line is about; parts count only where it is about nothing else. */
  const designs = (c: Found): number => {
    const ids = [...new Set([...c.pages].map((p) => (now.get(p) ?? was.get(p))?.piece ?? ''))];
    const whole = ids.filter((id) => !(b.design.pieces[id] ?? a.design.pieces[id])?.part);
    return (whole.length > 0 ? whole : ids).length;
  };
  kept.sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind) || designs(y) - designs(x));
  const place = (path: string): Place => (now.has(path) && !(was.has(path) && !pairs.has(path)) ? { before: pairs.get(path)?.path ?? null, after: path } : { before: path, after: null });
  const changes = kept.map(({ pages, minor: _, ...c }) => ({ ...c, places: [...pages].map((p) => (c.kind === 'Gone' && !pairs.get(p) ? { before: p, after: null } : place(p))) }));
  const nowhere = all.filter((c) => c.pages.size === 0 && !c.minor && !saidAlready.includes(c.kind) && c.kind !== 'Design').map((c) => c.text);
  return { changes, unseen: [...nowhere, ...otherFiles(before, after)] };
}

/** Each page after the update with the same page before it: the same design, state and options. */
function pairPages(a: Project, b: Project): Map<string, Page | null> {
  const old = new Map(a.pages.map((p) => [p.path, p]));
  const byPlace = new Map(a.pages.map((p) => [key(p, a), p]));
  return new Map(
    b.pages.map((p) => {
      const exact = old.get(p.path);
      if (exact) return [p.path, exact];
      // A version the project didn't have yet: its first option is how things were.
      const added = Object.entries(p.versions).filter(([v]) => !a.design.versions?.[v]);
      if (added.some(([v, o]) => Object.keys(b.design.versions?.[v]?.options ?? {})[0] !== o)) return [p.path, null];
      return [p.path, byPlace.get(key(p, a)) ?? null];
    }),
  );
}
const key = (p: Page, project: Project): string => [p.piece, p.state, ...Object.keys(project.design.versions ?? {}).map((v) => p.versions[v] ?? '')].join('--');

function bodyDiffers(x: Page, y: Page, a: Project, b: Project): boolean {
  // Browsers show a run of spaces and line ends as one space.
  return x.body.replace(/\s+/g, ' ') !== y.body.replace(/\s+/g, ' ') || (a.design.pieces[x.piece]?.class ?? '') !== (b.design.pieces[y.piece]?.class ?? '') || x.html.slice(0, x.html.indexOf('data-')) !== y.html.slice(0, y.html.indexOf('data-'));
}

/** One line for the same change said twice, for example a word in two files. */
function mergeSame(found: Found[]): Found[] {
  const out = new Map<string, Found>();
  for (const c of found) {
    const k = `${c.kind} ${c.text}`;
    const known = out.get(k);
    if (known) for (const p of c.pages) known.pages.add(p);
    else out.set(k, { ...c, pages: new Set(c.pages) });
  }
  return [...out.values()];
}

function called(p: Project, step: string): string {
  const [id = '', state] = asStep(step).split(':');
  const piece = p.design.pieces[id];
  return !piece ? step : state ? `${piece.name}: ${stateName(piece, state)}` : piece.name;
}

function optionTitle(p: Project, option: string): string | undefined {
  return Object.values(p.design.versions ?? {}).find((v) => Object.hasOwn(v.options, option))?.options[option];
}

function optionNames(p: Project, pages: Page[]): string {
  const [first] = pages;
  // The versions these pages don't all share are what sets them apart.
  const varies = Object.keys(p.design.versions ?? {}).filter((v) => new Set(p.pages.filter((q) => q.piece === first?.piece).map((q) => q.versions[v])).size > 1);
  const names = [...new Set(pages.map((q) => (varies.length > 0 ? varies : Object.keys(q.versions)).map((v) => p.design.versions?.[v]?.options[q.versions[v] ?? ''] ?? '').join(' ')))];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');
}

/** The words on each button and link of a page. A link drawn as a button is one. */
function buttonsIn(body: string): { text: string; link: boolean }[] {
  return [...body.matchAll(/<(button|a)\b([^>]*)>([^]*?)<\/\1>/gi)].map((m) => ({ text: said(m[3] ?? ''), link: m[1]?.toLowerCase() === 'a' && !/class="[^"]*(?:button|btn)/i.test(m[2] ?? '') })).filter((b) => b.text !== '');
}

/** The words of a page, as the pieces its markup cuts them into. */
function textsIn(body: string): string[] {
  return body.replace(/<(svg|style|script)\b[^]*?<\/\1>/gi, '').split(/<[^>]*>/).map(said).filter(Boolean);
}
const said = (html: string): string => plainText(html.replace(/<(svg|style|script)\b[^]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

// -------------------------------------------------------------------- words

interface WordChange {
  path: string;
  was: Value | undefined;
  now: Value | undefined;
}

function compareWords(a: Value | undefined, b: Value | undefined, path = ''): WordChange[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  const group = (v: Value | undefined): v is { [key: string]: Value } => typeof v === 'object' && v !== null && !Array.isArray(v);
  // A list that got longer or shorter is one change; the items after it only moved.
  const lists = Array.isArray(a) && Array.isArray(b);
  if ((group(a) || a === undefined) && (group(b) || b === undefined) ? group(a) || group(b) : lists && a.length === b.length) {
    const [x, y] = [(a ?? {}) as Record<string, Value>, (b ?? {}) as Record<string, Value>];
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((k) => compareWords(x[k], y[k], path ? `${path}.${k}` : k));
  }
  return [{ path, was: a, now: b }];
}

const lengthOf = (v: Value | undefined): string => (Array.isArray(v) ? `${v.length} ${v.length === 1 ? 'item' : 'items'}` : 'none');

function has(content: Scope | undefined, path: string): boolean {
  let v: Value | undefined = content;
  for (const s of path.split('.')) v = typeof v === 'object' && v !== null && Object.hasOwn(v, s) ? (v as Record<string, Value>)[s] : undefined;
  return v !== undefined;
}

/** How many values of one list each get a line of their own. */
const FEW = 3;
const MARK = 'zq7mark7qz';
const isIndex = (key: string): boolean => /^\d+$/.test(key);

/** The list a value stands in, whichever item it is of: "plans" for plans.2.price; '' for none. */
function listOf(path: string): string {
  const at = path.split('.');
  return at.slice(0, Math.max(0, at.findLastIndex(isIndex))).filter((k) => !isIndex(k)).join('.');
}
/** The same value of every item: "plans.price" for plans.2.price. */
const kindOf = (path: string): string => `${listOf(path)} ${path.split('.').filter((k) => !isIndex(k)).join('.')}`;

/** A value's own name in plain words: "opening hours" for cafe.openingHours. */
const spoken = (path: string): string => (path.split('.').findLast((k) => !isIndex(k)) ?? '').replace(/[-_]+/g, ' ').replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ').toLowerCase();

/** What the thing a value belongs to is called, from the name, title or label next to it. */
function nameBeside(content: Scope | undefined, path: string): string | null {
  let v: Value | undefined = content;
  const at = path.split('.');
  for (const s of at.slice(0, -1)) v = typeof v === 'object' && v !== null && Object.hasOwn(v, s) ? (v as Record<string, Value>)[s] : undefined;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  for (const k of ['name', 'title', 'label']) if (k !== at[at.length - 1] && typeof v[k] === 'string' && /\p{L}/u.test(v[k])) return v[k];
  return null;
}

/** Whether a page shows a value: by its name, or by a list or group it stands in. */
function reads(page: Page, path: string): boolean {
  for (const r of page.reads) if (r === path || path.startsWith(`${r}.`) || r.startsWith(`${path}.`)) return true;
  return false;
}

const LONG = 52;
const clip = (s: string): string => (s.length > LONG ? `${s.slice(0, LONG).replace(/\s+\S*$/, '')}…` : s);

/** Two texts as they are when short; when long, only the words around where they part. */
export function aroundTheChange(a: string, b: string): [string, string] {
  if (a.length <= LONG && b.length <= LONG) return [a, b];
  const [x, y] = [a.split(/\s+/), b.split(/\s+/)];
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const part = (words: string[]): string => {
    const [from, to] = [Math.max(0, start - 2), Math.min(words.length, words.length - end + 2)];
    return `${from > 0 ? '…' : ''}${clip(words.slice(from, to).join(' '))}${to < words.length ? '…' : ''}`;
  };
  return [part(x), part(y)];
}

// -------------------------------------------------------------------- styles

interface StyleChanges {
  /** Selectors, with their @media, of rules that changed, came or went. */
  rules: string[];
  tokens: { name: string; context: string; was: string | null; now: string | null; colour: boolean }[];
  /** The selectors whose rules use a value, through other values too. */
  usedBy(token: string): string[];
  /** Whether a page's own markup uses a value. */
  reaches(token: string, body: string): boolean;
  /** File names used in url(), with the selectors that do. */
  files: Map<string, string[]>;
}

const WHERE = '\u0001';

function compareStyles(before: Side, after: Side): StyleChanges {
  const read = (s: Side): string => stylesOf(s.root, s.project.design).map((f) => (isFile(join(s.root, f)) ? readText(join(s.root, f)) : '')).join('\n');
  const sheets = [read(before), read(after)].map((css) => {
    const rules = new Map<string, string>();
    const tokens = new Map<string, { name: string; context: string; value: string }>();
    const uses: { selector: string; value: string }[] = [];
    const seen = new Map<string, number>();
    for (const block of scanCss(css).blocks) {
      const written = block.context[block.context.length - 1] ?? '';
      if (written.startsWith('@') && !/^@(font-face|page)/.test(written)) continue;
      const around = block.context.slice(0, -1).join(WHERE);
      // One rule per selector, so a rule that also gets another selector hasn't changed for the ones it had.
      for (const selector of written.startsWith('@') ? [written] : single(written)) {
        const context = around ? `${around}${WHERE}${selector}` : selector;
        const own: string[] = [];
        for (const d of scanCss(block.body, true).declarations) {
          const value = d.value.replace(/\s+/g, ' ');
          // Shared values stand on the page itself: :root, or :root in a theme.
          if (d.prop.startsWith('--') && /^(?::root|html|\[data-)[^\s.#>+~]*$/.test(selector)) tokens.set(`${context} ${d.prop}`, { name: d.prop, context: context.split(WHERE).join(' '), value });
          else own.push(`${d.prop}: ${value}`);
          uses.push({ selector: context, value: d.prop.startsWith('--') ? `${d.prop}=${value}` : value });
        }
        const n = (seen.get(context) ?? 0) + 1;
        seen.set(context, n);
        if (own.length > 0) rules.set(`${context}${WHERE}${WHERE}${n}`, own.join('; '));
      }
    }
    return { rules, tokens, uses };
  });
  const [x, y] = sheets as [(typeof sheets)[number], (typeof sheets)[number]];
  const rules = [...new Set([...x.rules.keys(), ...y.rules.keys()])].filter((k) => x.rules.get(k) !== y.rules.get(k)).map((k) => k.split(`${WHERE}${WHERE}`)[0] ?? '');
  const values = (s: (typeof sheets)[number]) => (name: string): string | undefined => [...s.tokens.values()].find((t) => t.name === name)?.value;
  const tokens = [...new Set([...x.tokens.keys(), ...y.tokens.keys()])]
    .filter((k) => x.tokens.get(k)?.value !== y.tokens.get(k)?.value)
    .map((k) => {
      const [p, q] = [x.tokens.get(k), y.tokens.get(k)];
      const [was, now] = [p ? resolveVars(p.value, values(x)) : null, q ? resolveVars(q.value, values(y)) : null];
      return { name: (q ?? p)?.name ?? '', context: (q ?? p)?.context ?? '', was, now, colour: parseColour(now ?? was ?? '') !== null };
    });
  /** A value and every value made from it. */
  const family = (token: string): string[] => {
    const all = [token];
    for (const t of all) for (const u of [...x.uses, ...y.uses]) {
      const made = /^(--[\w-]+)=/.exec(u.value)?.[1];
      if (made && !all.includes(made) && u.value.includes(`var(${t}`) && usesToken(u.value, t)) all.push(made);
    }
    return all;
  };
  const files = new Map<string, string[]>();
  for (const u of [...x.uses, ...y.uses]) {
    for (const { url } of cssUrls(u.value)) {
      const file = decode(url.slice(url.lastIndexOf('/') + 1).replace(/[?#].*$/, ''));
      files.set(file, [...(files.get(file) ?? []), u.selector]);
    }
  }
  return {
    rules,
    tokens,
    files,
    usedBy: (token) => {
      const all = family(token);
      return [...new Set([...x.uses, ...y.uses].filter((u) => !u.value.startsWith('--') && all.some((t) => usesToken(u.value, t))).map((u) => u.selector))];
    },
    reaches: (token, body) => family(token).some((t) => usesToken(body, t)),
  };
}

/** A selector list as single selectors, with every way through its :is() and :where() written out. */
export function single(selector: string): string[] {
  const out: string[] = [];
  const queue = splitTopLevel(selector, ',').map((p) => p.text);
  for (let s = queue.shift(); s !== undefined; s = queue.shift()) {
    const m = /:(?:is|where)\(/.exec(s);
    // Past a point the ways through multiply; the selector then stays as written.
    if (!m || out.length + queue.length > 200) {
      out.push(s);
      continue;
    }
    let end = m.index + m[0].length;
    for (let depth = 1; end < s.length && depth > 0; end++) depth += s[end] === '(' ? 1 : s[end] === ')' ? -1 : 0;
    for (const { text } of splitTopLevel(s.slice(m.index + m[0].length, end - 1), ',')) queue.push(s.slice(0, m.index) + text + s.slice(end));
  }
  return out;
}

const namesClass = (rule: string, c: string): boolean => new RegExp(`\\.${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(rule);

const usesToken = (value: string, token: string): boolean => new RegExp(`var\\(\\s*${token}(?![\\w-])`).test(value);

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

interface PageFacts {
  classes: Set<string>;
  ids: Set<string>;
  tags: Set<string>;
}

function pageFacts(p: Page): PageFacts {
  const facts: PageFacts = { classes: new Set(), ids: new Set(), tags: new Set(['html', 'body']) };
  // The body's own classes stand in the page around it.
  for (const tag of parseHtml(p.html).tags) {
    facts.tags.add(tag.name);
    for (const c of (attrValue(tag, 'class') ?? '').split(/\s+/)) if (c) facts.classes.add(c);
    const id = attrValue(tag, 'id');
    if (id) facts.ids.add(id);
  }
  return facts;
}

/**
 * Whether a rule can show on a page: everything its selector names is there.
 * It may say yes too often (it doesn't look at what stands inside what),
 * never no where the rule does show.
 */
function matches(rule: string, facts: PageFacts, page: Page): boolean {
  const parts = rule.split(WHERE);
  for (const at of parts.slice(0, -1)) {
    const max = /max-width:\s*([\d.]+)px/.exec(at)?.[1];
    const min = /min-width:\s*([\d.]+)px/.exec(at)?.[1];
    if ((max && page.width > Number(max)) || (min && page.width < Number(min))) return false;
  }
  const selector = parts[parts.length - 1] ?? '';
  if (selector.startsWith('@')) return true;
  const here: Record<string, string> = { piece: page.piece, state: page.state, ...page.versions };
  return splitTopLevel(selector, ',').some(({ text }) => {
    // What stands in :not(), :has() and the like is left out: it can only make a rule show less.
    let s = text;
    for (let before = ''; before !== s; ) [before, s] = [s, s.replace(/:[\w-]+\([^()]*\)/g, '')];
    for (const m of s.matchAll(/\[data-([\w-]+)(?:=["']?([\w-]+)["']?)?\]/g)) {
      const value = Object.hasOwn(here, m[1] ?? '') ? here[m[1] ?? ''] : undefined;
      if (value !== undefined && m[2] !== undefined && value !== m[2]) return false;
    }
    s = s.replace(/\[[^\]]*\]/g, '').replace(/::?[\w-]+/g, '');
    for (const m of s.matchAll(/([.#])((?:[\w-]|\\.)+)/g)) if (!(m[1] === '.' ? facts.classes : facts.ids).has((m[2] ?? '').replace(/\\/g, ''))) return false;
    for (const m of s.replace(/[.#](?:[\w-]|\\.)+/g, '').matchAll(/[a-zA-Z][\w-]*/g)) if (!facts.tags.has(m[0].toLowerCase())) return false;
    return true;
  });
}

/** The piece a rule dresses: the one it names, or whose own file has the class it is about. '' when it is everyone's. */
function ownerOf(rule: string, a: Project, b: Project): string {
  const selector = rule.slice(rule.lastIndexOf(WHERE) + 1);
  const named = /\[data-piece=["']?([\w-]+)/.exec(selector)?.[1];
  if (named && Object.hasOwn(b.design.pieces, named)) return named;
  for (const c of [...selector.matchAll(/\.((?:[\w-]|\\.)+)/g)].map((m) => m[1] ?? '').reverse()) {
    for (const project of [b, a]) {
      const owners = [...project.templates].filter(([id, t]) => Object.hasOwn(b.design.pieces, id) && t.nodes.length > 0 && writes(t.nodes, c)).map(([id]) => id);
      const owner = owners.find((id) => b.design.pieces[id]?.part) ?? owners[0];
      // A class several designs write is no design's own.
      if (owner) return b.design.pieces[owner]?.part || owners.length === 1 ? owner : '';
    }
  }
  return '';
}

function writes(nodes: Project['templates'] extends Map<string, infer T> ? (T extends { nodes: infer N } ? N : never) : never, className: string): boolean {
  const word = new RegExp(`(?<![\\w-])${className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  return nodes.some((n) => (n.kind === 'text' ? word.test(n.text) : n.kind === 'value' ? false : writes(n.body, className) || (n.kind === 'piece' && n.passed.some((p) => writes(p.value, className)))));
}

/** Files that differ and are no part of any design: notes, scripts, what is kept in archive/. */
function otherFiles(before: Side, after: Side): string[] {
  return [...new Set([...before.files, ...after.files])]
    .filter((f) => !(f === 'design.json' || f.startsWith('pieces/') || isProjectFile(f) || /^content(\..+)?\.json$/.test(f)))
    .filter((f) => !sameBytes(join(before.root, f), join(after.root, f)))
    .sort(compare);
}

