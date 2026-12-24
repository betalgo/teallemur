// Writes a repo written as pieces into its product folder: every page it
// expands to as a plain HTML file, the files those pages load, and the viewer
// with what it needs to know about the project. A preview also gets the
// project as it was, under _base/, and what the update changes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FILES_DIR, filesPage } from '../build/files-page.ts';
import { BASE_DIR, writeOverview } from '../build/index.ts';
import { changeName } from '../build/preview.ts';
import { viewerPage } from '../build/shell.ts';
import type { CheckResult } from '../check/index.ts';
import { compare, copyFile, isRepoFile, readText } from '../files.ts';
import { assetFiles } from '../images.ts';
import { TOKENS_CSS } from '../layout.ts';
import { GENERATOR } from '../manifest.ts';
import type { CommitInfo, Manifest, ProjectChange, ProjectData, ProjectUpdate, Review } from '../model.ts';
import { PRODUCT_NAME } from '../product.ts';
import { compareProjects } from './changes.ts';
import { asStep, isProjectFile, stateName, statesOf, type Project } from './project.ts';

export interface ProjectBuildOptions {
  framed: boolean;
  /** Open pull requests of any product; the project keeps its own. */
  reviews: Review[];
  /** For a preview: the project as it is without the update. */
  update?: { root: string; before: CheckResult; commit: CommitInfo | null; label: string | null };
}

/** How many of the project's image files its page shows on the Files door. */
const DOOR_PICTURES = 4;

export function writeProject(repo: string, dir: string, files: string[], project: Project, commit: CommitInfo | null, options: ProjectBuildOptions): Manifest {
  const { design, pages } = project;
  const { framed } = options;
  writePages(repo, dir, files, project);
  const product = { name: design.name, slug: design.slug };
  const tokens = isRepoFile(repo, TOKENS_CSS) ? readText(join(repo, TOKENS_CSS)) : null;
  const overview = writeOverview(dir, tokens, { product, brand: [], components: [], commit, boardHref: '../', framed, project: true });
  const images = assetFiles(repo, files);
  if (images.length > 0) {
    mkdirSync(join(dir, FILES_DIR), { recursive: true });
    writeFileSync(join(dir, FILES_DIR, 'index.html'), filesPage({ product, commit, files: images, boardHref: '../', framed, project: true }));
  }
  const reviews = options.reviews.filter((r) => r.product === design.slug);

  const update = options.update && describeUpdate(repo, dir, files, project, options.update);
  const data: ProjectData = {
    ...projectData(project, commit),
    ...(overview ? { overview } : {}),
    ...(images.length > 0 ? { files: { href: `${FILES_DIR}/`, count: images.length, pictures: images.slice(0, DOOR_PICTURES).map((f) => f.path) } } : {}),
    ...(reviews.length > 0 ? { reviews } : {}),
    ...(framed ? { framed: true as const } : {}),
    ...(update ? { update: { ...update, changes: placesOnce(update.changes) } } : {}),
  };
  const label = options.update?.label ?? null;
  writeFileSync(join(dir, 'index.html'), viewerPage(update ? `${label ?? design.name} · what changes` : design.name, data, ''));

  const designs = Object.values(design.pieces).filter((p) => !p.part);
  const first = pages.find((p) => !design.pieces[p.piece]?.part) ?? pages[0];
  const places = update?.changes.flatMap((c) => (c.was === undefined ? c.places : [])) ?? [];
  const paths = (list: (string | null)[]): string[] => [...new Set(list.filter((p) => p !== null))].sort(compare);
  return {
    generator: GENERATOR,
    tool: PRODUCT_NAME,
    formatVersion: 1,
    kind: update ? 'preview' : 'board',
    product,
    commit,
    screens: designs.reduce((n, p) => n + statesOf(p).length, 0),
    frames: pages.length,
    cover: first ? { path: first.path, viewport: { id: Object.values(first.versions)[0] ?? 'page', width: first.width, height: first.height } } : null,
    ...(update
      ? {
          base: update.base,
          label,
          classification: {
            changed: paths(places.map((p) => (p.before ? p.after : null))),
            added: paths(places.map((p) => (p.before ? null : p.after))),
            removed: paths(places.map((p) => (p.after ? null : p.before))),
            archived: [],
            explorations: [],
            shared: [],
            tokens: [],
          },
        }
      : {}),
  };
}

