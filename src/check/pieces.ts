// `check` for a repo written as pieces: its layout, what loading it finds, and
// the rules on outside addresses, colours and fonts applied to every page it
// expands to, reported where the piece says it.

import { join } from 'node:path';
import { listDir, readText } from '../files.ts';
import { TOKENS_CSS, TOP_LEVEL_FILES } from '../layout.ts';
import type { Finding } from '../model.ts';
import { CONTENT_JSON, OPTION_CONTENT, findIn, isProjectFile, loadProject, pieceFile, type Project } from '../pieces/project.ts';
import { lookup, type Node } from '../pieces/template.ts';
import { attrValue, parseHtml } from './html.ts';
import type { ParsedJson } from './json.ts';
import { lintCss, lintMarkup, resolveRelative, type Report } from './lint.ts';
import { isExternalUrl } from './literals.ts';
import { decodeEntities, lineIndex } from './text.ts';

/** `archive` keeps what a repo held before it was written as pieces; it is not checked or built. */
const PIECES_DIRS = new Set(['design-system', 'pieces', 'assets', 'archive', 'docs', 'scripts', '.github']);

export function checkPieces(root: string, parsed: ParsedJson, files: string[]): { findings: Finding[]; warnings: Finding[]; project: Project | null } {
  const { project, findings } = loadProject(root, parsed);
  const report: Report = (path, line, rule, message) => void findings.push({ path, line, rule, message });

  for (const e of listDir(root)) {
    const allowed = e.dir ? PIECES_DIRS.has(e.name) : TOP_LEVEL_FILES.has(e.name) || e.name === CONTENT_JSON || OPTION_CONTENT.test(e.name) || e.name.endsWith('.css');
    if (!allowed) report(e.name, 1, 'layout/unknown-top-level', `${e.dir ? 'directory' : 'file'} "${e.name}" is not part of a repo written as pieces`);
  }

  const present = new Set(files);
  for (const path of files.filter(isProjectFile)) {
    if (path.endsWith('.css')) {
      const text = readText(join(root, path));
      lintCss(path, text, lineIndex(text), 0, false, path !== TOKENS_CSS, report);
    } else if (path.endsWith('.svg')) lintMarkup(path, readText(join(root, path)), null, present, report);
  }
  if (!project) return { findings, warnings: [], project };

  const contentFiles = files.filter((f) => f === CONTENT_JSON || OPTION_CONTENT.test(f));
  const seen = new Set<string>();
  for (const page of project.pages) {
    const sources = [page.piece, ...(project.madeFrom[page.piece] ?? [])].map(pieceFile);
    const inPiece: Report = (_, __, rule, message, found) => {
      const key = `${page.piece} ${rule} ${message}`;
      if (seen.has(key)) return;
      seen.add(key);
      const at = found ? findIn(root, [...sources, ...contentFiles, 'design.json'], found) : { path: '', line: 1 };
      report(at.path || pieceFile(page.piece), at.line, rule, message);
    };
    lintMarkup(page.path, page.html, null, present, inPiece);
    for (const address of loaded(page.html)) {
      const target = resolveRelative(page.path, address);
      const path = target === null ? '' : unescape(target);
      if (!present.has(path) || !isProjectFile(path)) inPiece('', 1, 'pieces/missing-file', `"${address}" is not a file in assets/ or design-system/; write it as ../assets/<file>`, address);
    }
  }
  return { findings, warnings: findings.length === 0 ? splitSentences(root, project) : [], project };
}

/** The repo's own files a page loads: pictures and the like, not links to other pages. */
function loaded(html: string): string[] {
  const out: string[] = [];
  for (const tag of parseHtml(html).tags) {
    if (tag.name === 'a') continue;
    for (const name of ['src', 'href', 'xlink:href', 'poster']) {
      const value = decodeEntities(attrValue(tag, name) ?? '').trim();
      if (value !== '' && !value.startsWith('#') && !/^(data|blob|about|javascript):/i.test(value) && !isExternalUrl(value)) out.push(value);
    }
  }
  return out;
}

function unescape(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

const INLINE_TAGS = /<\/?(?:b|i|em|strong|span|a|code|small|mark|u)\b[^>]*>/g;

/**
 * Sentences put together from several content values. They can't be
 * translated, and a change to one sentence reads as several. Advice only: it
 * is told from how the words look.
 */
function splitSentences(root: string, project: Project): Finding[] {
  const out: Finding[] = [];
  const text = (n: Node | undefined): string | null => {
    const v = n?.kind === 'value' && !n.inTag ? lookup(n.path, [project.content]) : undefined;
    return typeof v === 'string' ? v : null;
  };
  const read = (nodes: Node[], piece: string, lineAt: (offset: number) => number): void => {
    nodes.forEach((n, i) => {
      const gap = nodes[i - 1];
      const before = nodes[i - 2];
      if (n.kind !== 'value' || before?.kind !== 'value' || gap?.kind !== 'text' || !/^\s+$/.test(gap.text.replace(INLINE_TAGS, ''))) return;
      const words = text(n);
      // It goes on in small letters for three words or more: the rest of a sentence, not a label.
      if (words === null || !/^\p{Ll}/u.test(words) || words.split(/\s+/).length < 3) return;
      out.push({
        path: pieceFile(piece),
        line: lineAt(n.offset),
        rule: 'content/split-sentence',
        message: `{{${n.path}}} goes on with a sentence that {{${before.path}}} starts; write the sentence as one content value, with {{${before.path}}} inside it`,
      });
    });
    for (const n of nodes) if (n.kind !== 'text' && n.kind !== 'value') read(n.body, piece, lineAt);
  };
  for (const [piece, t] of project.templates) read(t.nodes, piece, lineIndex(readText(join(root, pieceFile(piece)))));
  return out;
}
