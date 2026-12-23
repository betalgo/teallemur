// `build`: writes one product's board, or a preview when a base
// is given, under <out>/<slug>/.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { checkRepo } from '../check/index.ts';
import { KEBAB } from '../check/text.ts';
import { copyFile, isRepoFile, readText, walk } from '../files.ts';
import { assetFiles } from '../images.ts';
import { COPIED_DIRS, SCREEN_PATH, TOKENS_CSS, isHtml } from '../layout.ts';
import { GENERATOR, MANIFEST_FILE } from '../manifest.ts';
import type { DesignJson, Finding, Manifest, OverviewCard, Review, ViewerData } from '../model.ts';
import { OVERVIEW_DIR, appliedStack, fontAliases, fontFacesCss, overviewPage, type OverviewInput, type OverviewPage } from '../overview/page.ts';
import { buildOverview } from '../overview/tokens.ts';
import { writeProject } from '../pieces/build.ts';
import { PRODUCT_NAME } from '../product.ts';
import { coverFrame, ownSizes } from '../sizes.ts';
import { FILES_DIR, filesPage } from './files-page.ts';
import { commitOf } from './git.ts';
import { byOrder, readPage, readPages, type PageInfo } from './pages.ts';
import { changeName, classify, previewSections } from './preview.ts';
import { boardSections } from './sections.ts';
import { errorPage, viewerPage } from './shell.ts';

export interface BuildOptions {
  repo: string;
  out: string;
  base?: string;
  /** Full SHA of the commit repo holds. Default: the one git reports. */
  commit?: string;
  /** The same for base. */
  baseCommit?: string;
  label?: string;
  /** Directory holding the bundled viewer: viewer.js, viewer.css and assets/. */
  viewerAssets: string;
  /**
   * Open pull requests from a reviews file (any product; this build keeps its
   * own). A board shows them as a strip at the top. Ignored for previews.
   */
  reviews?: Review[] | null;
  /**
   * For a board shown inside a page that already shows the tool's name:
   * every page's top bar leaves out the mark and name and is slimmer.
   */
  framed?: boolean;
}

export interface BuildResult {
  findings: Finding[];
  /** The product folder written, or null when nothing was written. */
  productDir: string | null;
  manifest: Manifest | null;
}

export const VIEWER_DIR = '_viewer';
export const BASE_DIR = '_base';
export const BOARD_DIR = 'board';

export class UsageError extends Error {}

