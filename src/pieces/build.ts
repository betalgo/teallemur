// Writes a repo written as pieces into its product folder: every page it
// expands to as a plain HTML file, the files those pages load, and the page
// that lists them.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { STATIC_CSP, head, topBarStart } from '../build/shell.ts';
import { escapeHtml } from '../check/text.ts';
import { copyFile } from '../files.ts';
import { GENERATOR } from '../manifest.ts';
import type { CommitInfo, Manifest } from '../model.ts';
import { PRODUCT_NAME } from '../product.ts';
import { isProjectFile, stateName, statesOf, type Page, type Project } from './project.ts';

export function writeProject(repo: string, dir: string, files: string[], project: Project, commit: CommitInfo | null): Manifest {
  const { design, pages } = project;
  for (const p of files.filter(isProjectFile)) copyFile(join(repo, p), join(dir, p));
  for (const page of pages) {
    const to = join(dir, page.path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, page.html);
  }
  writeFileSync(join(dir, 'index.html'), projectPage(project));

  const designs = Object.values(design.pieces).filter((p) => !p.part);
  const first = pages.find((p) => !design.pieces[p.piece]?.part) ?? pages[0];
  return {
    generator: GENERATOR,
    tool: PRODUCT_NAME,
    formatVersion: 1,
    kind: 'board',
    product: { name: design.name, slug: design.slug },
    commit,
    screens: designs.reduce((n, p) => n + statesOf(p).length, 0),
    frames: pages.length,
    cover: first ? { path: first.path, viewport: { id: Object.values(first.versions)[0] ?? 'page', width: first.width, height: first.height } } : null,
  };
}

/** A plain list of the project's pages, group by group. */
function projectPage({ design, pages }: Project): string {
  const name = (p: Page): string => {
    const piece = design.pieces[p.piece];
    const versions = Object.entries(p.versions).map(([v, o]) => design.versions?.[v]?.options[o] ?? o);
    return [piece?.name ?? p.piece, ...(piece && statesOf(piece).length > 1 ? [stateName(piece, p.state)] : []), ...versions].join(' · ');
  };
  const groups = Object.entries(design.groups).map(([id, title]) => {
    const own = pages.filter((p) => design.pieces[p.piece]?.group === id);
    return own.length === 0 ? '' : `<h2>${escapeHtml(title)}</h2>\n<ul>\n${own.map((p) => `<li><a href="${escapeHtml(p.path)}">${escapeHtml(name(p))}</a></li>`).join('\n')}\n</ul>\n`;
  });
  return `${head(design.name, STATIC_CSP, '_viewer/')}
<body class="dv-body">
${topBarStart(design.name, 'Project', '_viewer/', false)}
</header>
<main class="container">
${design.about ? `<p>${escapeHtml(design.about)}</p>\n` : ''}${groups.join('')}</main>
</body>
</html>
`;
}
