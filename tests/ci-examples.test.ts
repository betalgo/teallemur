import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ROOT } from './helpers.ts';

const dir = join(ROOT, 'examples', 'ci');
const examples = readdirSync(dir).filter((name) => name.endsWith('.yml'));
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { name: string; version: string };

describe('example CI workflows', () => {
  test('there is one for a design repo and one for a hub', () => {
    assert.deepEqual(examples.sort(), ['design-hub.yml', 'design-repo.yml']);
  });

  test('run this release of the package', () => {
    for (const name of examples) {
      assert.match(read(name), new RegExp(`^  TEALLEMUR: ${pkg.name}@${pkg.version.replace(/\./g, '\\.')}$`, 'm'), name);
    }
  });

  test('pin every action by a full commit SHA', () => {
    for (const name of examples) {
      const actions = [...read(name).matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((match) => match[1] ?? '');
      assert.ok(actions.length > 0, name);
      for (const action of actions) assert.match(action, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${name}: ${action}`);
    }
  });

  test('pass event text to commands through the environment, never into a script', () => {
    for (const name of examples) {
      const text = read(name);
      const runs = [...text.matchAll(/^\s*(?:-\s*)?run:\s*(.*)$/gm)].map((match) => match[1] ?? '');
      assert.ok(runs.length > 0, name);
      for (const run of runs) assert.doesNotMatch(run, /\$\{\{/, `${name}: ${run}`);
      // The block under `run: |` too: no line of a script holds an expression.
      for (const block of text.matchAll(/run: \|\n((?: {10,}.*\n)+)/g)) assert.doesNotMatch(block[1] ?? '', /\$\{\{/, name);
    }
  });

  test('the README names the secret and the variable the hub reads', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    const hub = read('design-hub.yml');
    for (const name of ['DESIGN_REPOS_TOKEN', 'DESIGN_APP_CLIENT_ID', 'DESIGN_APP_PRIVATE_KEY']) {
      assert.match(hub, new RegExp(`\\b${name}\\b`), name);
      assert.match(readme, new RegExp(`\`${name}\``), name);
    }
  });
});
