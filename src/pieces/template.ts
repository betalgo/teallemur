// The pieces' template language, parsed once and expanded for every page.
//
//   {{path}}  {{path?}}  {{.}}             a value; with ? it may be missing
//   <each in="list">…</each>               its content, once per item
//   <only state="a b" has="path">…</only>  its content, in those states or versions
//   <piece name="id" key="value">…</piece> another piece; {{inside}} is the content
//
// The language is closed on purpose: it never evaluates an expression and
// never runs code, so a repo can't do anything while it is being built.

import { decodeEntities, escapeHtml } from '../check/text.ts';

export type Value = string | number | boolean | null | Value[] | { [key: string]: Value };
export type Scope = { [key: string]: Value };

export interface Rule {
  /** "state", "has" or a version's id. */
  name: string;
  allowed: string[];
  offset: number;
}

export type Node =
  | { kind: 'text'; text: string }
  | { kind: 'value'; path: string; optional: boolean; inTag: boolean; offset: number }
  | { kind: 'each'; list: string; body: Node[]; offset: number }
  | { kind: 'only'; rules: Rule[]; body: Node[]; offset: number }
  | { kind: 'piece'; name: string; passed: { name: string; value: Node[] }[]; body: Node[]; offset: number };

export interface Template {
  nodes: Node[];
  errors: { offset: number; message: string }[];
}

const VALUE = /\{\{\s*([^{}]*?)\s*\}\}/g;
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}|<\/?(each|only|piece)(?![\w-])/g;
const PATH = /^(?:\.|[A-Za-z_][\w-]*(?:\.[\w-]+)*)$/;

interface Attribute {
  name: string;
  value: string;
  offset: number;
}

/** Reads a tag's attributes from `at`; `end` is just after the ">". */
function readTag(src: string, at: number): { attrs: Attribute[]; selfClosing: boolean; end: number } | null {
  const attrs: Attribute[] = [];
  const attribute = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y;
  let i = at;
  for (;;) {
    while (/\s/.test(src[i] ?? '')) i++;
    if (src[i] === '>') return { attrs, selfClosing: false, end: i + 1 };
    if (src.startsWith('/>', i)) return { attrs, selfClosing: true, end: i + 2 };
    attribute.lastIndex = i;
    const m = attribute.exec(src);
    if (!m?.[1]) return null;
    attrs.push({ name: m[1], value: m[2] ?? m[3] ?? '', offset: i });
    i += m[0].length;
  }
}

/** Follows HTML text piece by piece and says whether it leaves off inside a tag. */
function tagTracker(): { read(text: string): void; inTag(): boolean } {
  let at: 'text' | 'tag' | 'comment' | '"' | "'" = 'text';
  return {
    inTag: () => at === 'tag' || at === '"' || at === "'",
    read(text) {
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (at === 'text') {
          if (text.startsWith('<!--', i)) at = 'comment';
          // A "<" at the very end is a tag whose name is a value: <{{tag}}>.
          else if (c === '<' && (i === text.length - 1 || /[a-zA-Z/!]/.test(text[i + 1] ?? ''))) at = 'tag';
        } else if (at === 'comment') {
          if (text.startsWith('-->', i)) at = 'text';
        } else if (at === 'tag') {
          if (c === '>') at = 'text';
          else if (c === '"' || c === "'") at = c;
        } else if (c === at) at = 'tag';
      }
    },
  };
}

