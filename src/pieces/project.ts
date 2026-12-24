// A design repo written as pieces (design.json with schemaVersion 2): loads
// it, expands its pieces into static pages and says what is wrong with it.

import { join } from 'node:path';
import schema from '../../schema/design-2.schema.json' with { type: 'json' };
import { attrValue, parseHtml, type Tag } from '../check/html.ts';
import { JsonSyntaxError, escapePointer, lineForPointer, parseJson, type ParsedJson } from '../check/json.ts';
import type { RuleId } from '../check/rules.ts';
import { validate } from '../check/schema.ts';
import { KEBAB, decodeEntities, escapeHtml, lineIndex } from '../check/text.ts';
import { isRepoDir, isRepoFile, listDir, readText } from '../files.ts';
import { ASSET_PATH, COMPONENTS_CSS, TOKENS_CSS } from '../layout.ts';
import { assetFile } from '../images.ts';
import { TEMPLATES, mediaTemplate } from '../media/templates.ts';
import type { AssetFile, Finding, Lead } from '../model.ts';
import { elementEnds, withoutDrawings, withoutTags } from './markup.ts';
import { PAGE_BUDGET, expandPiece, fillText, parseTemplate, walkNodes, type Expansion, type Scope, type Template, type Value } from './template.ts';

export const PIECES_DIR = 'pieces';
export const PAGES_DIR = 'pages';
export const CONTENT_JSON = 'content.json';
export const STYLE_CSS = 'style.css';
/** content.<option>.json: only what differs for that version option. */
export const OPTION_CONTENT = /^content\.(.+)\.json$/;

/** The state every piece has; a step without a state means this one. */
export const NORMAL = 'normal';

/** The most pages a project may expand to: well under the hosted build's limit on output files. */
export const MAX_PAGES = 2000;

/** What all pages may cost together, mostly their text: they are held in memory at once. */
export const PROJECT_BUDGET = 150_000_000;
/** What one name read and one button that leads somewhere take in memory, in characters. */
const NAME_COST = 40;
const LEAD_COST = 200;
const LABEL_LENGTH = 200;

type Size = [number, number];
type Sizes = Size | Record<string, Size>;
type Details = Record<string, string | number>;
type Files = string | string[];
/** A value for every option, or one per option of a version. */
type PerOption<T> = T | Record<string, T>;

export interface PieceJson {
  name: string;
  group: string;
  part?: boolean;
  size?: Sizes;
  states?: Record<string, string | { name: string; details?: Details; download?: PerOption<Files> }>;
  only?: Record<string, string[]>;
  details?: Details;
  download?: PerOption<Files>;
  frame?: PerOption<string>;
  sample?: Scope;
  class?: string;
}

export interface PiecesJson {
  schemaVersion: 2;
  name: string;
  slug: string;
  about?: string;
  lang?: string;
  word?: [string, string];
  styles?: string[];
  versions?: Record<string, { label: string; options: Record<string, string>; groups?: string[] }>;
  size?: Sizes;
  groups: Record<string, string>;
  designSystem?: string[];
  pieces: Record<string, PieceJson>;
  connections?: { from: string; to: string; note?: string }[];
  stories?: string;
  maps?: Record<string, { name: string; at: Record<string, [number, number]>; plays?: { name: string; steps: string[] }[] }>;
}

/** One expanded page: a piece in one state and one option of every version. */
export interface Page {
  /** Path in the built project, for example "pages/sign-in--wrong--phone.html". */
  path: string;
  piece: string;
  state: string;
  versions: Record<string, string>;
  width: number;
  height: number;
  html: string;
  /** What stands in its <body>. */
  body: string;
  /** The content it shows, as {{names}}, and the pieces it is made from: what a change can reach it through. */
  reads: Set<string>;
  uses: Set<string>;
  details: Record<string, string>;
  /** Each button that leads somewhere, in page order. */
  leads: Lead[];
  downloads?: AssetFile[];
  frame?: string;
}

