import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { atLeast, distTag, MIN_NPM, releaseProblems } from '../scripts/release-check.ts';
import { ROOT } from './helpers.ts';

const ok = { tag: 'v1.2.3', version: '1.2.3', isPrivate: false, npm: '11.19.1' };

describe('release check', () => {
  test('lets a release through when the tag matches the version and npm is new enough', () => {
    assert.deepEqual(releaseProblems(ok), []);
    assert.deepEqual(releaseProblems({ ...ok, tag: 'v2.0.0-rc.1', version: '2.0.0-rc.1' }), []);
    assert.deepEqual(releaseProblems({ ...ok, npm: MIN_NPM }), []);
  });

  test('stops a release whose tag is not v plus the version', () => {
    for (const tag of ['1.2.3', 'v1.2.4', 'v1.2.3-rc.1', 'release-1.2.3', '']) {
      assert.equal(releaseProblems({ ...ok, tag }).length, 1, tag);
    }
  });

  test('stops a private package, a version that is not semver, and an npm too old for trusted publishing', () => {
    assert.equal(releaseProblems({ ...ok, isPrivate: true }).length, 1);
    assert.equal(releaseProblems({ ...ok, tag: 'v1.2', version: '1.2' }).length, 1);
    assert.equal(releaseProblems({ ...ok, npm: '11.5.0' }).length, 1);
    assert.equal(releaseProblems({ ...ok, npm: '10.9.2' }).length, 1);
  });

  test('compares versions part by part', () => {
    assert.ok(atLeast('11.19.1', '11.5.1'));
    assert.ok(atLeast('12.0.0', '11.5.1'));
    assert.ok(atLeast('11.5.1', '11.5.1'));
    assert.ok(!atLeast('11.5.0', '11.5.1'));
    assert.ok(!atLeast('9.99.99', '11.5.1'));
    assert.ok(!atLeast('not a version', '11.5.1'));
  });

  test('publishes prereleases under next and everything else under latest', () => {
    assert.equal(distTag('1.2.3'), 'latest');
    assert.equal(distTag('1.2.3-rc.1'), 'next');
    assert.equal(distTag('1.2.3+build.5'), 'latest');
  });
});

describe('package', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, unknown>;

  test('can be published, with only the built tool and its schema', () => {
    assert.equal(pkg.private, false);
    assert.equal(pkg.name, 'teallemur');
    assert.deepEqual(pkg.files, ['dist', 'schema']);
    assert.deepEqual(pkg.bin, { teallemur: 'dist/cli.js', designroom: 'dist/cli.js', 'design-viewer': 'dist/cli.js' });
  });

  test('names this repository exactly, as npm provenance requires', () => {
    assert.deepEqual(pkg.repository, { type: 'git', url: 'git+https://github.com/betalgo/teallemur.git' });
  });

  test('is published by the release workflow, which pastes no event text into a script', () => {
    const text = readFileSync(join(ROOT, '.github', 'workflows', 'publish.yml'), 'utf8');
    assert.match(text, /release:\s*\n\s*types: \[published\]/);
    assert.match(text, /id-token: write/);
    for (const [, run] of text.matchAll(/^\s*(?:-\s*)?run:\s*(.*)$/gm)) assert.doesNotMatch(run ?? '', /\$\{\{/);
  });
});