export function buildProduct(options: BuildOptions): BuildResult {
  const framed = options.framed === true;
  const repo = resolve(options.repo);
  const base = options.base === undefined ? undefined : resolve(options.base);
  const check = checkRepo(repo, base === undefined ? {} : { base });
  const files = check.files;
  const commit = commitOf(repo, options.commit);
  const screens = files.filter((p) => SCREEN_PATH.test(p)).length;

  if (check.findings.length > 0) {
    const slug = check.loaded.slug;
    if (!slug) return { findings: check.findings, productDir: null, manifest: null };
    const dir = productDir(options.out, slug, [repo, base]);
    const name = check.loaded.name;
    const manifest: Manifest = {
      generator: GENERATOR,
      tool: PRODUCT_NAME,
      formatVersion: 1,
      kind: 'error',
      product: { name, slug },
      commit,
      screens,
      frames: 0,
      findings: check.findings,
    };
    copyViewer(options.viewerAssets, join(dir, VIEWER_DIR));
    writeFileSync(join(dir, 'index.html'), errorPage(name ?? slug, slug, check.findings, commit, framed));
    writeJson(join(dir, MANIFEST_FILE), manifest);
    return { findings: check.findings, productDir: dir, manifest };
  }

  if (check.project) {
    const dir = productDir(options.out, check.project.design.slug, [repo, base]);
    const manifest = writeProject(repo, dir, files, check.project, commit, {
      framed,
      reviews: options.reviews ?? [],
      ...(base === undefined ? {} : { update: { root: base, before: checkRepo(base), commit: commitOf(base, options.baseCommit), label: options.label ?? null } }),
    });
    copyViewer(options.viewerAssets, join(dir, VIEWER_DIR));
    writeJson(join(dir, MANIFEST_FILE), manifest);
    return { findings: [], productDir: dir, manifest };
  }

  const design = check.loaded.design as DesignJson;
  const dir = productDir(options.out, design.slug, [repo, base]);

  for (const p of files) {
    if (COPIED_DIRS.some((d) => p.startsWith(`${d}/`))) copyFile(join(repo, p), join(dir, p));
  }
  copyViewer(options.viewerAssets, join(dir, VIEWER_DIR));

  const { pages, archive } = readPages(repo, files, design);
  const archiveFiles = files.filter((p) => p.startsWith('archive/') && !isHtml(p));
  const read = (p: string): string | null => (isRepoFile(repo, p) ? readText(join(repo, p)) : null);
  const product = { name: design.name, slug: design.slug };
  // Pages written next to the board link back to it: in a preview, the full board under board/.
  const boardHref = base === undefined ? '../' : `../${BOARD_DIR}/`;
  const label = options.label ?? null;
  const change = base === undefined ? undefined : changeName(label);
  const size = (p: PageInfo): OverviewPage => {
    const vp = design.viewports.find((v) => v.id === p.viewports[0]) ?? (design.viewports[0] as DesignJson['viewports'][number]);
    return { path: p.path, title: p.title, viewport: vp };
  };
  const ofKind = (kind: PageInfo['kind']): OverviewPage[] => pages.filter((p) => p.kind === kind).sort(byOrder).map(size);
  const overview = writeOverview(dir, read(TOKENS_CSS), { product, brand: ofKind('brand'), components: ofKind('component'), commit, boardHref, framed });
  const assets = assetFiles(repo, files);
  if (assets.length > 0) {
    mkdirSync(join(dir, FILES_DIR), { recursive: true });
    writeFileSync(join(dir, FILES_DIR, 'index.html'), filesPage({ product, commit, files: assets, boardHref, change, framed }));
  }
  const board = boardSections(design, pages, archive, archiveFiles, read, overview ?? undefined, assets, `${FILES_DIR}/`);
  const frames = board.reduce((n, s) => n + s.lines.reduce((m, l) => m + l.cells.length, 0), 0);
  const boardFields = { product, commit, viewports: design.viewports, flows: design.flows, board };
  // Every screen at a size of its own: the board, and a preview, show every page at once.
  const own = ownSizes(pages) ? { ownSizes: true } : {};
  // Written only when asked for, so other builds' viewer data stays as it was.
  const frame = framed ? { framed: true as const } : {};

  const manifest: Manifest = {
    generator: GENERATOR,
    tool: PRODUCT_NAME,
    formatVersion: 1,
    kind: base === undefined ? 'board' : 'preview',
    product,
    commit,
    screens,
    frames,
    cover: coverFrame(board, design.viewports),
  };

  if (base === undefined) {
    const data: ViewerData = { kind: 'board', ...boardFields, ...own, ...frame, roots: { head: '', base: `${BASE_DIR}/` } };
    const reviews = (options.reviews ?? []).filter((r) => r.product === design.slug);
    if (reviews.length > 0) data.reviews = reviews;
    writeFileSync(join(dir, 'index.html'), viewerPage(`${design.name} · design board`, data, ''));
  } else {
    const baseFiles = walk(base);
    for (const p of baseFiles) {
      if (p.startsWith('design-system/') || p.startsWith('screens/')) copyFile(join(base, p), join(dir, BASE_DIR, p));
    }
    const classification = classify(repo, base, files, baseFiles);
    const basePages = new Map<string, PageInfo>();
    for (const p of classification.changed) basePages.set(p, readPage(base, p, design));
    const sections = previewSections(design, classification, pages, basePages, board, archive);
    const baseCommit = commitOf(base, options.baseCommit);

    const data: ViewerData = {
      kind: 'preview',
      ...boardFields,
      ...own,
      ...frame,
      change,
      roots: { head: '', base: `${BASE_DIR}/` },
      preview: {
        label,
        base: baseCommit,
        boardHref: `${BOARD_DIR}/`,
        shared:
          classification.shared.length > 0 ? { files: classification.shared, tokens: classification.tokens } : null,
        sections,
      },
    };
    writeFileSync(join(dir, 'index.html'), viewerPage(`${label ?? design.name} · design preview`, data, ''));

    const boardData: ViewerData = { kind: 'board', ...boardFields, ...own, ...frame, change, roots: { head: '../', base: `../${BASE_DIR}/` } };
    mkdirSync(join(dir, BOARD_DIR), { recursive: true });
    writeFileSync(join(dir, BOARD_DIR, 'index.html'), viewerPage(`${design.name} · design board`, boardData, '../'));

    manifest.base = baseCommit;
    manifest.label = label;
    manifest.classification = classification;
  }

  writeJson(join(dir, MANIFEST_FILE), manifest);
  return { findings: [], productDir: dir, manifest };
}

/** Empties and returns <out>/<slug>, refusing to touch the repos being read. */
function productDir(out: string, slug: string, protect: (string | undefined)[]): string {
  const dir = resolve(out, slug);
  // The folder is emptied below, so it has to be one that is named after the product and in <out>.
  if (!KEBAB.test(slug) || dirname(dir) !== resolve(out)) throw new UsageError(`refusing to write "${slug}": it is not a folder name`);
  for (const p of protect) {
    if (p === undefined) continue;
    const r = resolve(p);
    if (r === dir || r.startsWith(dir + sep)) {
      throw new UsageError(`refusing to write ${dir}: it would overwrite the repo at ${r}`);
    }
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Writes the design system overview page under <dir>/_overview/ from the
 * product's tokens.css, and returns the board's overview card; null when the
 * product has no tokens.
 */
export function writeOverview(dir: string, tokensCss: string | null, page: Omit<OverviewInput, 'overview' | 'aliases'>): OverviewCard | null {
  if (tokensCss === null) return null;
  const overview = buildOverview(tokensCss);
  if (overview.total === 0) return null;
  const aliases = fontAliases(overview.fontFaces);
  mkdirSync(join(dir, OVERVIEW_DIR), { recursive: true });
  writeFileSync(join(dir, OVERVIEW_DIR, 'fonts.css'), fontFacesCss(overview.fontFaces, aliases));
  writeFileSync(join(dir, OVERVIEW_DIR, 'index.html'), overviewPage({ ...page, overview, aliases }));
  return {
    href: `${OVERVIEW_DIR}/`,
    fonts: `${OVERVIEW_DIR}/fonts.css`,
    tokens: overview.total,
    colours: overview.colourCount,
    palette: overview.palette,
    fontStacks: overview.fonts.slice(0, 3).map((f) => appliedStack(f.css, aliases)),
  };
}

/** Copies the bundled viewer (scripts, styles, fonts and marks) into a site folder. */
export function copyViewer(from: string, to: string): void {
  for (const p of walk(from)) copyFile(join(from, p), join(to, p));
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
