import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { checkRepo } from '../src/check/index.ts';
import { ROOT } from './helpers.ts';

// The example design repos are what the README shows and tells people to copy,
// so they must always pass the check.
describe('the example design repos', () => {
  test('examples/harbor has no findings', () => {
    assert.deepEqual(checkRepo(join(ROOT, 'examples', 'harbor')).findings, []);
  });

  test('examples/corner-cafe has no findings and no warnings', () => {
    const { findings, warnings } = checkRepo(join(ROOT, 'examples', 'corner-cafe'));
    assert.deepEqual([findings, warnings], [[], []]);
  });
});
