// The rules for one file: outside addresses, colours, fonts, and what a board
// page's head must say.

import { ASSET_PATH, COMPONENTS_CSS, TOKENS_CSS, isHtml, pageKind } from '../layout.ts';
import { TEMPLATES, mediaTemplate } from '../media/templates.ts';
import type { DesignJson } from '../model.ts';
import { cssUrls, scanCss } from './css.ts';
import { attrValue, metaContent, parseHtml, titleText } from './html.ts';
import { COLOUR_ATTRIBUTES, attributeColourLiteral, colourLiterals, fontFamilyLiterals, isExternalUrl } from './literals.ts';
import type { RuleId } from './rules.ts';
import { decodeEntities, lineIndex } from './text.ts';

/** `found` is the text at fault as the file has it, where the message quotes one. */
export type Report = (path: string, line: number, rule: RuleId, message: string, found?: string) => void;

/** Lints an HTML page or SVG file: URLs everywhere; colours, fonts and page rules for HTML. */
export function lintMarkup(path: string, text: string, design: DesignJson | null, files: Set<string>, report: Report): void {
  const html = parseHtml(text);
  const lineAt = lineIndex(text);
  const tokenRules = isHtml(path);

  for (const tag of html.tags) {
    for (const a of tag.attrs) {
      if (a.value === null) continue;
      const value = decodeEntities(a.value);
      const line = lineAt(a.offset);
      if (a.name === 'src' || a.name === 'href' || a.name === 'xlink:href' || a.name === 'poster') {
        if (!isExternalUrl(value)) continue;
        if (tag.name === 'script' && a.name === 'src') {
          report(path, line, 'urls/external-script', `external script "${value.trim()}"`, value.trim());
        } else {
          report(path, line, 'urls/external-url', `external URL "${value.trim()}" in ${a.name}`, value.trim());
        }
      } else if (a.name === 'srcset' || a.name === 'imagesrcset') {
        for (const candidate of value.split(',')) {
          const url = candidate.trim().split(/\s+/)[0] ?? '';
          if (isExternalUrl(url)) report(path, line, 'urls/external-url', `external URL "${url}" in ${a.name}`, url);
        }
      } else if (a.name === 'style') {
        lintCss(path, a.value, lineAt, a.offset, true, tokenRules, report);
      } else if (tokenRules && COLOUR_ATTRIBUTES.has(a.name)) {
        const hit = attributeColourLiteral(value);
        if (hit) report(path, line, 'tokens/colour-literal', colourMessage(hit.text), hit.text);
      } else if (tokenRules && a.name === 'font-family') {
        for (const hit of fontFamilyLiterals('font-family', value)) {
          report(path, line, 'tokens/font-family-literal', fontMessage(hit.text), hit.text);
        }
      }
    }
  }

  for (const raw of html.raws) {
    if (raw.tag === 'style') lintCss(path, raw.text, lineAt, raw.offset, false, tokenRules, report);
  }

  const kind = pageKind(path);
  if (!kind) return;

  if (!titleText(html)) report(path, 1, 'html/missing-title', 'page has no <title>');

  const linked = new Set<string>();
  for (const tag of html.tags) {
    if (tag.name !== 'link') continue;
    const rel = (attrValue(tag, 'rel') ?? '').toLowerCase().split(/\s+/);
    const href = attrValue(tag, 'href');
    if (!rel.includes('stylesheet') || href === null) continue;
    const target = resolveRelative(path, href);
    if (target) linked.add(target);
  }
  if (!linked.has(TOKENS_CSS)) {
    report(path, 1, 'html/missing-tokens-link', `page does not link ${TOKENS_CSS} with a relative <link rel="stylesheet">`);
  }
  if (!linked.has(COMPONENTS_CSS)) {
    report(path, 1, 'html/missing-components-link', `page does not link ${COMPONENTS_CSS} with a relative <link rel="stylesheet">`);
  }

  const meta = metaContent(html, 'design:viewports');
  if (meta && design) {
    const known = new Set(design.viewports.map((v) => v.id));
    for (const id of meta.value.split(',').map((s) => s.trim())) {
      if (id && !known.has(id)) {
        report(path, lineAt(meta.offset), 'viewports/unknown', `design:viewports names unknown viewport "${id}"`);
      }
    }
  }

  const frame = metaContent(html, 'design:frame');
  const template = frame ? mediaTemplate(frame.value.trim()) : null;
  if (frame && !template) {
    const known = TEMPLATES.map((t) => t.id).join(', ');
    report(path, lineAt(frame.offset), 'frames/unknown', `design:frame names unknown template "${frame.value.trim()}"; known: ${known}`);
  }
  // A template measured for one upload size outlines a page only at that size:
  // every size the page is shown at must be it.
  const upload = template?.upload;
  if (frame && template && upload && design) {
    const wanted = meta ? new Set(meta.value.split(',').map((s) => s.trim())) : null;
    const offered = design.viewports.filter((v) => wanted?.has(v.id));
    const sizes = offered.length > 0 ? offered : design.viewports;
    const other = sizes.filter((v) => v.width !== upload.width || v.height !== upload.height);
    if (other.length > 0) {
      const list = other.map((v) => `${v.id} (${v.width} × ${v.height})`).join(', ');
      report(path, lineAt(frame.offset), 'frames/size', `${template.id} is for ${upload.width} × ${upload.height} uploads, but the page is shown at ${list}; set design:viewports to a viewport of that size`);
    }
  }

  // The ready file the page offers for download: a file in the repo, under
  // design-system/assets/, so the board serves it exactly as committed.
  const download = metaContent(html, 'design:download');
  const wanted = download?.value.trim() ?? '';
  if (download && wanted) {
    const target = downloadTarget(path, wanted);
    if (target === null) {
      report(path, lineAt(download.offset), 'downloads/outside-assets', `design:download "${wanted}" is not a relative path to a file under design-system/assets/`);
    } else if (!files.has(target)) {
      const folder = [...files].some((f) => f.startsWith(`${target}/`));
      if (folder) report(path, lineAt(download.offset), 'downloads/outside-assets', `design:download names the folder ${target}; name one file in it`);
      else report(path, lineAt(download.offset), 'downloads/missing', `design:download names ${target}, which is not in the repo`);
    }
  }
}

