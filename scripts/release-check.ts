// The checks .github/workflows/publish.yml runs before it publishes a release
// to npm:
//
//   NPM_VERSION="$(npm --version)" TAG=v1.2.3 node scripts/release-check.ts
//
// It reads the release's tag from TAG and npm's version from NPM_VERSION. It
// fails unless the tag is `v` plus the version in package.json, the package is
// not private, and npm is new enough for trusted publishing. It writes the npm
// dist-tag to publish under (`latest`, or `next` for a prerelease such as
// 1.2.0-rc.1) to GITHUB_OUTPUT.

import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The oldest npm that publishes with npm trusted publishing (OIDC). */
export const MIN_NPM = '11.5.1';

export interface Release {
  tag: string;
  version: string;
  isPrivate: boolean;
  npm: string;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Whether version a (major.minor.patch, anything after ignored) is at least b. */
export function atLeast(a: string, b: string): boolean {
  const parts = (version: string) => (version.match(/^(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
  const [x, y] = [parts(a), parts(b)];
  if (x.length !== 3 || y.length !== 3) return false;
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return true;
}

/** What stops this release from publishing, one line each. Empty when it can go. */
export function releaseProblems(release: Release): string[] {
  const problems: string[] = [];
  if (!SEMVER.test(release.version)) problems.push(`package.json has version "${release.version}", which is not a semver version.`);
  if (release.tag !== `v${release.version}`) problems.push(`The release's tag is "${release.tag}", but package.json says version ${release.version}, so the tag should be v${release.version}.`);
  if (release.isPrivate) problems.push('package.json has "private": true, so npm refuses to publish it.');
  if (!atLeast(release.npm, MIN_NPM)) problems.push(`npm ${release.npm} is too old for trusted publishing, which needs npm ${MIN_NPM} or later.`);
  return problems;
}

/** The npm dist-tag for a version: prereleases go to `next`, so `latest` stays on a stable release. */
export function distTag(version: string): 'latest' | 'next' {
  return /^\d+\.\d+\.\d+-/.test(version) ? 'next' : 'latest';
}

function main(): void {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version?: string; private?: boolean };
  const release: Release = {
    tag: process.env.TAG ?? '',
    version: pkg.version ?? '',
    isPrivate: pkg.private === true,
    npm: (process.env.NPM_VERSION ?? '').trim(),
  };
  const problems = releaseProblems(release);
  // Workflow commands read % and line breaks in their message as escapes.
  const escape = (text: string) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  for (const problem of problems) process.stdout.write(`::error title=Release not published::${escape(problem)}\n`);
  if (problems.length) {
    process.exitCode = 1;
    return;
  }
  const tag = distTag(release.version);
  process.stdout.write(`Publishing teallemur@${release.version} under the "${tag}" dist-tag with npm ${release.npm}.\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `dist-tag=${tag}\n`);
}

if (process.argv[1] === import.meta.filename) main();