export interface Project {
  design: PiecesJson;
  pages: Page[];
  /** Piece id to the parts it is made from, in order of first use. */
  madeFrom: Record<string, string[]>;
  templates: Map<string, Template>;
  content: Scope;
  /** The content by version option; '' is content.json. */
  contents: Map<string, Scope>;
}

export interface LoadedProject {
  /** Null when there is too much wrong to expand it. */
  project: Project | null;
  findings: Finding[];
}

/** Files a project's pages load: copied into the built site and checked as they are. */
export function isProjectFile(path: string): boolean {
  return /^(design-system|assets)\//.test(path) || /^[^/]+\.css$/.test(path);
}

export const pieceFile = (piece: string): string => `${PIECES_DIR}/${piece}.html`;

/** A piece in a state, as maps, connections and data-goes name it: "home", "home:empty". */
export const stepName = (piece: string, state: string): string => (state === NORMAL ? piece : `${piece}:${state}`);
export const asStep = (written: string): string => (written.endsWith(`:${NORMAL}`) ? written.slice(0, -NORMAL.length - 1) : written);

export function statesOf(p: PieceJson): string[] {
  const own = Object.keys(p.states ?? {});
  return own.includes(NORMAL) ? own : [NORMAL, ...own];
}

export function stateName(p: PieceJson, state: string): string {
  const s = p.states?.[state];
  return (typeof s === 'object' ? s.name : s) ?? 'Normal';
}

