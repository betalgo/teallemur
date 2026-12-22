import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { parseHTML } from 'linkedom';
import { MANIFEST_FILE } from '../src/manifest.ts';
import type { CommitInfo, Manifest, ViewerData } from '../src/model.ts';
import { Context } from '../src/viewer/context.ts';
import { sidebar } from '../src/viewer/sidebar.ts';
import { FIXTURES, PASS, cleanup, copyPass, materialise, readFailFixture, runCli, tempDir } from './helpers.ts';
import { renderPreview } from './preview-dom.ts';

after(cleanup);

const HEAD = '1234567890abcdef1234567890abcdef12345678';
const BASE = 'fedcba0987654321fedcba0987654321fedcba09';
const HEAD_SHORT = '1234567';
const BASE_SHORT = 'fedcba0';

/** Builds a repo and returns the product folder; `status` is the exit code the build must end with. */
function build(repo: string, extra: string[], status = 0): string {
  const out = tempDir();
  const r = runCli(['build', repo, '--out', out, ...extra]);
  assert.equal(r.status, status, r.stdout + r.stderr);
  return join(out, (JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as { slug: string }).slug);
}

function manifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, MANIFEST_FILE), 'utf8')) as Manifest;
}

function viewerData(file: string): ViewerData {
  const m = /<script type="application\/json" id="dv-data">([\s\S]*?)<\/script>/.exec(readFileSync(file, 'utf8'));
  assert.ok(m?.[1], `no viewer data in ${file}`);
  return JSON.parse(m[1]) as ViewerData;
}

/** The parts of a page the build wrote that match a selector. */
function parts(file: string, selector: string): Element[] {
  return [...(parseHTML(readFileSync(file, 'utf8')).document as unknown as Document).querySelectorAll(selector)];
}

const texts = (els: Iterable<Element>): (string | null)[] => [...els].map((el) => el.textContent);

/** What the board's sidebar says about the commit; null when it says nothing. */
function builtFrom(data: ViewerData): Element | null {
  const { document, window } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(window, { location: { href: 'http://localhost/example/' } });
  Object.assign(globalThis, { document, window, localStorage: { getItem: () => null, setItem() {} } });
  return sidebar(new Context(data), () => {}).querySelector('.sidebar__foot');
}

/** A copy of the passing fixture with a changed page, in a plain folder. */
function changedCopy(): string {
  const head = copyPass();
  const login = join(head, 'screens/auth/login--default.html');
  writeFileSync(login, `${readFileSync(login, 'utf8')}<!-- revised -->\n`);
  return head;
}

