import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { BROWSER_VARIABLE, browserPaths, findBrowser } from '../src/look/browser.ts';
import { CLI, PASS, PIECES, cleanup, copyPass, runCli, tempDir } from './helpers.ts';

after(cleanup);

/** Width and height from a PNG's own header. */
function size(file: string): [number, number] {
  const b = readFileSync(file);
  const at = (i: number): number => (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0;
  return [at(16), at(20)];
}

describe('finding a browser', () => {
  test('looks where each system keeps Chrome first, then Edge, then Chromium', () => {
    const windows = browserPaths('win32', { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' });
    assert.equal(windows[0], 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
    assert.ok(windows.includes('C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'));
    assert.equal(browserPaths('darwin', { HOME: '/Users/me' })[0], '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    assert.ok(browserPaths('linux', { PATH: '/usr/bin' }).includes('/usr/bin/chromium'));
  });

  test('without one it says what to do, and that is not a mistake in the design', () => {
    const r = spawnSync(process.execPath, ['-e', `process.env.${BROWSER_VARIABLE} = '/no/such/browser'; process.argv.splice(1, 0, 'cli'); await import(${JSON.stringify(`file:///${CLI.replace(/\\/g, '/').replace(/^\//, '')}`)})`, 'look', PIECES, '--out', tempDir()], { encoding: 'utf8' });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`${BROWSER_VARIABLE} names /no/such/browser`));
  });
});

test('older pictures are never replaced before they are compared, and a name nothing has is said', () => {
  if (findBrowser() === null) return;
  const out = tempDir();
  writeFileSync(join(out, 'poster--normal--desktop--en.png'), 'older');
  const same = runCli(['look', PIECES, '--out', out, '--compare', out]);
  assert.equal(same.status, 2);
  assert.equal(readFileSync(join(out, 'poster--normal--desktop--en.png'), 'utf8'), 'older');
  const none = runCli(['look', PIECES, '--out', out, '--only', 'postr']);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /postr/);
});

test('a repo that fails the check gets its problems, not pictures', () => {
  const repo = copyPass(PIECES);
  writeFileSync(join(repo, 'pieces/poster.html'), '<h1>{{nothing}}</h1>\n');
  const out = tempDir();
  const r = runCli(['look', repo, '--out', out]);
  if (findBrowser() === null) return;
  assert.equal(r.status, 1);
  assert.match(r.stdout, /pieces\/poster\.html:1: pieces\/missing-word/);
  assert.deepEqual(readdirSync(out), []);
});

// Pictures need a browser on the machine; the tool's own checks have one.
if (findBrowser() !== null) {
  describe('taking pictures', () => {
    test('one per page, as wide as its window and as long as the page', () => {
      const repo = copyPass(PIECES);
      appendFileSync(join(repo, 'style.css'), '[data-piece="sign-in"] .sheet { min-height: 2000px; }\n.logo img { width: 24px; }\n');
      const out = tempDir();
      const r = runCli(['look', repo, '--out', out]);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(readdirSync(out).length, 20);
      assert.deepEqual(size(join(out, 'poster--normal--desktop--es.png')), [600, 800]);
      const [width, height] = size(join(out, 'sign-in--wrong--phone--en.png'));
      assert.equal(width, 390);
      assert.ok(height >= 2000);
      assert.match(r.stderr, /longer than its window.*sign-in--normal--desktop--en/);
    });

    test('says what is cut off and what scrolls sideways', () => {
      const repo = copyPass(PIECES);
      appendFileSync(join(repo, 'style.css'), '.logo img { width: 24px; }\nbutton { width: 20px; overflow: hidden; white-space: nowrap; }\n[data-device="phone"] .sheet { width: 700px; }\n');
      const r = runCli(['look', repo, '--out', tempDir(), '--only', 'sign-in']);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /sign-in--normal--desktop--en: cuts off “Sign in”/);
      assert.match(r.stdout, /sign-in--normal--phone--en: scrolls sideways, by 310 px/);
      assert.doesNotMatch(r.stdout, /desktop--en: scrolls sideways/);
    });

    test('compares with older pictures, and catches one letter', () => {
      const repo = copyPass(PIECES);
      const [older, newer] = [tempDir(), tempDir()];
      assert.equal(runCli(['look', repo, '--out', older, '--only', 'home,poster']).status, 0);
      const same = runCli(['look', repo, '--out', newer, '--only', 'home,poster', '--compare', older]);
      assert.equal(same.status, 0, same.stdout);
      assert.match(same.stderr, /10 of 10 pictures the same/);
      const content = join(repo, 'content.json');
      writeFileSync(content, readFileSync(content, 'utf8').replace('skip the line', 'skip the lime'));
      const changed = runCli(['look', repo, '--out', newer, '--only', 'home,poster', '--compare', older]);
      assert.equal(changed.status, 1);
      assert.match(changed.stdout, /^poster--normal--desktop--en: .*% differs, between \d+, \d+ and \d+, \d+$/m);
      assert.doesNotMatch(changed.stdout, /^home/m);
      assert.ok(existsSync(join(newer, 'poster--normal--desktop--en--differs.png')));
    });

    test('takes pictures of a repo of screens too, one per size', () => {
      const out = tempDir();
      const r = runCli(['look', PASS, '--out', out, '--only', 'auth--login']);
      assert.equal(r.status === 2, false, r.stderr);
      const names = readdirSync(out).filter((n) => !n.includes('--differs'));
      assert.ok(names.length > 0 && names.every((n) => /^auth--login--[a-z-]+--(desktop|tablet-portrait|phone)\.png$/.test(n)), names.join());
    });
  });
}
