// Writes a repo written as pieces into its product folder: every page it
// expands to as a plain HTML file, the files those pages load, and the viewer
// with what it needs to know about the project.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FILES_DIR, filesPage } from '../build/files-page.ts';
import { writeOverview } from '../build/index.ts';
import { viewerPage } from '../build/shell.ts';
import { copyFile, isFile, readText } from '../files.ts';
import { assetFiles } from '../images.ts';
import { TOKENS_CSS } from '../layout.ts';
import { GENERATOR } from '../manifest.ts';
import type { CommitInfo, Manifest, ProjectData, Review } from '../model.ts';
import { PRODUCT_NAME } from '../product.ts';
import { asStep, isProjectFile, stateName, statesOf, type Project } from './project.ts';

export interface ProjectBuildOptions {
  framed: boolean;
  /** Open pull requests of any product; the project keeps its own. */
  reviews: Review[];
}

/** How many of the project's image files its page shows on the Files door. */
const DOOR_PICTURES = 4;

export function writeProject(repo: string, dir: string, files: string[], project: Project, commit: CommitInfo | null, options: ProjectBuildOptions): Manifest {
  const { design, pages, madeFrom } = project;
  const { framed } = options;
  for (const p of files.filter(isProjectFile)) copyFile(join(repo, p), join(dir, p));
  for (const page of pages) {
    const to = join(dir, page.path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, page.html);
  }

  const product = { name: design.name, slug: design.slug };
  const tokens = isFile(join(repo, TOKENS_CSS)) ? readText(join(repo, TOKENS_CSS)) : null;
  const overview = writeOverview(dir, tokens, { product, brand: [], components: [], commit, boardHref: '../', framed });
  const images = assetFiles(repo, files);
  if (images.length > 0) {
    mkdirSync(join(dir, FILES_DIR), { recursive: true });
    writeFileSync(join(dir, FILES_DIR, 'index.html'), filesPage({ product, commit, files: images, boardHref: '../', framed }));
  }
  const reviews = options.reviews.filter((r) => r.product === design.slug);

  const data: ProjectData = {
    kind: 'project',
    product,
    commit,
    word: design.word ?? ['design', 'designs'],
    versions: Object.entries(design.versions ?? {}).map(([id, v]) => ({ id, label: v.label, options: Object.entries(v.options).map(([o, name]) => ({ id: o, name })) })),
    groups: Object.entries(design.groups).map(([id, title]) => ({ id, title })),
    pieces: Object.entries(design.pieces).map(([id, p]) => ({
      id,
      name: p.name,
      group: p.group,
      part: p.part === true,
      states: statesOf(p).map((s) => ({ id: s, name: stateName(p, s) })),
      madeFrom: madeFrom[id] ?? [],
    })),
    pages: pages.map(({ html: _, ...page }) => page),
    connections: (design.connections ?? []).map((c) => ({ ...c, from: asStep(c.from), to: asStep(c.to) })),
    stories: design.stories ?? 'Stories',
    maps: Object.entries(design.maps ?? {}).map(([id, m]) => ({
      id,
      name: m.name,
      at: Object.entries(m.at).map(([step, [column, row]]) => ({ step: asStep(step), column, row })),
      plays: (m.plays ?? []).map((p) => ({ name: p.name, steps: p.steps.map(asStep) })),
    })),
    ...(overview ? { overview } : {}),
    ...(images.length > 0 ? { files: { href: `${FILES_DIR}/`, count: images.length, pictures: images.slice(0, DOOR_PICTURES).map((f) => f.path) } } : {}),
    ...(reviews.length > 0 ? { reviews } : {}),
    ...(framed ? { framed: true as const } : {}),
  };
  writeFileSync(join(dir, 'index.html'), viewerPage(design.name, data, ''));

  const designs = Object.values(design.pieces).filter((p) => !p.part);
  const first = pages.find((p) => !design.pieces[p.piece]?.part) ?? pages[0];
  return {
    generator: GENERATOR,
    tool: PRODUCT_NAME,
    formatVersion: 1,
    kind: 'board',
    product,
    commit,
    screens: designs.reduce((n, p) => n + statesOf(p).length, 0),
    frames: pages.length,
    cover: first ? { path: first.path, viewport: { id: Object.values(first.versions)[0] ?? 'page', width: first.width, height: first.height } } : null,
  };
}