/** Many changes show on the same pages, often on all of them; the viewer gets each list once. */
function placesOnce(changes: ProjectChange[]): ProjectChange[] {
  const first = new Map<string, number>();
  return changes.map((c, i) => {
    const key = JSON.stringify(c.places);
    const at = first.get(key);
    if (at === undefined || c.places.length < 2) {
      first.set(key, at ?? i);
      return c;
    }
    return { ...c, places: [], placesOf: at };
  });
}

/** The project's pages and the files they load, under `dir`. */
export function writePages(repo: string, dir: string, files: string[], project: Project): void {
  for (const p of files.filter(isProjectFile)) copyFile(join(repo, p), join(dir, p));
  for (const page of project.pages) {
    const to = join(dir, page.path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, page.html);
  }
}

/** What the viewer needs to know about a project, its pages found under `folder`. */
function projectData({ design, pages, madeFrom }: Project, commit: CommitInfo | null, folder = ''): ProjectData {
  return {
    kind: 'project',
    product: { name: design.name, slug: design.slug },
    commit,
    word: design.word ?? ['design', 'designs'],
    versions: Object.entries(design.versions ?? {}).map(([id, v]) => ({ id, label: v.label, options: Object.entries(v.options).map(([o, name]) => ({ id: o, name })) })),
    groups: Object.entries(design.groups).map(([id, title]) => ({ id, title, ...(design.designSystem?.includes(id) || Object.values(design.pieces).every((p) => p.group !== id || p.part) ? { system: true as const } : {}) })),
    pieces: Object.entries(design.pieces).map(([id, p]) => ({
      id,
      name: p.name,
      group: p.group,
      part: p.part === true,
      states: statesOf(p).map((s) => ({ id: s, name: stateName(p, s) })),
      madeFrom: madeFrom[id] ?? [],
    })),
    pages: pages.map(({ html: _, body: __, reads: ___, uses: ____, ...page }) => ({ ...page, path: `${folder}${page.path}` })),
    connections: (design.connections ?? []).map((c) => ({ ...c, from: asStep(c.from), to: asStep(c.to) })),
    stories: design.stories ?? 'Stories',
    maps: Object.entries(design.maps ?? {}).map(([id, m]) => ({
      id,
      name: m.name,
      at: Object.entries(m.at).map(([step, [column, row]]) => ({ step: asStep(step), column, row })),
      plays: (m.plays ?? []).map((p) => ({ name: p.name, steps: p.steps.map(asStep) })),
    })),
  };
}

/** Writes the project as it was next to the new one and says what is different. */
function describeUpdate(repo: string, dir: string, files: string[], project: Project, { root, before, commit, label }: NonNullable<ProjectBuildOptions['update']>): ProjectUpdate {
  const name = label === null ? null : changeName(label);
  const title = label?.includes(':') ? label.slice(label.indexOf(':') + 1).trim() : null;
  const about = { name, title: title || null, base: commit };
  if (!before.project) {
    // Its design.json may be too broken to say how the project is written; the new one is written as pieces.
    const note = before.loaded.pieces || !before.loaded.design
      ? 'The project before this update has mistakes in it, so there is nothing to compare with. Look through the project to see it with the update.'
      : 'This update writes the project as pieces. It wasn’t written that way before, so there are no changes to list. Look through the project to see it as it is now.';
    return { ...about, changes: [], unseen: [], note, before: null };
  }
  const folder = `${BASE_DIR}/`;
  writePages(root, join(dir, BASE_DIR), before.files, before.project);
  const { changes, unseen } = compareProjects({ root, files: before.files, project: before.project }, { root: repo, files, project });
  const inBase = changes.map((c) => ({ ...c, places: c.places.map((p) => ({ ...p, before: p.before && `${folder}${p.before}` })) }));
  return { ...about, changes: inBase, unseen, before: projectData(before.project, commit, folder) };
}
