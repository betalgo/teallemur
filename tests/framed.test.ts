import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { parseHTML } from 'linkedom';
import type { ViewerData } from '../src/model.ts';
import { Board } from '../src/viewer/board.ts';
import { Context } from '../src/viewer/context.ts';
import { boardTopBar, type BoardBar } from '../src/viewer/topbar.ts';
import { FIXTURES, PASS, cleanup, copyPass, materialise, readFailFixture, runCli, tempDir } from './helpers.ts';
import { renderPreview } from './preview-dom.ts';

after(cleanup);

const DOWNLOADS = join(FIXTURES, 'downloads');
const designOf = (repo: string): { name: string; slug: string } => JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as { name: string; slug: string };

/** Builds a repo and returns the product folder; `status` is the exit code the build must end with. */
function build(repo: string, extra: string[], status = 0): string {
  const out = tempDir();
  const r = runCli(['build', repo, '--out', out, ...extra]);
  assert.equal(r.status, status, r.stdout + r.stderr);
  return join(out, designOf(repo).slug);
}

function viewerData(file: string): ViewerData {
  const m = /<script type="application\/json" id="dv-data">([\s\S]*?)<\/script>/.exec(readFileSync(file, 'utf8'));
  assert.ok(m?.[1], `no viewer data in ${file}`);
  return JSON.parse(m[1]) as ViewerData;
}

/** A page the build wrote, as a document. */
function page(file: string): Document {
  return parseHTML(readFileSync(file, 'utf8')).document as unknown as Document;
}

/** Mounts the board's top bar; `desktop` is what a min-width query answers. */
function mountBar(data: ViewerData, desktop = true): BoardBar {
  const { document, window } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(window, { location: { href: 'http://localhost/example/' } });
  Object.assign(globalThis, {
    document,
    window,
    matchMedia: () => ({ matches: desktop, addEventListener() {} }),
    localStorage: { getItem: () => null, setItem() {} },
    IntersectionObserver: class {
      observe() {}
      unobserve() {}
    },
  });
  const ctx = new Context(data);
  const board = new Board(ctx, data.board);
  const bar = boardTopBar(ctx, () => board.found);
  document.body.append(bar.el, board.el);
  board.render();
  return bar;
}

/** The framed bar: the slimmer class, no mark or name, and the product leading the start. */
function assertFramedBar(bar: Element | null | undefined, product: string, what: RegExp): void {
  assert.ok(bar, 'no top bar');
  assert.ok(bar.classList.contains('top-bar--in-app'), bar.className);
  assert.equal(bar.querySelector('.lockup, .mark, .wordmark'), null);
  const first = bar.querySelector('.top-bar__start')?.firstElementChild;
  assert.ok(first, 'the bar has no start');
  assert.ok(first.classList.contains('top-bar__product'), 'the product does not lead');
  assert.equal(first.querySelector('strong')?.textContent, product);
  assert.match(first.querySelector('span')?.textContent ?? '', what);
}

/** The standalone bar: the mark and name, and no slimmer class. */
function assertStandaloneBar(bar: Element | null | undefined): void {
  assert.ok(bar, 'no top bar');
  assert.equal(bar.classList.contains('top-bar--in-app'), false, bar.className);
  assert.ok(bar.querySelector('.top-bar__start > .lockup img.mark'));
}

