// Reads what a page says without building a tree. Pages come from repos
// anyone can write, so everything here takes time in step with the length of
// the text, whatever the text is; a regular expression that looks for the end
// of every "<" doesn't.

/**
 * A text without its tags, with `instead` where each one stood. `named` leaves
 * a "<" that starts no element, such as "a < b", as it is.
 */
export function withoutTags(html: string, instead = '', named = false): string {
  let out = '';
  let from = 0;
  for (let at = html.indexOf('<'); at >= 0; ) {
    const first = html[at + 1] === '/' ? html[at + 2] : html[at + 1];
    if (named && !/[a-zA-Z]/.test(first ?? '')) {
      at = html.indexOf('<', at + 1);
      continue;
    }
    const end = html.indexOf('>', at);
    if (end < 0) break;
    out += html.slice(from, at) + instead;
    from = end + 1;
    at = html.indexOf('<', from);
  }
  return from === 0 ? html : out + html.slice(from);
}

/** A page without its drawings, styles and scripts: what is in them isn't read as words. */
export function withoutDrawings(html: string): string {
  const open = /<(svg|style|script)\b/gi;
  const unclosed = new Set<string>();
  let out = '';
  let from = 0;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const name = (m[1] ?? '').toLowerCase();
    if (unclosed.has(name)) continue;
    const close = new RegExp(`</${name}>`, 'gi');
    close.lastIndex = open.lastIndex;
    if (!close.exec(html)) {
      unclosed.add(name);
      continue;
    }
    out += `${html.slice(from, m.index)} `;
    from = close.lastIndex;
    open.lastIndex = from;
  }
  return from === 0 ? html : out + html.slice(from);
}

/** Where each element's content ends, by the offset of its start tag. An element that is never closed isn't in it. */
export function elementEnds(html: string): Map<number, number> {
  const ends = new Map<number, number>();
  const open = new Map<string, number[]>();
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][^\s/>]*)/g)) {
    const name = (m[2] ?? '').toLowerCase();
    const starts = open.get(name) ?? [];
    if (m[1]) {
      const start = starts.pop();
      if (start !== undefined) ends.set(start, m.index);
    } else {
      starts.push(m.index);
      open.set(name, starts);
    }
  }
  return ends;
}
