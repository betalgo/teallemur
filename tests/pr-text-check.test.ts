import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ALLOWED, findTicketIds, ticketIds } from '../scripts/pr-text-check.ts';
import { ROOT } from './helpers.ts';

describe('pull request text check', () => {
  test('finds ticket IDs in a title, a description and a commit message', () => {
    assert.deepEqual(ticketIds('Pin the viewer to the design repo (ABC-1881)'), ['ABC-1881']);
    assert.deepEqual(ticketIds('Fixes [XY-12].\n\nSee ABCDE-3, then XY-12 again.'), ['XY-12', 'ABCDE-3']);
    assert.deepEqual(ticketIds('feat(ci): add the check ZZ-7\n\nCo-Authored-By: someone'), ['ZZ-7']);
  });

  test('lets standard names through', () => {
    const text = 'UTF-8, ISO-8601, ISO-8859-1, SHA-256, CVE-2025-12345, CWE-79, RFC-9110, GPL-3.0, FSL-1.1-MIT, WCAG-2 and ES-2023';
    assert.deepEqual(ticketIds(text), []);
    for (const prefix of ALLOWED) assert.equal(prefix, prefix.toUpperCase());
  });

  test('ignores lower case, single letters, parts of longer words and GitHub references', () => {
    assert.deepEqual(ticketIds('step-2, Node-24, top-10, X-1, ABCDEF-12, ABC-12a, 1ABC-12, ABC-1x2, #123'), []);
    assert.deepEqual(ticketIds('design-pin-update/0a1b2c3 and v0.13.0'), []);
  });

  test('counts either case in a branch name, and still lets standard names through', () => {
    assert.deepEqual(ticketIds('feature/abc-1795-publish', { anyCase: true }), ['abc-1795']);
    assert.deepEqual(ticketIds('xy-12-fix', { anyCase: true }), ['xy-12']);
    assert.deepEqual(ticketIds('fix-utf-8-paths', { anyCase: true }), []);
    assert.deepEqual(ticketIds('npm-publishing', { anyCase: true }), []);
  });

  test('says where each find is, once per part', () => {
    assert.deepEqual(findTicketIds([
      { where: 'The title', text: 'Add it (AB-1)' },
      { where: 'The description', text: 'Nothing here. UTF-8.' },
      { where: 'The branch name', text: 'ab-1-add-it', anyCase: true },
      { where: 'Commit 1a2b3c4', text: 'Add it AB-1\n\nAB-1 again, and CD-2' },
    ]), [
      { where: 'The title', id: 'AB-1' },
      { where: 'The branch name', id: 'ab-1' },
      { where: 'Commit 1a2b3c4', id: 'AB-1' },
      { where: 'Commit 1a2b3c4', id: 'CD-2' },
    ]);
  });
});

describe('workflows', () => {
  const dir = join(ROOT, '.github', 'workflows');
  const workflows = readdirSync(dir).filter((name) => name.endsWith('.yml'));

  test('pin every action by a full commit SHA', () => {
    assert.ok(workflows.length > 0);
    for (const name of workflows) {
      for (const [, action] of readFileSync(join(dir, name), 'utf8').matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
        assert.match(action ?? '', /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${name}: ${action}`);
      }
    }
  });

  test('pass pull request text to the check through the environment, never into the script', () => {
    const text = readFileSync(join(dir, 'pr-text.yml'), 'utf8');
    assert.match(text, /PR_TITLE: \$\{\{ github\.event\.pull_request\.title \}\}/);
    const runs = [...text.matchAll(/^\s*run:\s*(.*)$/gm)].map((match) => match[1] ?? '');
    assert.deepEqual(runs, ['node scripts/pr-text-check.ts']);
  });
});
