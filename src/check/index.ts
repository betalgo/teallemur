// `check`: validates a design repo against the design repo standard.

import { join } from 'node:path';
import { compare, isRepoFile, listDir, readText, walk } from '../files.ts';
import {
  ASSET_PATH,
  COMPONENT_PAGE_PATH,
  EXPLORATION_SCREEN_PATH,
  OPTIONS,
  SCREEN_PATH,
  SHARED_CSS_PATH,
  SHARED_DIR,
  TOKENS_CSS,
  TOP_LEVEL_DIRS,
  TOP_LEVEL_FILES,
  isLinted,
} from '../layout.ts';
import type { DesignJson, Finding } from '../model.ts';
import type { Project } from '../pieces/project.ts';
import { loadDesignJson, type LoadedDesign } from './design-json.ts';
import { lintCss, lintMarkup, type Report } from './lint.ts';
import { checkPieces } from './pieces.ts';
import { lineIndex } from './text.ts';

export { downloadTarget, resolveRelative } from './lint.ts';

export interface CheckOptions {
  /** Directory of the base checkout, for the archive rule. */
  base?: string;
}

export interface CheckResult {
  findings: Finding[];
  /** Advice that doesn't fail the check. */
  warnings: Finding[];
  loaded: LoadedDesign;
  /** The expanded project, for a repo written as pieces that has no findings. */
  project: Project | null;
  /** Repo-relative paths of every file in the repo. */
  files: string[];
}

export function checkRepo(root: string, options: CheckOptions = {}): CheckResult {
  const findings: Finding[] = [];
  const report: Report = (path, line, rule, message) => {
    findings.push({ path, line, rule, message });
  };

  const loaded = loadDesignJson(root);
  findings.push(...loaded.findings);
  const design = loaded.design;
  const files = walk(root);

  if (loaded.pieces) {
    const { findings: found, warnings, project } = checkPieces(root, loaded.pieces, files);
    return { findings: sortFindings(found), warnings: sortFindings(warnings), loaded, project: found.length === 0 ? project : null, files };
  }

  checkTopLevel(root, report);
  checkScreenPaths(root, design, report);
  checkExplorations(root, files, report);

  const present = new Set(files);
  for (const path of files) {
    if (!isLinted(path)) continue;
    const text = readText(join(root, path));
    if (path.endsWith('.css')) {
      lintCss(path, text, lineIndex(text), 0, false, path !== TOKENS_CSS, report);
    } else {
      lintMarkup(path, text, design, present, report);
    }
  }

  if (options.base !== undefined) checkArchive(options.base, new Set(files), report);

  return { findings: sortFindings(findings), warnings: [], loaded, project: null, files };
}

export function sortFindings(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings
    .filter((f) => {
      const key = `${f.path}\0${f.line}\0${f.rule}\0${f.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => compare(a.path, b.path) || a.line - b.line || compare(a.rule, b.rule) || compare(a.message, b.message));
}

export function formatFinding(f: Finding): string {
  return `${f.path}:${f.line}: ${f.rule}: ${f.message}`;
}

function checkTopLevel(root: string, report: Report): void {
  for (const e of listDir(root)) {
    const allowed = e.dir ? TOP_LEVEL_DIRS.has(e.name) : TOP_LEVEL_FILES.has(e.name);
    if (!allowed) {
      report(e.name, 1, 'layout/unknown-top-level', `${e.dir ? 'directory' : 'file'} "${e.name}" is not part of the standard layout`);
    }
  }
}

function checkScreenPaths(root: string, design: DesignJson | null, report: Report): void {
  const flows = new Set(design?.flows.map((f) => f.id));
  for (const e of listDir(join(root, 'screens'))) {
    const rel = `screens/${e.name}`;
    if (!e.dir) {
      report(rel, 1, 'screens/bad-path', 'screens are screens/<flow>/<screen>--<state>.html');
      continue;
    }
    const inside = walk(root, rel);
    if (e.name === SHARED_DIR) {
      for (const p of inside) {
        if (!SHARED_CSS_PATH.test(p)) report(p, 1, 'screens/bad-path', 'screens/_shared/ holds only <name>.css files');
      }
      continue;
    }
    if (design && !flows.has(e.name)) {
      report(rel, 1, 'screens/unknown-flow', `flow folder "${e.name}" is not listed in design.json flows`);
    }
    for (const p of inside) {
      if (!SCREEN_PATH.test(p)) {
        report(p, 1, 'screens/bad-path', 'not screens/<flow>/<screen>--<state>.html in lowercase kebab-case');
      }
    }
  }
}

function checkExplorations(root: string, files: string[], report: Report): void {
  for (const e of listDir(join(root, 'explorations'))) {
    if (!e.dir) continue;
    const rel = `explorations/${e.name}`;
    if (!isRepoFile(root, `${rel}/README.md`)) {
      report(rel, 1, 'explorations/missing-readme', 'exploration has no README.md');
    }
    for (const sub of listDir(join(root, rel))) {
      if (sub.dir && !OPTIONS.includes(sub.name)) {
        report(`${rel}/${sub.name}`, 1, 'explorations/bad-option', `option folder "${sub.name}" is not a, b, c or d`);
      }
    }
  }
  const optionScreens = /^explorations\/[^/]+\/[a-d]\/screens\/(?!_shared\/).*\.html$/;
  for (const p of files) {
    if (optionScreens.test(p) && !EXPLORATION_SCREEN_PATH.test(p)) {
      report(p, 1, 'screens/bad-path', 'option screens mirror screens/<flow>/<screen>--<state>.html');
    }
  }
}

function checkArchive(base: string, head: Set<string>, report: Report): void {
  const archived = new Set<string>();
  for (const p of head) {
    const m = /^archive\/[^/]+\/(.+)$/.exec(p);
    if (m?.[1]) archived.add(m[1]);
  }
  const protectedFile = (p: string): boolean =>
    /^screens\/(?!_shared\/).+\.html$/.test(p) || COMPONENT_PAGE_PATH.test(p) || ASSET_PATH.test(p);
  for (const p of walk(base)) {
    if (!protectedFile(p) || head.has(p) || archived.has(p)) continue;
    report(p, 1, 'archive/removed-without-archive', `removed without moving it to archive/<yyyy-mm-dd>-<reason>/${p}`);
  }
}
