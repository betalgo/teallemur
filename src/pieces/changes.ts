// What an update changes in a project, one line per change. Both sides are
// compared as what people wrote: words, colours, pieces, versions, details,
// stories. Each change then finds the pages it shows on, so a word on forty
// pages is one line that says so. Pages that differ without a line to explain
// them get a line of their own: nothing changes unsaid.

import { join } from 'node:path';
import { cssUrls, scanCss, splitTopLevel } from '../check/css.ts';
import { attrValue, parseHtml } from '../check/html.ts';
import { compare, isRepoFile, readText, sameBytes } from '../files.ts';
import { elementEnds, withoutDrawings, withoutTags } from './markup.ts';
import type { ProjectChange } from '../model.ts';
import { parseColour, resolveVars } from '../overview/colour.ts';
import { asStep, bodyWith, isProjectFile, pieceFile, plainText, stateName, statesOf, stylesOf, wordsFor, type Page, type Project } from './project.ts';
import { fillText, walkNodes, type Scope, type Value } from './template.ts';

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
    // Without the version there is one page left for all its options: the one of its first.
    const left = b.design.versions?.[v]?.options ?? Object.fromEntries(Object.entries(version.options).slice(0, 1));
    for (const [o, title] of Object.entries(version.options)) {
      if (!Object.hasOwn(left, o)) {
        found.push({ text: `The ${version.label.toLowerCase()} “${title}” is gone`, kind: 'Gone', pages: pagesOf(a, (p) => p.versions[v] === o && !paired.has(p.path)) });
      }
    }
  }
  for (const [g, title] of Object.entries(b.design.groups)) {
    const old = a.design.groups[g];
    if (old !== undefined && old !== title) found.push({ text: `“${old}” is now called “${title}”`, kind: 'Details', pages: pagesOf(b, (p) => b.design.pieces[p.piece]?.group === g), was: old, now: title });
  }
  for (const [id, p] of Object.entries(b.design.pieces)) {
    const old = a.design.pieces[id];
    if (!old) continue;
    const mine = pagesOf(b, (q) => q.piece === id && same(q) !== null);
    const fact = (text: string, x: string | null, y: string | null): void => void found.push({ text, kind: 'Details', pages: mine, was: x, now: y });
    if (old.name !== p.name) fact(`“${old.name}” is now called “${p.name}”`, old.name, p.name);
    if (p.group !== old.group && b.design.groups[p.group] !== a.design.groups[old.group]) fact(`${name(id)} moved to “${b.design.groups[p.group]}”`, a.design.groups[old.group] ?? null, b.design.groups[p.group] ?? null);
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
    const namesIn = (v: unknown): string | null => (v === undefined ? null : [...new Set((JSON.stringify(v).match(/"[^"]*"(?!:)/g) ?? []).map((s) => s.slice(1, -1)))].join(', '));
    const setting = (text: string, x: unknown, y: unknown): void => {
      if (JSON.stringify(x) !== JSON.stringify(y)) fact(text, namesIn(x), namesIn(y));
    };
    setting(`Where ${name(id)} is shown in use has changed`, old.frame, p.frame);
    const files = (piece: typeof p): unknown => {
      const all = [piece.download, ...Object.values(piece.states ?? {}).map((s) => (typeof s === 'object' ? s.download : undefined))].filter((d) => d !== undefined);
      return all.length > 0 ? all : undefined;
    };
    setting(`The files to download for ${name(id)} have changed`, files(old), files(p));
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
  const facts = new Map<Page, PageFacts>();
  const factsOf = (p: Page): PageFacts => {
    const known = facts.get(p) ?? pageFacts(p);
    facts.set(p, known);
    return known;
  };
  const both = b.pages.flatMap((p) => (same(p) ? [[p, same(p) as Page] as const] : []));
  const byRule = new Map<string, string[]>();
  /** Pages after the update that a rule can reach, before or after it. */
  const reachedBy = (rule: string): string[] => {
    let pages = byRule.get(rule);
    if (!pages) {
      const needs = needsOf(rule);
      pages = both.filter(([p, old]) => matches(needs, factsOf(p), p) || matches(needs, factsOf(old), old)).map(([p]) => p.path);
      byRule.set(rule, pages);
    }
    return pages;
  };
  const reached = (rules: string[]): Set<string> => {
    const pages = new Set<string>();
    for (const rule of new Set(rules)) {
      for (const p of reachedBy(rule)) pages.add(p);
      if (pages.size === both.length) break;
    }
    return pages;
  };
  const looks = new Map<string, string[]>();
  const ownerOf = owners(a, b);
  for (const rule of css.rules) {
    const owner = ownerOf(rule);
    looks.set(owner, [...(looks.get(owner) ?? []), rule]);
  }
  /** Past this many tries a page counts as reached: there are too many to put together again. */
  let tries = 5000;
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
        if (other && differs.has(other) && (tries-- <= 0 || bodyWith(a, page, (n) => (n === id ? b : a).templates.get(n) ?? null, a.design.pieces[page.piece]?.sample ?? {}).replace(/\s+/g, ' ') !== page.body.replace(/\s+/g, ' '))) pages.add(other);
      }
    }
    if (dressed || shown) for (const q of b.pages) if (q.piece === id && same(q)) pages.add(q.path);
    found.push({ text: written || dressed || shown ? (written && whatIsNew(id, pages)) || `${name(id)} has changed` : `${name(id)} looks different`, kind: 'Design', pages });
  }
  const shared = looks.get('');
  if (shared || css.other) found.push({ text: 'The style everything shares has changed', kind: 'Style', pages: css.other ? new Set(both.map(([p]) => p.path)) : reached(shared ?? []) });

  // ------------------------------------------------ colours and other shared values
  for (const t of css.tokens) {
    const family = css.madeWith(t.name);
    const pages = reached(css.usedBy(t.name));
    for (const [p] of both) if (factsOf(p).values.some((v) => family.has(v))) pages.add(p.path);
    const colour = t.colour;
    const plain = t.name.replace(/^--(?:color-|colour-)?/, '').replace(/-/g, ' ');
    const where = t.context === ':root' ? '' : ` (${t.context})`;
    const text = t.now === null ? `“${plain}”${where} is gone` : t.was === null ? `New ${colour ? 'colour' : 'value'}: “${plain}”${where}` : `The ${colour ? 'colour ' : ''}“${plain}”${where} is now ${t.now}, was ${t.was}`;
    found.push({ text, kind: colour ? 'Colour' : 'Style', pages, ...(colour ? { colours: { was: t.was, now: t.now } } : {}), ...(t.was === null || t.now === null ? { minor: true } : {}) });
  }

  // ------------------------------------------------ words
  const options = [...new Set(['', ...a.contents.keys(), ...b.contents.keys()])];
  /** Of these values, the ones a page says in its text. The others it only draws with, as the height of a bar. */
  const saidOn = (paths: string[], on: Page[]): Set<number> => {
    const found = new Set<number>();
    for (const page of on) {
      const words = wordsFor(b, Object.values(page.versions));
      const marked = paths.reduce<Scope>((c, path, i) => withValue(c, path.split('.'), `${MARK}${i}${MARK}`) as Scope, words);
      const text = textsIn(bodyWith(b, page, (n) => b.templates.get(n) ?? null, b.design.pieces[page.piece]?.sample ?? {}, marked)).join(' ');
      for (const m of text.matchAll(new RegExp(`${MARK}(\\d+)${MARK}`, 'g'))) found.add(Number(m[1]));
    }
    return found;
  };
  const readers = [readersOf(a.pages), readersOf(b.pages)] as const;
  for (const option of options) {
    const only = option ? ` in ${optionTitle(b, option) ?? optionTitle(a, option) ?? option}` : '';
    const words = compareWords(a.contents.get(option) ?? {}, b.contents.get(option) ?? {}).map((w) => {
      const [then, today] = [readers[0](w.path), readers[1](w.path)];
      const pages = b.pages.filter((p) => {
        const old = same(p);
        if (!old || !differs.has(p.path) || !(today.has(p) || then.has(old))) return false;
        const mine = Object.values(p.versions);
        if (option ? !mine.includes(option) : mine.some((o) => has(a.contents.get(o), w.path) && has(b.contents.get(o), w.path))) return false;
        return true;
      });
      const written = (project: Project, v: Value | undefined): string | null => (v === undefined || (typeof v === 'object' && v !== null) ? null : plainText(fillText(String(v), wordsFor(project, option ? [option] : []), () => undefined)));
      const list = Array.isArray(w.now) || Array.isArray(w.was);
      const [x, y] = [written(a, w.was), written(b, w.now)];
      const number = !list && !/\p{L}/u.test(`${x ?? ''}${y ?? ''}`);
      return { ...w, x, y, list, number, pages: new Set(pages.map((p) => p.path)), drawn: false };
    });
    const numbers = words.filter((w) => w.number && w.pages.size > 0 && w.now !== undefined);
    if (numbers.length > 0) {
      // A few pages for each, and not too many in all.
      const on = [...new Set(numbers.flatMap((w) => [...w.pages].slice(0, 4)))].slice(0, 100).map((p) => now.get(p) as Page);
      const spokenOf = saidOn(numbers.map((w) => w.path), on);
      const looked = new Set(on.map((p) => p.path));
      numbers.forEach((w, i) => (w.drawn = !spokenOf.has(i) && [...w.pages].some((p) => looked.has(p))));
    }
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
    const [x, y] = [isRepoFile(before.root, f), isRepoFile(after.root, f)];
    if (x && y && sameBytes(join(before.root, f), join(after.root, f))) continue;
    const file = f.slice(f.lastIndexOf('/') + 1);
    const handed = b.pages.filter((p) => p.downloads?.some((d) => d.path === f));
    if (handed.length > 0) {
      // Usually made again from a design that changed; then that line says it all.
      found.push({ text: `The file ${file} to download ${x ? 'has changed' : 'is new'}`, kind: 'Picture', pages: new Set(handed.map((p) => p.path)), minor: true });
      continue;
    }
    const font = /\.(woff2?|ttf|otf)$/i.test(f);
    const styled = css.files.has(file) && !font ? reached(css.files.get(file) ?? []) : null;
    const names = [file, encodeURI(file)];
    const plain = /^[\w.-]+$/.test(file);
    const pages = b.pages.filter((p) => same(p) && (names.some((n) => (plain ? factsOf(p).files.has(n) : p.body.includes(n))) || (font && css.files.has(file)) || styled?.has(p.path)));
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
  // A version the project no longer has: its first option is what is left of it.
  const dropped = Object.fromEntries(Object.entries(a.design.versions ?? {}).filter(([v]) => !b.design.versions?.[v]).map(([v, { options }]) => [v, Object.keys(options)[0] ?? '']));
  return new Map(
    b.pages.map((p) => {
      const exact = old.get(p.path);
      if (exact) return [p.path, exact];
      // A version the project didn't have yet: its first option is how things were.
      const added = Object.entries(p.versions).filter(([v]) => !a.design.versions?.[v]);
      if (added.some(([v, o]) => Object.keys(b.design.versions?.[v]?.options ?? {})[0] !== o)) return [p.path, null];
      return [p.path, byPlace.get(key(p, a)) ?? byPlace.get(key({ ...p, versions: { ...dropped, ...p.versions } }, a)) ?? null];
    }),
  );
}
const key = (p: Page, project: Project): string => [p.piece, p.state, ...Object.keys(project.design.versions ?? {}).map((v) => p.versions[v] ?? '')].join('--');

function bodyDiffers(x: Page, y: Page, a: Project, b: Project): boolean {
  if (x.html === y.html) return false;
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
  const ends = elementEnds(body);
  let left = 2_000_000;
  return parseHtml(body).tags.flatMap((tag) => {
    const end = ends.get(tag.offset);
    if ((tag.name !== 'button' && tag.name !== 'a') || end === undefined || left < 0) return [];
    left -= end - tag.offset;
    const text = textsIn(body.slice(tag.offset, end)).join(' ');
    return text === '' ? [] : [{ text, link: tag.name === 'a' && !/button|btn/i.test(attrValue(tag, 'class') ?? '') }];
  });
}

/** The words of a page, as the pieces its markup cuts them into. */
function textsIn(body: string): string[] {
  return withoutTags(withoutDrawings(body), '\0')
    .split('\0')
    .map((s) => plainText(s).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** A value with another one put at a path; what is around it stays the same objects. */
function withValue(v: Value | undefined, path: string[], put: string): Value {
  const [step, ...rest] = path;
  if (step === undefined) return put;
  if (Array.isArray(v)) return v.map((item, i) => (String(i) === step ? withValue(item, rest, put) : item));
  if (typeof v !== 'object' || v === null) return v ?? null;
  return { ...v, [step]: withValue(own(v, step), rest, put) };
}

const own = (v: { [key: string]: Value }, key: string): Value | undefined => (Object.hasOwn(v, key) ? v[key] : undefined);

/** Which of these pages show a value: by its name, or by a list or group it stands in. */
function readersOf(pages: Page[]): (path: string) => Set<Page> {
  const named = new Map<string, Page[]>();
  const inside = new Map<string, Set<Page>>();
  for (const page of pages) {
    for (const r of page.reads) {
      const known = named.get(r);
      if (known) known.push(page);
      else named.set(r, [page]);
      for (let dot = r.lastIndexOf('.'); dot > 0; dot = r.lastIndexOf('.', dot - 1)) {
        const group = r.slice(0, dot);
        inside.set(group, (inside.get(group) ?? new Set()).add(page));
      }
    }
  }
  return (path) => {
    const out = new Set(inside.get(path));
    for (let at = path; at !== ''; at = at.includes('.') ? at.slice(0, at.lastIndexOf('.')) : '') for (const p of named.get(at) ?? []) out.add(p);
    return out;
  };
}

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
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((k) => compareWords(own(x, k), own(y, k), path ? `${path}.${k}` : k));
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

const LONG = 52;
const clip = (s: string): string => (s.length > LONG ? `${s.slice(0, LONG).replace(/\s+\S*$/, '')}…` : s);

/** Two texts as they are when short; when long, only the words around where they part. */
export function aroundTheChange(a: string, b: string): [string, string] {
  if (a.length <= LONG && b.length <= LONG) return [a, b];
  // Some languages write no spaces between words; there the characters are compared.
  const spaced = ![a, b].some((s) => s.split(/\s+/).some((w) => w.length > LONG / 2));
  const [gap, around] = spaced ? [' ', 2] : ['', 8];
  const [x, y] = [a, b].map((s) => (spaced ? s.split(/\s+/) : [...s])) as [string[], string[]];
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const part = (words: string[]): string => {
    const [from, to] = [Math.max(0, start - around), Math.min(words.length, words.length - end + around)];
    return `${from > 0 ? '…' : ''}${clip(words.slice(from, to).join(gap))}${to < words.length ? '…' : ''}`;
  };
  return [part(x), part(y)];
}

// -------------------------------------------------------------------- styles

interface StyleChanges {
  /** Selectors, with their @media, of rules that changed, came, went or changed places. */
  rules: string[];
  /** Something changed that no rule or shared value says, such as an @import. */
  other: boolean;
  tokens: { name: string; context: string; was: string | null; now: string | null; colour: boolean }[];
  /** The selectors whose rules use a value, through other values too. */
  usedBy(token: string): string[];
  /** A value and every value made from it. */
  madeWith(token: string): Set<string>;
  /** File names used in url(), with the selectors that do. */
  files: Map<string, string[]>;
}

const WHERE = '\u0001';
/** A selector longer than this isn't taken apart: it counts for every page. */
const LONG_SELECTOR = 5000;
/** At-rules that hold rules, rather than say something of their own. */
const HOLDS_RULES = /^@(?:-webkit-|-moz-)?(?:media|supports|container|layer|scope|starting-style|keyframes|document)\b/i;

interface Sheet {
  rules: Map<string, { text: string; props: string[] }>;
  tokens: Map<string, { name: string; context: string; value: string }>;
  /** `made` is the shared value a declaration makes; `names` are the ones it uses. */
  uses: { selector: string; value: string; made: string | null; names: string[] }[];
  /** Selectors by the name of the animation they play. */
  plays: { selector: string; value: string }[];
  rest: string[];
}

/** The shared values a text uses. */
const valuesIn = (text: string): string[] => (text.includes('var(') ? [...text.matchAll(/var\(\s*(--[^\s,()]+)/g)].map((m) => m[1] ?? '') : []);

function readSheet(css: string): Sheet {
  const sheet: Sheet = { rules: new Map(), tokens: new Map(), uses: [], plays: [], rest: [] };
  const seen = new Map<string, number>();
  const { blocks, atStatements } = scanCss(css);
  // Inside a rule an at-rule's own text is scanned as a statement too; only the ones outside count.
  sheet.rest.push(...atStatements.map((s) => s.text.replace(/\s+/g, ' ')));
  for (const block of blocks) {
    const written = block.context[block.context.length - 1] ?? '';
    const declarations = scanCss(block.body, true).declarations.filter((d) => d.context.length === 0);
    const holder = written.startsWith('@') && !/^@(font-face|page)/.test(written);
    // In a rule, @media holds declarations of that rule.
    const within = holder ? block.context.findLast((c) => !c.startsWith('@')) : undefined;
    if (holder && (declarations.length === 0 || within === undefined)) {
      if (!HOLDS_RULES.test(written)) sheet.rest.push(`${block.context.join(' ')} ${block.body.replace(/\s+/g, ' ')}`);
      continue;
    }
    const about = within ?? written;
    const around = block.context.filter((c) => c !== about).join(WHERE);
    // One rule per selector, so a rule that also gets another selector hasn't changed for the ones it had.
    for (const selector of about.startsWith('@') ? [about] : single(about)) {
      const context = around ? `${around}${WHERE}${selector}` : selector;
      const own: string[] = [];
      const props: string[] = [];
      for (const d of declarations) {
        const value = d.value.replace(/\s+/g, ' ');
        // Shared values stand on the page itself: :root, or :root in a theme.
        const token = d.prop.startsWith('--') && /^(?::root|html|\[data-)[^\s.#>+~]*$/.test(selector);
        if (token) sheet.tokens.set(`${context} ${d.prop}`, { name: d.prop, context: context.split(WHERE).join(' '), value });
        else {
          own.push(`${d.prop}: ${value}${d.important ? ' !important' : ''}`);
          props.push(d.prop);
        }
        if (/^(?:-webkit-)?animation(?:-name)?$/.test(d.prop)) sheet.plays.push({ selector: context, value });
        sheet.uses.push({ selector: context, value, made: d.prop.startsWith('--') ? d.prop : null, names: valuesIn(value) });
      }
      const n = (seen.get(context) ?? 0) + 1;
      seen.set(context, n);
      if (own.length > 0) sheet.rules.set(`${context}${WHERE}${WHERE}${n}`, { text: own.join('; '), props });
    }
  }
  return sheet;
}

function compareStyles(before: Side, after: Side): StyleChanges {
  const read = (s: Side): Sheet => readSheet(stylesOf(s.root, s.project.design).map((f) => (isRepoFile(s.root, f) ? readText(join(s.root, f)) : '')).join('\n'));
  const [x, y] = [read(before), read(after)];
  const uses = [...x.uses, ...y.uses];
  const changed = [...new Set([...x.rules.keys(), ...y.rules.keys()])].filter((k) => x.rules.get(k)?.text !== y.rules.get(k)?.text);
  const rules = [...changed, ...changedPlaces(x, y)].flatMap((k) => {
    const rule = k.split(`${WHERE}${WHERE}`)[0] ?? '';
    const moves = rule.split(WHERE).map((c) => /^@(?:-webkit-)?keyframes\s+["']?([^\s"']+)/i.exec(c)?.[1]).find((n) => n !== undefined);
    // The steps of an animation show where it is played.
    return moves === undefined ? [rule] : [...x.plays, ...y.plays].filter((p) => p.value.split(/[\s,]+/).includes(moves)).map((p) => p.selector);
  });

  const values = (s: Sheet) => {
    const byName = new Map<string, string>();
    for (const t of s.tokens.values()) if (!byName.has(t.name)) byName.set(t.name, t.value);
    return (name: string): string | undefined => byName.get(name);
  };
  const [oldValue, newValue] = [values(x), values(y)];
  const tokens = [...new Set([...x.tokens.keys(), ...y.tokens.keys()])]
    .filter((k) => x.tokens.get(k)?.value !== y.tokens.get(k)?.value)
    .map((k) => {
      const [p, q] = [x.tokens.get(k), y.tokens.get(k)];
      const [was, now] = [p ? resolveVars(p.value, oldValue) : null, q ? resolveVars(q.value, newValue) : null];
      return { name: (q ?? p)?.name ?? '', context: (q ?? p)?.context ?? '', was, now, colour: parseColour(now ?? was ?? '') !== null };
    });

  const makes = new Map<string, Set<string>>();
  const usedIn = new Map<string, Set<string>>();
  for (const u of uses) for (const n of u.names) if (u.made === null) usedIn.set(n, (usedIn.get(n) ?? new Set()).add(u.selector));
  else makes.set(n, (makes.get(n) ?? new Set()).add(u.made));
  const families = new Map<string, Set<string>>();
  const madeWith = (token: string): Set<string> => {
    const known = families.get(token);
    if (known) return known;
    const all = new Set([token]);
    // A Set goes on to what is added while it is gone through.
    for (const t of all) for (const m of makes.get(t) ?? []) all.add(m);
    families.set(token, all);
    return all;
  };

  const files = new Map<string, string[]>();
  for (const u of uses) {
    if (!/url\(/i.test(u.value)) continue;
    for (const { url } of cssUrls(u.value)) {
      const file = decode(url.slice(url.lastIndexOf('/') + 1).replace(/[?#].*$/, ''));
      files.set(file, [...(files.get(file) ?? []), u.selector]);
    }
  }
  return {
    rules,
    other: x.rest.join('\n') !== y.rest.join('\n'),
    tokens,
    files,
    madeWith,
    usedBy: (token) => [...new Set([...madeWith(token)].flatMap((t) => [...(usedIn.get(t) ?? [])]))],
  };
}

/**
 * The rules that stand before or after another one than they did, where that
 * decides which of the two counts: both say something about the same property,
 * with selectors of the same weight.
 */
function changedPlaces(x: Sheet, y: Sheet): string[] {
  const at = new Map([...y.rules.keys()].map((k, i) => [k, i]));
  const both = [...x.rules.keys()].filter((k) => at.has(k));
  const place = both.map((k) => at.get(k) as number);
  if (place.every((p, i) => i === 0 || p > (place[i - 1] as number))) return [];
  // The longest run that kept its order; what isn't in it has moved.
  const ends: number[] = [];
  const previous: number[] = [];
  place.forEach((p, i) => {
    let [lo, hi] = [0, ends.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((place[ends[mid] as number] as number) < p) lo = mid + 1;
      else hi = mid;
    }
    previous[i] = lo > 0 ? (ends[lo - 1] as number) : -1;
    ends[lo] = i;
  });
  const kept = new Set<number>();
  for (let i = ends[ends.length - 1] ?? -1; i >= 0; i = previous[i] as number) kept.add(i);
  const moved = both.flatMap((_, i) => (kept.has(i) ? [] : [i]));
  // More than this is a file written anew.
  if (moved.length > 300) return moved.map((i) => both[i] as string);
  const about = both.map((k) => ({ weight: weightOf(k.split(`${WHERE}${WHERE}`)[0] ?? ''), props: y.rules.get(k)?.props ?? [] }));
  const meet = (p: string[], q: string[]): boolean => p.some((a) => q.some((b) => a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`)));
  return moved
    .filter((i) => about.some((other, j) => i !== j && i < j !== (place[i] as number) < (place[j] as number) && other.weight === about[i]?.weight && meet(other.props, about[i]?.props ?? [])))
    .map((i) => both[i] as string);
}

/** How much a selector weighs against another: its ids, its classes and the like, its elements. */
function weightOf(rule: string): string {
  const selector = rule.slice(rule.lastIndexOf(WHERE) + 1);
  const count = (re: RegExp): number => selector.match(re)?.length ?? 0;
  return [count(/#[\w-]/g), count(/\.[\w-]|\[|(?<!:):(?!:)[\w-]/g), count(/(?:^|[\s>+~(])[a-zA-Z]|::/g)].join(',');
}

/** A selector list as single selectors, with every way through its :is() and :where() written out. */
export function single(selector: string): string[] {
  if (selector.length > LONG_SELECTOR) return [selector];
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
  /** Shared values its own markup uses. */
  values: string[];
  /** The names of the files its addresses end in. */
  files: Set<string>;
}

function pageFacts(p: Page): PageFacts {
  const facts: PageFacts = { classes: new Set(), ids: new Set(), tags: new Set(['html', 'body']), values: [...new Set(valuesIn(p.body))], files: new Set() };
  // The body's own classes stand in the page around it.
  for (const tag of parseHtml(p.html).tags) {
    facts.tags.add(tag.name);
    for (const c of (attrValue(tag, 'class') ?? '').split(/\s+/)) if (c) facts.classes.add(c);
    const id = attrValue(tag, 'id');
    if (id) facts.ids.add(id);
  }
  for (const m of p.body.matchAll(/\/([\w.%-]+)/g)) facts.files.add(m[1] ?? '');
  return facts;
}

interface Needs {
  max: number;
  min: number;
  /** One of these has to be there in full; null when any page will do. */
  oneOf: { data: [string, string][]; classes: string[]; ids: string[]; tags: string[] }[] | null;
}

/** What a page has to have for a rule to show on it, from the words of its selector. */
function needsOf(rule: string): Needs {
  const parts = rule.split(WHERE);
  const needs: Needs = { max: Infinity, min: 0, oneOf: null };
  for (const at of parts.slice(0, -1)) {
    needs.max = Math.min(needs.max, Number(/max-width:\s*([\d.]+)px/.exec(at)?.[1] ?? Infinity));
    needs.min = Math.max(needs.min, Number(/min-width:\s*([\d.]+)px/.exec(at)?.[1] ?? 0));
  }
  const selector = parts[parts.length - 1] ?? '';
  if (selector.startsWith('@') || selector.length > LONG_SELECTOR) return needs;
  needs.oneOf = splitTopLevel(selector, ',').map(({ text }) => {
    // What stands in :not(), :has() and the like is left out: it can only make a rule show less.
    let s = text;
    for (let before = ''; before !== s; ) [before, s] = [s, s.replace(/:[\w-]+\([^()]*\)/g, '')];
    const data = [...s.matchAll(/\[data-([\w-]+)=["']?([\w-]+)["']?\]/g)].map((m): [string, string] => [m[1] ?? '', m[2] ?? '']);
    s = s.replace(/\[[^\]]*\]/g, '').replace(/::?[\w-]+/g, '');
    const named = (mark: string): string[] => [...s.matchAll(/([.#])((?:[\w-]|\\.)+)/g)].filter((m) => m[1] === mark).map((m) => (m[2] ?? '').replace(/\\/g, ''));
    return { data, classes: named('.'), ids: named('#'), tags: [...s.replace(/[.#](?:[\w-]|\\.)+/g, '').matchAll(/[a-zA-Z][\w-]*/g)].map((m) => m[0].toLowerCase()) };
  });
  return needs;
}

/**
 * Whether a rule can show on a page: everything its selector names is there.
 * It may say yes too often (it doesn't look at what stands inside what),
 * never no where the rule does show.
 */
function matches(needs: Needs, facts: PageFacts, page: Page): boolean {
  if (page.width > needs.max || page.width < needs.min) return false;
  if (needs.oneOf === null) return true;
  const here = (name: string): string | undefined => (name === 'piece' ? page.piece : name === 'state' ? page.state : Object.hasOwn(page.versions, name) ? page.versions[name] : undefined);
  return needs.oneOf.some(
    (n) =>
      n.data.every(([name, value]) => (here(name) ?? value) === value) && n.classes.every((c) => facts.classes.has(c)) && n.ids.every((i) => facts.ids.has(i)) && n.tags.every((e) => facts.tags.has(e)),
  );
}

/** Tells the piece a rule dresses: the one it names, or whose own file has the class it is about. '' when it is everyone's. */
function owners(a: Project, b: Project): (rule: string) => string {
  /** Each word in the files of the pieces, with the pieces that write it. */
  const writers = [b, a].map((project) => {
    const byWord = new Map<string, Set<string>>();
    for (const [id, t] of project.templates) {
      if (!Object.hasOwn(b.design.pieces, id)) continue;
      for (const n of walkNodes(t.nodes)) if (n.kind === 'text') for (const m of n.text.matchAll(/[\w-]+/g)) byWord.set(m[0], (byWord.get(m[0]) ?? new Set()).add(id));
    }
    return byWord;
  });
  return (rule) => {
    const selector = rule.slice(rule.lastIndexOf(WHERE) + 1);
    const named = /\[data-piece=["']?([\w-]+)/.exec(selector)?.[1];
    if (named && Object.hasOwn(b.design.pieces, named)) return named;
    for (const c of [...selector.matchAll(/\.((?:[\w-]|\\.)+)/g)].map((m) => m[1] ?? '').reverse()) {
      for (const byWord of writers) {
        const ids = [...(byWord.get(c) ?? [])];
        const owner = ids.find((id) => b.design.pieces[id]?.part) ?? ids[0];
        // A class several designs write is no design's own.
        if (owner) return b.design.pieces[owner]?.part || ids.length === 1 ? owner : '';
      }
    }
    return '';
  };
}

/** Files that differ and are no part of any design: notes, scripts, what is kept in archive/. */
function otherFiles(before: Side, after: Side): string[] {
  return [...new Set([...before.files, ...after.files])]
    .filter((f) => !(f === 'design.json' || f.startsWith('pieces/') || isProjectFile(f) || /^content(\..+)?\.json$/.test(f)))
    .filter((f) => !sameBytes(join(before.root, f), join(after.root, f)))
    .sort(compare);
}