export function parseTemplate(src: string): Template {
  const errors: Template['errors'] = [];
  const problem = (offset: number, message: string): void => void errors.push({ offset, message });
  const html = tagTracker();
  let at = 0;

  const valueNode = (written: string, offset: number, inTag: boolean): Node | null => {
    const optional = written.endsWith('?');
    const path = optional ? written.slice(0, -1).trim() : written;
    if (PATH.test(path)) return { kind: 'value', path, optional, inTag, offset };
    problem(offset, `"{{${written}}}" is not a name; write {{name}} or {{group.name}}`);
    return null;
  };

  /** An attribute's value on <piece>: text and {{values}}, no tags. */
  const passedValue = (a: Attribute): Node[] => {
    const out: Node[] = [];
    let from = 0;
    for (const m of a.value.matchAll(VALUE)) {
      if (m.index > from) out.push({ kind: 'text', text: a.value.slice(from, m.index) });
      const node = valueNode(m[1] ?? '', a.offset, false);
      if (node) out.push(node);
      from = m.index + m[0].length;
    }
    if (from < a.value.length) out.push({ kind: 'text', text: a.value.slice(from) });
    return out;
  };

  const parse = (closing: string | null, openedAt: number): Node[] => {
    const nodes: Node[] = [];
    const text = (to: number): void => {
      if (to <= at) return;
      const chunk = src.slice(at, to);
      nodes.push({ kind: 'text', text: chunk });
      html.read(chunk);
    };
    for (;;) {
      TOKEN.lastIndex = at;
      const m = TOKEN.exec(src);
      text(m ? m.index : src.length);
      if (!m) {
        at = src.length;
        if (closing) problem(openedAt, `<${closing}> is never closed`);
        return nodes;
      }
      const offset = m.index;
      const name = m[2];
      if (name === undefined) {
        at = offset + m[0].length;
        const node = valueNode(m[1] ?? '', offset, html.inTag());
        if (node) nodes.push(node);
        continue;
      }
      if (m[0].startsWith('</')) {
        const end = src.indexOf('>', offset);
        at = end < 0 ? src.length : end + 1;
        if (closing === name) return nodes;
        problem(offset, closing ? `</${name}> comes before <${closing}> is closed` : `</${name}> closes nothing`);
        continue;
      }
      const tag = readTag(src, offset + m[0].length);
      if (!tag) {
        problem(offset, `<${name}> is not a complete tag; put every value in quotes`);
        at = offset + m[0].length;
        continue;
      }
      at = tag.end;
      const body = tag.selfClosing ? [] : parse(name, offset);
      if (name === 'each') {
        const list = tag.attrs.find((a) => a.name === 'in')?.value.replace(/^\s*\{\{\s*|\s*\}\}\s*$/g, '') ?? '';
        if (PATH.test(list)) nodes.push({ kind: 'each', list, body, offset });
        else problem(offset, '<each> needs in="the name of a list"');
      } else if (name === 'only') {
        const rules = tag.attrs.map((a) => ({ name: a.name, allowed: a.value.split(/\s+/).filter(Boolean), offset: a.offset }));
        if (rules.length === 0 || rules.some((r) => r.allowed.length === 0)) problem(offset, '<only> needs a state, a version or has, for example <only state="empty">');
        nodes.push({ kind: 'only', rules, body, offset });
      } else {
        const id = tag.attrs.find((a) => a.name === 'name')?.value;
        const passed = tag.attrs.filter((a) => a.name !== 'name').map((a) => ({ name: a.name, value: passedValue(a) }));
        if (id) nodes.push({ kind: 'piece', name: id, passed, body, offset });
        else problem(offset, '<piece> needs name="the piece to put here"');
      }
    }
  };

  const nodes = parse(null, 0);
  return { nodes, errors };
}

/** Every node, with the ones inside it. */
export function* walkNodes(nodes: Node[]): Generator<Node> {
  for (const n of nodes) {
    yield n;
    if (n.kind === 'text' || n.kind === 'value') continue;
    yield* walkNodes(n.body);
    if (n.kind === 'piece') for (const p of n.passed) yield* walkNodes(p.value);
  }
}

const isRecord = (v: Value | undefined): v is { [key: string]: Value } => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The value a path names, from the nearest scope that has all of it. A part
 * given workspace="Harbor" can therefore still use {{workspace.title}} from
 * the content. `read` is told when the value is the content's, the last scope.
 */
export function lookup(path: string, scopes: Scope[], read?: (path: string) => void): Value | undefined {
  const steps = path === '.' ? ['.'] : path.split('.');
  for (const scope of scopes) {
    let v: Value | undefined = scope;
    for (const s of steps) v = isRecord(v) && Object.hasOwn(v, s) ? v[s] : undefined;
    if (v === undefined) continue;
    if (scope === scopes[scopes.length - 1]) read?.(path);
    return v;
  }
  return undefined;
}

/**
 * A text with the {{names}} in it filled in from the content, so a sentence
 * can stay whole in content.json. The names always mean the content's own.
 */
export function fillText(text: string, content: Scope, problem: (message: string) => void, read?: (path: string) => void, within: string[] = []): string {
  if (!text.includes('{{')) return text;
  return text.replace(VALUE, (_, written: string) => {
    const path = written.replace(/\s*\?$/, '');
    const v = lookup(path, [content], read);
    if (within.includes(path)) problem(`{{${path}}} is made from itself`);
    else if (v === undefined || v === null) {
      if (path === written) problem(`nothing in the content is called {{${path}}}`);
    } else if (typeof v === 'object') problem(`{{${path}}} is ${Array.isArray(v) ? 'a list' : 'a group'}, not a word or number`);
    else return fillText(String(v), content, problem, read, [...within, path]);
    return '';
  });
}

