// Repos made to do harm: `check` and `build` run on repos strangers wrote, so
// none may reach outside its own folders, or cost much more than its size.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { checkRepo } from '../src/check/index.ts';
import { compareProjects } from '../src/pieces/changes.ts';
import { PASS, cleanup, copyPass, runCli, tempDir } from './helpers.ts';

after(cleanup);

type Json = Record<string, unknown>;

/** A small project written as pieces; `design` is put over what it needs. */
function repo(files: Record<string, string>, design: Json = {}): string {
  const root = join(tempDir(), 'repo');
  const all = { 'design.json': JSON.stringify({ schemaVersion: 2, name: 'Odd', slug: 'odd', size: [100, 100], groups: { all: 'All' }, pieces: { a: { name: 'A', group: 'all' } }, ...design }), 'content.json': '{}', 'pieces/a.html': '<p>a</p>', ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const rules = (root: string): string[] => [...new Set(checkRepo(root).findings.map((f) => f.rule))].sort();

/** Runs something that would take minutes, or all memory, if its cost weren't bounded. */
function soon<T>(work: () => T): T {
  const from = Date.now();
  const out = work();
  const took = Date.now() - from;
  assert.ok(took < 15_000, `took ${took} ms`);
  return out;
}

/** Makes a link, or says that this machine doesn't let the user make one. */
function link(target: string, path: string, type: 'file' | 'junction'): boolean {
  try {
    symlinkSync(target, path, type);
    return true;
  } catch {
    return false;
  }
}

describe('a repo can’t reach outside its own folders', () => {
  test('a slug that comes in through __proto__ is refused, in both kinds of repo', () => {
    for (const root of [copyPass(PASS), repo({})]) {
      const design = JSON.parse(readFileSync(join(root, 'design.json'), 'utf8')) as Json;
      delete design['slug'];
      writeFileSync(join(root, 'design.json'), `{"__proto__": {"slug": "../victim"}, ${JSON.stringify(design).slice(1)}`);
      const out = tempDir();
      mkdirSync(join(out, 'victim'));
      writeFileSync(join(out, 'victim', 'keep.txt'), 'keep');
      const { status, stdout } = runCli(['build', root, '--out', join(out, 'site')]);
      assert.equal(status, 1);
      assert.match(stdout, /design-json\/invalid/);
      assert.equal(readFileSync(join(out, 'victim', 'keep.txt'), 'utf8'), 'keep');
    }
  });

  test('a link to a file or a folder outside isn’t followed', () => {
    const outside = tempDir();
    writeFileSync(join(outside, 'a.html'), 'not yours');
    writeFileSync(join(outside, 'tokens.css'), ':root { --not-yours: 1px; }');
    const linked = repo({});
    rmSync(join(linked, 'pieces'), { recursive: true });
    if (!link(outside, join(linked, 'pieces'), 'junction') || !link(outside, join(linked, 'design-system'), 'junction')) return;
    assert.deepEqual(rules(linked), ['pieces/missing-file']);
    const styled = repo({});
    link(outside, join(styled, 'design-system'), 'junction');
    const out = tempDir();
    assert.equal(runCli(['build', styled, '--out', out]).status, 0);
    assert.ok(!existsSync(join(out, 'odd', '_overview')));
    assert.doesNotMatch(readFileSync(join(out, 'odd', 'index.html'), 'utf8'), /not-yours/);
  });

  test('a download stays under design-system/assets/, whichever way its slashes lean', () => {
    const root = repo({ 'secret.txt': 'x', 'design-system/assets/a.png': 'x' }, { pieces: { a: { name: 'A', group: 'all', download: 'design-system/assets/..\\..\\secret.txt' } } });
    assert.ok(rules(root).some((r) => r.startsWith('downloads/')));
  });
});

describe('a small repo can’t cost much', () => {
  test('names in content that hold ever more names', () => {
    const content: Json = { n0: 'word' };
    for (let i = 1; i <= 12; i++) content[`n${i}`] = `{{n${i - 1}}}`.repeat(10);
    assert.deepEqual(soon(() => rules(repo({ 'content.json': JSON.stringify(content), 'pieces/a.html': '{{n12}}' }))), ['pieces/missing-word']);
  });

  test('a long run of spaces after a brace', () => {
    const spaces = ' '.repeat(200_000);
    soon(() => checkRepo(repo({ 'pieces/a.html': `{{${spaces}<p>{{x${spaces}y}}</p>`, 'content.json': JSON.stringify({ a: `{{${spaces}` }) })));
  });

  test('a part in more versions than there could be pages', () => {
    const versions = Object.fromEntries([...'abcdefgh'].map((v) => [v, { label: v, options: Object.fromEntries([...'0123456789'].map((o) => [`${v}${o}`, o])) }]));
    assert.deepEqual(soon(() => rules(repo({}, { versions, pieces: { a: { name: 'A', group: 'all', part: true } } }))), []);
    assert.deepEqual(soon(() => rules(repo({}, { versions, pieces: { a: { name: 'A', group: 'all' } } }))), ['pieces/too-many']);
    assert.deepEqual(soon(() => rules(repo({}, { versions, pieces: { a: { name: 'A', group: 'all', only: { h: [] } } } }))), ['design-json/invalid']);
  });

  test('lists in lists that show nothing', () => {
    const each = '<each in="l">'.repeat(6) + '</each>'.repeat(6);
    assert.deepEqual(soon(() => rules(repo({ 'content.json': JSON.stringify({ l: Array.from({ length: 800 }, () => 0) }), 'pieces/a.html': each }))), ['pieces/too-many']);
  });

  test('many pages that are each just allowed', () => {
    const pieces = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`p${i}`, { name: 'P', group: 'all' }]));
    const files = Object.fromEntries(Object.keys(pieces).map((id) => [`pieces/${id}.html`, '<each in="l"><each in="l">0123456789</each></each>']));
    const root = repo({ ...files, 'content.json': JSON.stringify({ l: Array.from({ length: 900 }, () => 0) }) }, { pieces });
    rmSync(join(root, 'pieces/a.html'));
    assert.deepEqual(soon(() => rules(root)), ['pieces/too-many']);
  });

  test('tags that never end, never close or stand in each other without end', () => {
    for (const html of ['<each '.repeat(20_000), '<a data-goes="a">w '.repeat(20_000), '<svg '.repeat(50_000), `<button data-goes="a">${'<svg>'.repeat(50_000)}`, '<only state="normal">'.repeat(10_000), '<a'.repeat(100_000)]) {
      soon(() => checkRepo(repo({ 'pieces/a.html': html })));
    }
    soon(() => rules(repo({ 'pieces/a.html': '<x data-goes="a">'.repeat(30_000) })));
    assert.deepEqual(rules(repo({ 'content.json': '['.repeat(50_000) })), ['content/invalid']);
  });

  test('a tag name that reads as a pattern', () => {
    assert.deepEqual(soon(() => rules(repo({ 'pieces/a.html': `<button( data-goes="a">Go</button( ><a(x+x+)+y data-goes="a"><a${'x'.repeat(60)}` }))), []);
  });

  test('a style made of values made of values', () => {
    const chain = (first: string): string => `:root { --a0: ${first}; ${Array.from({ length: 3000 }, (_, i) => `--a${i + 1}: var(--a${i});`).join(' ')} } p { width: var(--a3000); }`;
    const sides = ['1px', '2px'].map((first) => {
      const root = repo({ 'style.css': chain(first) });
      const { project, files } = checkRepo(root);
      assert.ok(project);
      return { root, files, project };
    });
    const { changes } = soon(() => compareProjects(sides[0] as (typeof sides)[number], sides[1] as (typeof sides)[number]));
    assert.ok(changes.some((c) => c.text.startsWith('The “a0”')));
  });
});

describe('names every object has mean nothing here', () => {
  test('constructor can’t name a piece, a state or a version, and is a word like any other in content', () => {
    assert.deepEqual(rules(repo({ 'pieces/constructor.html': 'x' }, { pieces: { a: { name: 'A', group: 'all' }, constructor: { name: 'C', group: 'all' } } })), ['design-json/invalid']);
    assert.deepEqual(rules(repo({}, { constructor: 1 })), ['design-json/invalid']);
    const sides = [{}, { constructor: 'Builder' }].map((content) => {
      const root = repo({ 'content.json': JSON.stringify(content), 'pieces/a.html': '<p>{{constructor?}}</p>' });
      const { project, files } = checkRepo(root);
      assert.ok(project);
      return { root, files, project };
    });
    assert.deepEqual(compareProjects(sides[0] as (typeof sides)[number], sides[1] as (typeof sides)[number]).changes.map((c) => c.text), ['New words: “Builder”']);
  });
});