function git(dir: string, ...args: string[]): string {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/** Commits a folder as a repo of its own and returns the commit. */
function commitAll(dir: string): CommitInfo {
  git(dir, 'init', '--quiet');
  git(dir, 'add', '--all');
  git(dir, 'commit', '--quiet', '--no-verify', '--message', 'Design');
  return { sha: git(dir, 'log', '-1', '--format=%H'), date: git(dir, 'log', '-1', '--format=%cI') };
}

describe('build --commit: a board of a folder without git', () => {
  const repo = join(tempDir(), 'repo');
  cpSync(join(FIXTURES, 'downloads'), repo, { recursive: true });
  const named = build(repo, ['--commit', HEAD]);
  const plain = build(repo, []);

  test('the manifest and the viewer data hold the commit, without a date', () => {
    assert.deepEqual(manifest(named).commit, { sha: HEAD, date: null });
    assert.deepEqual(viewerData(join(named, 'index.html')).commit, { sha: HEAD, date: null });
  });

  test('the sidebar, the design system overview and the Files page show it', () => {
    const foot = builtFrom(viewerData(join(named, 'index.html')));
    assert.deepEqual(texts(foot?.querySelectorAll('.sha') ?? []), [HEAD_SHORT]);
    assert.equal(foot?.querySelector('br'), null, 'an empty line for the date');
    for (const page of ['_overview', '_files']) {
      const file = join(named, page, 'index.html');
      assert.deepEqual(texts(parts(file, '.commits .sha')), [HEAD_SHORT], page);
      assert.match(parts(file, '.page-foot')[0]?.textContent ?? '', new RegExp(`${HEAD_SHORT}\\.`), page);
    }
  });

  test('the hub card shows it', () => {
    const out = join(named, '..');
    assert.equal(runCli(['hub', '--out', out, '--title', 'Designs']).status, 0);
    assert.deepEqual(texts(parts(join(out, 'index.html'), '.product-card .sha')), [HEAD_SHORT]);
  });

  test('without the option there is no commit to show', () => {
    assert.equal(manifest(plain).commit, null);
    const data = viewerData(join(plain, 'index.html'));
    assert.equal(data.commit, null);
    assert.equal(builtFrom(data), null);
    for (const page of ['_overview', '_files']) assert.deepEqual(parts(join(plain, page, 'index.html'), '.commits .sha'), [], page);
  });
});

describe('build --commit and --base-commit: a preview of folders without git', () => {
  const head = changedCopy();
  const base = copyPass();
  const chips = (dir: string): (string | null)[] => texts(renderPreview(viewerData(join(dir, 'index.html'))).querySelectorAll('.commits .sha'));

  test('the manifest, the banner, the comparisons and the full board show both', () => {
    const dir = build(head, ['--base', base, '--commit', HEAD, '--base-commit', BASE]);
    const m = manifest(dir);
    assert.deepEqual([m.commit, m.base], [{ sha: HEAD, date: null }, { sha: BASE, date: null }]);
    assert.deepEqual(chips(dir), [BASE_SHORT, HEAD_SHORT]);
    const sides = renderPreview(viewerData(join(dir, 'index.html'))).querySelectorAll('.compare-side__label .sha');
    assert.deepEqual([...new Set(texts(sides))], [BASE_SHORT, HEAD_SHORT]);
    assert.deepEqual(viewerData(join(dir, 'board', 'index.html')).commit, { sha: HEAD, date: null });
  });

  test('each option sets only its own commit', () => {
    const onlyHead = manifest(build(head, ['--base', base, '--commit', HEAD]));
    assert.deepEqual([onlyHead.commit?.sha, onlyHead.base], [HEAD, null]);
    const onlyBase = manifest(build(head, ['--base', base, '--base-commit', BASE]));
    assert.deepEqual([onlyBase.commit, onlyBase.base?.sha], [null, BASE]);
  });

  test('without the options neither commit is known', () => {
    const m = manifest(build(head, ['--base', base]));
    assert.deepEqual([m.commit, m.base], [null, null]);
  });
});

test('build --commit: the error page and its manifest show the commit', () => {
  const dir = build(materialise(readFailFixture('tokens-colour-literal')), ['--commit', HEAD], 1);
  assert.equal(manifest(dir).kind, 'error');
  assert.deepEqual(manifest(dir).commit, { sha: HEAD, date: null });
  assert.deepEqual(texts(parts(join(dir, 'index.html'), '.top-bar__meta .sha')), [HEAD_SHORT]);
});

describe('build --commit and --base-commit: git checkouts', () => {
  const head = changedCopy();
  const base = copyPass();
  const headCommit = commitAll(head);
  const baseCommit = commitAll(base);
  const commits = (extra: string[]): (CommitInfo | null | undefined)[] => {
    const m = manifest(build(head, ['--base', base, ...extra]));
    return [m.commit, m.base];
  };

  test('without the options the build reads both commits and their dates from git', () => {
    assert.deepEqual(commits([]), [headCommit, baseCommit]);
  });

  test('a named commit wins over git, and does not take the date of git\'s commit', () => {
    assert.deepEqual(commits(['--commit', HEAD, '--base-commit', BASE]), [{ sha: HEAD, date: null }, { sha: BASE, date: null }]);
  });

  test('naming the commit that is checked out keeps its date', () => {
    assert.deepEqual(commits(['--commit', headCommit.sha, '--base-commit', baseCommit.sha]), [headCommit, baseCommit]);
  });
});

describe('build --commit and --base-commit: usage errors', () => {
  function refused(args: string[]): void {
    const out = tempDir();
    const r = runCli(['build', PASS, '--out', join(out, 'site'), ...args]);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /Usage:/, args.join(' '));
    assert.equal(existsSync(join(out, 'site')), false, args.join(' '));
  }

  test('only a full lowercase hex SHA of 40 to 64 characters is taken', () => {
    for (const sha of [HEAD, 'a'.repeat(64)]) assert.equal(manifest(build(PASS, [`--commit=${sha}`])).commit?.sha, sha);
    for (const sha of ['main', HEAD_SHORT, HEAD.slice(1), 'a'.repeat(65), HEAD.toUpperCase(), `${HEAD.slice(1)}g`, ` ${HEAD}`, `${HEAD}\n`, '']) refused(['--commit', sha]);
    refused(['--base', PASS, '--base-commit', BASE_SHORT]);
  });

  test('--base-commit needs --base', () => {
    refused(['--base-commit', BASE]);
    refused(['--commit', HEAD, '--base-commit', BASE]);
  });

  test('each is given at most once, and only to build', () => {
    refused(['--commit', HEAD, '--commit', HEAD]);
    refused(['--base', PASS, '--base-commit', BASE, '--base-commit', BASE]);
    assert.equal(runCli(['check', PASS, '--commit', HEAD]).status, 2);
    assert.equal(runCli(['check', PASS, '--base', PASS, '--base-commit', BASE]).status, 2);
    assert.equal(runCli(['hub', '--out', tempDir(), '--title', 'Designs', '--commit', HEAD]).status, 2);
  });
});