/** The CSS files every page links, in order. */
export function stylesOf(root: string, design: PiecesJson): string[] {
  return design.styles ?? [TOKENS_CSS, COMPONENTS_CSS, STYLE_CSS].filter((f) => isRepoFile(root, f));
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** b over a, group by group; a list replaces a list. */
function merge(a: Value, b: Value): Value {
  if (!isRecord(a) || !isRecord(b)) return b;
  const out: Record<string, Value> = { ...(a as Record<string, Value>) };
  for (const [k, v] of Object.entries(b as Record<string, Value>)) out[k] = Object.hasOwn(out, k) ? merge(out[k] as Value, v) : v;
  return out;
}

/** Every text in a JSON value, with its pointer. */
function* texts(value: Value, pointer = ''): Generator<[pointer: string, text: string]> {
  if (typeof value === 'string') yield [pointer, value];
  else if (typeof value === 'object' && value !== null) for (const [k, v] of Object.entries(value)) yield* texts(v, `${pointer}/${escapePointer(k)}`);
}

export function loadProject(root: string, parsed: ParsedJson): LoadedProject {
  const findings: Finding[] = [];
  const said = new Set<string>();
  // The same problem shows on every page a piece expands to; it is one finding.
  const report = (path: string, line: number, rule: RuleId, message: string): void => {
    const key = `${path}\0${line}\0${message}`;
    if (!said.has(key)) findings.push({ path, line, rule, message });
    said.add(key);
  };
  const inDesign = (pointer: string, rule: RuleId, message: string): void => report('design.json', lineForPointer(parsed.lines, pointer), rule, message);

  for (const e of validate(schema, parsed.value)) inDesign(e.pointer, 'design-json/invalid', `${e.pointer || '(root)'} ${e.message}`);
  if (findings.length > 0) return { project: null, findings };
  const design = parsed.value as PiecesJson;
  checkNames(design, inDesign);
  if (findings.length > 0) return { project: null, findings };

  const versions = Object.entries(design.versions ?? {});
  const pieces = Object.entries(design.pieces);

  const contents = readContents(root, new Set(versions.flatMap(([, v]) => Object.keys(v.options))), report);
  const content = contents.get('') ?? {};
  for (const [id, p] of pieces) {
    for (const [pointer, text] of texts(p.sample ?? {})) fillText(text, content, (m) => inDesign(`/pieces/${id}/sample${pointer}`, 'pieces/missing-word', m));
  }

  const templates = new Map<string, Template>();
  const lines = new Map<string, (offset: number) => number>();
  const states = new Set(pieces.flatMap(([, p]) => statesOf(p)));
  for (const [id] of pieces) {
    const path = pieceFile(id);
    if (!isRepoFile(root, path)) {
      inDesign(`/pieces/${id}`, 'pieces/missing-file', `"${id}" has no file; write ${path}`);
      templates.set(id, { nodes: [], errors: [] });
      continue;
    }
    const src = readText(join(root, path));
    const lineAt = lineIndex(src);
    const t = parseTemplate(src);
    templates.set(id, t);
    lines.set(id, lineAt);
    for (const e of t.errors) report(path, lineAt(e.offset), 'pieces/bad-template', e.message);
    for (const n of walkNodes(t.nodes)) {
      for (const r of n.kind === 'only' ? n.rules : []) {
        if (r.name === 'has') continue;
        const line = lineAt(r.offset);
        const options = design.versions?.[r.name]?.options;
        if (r.name !== 'state' && !options) report(path, line, 'pieces/unknown-version', `<only ${r.name}="…">: "${r.name}" isn't a version of this project`);
        else for (const o of r.allowed) {
          if (options ? !Object.hasOwn(options, o) : !states.has(o)) report(path, line, 'pieces/unknown-version', options ? `${r.name} has no option called "${o}"` : `no piece has a state called "${o}"`);
        }
      }
    }
  }
  for (const e of isRepoDir(root, PIECES_DIR) ? listDir(join(root, PIECES_DIR)) : []) {
    const id = /^(.+)\.html$/.exec(e.name)?.[1];
    if (e.dir || id === undefined || !Object.hasOwn(design.pieces, id)) {
      report(`${PIECES_DIR}/${e.name}`, 1, 'pieces/unlisted-file', e.dir || id === undefined ? 'pieces/ holds only <piece>.html files' : `"${id}" is not in design.json's pieces, so nobody will see it`);
    }
  }
  design.styles?.forEach((s, i) => {
    if (!isProjectFile(s) || !isRepoFile(root, s)) inDesign(`/styles/${i}`, 'pieces/missing-file', `${s} is not a CSS file at the top of the repo or in design-system/`);
  });

  const count = pageCount(design);
  if (count > MAX_PAGES) {
    const by = versions.map(([, v]) => `${v.label} (${Object.keys(v.options).length})`).join(' and ');
    inDesign('/versions', 'pieces/too-many', `the project would have ${count} pages; the most is ${MAX_PAGES}. Every design and state is multiplied by ${by || 'its states'}; use "only" for designs that don't need them all`);
    return { project: null, findings };
  }

  const steps = new Set(pieces.filter(([, p]) => !p.part).flatMap(([id, p]) => statesOf(p).map((s) => stepName(id, s))));
  const styles = stylesOf(root, design);
  const madeFrom: Record<string, string[]> = {};
  const pages: Page[] = [];
  let left = PROJECT_BUDGET;
  const tooMuch = (): LoadedProject => {
    inDesign('/pieces', 'pieces/too-many', `all pages together have more than ${PROJECT_BUDGET} characters`);
    return { project: null, findings };
  };
  for (const [id, p] of pieces) {
    const own: string[] = (madeFrom[id] = []);
    for (const picked of picksFor(design, p)) {
      const options = Object.values(picked);
      const words = wordsFor({ content, contents }, options);
      const size = sizeOf(design, p, options);
      if (!size) inDesign(`/pieces/${id}`, 'pieces/missing-size', `"${id}" has no size${options.length > 0 ? ` for ${options.join(', ')}` : ''}; add "size" to it or to the project`);
      for (const state of statesOf(p)) {
        const reads = new Set<string>();
        const uses = new Set<string>([id]);
        const given = Math.min(PAGE_BUDGET, left);
        const expansion: Expansion = {
          versions: picked,
          state,
          content: words,
          template: (name) => templates.get(name) ?? null,
          used: (name) => {
            uses.add(name);
            if (!own.includes(name)) own.push(name);
          },
          read: (path) => {
            expansion.budget -= reads.has(path) ? 1 : NAME_COST;
            reads.add(path);
          },
          problem: (piece, offset, rule, message) => {
            // With less left than one page may cost, it is all pages together that are too much.
            if (rule !== 'pieces/too-many' || given === PAGE_BUDGET) report(pieceFile(piece), lines.get(piece)?.(offset) ?? 1, rule, message);
          },
          budget: given,
        };
        const expanded = expandPiece(id, p.sample ?? {}, expansion);
        const page = pageHtml(p, id, state, picked, styles, expanded, fillText(design.lang ?? 'en', words, (m) => inDesign('/lang', 'pieces/missing-word', m), (path) => void reads.add(path)));
        left -= Math.max(given - expansion.budget, page.html.length);
        if (expansion.over && given === PAGE_BUDGET) return { project: null, findings };
        if (left < 0) return tooMuch();
        const { html, body } = page;
        const leads = leadsIn(body);
        left -= leads.length * LEAD_COST;
        for (const target of leads.flatMap((l) => l.to)) {
          if (steps.has(target)) continue;
          const at = findIn(root, [id, ...own].map(pieceFile), target);
          report(at.path, at.line, 'connections/unknown-step', `a button leads to "${target}", which isn't a design or a state of one`);
        }
        const facts = (pointer: string, details: Details | undefined): [string, string][] =>
          Object.entries(details ?? {}).map(([k, v]) => [k, plainText(fillText(String(v), words, (m) => inDesign(`${pointer}/details/${escapePointer(k)}`, 'pieces/missing-word', m)))]);
        const ofState = p.states?.[state];
        const ownFiles = typeof ofState === 'object' && ofState.download !== undefined;
        const downloads = [forOptions(ownFiles ? ofState.download : p.download, options) ?? []].flat();
        const pointer = `/pieces/${id}${ownFiles ? `/states/${state}` : ''}/download`;
        for (const f of downloads) {
          if (!ASSET_PATH.test(f) || f.split('/').includes('..')) inDesign(pointer, 'downloads/outside-assets', `"${f}" is not a path to a file under design-system/assets/`);
          else if (!isRepoFile(root, f)) inDesign(pointer, 'downloads/missing', `"download" names ${f}, which is not in the repo`);
        }
        const frame = forOptions(p.frame, options);
        if (frame !== undefined) checkFrame(frame, size, (rule, message) => inDesign(`/pieces/${id}/frame`, rule, message));
        const details = Object.fromEntries([...facts(`/pieces/${id}`, p.details), ...facts(`/pieces/${id}/states/${state}`, typeof ofState === 'object' ? ofState.details : undefined)]);
        left -= Object.values(details).reduce((sum, d) => sum + d.length, 0);
        if (left < 0) return tooMuch();
        pages.push({
          path: `${PAGES_DIR}/${[id, state, ...options].join('--')}.html`,
          piece: id,
          state,
          versions: picked,
          width: size?.[0] ?? 1,
          height: size?.[1] ?? 1,
          html,
          body,
          reads,
          uses,
          details,
          leads,
          ...(downloads.length > 0 ? { downloads: downloads.filter((f) => ASSET_PATH.test(f) && isRepoFile(root, f)).map((f) => assetFile(root, f)) } : {}),
          ...(frame !== undefined ? { frame } : {}),
        });
      }
    }
  }

  // While a piece can't be expanded, its buttons can't be known, so what leads where isn't judged.
  if (findings.length === 0) checkSteps(design, pages, steps, inDesign);
  return { project: { design, pages, madeFrom, templates, content, contents }, findings };
}

/** A page's body again, with some pieces written another way. */
export function bodyWith(project: Project, page: Page, template: (piece: string) => Template | null, sample: Scope, content: Scope = wordsFor(project, Object.values(page.versions))): string {
  return expandPiece(page.piece, sample, {
    versions: page.versions,
    state: page.state,
    content,
    template,
    used: () => undefined,
    problem: () => undefined,
    budget: PAGE_BUDGET,
  });
}

const merged = new WeakMap<Map<string, Scope>, Map<string, Scope>>();

/** The content with what differs for these options in place: one object per set of options, so what is worked out from it is kept. */
export function wordsFor({ content, contents }: Pick<Project, 'content' | 'contents'>, options: string[]): Scope {
  const own = options.filter((o) => contents.has(o));
  const known = merged.get(contents) ?? new Map<string, Scope>();
  merged.set(contents, known);
  const words = known.get(own.join(' ')) ?? own.reduce<Scope>((c, o) => merge(c, contents.get(o) ?? {}) as Scope, content);
  known.set(own.join(' '), words);
  return words;
}

/** content.json under '', and each content.<option>.json under its option. */
function readContents(root: string, options: Set<string>, report: (path: string, line: number, rule: RuleId, message: string) => void): Map<string, Scope> {
  const out = new Map<string, Scope>();
  const read: { file: string; option: string; value: Scope; lines: Map<string, number> }[] = [];
  for (const e of listDir(root)) {
    const option = e.name === CONTENT_JSON ? '' : OPTION_CONTENT.exec(e.name)?.[1];
    if (e.dir || option === undefined) continue;
    if (option !== '' && !options.has(option)) report(e.name, 1, 'content/invalid', `no version has an option called "${option}"`);
    try {
      const { value, lines } = parseJson(readText(join(root, e.name)));
      if (isRecord(value)) {
        out.set(option, value as Scope);
        read.push({ file: e.name, option, value: value as Scope, lines });
      } else report(e.name, 1, 'content/invalid', 'must be an object of names and values');
    } catch (err) {
      if (!(err instanceof JsonSyntaxError)) throw err;
      report(e.name, err.line, 'content/invalid', `not valid JSON: ${err.message}`);
    }
  }
  for (const { file, option, value, lines } of read) {
    const words = option === '' ? value : (merge(out.get('') ?? {}, value) as Scope);
    for (const [pointer, text] of texts(value)) fillText(text, words, (m) => report(file, lineForPointer(lines, pointer), 'pieces/missing-word', m));
  }
  return out;
}

/** The versions a piece comes in, with its options of each. */
function versionsFor(design: PiecesJson, p: PieceJson): [version: string, options: string[]][] {
  return Object.entries(design.versions ?? {})
    .filter(([, v]) => v.groups === undefined || v.groups.includes(p.group))
    .map(([id, v]) => [id, Object.keys(v.options).filter((o) => p.only?.[id]?.includes(o) ?? true)]);
}

/** The versions a piece is shown in, an option of each. A part is judged in the designs it is in, so on its own it is shown in one only. */
function picksFor(design: PiecesJson, p: PieceJson): Record<string, string>[] {
  const versions = versionsFor(design, p);
  if (versions.some(([, options]) => options.length === 0)) return [];
  return versions.reduce<Record<string, string>[]>((l, [v, options]) => l.flatMap((c) => (p.part ? options.slice(0, 1) : options).map((o) => ({ ...c, [v]: o }))), [{}]);
}

function pageCount(design: PiecesJson): number {
  return Object.values(design.pieces).reduce((sum, p) => {
    return sum + statesOf(p).length * (p.part ? 1 : versionsFor(design, p).reduce((n, [, options]) => n * options.length, 1));
  }, 0);
}

/** The value for these options: the one for one of them, or the one that is for all. */
function forOptions<T extends string | string[]>(value: PerOption<T> | undefined, options: string[]): T | undefined {
  if (typeof value !== 'object' || Array.isArray(value)) return value as T | undefined;
  const option = options.find((o) => Object.hasOwn(value, o));
  return option === undefined ? undefined : (value as Record<string, T>)[option];
}

function checkFrame(frame: string, size: Size | null, report: (rule: RuleId, message: string) => void): void {
  const template = mediaTemplate(frame);
  if (!template) report('frames/unknown', `"frame" names unknown template "${frame}"; known: ${TEMPLATES.map((t) => t.id).join(', ')}`);
  else if (template.upload && size && (size[0] !== template.upload.width || size[1] !== template.upload.height)) {
    report('frames/size', `${frame} is for ${template.upload.width} × ${template.upload.height} uploads, but the design is ${size[0]} × ${size[1]}`);
  }
}

function sizeOf(design: PiecesJson, p: PieceJson, options: string[]): Size | null {
  const size = p.size ?? design.size;
  if (Array.isArray(size)) return size;
  const option = options.find((o) => size && Object.hasOwn(size, o));
  return (option !== undefined && size?.[option]) || null;
}

/** Content's text without its simple markup, for places that show text only. */
export function plainText(html: string): string {
  return decodeEntities(withoutTags(html, '', true));
}

/** How much of a page is read for its buttons' words; past it each button gets only its first few. */
const READ_FOR_LABELS = 2_000_000;

/** The elements with data-goes, with the words someone reads on them. */
function leadsIn(html: string): Lead[] {
  if (!html.includes('data-goes')) return [];
  const { tags } = parseHtml(html);
  const ends = elementEnds(html);
  let left = READ_FOR_LABELS;
  return tags.flatMap((tag, i) => {
    const to = decodeEntities(attrValue(tag, 'data-goes') ?? '').split(/\s+/).filter(Boolean).map(asStep);
    if (to.length === 0) return [];
    const spoken = attrValue(tag, 'aria-label');
    if (spoken) return [{ label: clipLabel(decodeEntities(spoken)), to }];
    // From the end of the tag to the one that closes it.
    const start = html.indexOf('>', tag.attrs.reduce((at, a) => Math.max(at, a.offset + (a.value?.length ?? 0)), tag.offset)) + 1;
    const end = Math.min(ends.get(tag.offset) ?? html.length, start + Math.max(LABEL_LENGTH, left));
    left -= end - start;
    const words = plainText(withoutTags(withoutDrawings(html.slice(start, end)), ' ')).trim();
    if (words) return [{ label: clipLabel(words), to }];
    const pictures: string[] = [];
    for (let j = i + 1; j < tags.length && (tags[j]?.offset ?? end) < end && pictures.length < 10 && left > -READ_FOR_LABELS; j++, left--) {
      const alt = attrValue(tags[j] as Tag, 'alt');
      if (alt) pictures.push(alt);
    }
    return [{ label: clipLabel(decodeEntities(pictures.join(' '))), to }];
  });
}

function clipLabel(words: string): string {
  const label = words.replace(/\s+/g, ' ').trim();
  return label.length > LABEL_LENGTH ? `${label.slice(0, LABEL_LENGTH).trimEnd()}…` : label;
}

/** Where a text stands in the first of these files that has it, as a word of its own. */
export function findIn(root: string, paths: string[], text: string): { path: string; line: number } {
  const word = new RegExp(`(?<![\\w-])${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  for (const path of paths) {
    const src = isRepoFile(root, path) ? readText(join(root, path)) : '';
    const m = word.exec(src);
    if (m) return { path, line: lineIndex(src)(m.index) };
  }
  return { path: paths[0] ?? 'design.json', line: 1 };
}

/** What the schema can't say: ids, options and sizes that have to agree with each other. */
function checkNames(design: PiecesJson, inDesign: (pointer: string, rule: RuleId, message: string) => void): void {
  const id = (pointer: string, name: string, what: string): void => {
    if (!KEBAB.test(name)) inDesign(pointer, 'design-json/invalid', `${what} "${name}" must be lowercase kebab-case`);
    // Every object in JavaScript has a "constructor", also one that names none.
    else if (name === 'constructor') inDesign(pointer, 'design-json/invalid', `a ${what} can't be called "${name}"`);
  };
  const versionOf = new Map<string, string>();
  for (const [v, { options, groups }] of Object.entries(design.versions ?? {})) {
    id(`/versions/${v}`, v, 'version');
    groups?.forEach((g, i) => {
      if (!Object.hasOwn(design.groups, g)) inDesign(`/versions/${v}/groups/${i}`, 'design-json/invalid', `group "${g}" is not in groups`);
    });
    if (['state', 'has', 'piece', 'play', 'now', 'on'].includes(v)) inDesign(`/versions/${v}`, 'design-json/invalid', `a version can't be called "${v}"`);
    if (Object.keys(options).length === 0) inDesign(`/versions/${v}/options`, 'design-json/invalid', `version "${v}" has no options`);
    for (const o of Object.keys(options)) {
      id(`/versions/${v}/options/${o}`, o, 'option');
      const other = versionOf.get(o);
      if (other !== undefined) inDesign(`/versions/${v}/options/${o}`, 'design-json/invalid', `option "${o}" is already used by version "${other}"`);
      versionOf.set(o, v);
    }
  }
  const size = (pointer: string, value: Sizes | undefined): void => {
    for (const [o, s] of Array.isArray(value) ? [['', value] as const] : Object.entries(value ?? {})) {
      const at = o ? `${pointer}/${o}` : pointer;
      if (o && !versionOf.has(o)) inDesign(at, 'pieces/unknown-version', `"size" names "${o}", which isn't an option of a version`);
      if (!Array.isArray(s) || s.length !== 2 || !s.every((n) => Number.isInteger(n) && n > 0)) inDesign(at, 'design-json/invalid', 'a size is [width, height] in whole pixels');
    }
  };
  /** A value that may be one per option: the options exist, and each value is one of the kind asked for. */
  const perOption = (pointer: string, value: unknown, fits: (v: unknown) => boolean, kind: string): void => {
    if (value === undefined || fits(value)) return;
    for (const [o, v] of isRecord(value) ? Object.entries(value) : [['', value] as const]) {
      if (o && !versionOf.has(o)) inDesign(`${pointer}/${o}`, 'pieces/unknown-version', `names "${o}", which isn't an option of a version`);
      if (!fits(v)) inDesign(o ? `${pointer}/${o}` : pointer, 'design-json/invalid', `must be ${kind}, or one per version option`);
    }
  };
  const text = (v: unknown): boolean => typeof v === 'string' && v !== '';
  const files = (v: unknown): boolean => text(v) || (Array.isArray(v) && v.length > 0 && v.every(text));
  for (const g of Object.keys(design.groups)) id(`/groups/${g}`, g, 'group');
  design.designSystem?.forEach((g, i) => {
    if (!Object.hasOwn(design.groups, g)) inDesign(`/designSystem/${i}`, 'design-json/invalid', `group "${g}" is not in groups`);
  });
  for (const m of Object.keys(design.maps ?? {})) id(`/maps/${escapePointer(m)}`, m, 'map');
  size('/size', design.size);
  for (const [p, piece] of Object.entries(design.pieces)) {
    id(`/pieces/${p}`, p, 'piece');
    size(`/pieces/${p}/size`, piece.size);
    if (!Object.hasOwn(design.groups, piece.group)) inDesign(`/pieces/${p}/group`, 'design-json/invalid', `group "${piece.group}" is not in groups`);
    perOption(`/pieces/${p}/download`, piece.download, files, 'a path or a list of paths');
    perOption(`/pieces/${p}/frame`, piece.frame, text, 'the name of a template');
    for (const [s, state] of Object.entries(piece.states ?? {})) {
      id(`/pieces/${p}/states/${s}`, s, 'state');
      if (typeof state === 'object') perOption(`/pieces/${p}/states/${s}/download`, state.download, files, 'a path or a list of paths');
    }
    for (const [v, l] of Object.entries(piece.only ?? {})) {
      const options = design.versions && Object.hasOwn(design.versions, v) ? design.versions[v]?.options : undefined;
      if (!options) inDesign(`/pieces/${p}/only/${v}`, 'pieces/unknown-version', `"only" names "${v}", which isn't a version of this project`);
      else if (design.versions?.[v]?.groups?.includes(piece.group) === false) inDesign(`/pieces/${p}/only/${v}`, 'pieces/unknown-version', `"only" names "${v}", which isn't a version of the group "${piece.group}"`);
      else for (const o of l) if (!Object.hasOwn(options, o)) inDesign(`/pieces/${p}/only/${v}`, 'pieces/unknown-version', `${v} has no option called "${o}"`);
    }
  }
}

/** Connections, maps and walks: every step exists, and every walk follows something that leads there. */
function checkSteps(design: PiecesJson, pages: Page[], steps: Set<string>, inDesign: (pointer: string, rule: RuleId, message: string) => void): void {
  const known = (pointer: string, written: string, what: string): boolean => {
    if (steps.has(asStep(written))) return true;
    inDesign(pointer, 'connections/unknown-step', `${what} names "${written}", which isn't a design or a state of one`);
    return false;
  };
  const leads = new Set(pages.flatMap((p) => p.leads.flatMap((l) => l.to).map((to) => `${stepName(p.piece, p.state)} ${to}`)));
  (design.connections ?? []).forEach((c, i) => {
    known(`/connections/${i}/from`, c.from, 'a connection');
    known(`/connections/${i}/to`, c.to, 'a connection');
    leads.add(`${asStep(c.from)} ${asStep(c.to)}`);
  });
  for (const [id, m] of Object.entries(design.maps ?? {})) {
    const at = new Set(Object.keys(m.at).map(asStep));
    const places: [string, [number, number]][] = [];
    for (const [step, place] of Object.entries(m.at)) {
      const pointer = `/maps/${id}/at/${escapePointer(step)}`;
      known(pointer, step, `the map "${m.name}"`);
      const near = places.find(([, [c, r]]) => Math.abs(c - place[0]) < 1 && Math.abs(r - place[1]) < 1);
      if (near) inDesign(pointer, 'connections/same-place', `"${step}" stands on top of "${near[0]}"; put them at least one column or one row apart`);
      places.push([step, place]);
    }
    (m.plays ?? []).forEach((play, i) =>
      play.steps.forEach((step, j) => {
        const pointer = `/maps/${id}/plays/${i}/steps/${j}`;
        if (!known(pointer, step, `"${play.name}"`)) return;
        if (!at.has(asStep(step))) inDesign(pointer, 'connections/unknown-step', `"${play.name}" goes through "${step}", which has no place in the map's "at"`);
        const from = play.steps[j - 1];
        if (from !== undefined && steps.has(asStep(from)) && !leads.has(`${asStep(from)} ${asStep(step)}`)) {
          inDesign(pointer, 'connections/nothing-leads', `"${play.name}" goes from "${from}" to "${step}", but no button or connection leads there; add data-goes="${step}" to the button that does`);
        }
      }),
    );
  }
}

/** A page and the part of it that is its body, which shares its memory. */
function pageHtml(p: PieceJson, id: string, state: string, picked: Record<string, string>, styles: string[], body: string, lang: string): { html: string; body: string } {
  const data = [['piece', id], ['state', state], ...Object.entries(picked)].map(([k, v]) => ` data-${k}="${v}"`).join('');
  // Pages stand one folder down, as the pieces do, so a piece's own relative addresses keep working.
  const links = styles.map((s) => `<link rel="stylesheet" href="../${escapeHtml(s)}">\n`).join('');
  const head = `<!doctype html>
<html lang="${escapeHtml(lang)}"${data}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(state === NORMAL ? p.name : `${p.name} · ${stateName(p, state)}`)}</title>
${links}</head>
<body${p.class ? ` class="${escapeHtml(p.class)}"` : ''}>
`;
  const html = `${head}${body}
</body>
</html>
`;
  return { html, body: html.slice(head.length, head.length + body.length) };
}