export interface Expansion {
  /** The options picked for the page: version id to option id. */
  versions: Record<string, string>;
  state: string;
  content: Scope;
  template(piece: string): Template | null;
  /** Called with the piece whose template is at fault. */
  problem(piece: string, offset: number, rule: 'pieces/missing-word' | 'pieces/unknown-piece' | 'pieces/bad-template' | 'pieces/too-many', message: string): void;
  /** Called for every piece put inside another. */
  used(piece: string): void;
  /** Called with every name whose value comes from the content. */
  read?(path: string): void;
  /** How much one page may still grow: one per node, plus its text. */
  budget: number;
}

/** What one page may cost, so content that repeats itself can't fill the disk. */
export const PAGE_BUDGET = 10_000_000;

export function expandPiece(piece: string, own: Scope, x: Expansion): string {
  const t = x.template(piece);
  // On its own a piece has nothing between its tags.
  return t ? expand(t.nodes, [{ inside: '', ...own }, x.content], [piece], x) : '';
}

/** `scopes` run from the nearest to the content; `stack` is the pieces being expanded, the current one last. */
function expand(nodes: Node[], scopes: Scope[], stack: string[], x: Expansion): string {
  const piece = stack[stack.length - 1] ?? '';
  let out = '';
  const add = (text: string): void => {
    x.budget -= text.length;
    out += text;
  };

  for (const n of nodes) {
    x.budget -= 1;
    if (x.budget < 0) {
      x.problem(piece, 0, 'pieces/too-many', `one page of it has more than ${PAGE_BUDGET} characters`);
      return out;
    }
    if (n.kind === 'text') add(n.text);
    else if (n.kind === 'value') {
      const v = lookup(n.path, scopes, x.read);
      if (v === undefined || v === null) {
        if (!n.optional) x.problem(piece, n.offset, 'pieces/missing-word', `nothing is called {{${n.path}}}; ${stack.length > 1 ? `a part sees only the content and what its <piece> tag gives it, so give it ${n.path}="…"` : 'add it to content.json'}, or write {{${n.path}?}} if it may be missing`);
      } else if (typeof v === 'object') {
        x.problem(piece, n.offset, 'pieces/missing-word', `{{${n.path}}} is ${Array.isArray(v) ? 'a list' : 'a group'}, not a word or number`);
      } else {
        // A name that is missing here is reported once, where the content is checked.
        const text = fillText(String(v), x.content, () => undefined, x.read);
        // Content may hold simple markup such as <b>; in an attribute only its text makes sense.
        add(n.inTag ? escapeHtml(decodeEntities(text.replace(/<[^>]*>/g, ''))) : text);
      }
    } else if (n.kind === 'each') {
      const list = lookup(n.list, scopes, x.read);
      if (Array.isArray(list)) {
        for (const item of list) out += expand(n.body, [isRecord(item) ? { ...item, '.': item } : { '.': item }, ...scopes], stack, x);
      } else x.problem(piece, n.offset, 'pieces/missing-word', list === undefined ? `nothing is called ${n.list}` : `${n.list} is not a list`);
    } else if (n.kind === 'only') {
      const shown = n.rules.every((r) => {
        if (r.name !== 'has') return r.allowed.includes((r.name === 'state' ? x.state : x.versions[r.name]) ?? '');
        const v = lookup(r.allowed.join(' '), scopes, x.read);
        return v !== undefined && v !== null && v !== '' && v !== false;
      });
      if (shown) out += expand(n.body, scopes, stack, x);
    } else if (stack.includes(n.name)) {
      x.problem(piece, n.offset, 'pieces/bad-template', `"${n.name}" is put inside itself`);
    } else {
      const t = x.template(n.name);
      if (!t) {
        x.problem(piece, n.offset, 'pieces/unknown-piece', `there is no piece called "${n.name}"`);
        continue;
      }
      x.used(n.name);
      const own: Scope = { inside: expand(n.body, scopes, stack, x) };
      for (const p of n.passed) {
        const only = p.value[0];
        // A name passed on its own keeps its kind, so a list can be passed as a list.
        const whole = p.value.length === 1 && only?.kind === 'value' ? lookup(only.path, scopes, x.read) : undefined;
        own[p.name] = typeof whole === 'object' && whole !== null ? whole : expand(p.value, scopes, stack, x);
      }
      // A part sees what it was given and the content, not the values around it.
      out += expand(t.nodes, [own, x.content], [...stack, n.name], x);
    }
  }
  return out;
}