/** The board's controls: the size switch, search and the phone Screens button. */
function assertBoardControls(bar: Element): void {
  assert.ok(bar.querySelector('.top-bar__center')?.querySelector('button'), 'no size control');
  assert.ok(bar.querySelector('input[type="search"]'), 'no search');
  const screens = [...bar.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Screens');
  assert.ok(screens, 'no Screens button');
}

describe('build --framed: a board', () => {
  const pass = designOf(PASS);
  const framed = build(PASS, ['--framed']);
  const plain = build(PASS, []);

  test('the board\'s bar has no mark or name and keeps the product, screen count, sizes, search and Screens', () => {
    const data = viewerData(join(framed, 'index.html'));
    assert.equal(data.framed, true);
    const bar = mountBar(data).el;
    assertFramedBar(bar, pass.name, /\d+ screens?/);
    assert.ok(bar.classList.contains('top-bar--board'), bar.className);
    assertBoardControls(bar);
  });

  test('the button that shows the sidebar is in the bar only while the sidebar is hidden on desktop', () => {
    const data = viewerData(join(framed, 'index.html'));
    const bar = mountBar(data);
    bar.sidebarShown(true);
    assert.equal(bar.el.querySelector('.dv-show-sidebar'), null);
    bar.sidebarShown(false);
    assert.equal(bar.el.querySelector('.top-bar__start')?.firstElementChild, bar.showSidebar);
    bar.sidebarShown(true);
    assert.equal(bar.el.querySelector('.dv-show-sidebar'), null);

    const phone = mountBar(data, false);
    phone.sidebarShown(false);
    assert.equal(phone.el.querySelector('.dv-show-sidebar'), null);
  });

  test('the design system overview\'s bar has no mark or name', () => {
    const bar = page(join(framed, '_overview', 'index.html')).querySelector('header.top-bar');
    assertFramedBar(bar, pass.name, /Design system/);
    assert.ok(bar?.querySelector('a.dv-back'));
  });

  test('without the option the board and the overview keep the mark and name, and the data has no framed field', () => {
    const data = viewerData(join(plain, 'index.html'));
    assert.equal('framed' in data, false);
    const bar = mountBar(data);
    assertStandaloneBar(bar.el);
    assert.ok(bar.el.querySelector('.dv-show-sidebar'));
    assertStandaloneBar(page(join(plain, '_overview', 'index.html')).querySelector('header.top-bar'));
  });
});

describe('build --framed: the Files page', () => {
  const downloads = designOf(DOWNLOADS);

  test('the Files page\'s bar has no mark or name and keeps the way back to the board', () => {
    const bar = page(join(build(DOWNLOADS, ['--framed']), '_files', 'index.html')).querySelector('header.top-bar');
    assertFramedBar(bar, downloads.name, /Files/);
    assert.ok(bar?.querySelector('a.dv-back'));
  });

  test('without the option it keeps the mark and name', () => {
    assertStandaloneBar(page(join(build(DOWNLOADS, []), '_files', 'index.html')).querySelector('header.top-bar'));
  });
});

describe('build --framed: a preview', () => {
  const pass = designOf(PASS);
  const head = copyPass();
  const changed = 'screens/auth/login--default.html';
  writeFileSync(join(head, changed), `${readFileSync(join(head, changed), 'utf8')}<!-- revised -->\n`);
  const label = 'PR 3: a revised login';
  const framed = build(head, ['--base', PASS, '--label', label, '--framed']);
  const plain = build(head, ['--base', PASS, '--label', label]);

  test('the preview\'s bar has no mark or name and keeps the product, the sizes and the full board link', () => {
    const data = viewerData(join(framed, 'index.html'));
    assert.equal(data.framed, true);
    const bar = renderPreview(data).querySelector('header.top-bar');
    assertFramedBar(bar, pass.name, /Preview/);
    assert.ok(bar?.querySelector('.top-bar__center')?.querySelector('button'), 'no size control');
    assert.equal(bar?.querySelector('a.dv-board-link')?.getAttribute('href'), data.preview?.boardHref);
  });

  test('the preview\'s full board and its overview have the same bar', () => {
    const data = viewerData(join(framed, 'board', 'index.html'));
    assert.equal(data.framed, true);
    const bar = mountBar(data).el;
    assertFramedBar(bar, pass.name, /\d+ screens?/);
    assertBoardControls(bar);
    assertFramedBar(page(join(framed, '_overview', 'index.html')).querySelector('header.top-bar'), pass.name, /Design system/);
  });

  test('without the option the preview and its full board keep the mark and name, with no framed field', () => {
    const data = viewerData(join(plain, 'index.html'));
    const board = viewerData(join(plain, 'board', 'index.html'));
    assert.equal('framed' in data, false);
    assert.equal('framed' in board, false);
    assertStandaloneBar(renderPreview(data).querySelector('header.top-bar'));
    assertStandaloneBar(mountBar(board).el);
  });
});

describe('build --framed: a check that fails', () => {
  const repo = materialise(readFailFixture('tokens-colour-literal'));
  const name = designOf(repo).name;

  test('the error page\'s bar has no mark or name', () => {
    const doc = page(join(build(repo, ['--framed'], 1), 'index.html'));
    assertFramedBar(doc.querySelector('header.top-bar'), name, /Check failed/);
    assert.ok(doc.querySelector('[data-status="error"]'));
  });

  test('without the option it keeps the mark and name', () => {
    assertStandaloneBar(page(join(build(repo, [], 1), 'index.html')).querySelector('header.top-bar'));
  });
});