/**
 * The repo path a page's design:download names, resolved against the page
 * like a src (percent escapes decoded); null when it is not a relative path
 * to a file under design-system/assets/.
 */
export function downloadTarget(pagePath: string, value: string): string | null {
  const v = value.trim();
  if (/[?#\\]/.test(v) || v.endsWith('/')) return null;
  const target = resolveRelative(pagePath, v);
  if (target === null) return null;
  let parts: string[];
  try {
    parts = target.split('/').map(decodeURIComponent);
  } catch {
    return null;
  }
  // An escaped slash, backslash or dot segment would name another path than the one checked.
  if (parts.some((s) => s === '' || s === '.' || s === '..' || /[/\\]/.test(s))) return null;
  const decoded = parts.join('/');
  return ASSET_PATH.test(decoded) ? decoded : null;
}

export function lintCss(
  path: string,
  css: string,
  lineAt: (offset: number) => number,
  base: number,
  inline: boolean,
  tokenRules: boolean,
  report: Report,
): void {
  const scanned = scanCss(css, inline);
  for (const d of scanned.declarations) {
    for (const u of cssUrls(d.value)) {
      if (isExternalUrl(u.url)) {
        report(path, lineAt(base + d.offset + u.offset), 'urls/external-url', `external URL "${u.url.trim()}" in url()`, u.url.trim());
      }
    }
    if (!tokenRules) continue;
    for (const hit of colourLiterals(d.prop, d.value)) {
      report(path, lineAt(base + d.offset + hit.offset), 'tokens/colour-literal', colourMessage(hit.text), hit.text);
    }
    for (const hit of fontFamilyLiterals(d.prop, d.value)) {
      report(path, lineAt(base + d.offset + hit.offset), 'tokens/font-family-literal', fontMessage(hit.text), hit.text);
    }
  }
  for (const s of scanned.atStatements) {
    if (!/^@import\b/i.test(s.text)) continue;
    const m = /^@import\s+(?:url\(\s*)?["']?([^"')\s]+)/i.exec(s.text);
    if (m?.[1] && isExternalUrl(m[1])) {
      report(path, lineAt(base + s.offset), 'urls/external-url', `external URL "${m[1]}" in @import`, m[1]);
    }
  }
}

function colourMessage(text: string): string {
  return `colour literal "${text}" outside ${TOKENS_CSS}; use a var(--...) token`;
}

function fontMessage(text: string): string {
  return `font family ${text.startsWith('"') || text.startsWith("'") ? text : `"${text}"`} outside ${TOKENS_CSS}; use a var(--...) token`;
}

/** Resolves a relative href against a repo path; null for absolute or external URLs. */
export function resolveRelative(fromPath: string, href: string): string | null {
  const clean = href.trim().replace(/[?#].*$/, '');
  if (!clean || clean.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  const parts = fromPath.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}
