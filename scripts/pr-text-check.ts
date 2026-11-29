// The pull request text check. It fails a pull request whose title,
// description, commit messages or branch name carry an issue-tracker ID such
// as ABC-123. Tracker IDs stay in the tracker: some trackers copy an issue's
// text onto any pull request that mentions its ID. See CONTRIBUTING.md.
//
// .github/workflows/pr-text.yml runs it on every pull request:
//
//   node scripts/pr-text-check.ts
//
// It reads PR_TITLE, PR_BODY, PR_NUMBER and PR_BRANCH (empty for a pull
// request from a fork), and GitHub's GITHUB_API_URL, GITHUB_REPOSITORY and
// GITHUB_TOKEN, from the environment. The token only needs to read the pull
// request's commits.

/**
 * Standard names written like ticket IDs (UTF-8, ISO-8601, SHA-256,
 * CVE-2025-1234, GPL-3.0, FSL-1.1-MIT and so on), which the check lets
 * through. Add a prefix here when the check flags a name that isn't a ticket
 * ID.
 */
export const ALLOWED = new Set([
  'AES', 'AGPL', 'BCP', 'BSD', 'CSS', 'CVE', 'CWE', 'ECMA', 'EPL', 'ES', 'FSL', 'GPL', 'HTML',
  'HTTP', 'IEC', 'IEEE', 'ISO', 'LGPL', 'MD', 'MPL', 'PEP', 'RFC', 'RSA', 'SHA', 'SSL', 'TLS',
  'UCS', 'UTF', 'WCAG', 'WOFF',
]);

// Two to five letters, a dash and digits, standing on their own: not part of
// a longer word or number.
const UPPER = /(?<![A-Za-z0-9])([A-Z]{2,5})-(\d+)(?![A-Za-z0-9])/g;
const ANY_CASE = /(?<![A-Za-z0-9])([A-Za-z]{2,5})-(\d+)(?![A-Za-z0-9])/g;

/**
 * The ticket-style IDs in a text, each once, in the order they first appear.
 * Titles, descriptions and commit messages count only capital letters, so
 * prose such as "step-2" or "Node-24" passes; branch names are lower case by
 * habit, so they count either case.
 */
export function ticketIds(text: string, { anyCase = false } = {}): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(anyCase ? ANY_CASE : UPPER)) {
    const prefix = match[1] ?? '';
    if (!ALLOWED.has(prefix.toUpperCase())) found.add(match[0]);
  }
  return [...found];
}

export interface Part {
  /** Where the text comes from, for the error: "the title", "commit 1a2b3c4". */
  where: string;
  text: string;
  anyCase?: boolean;
}

export interface Find {
  where: string;
  id: string;
}

/** Every ticket-style ID in the parts of a pull request. */
export function findTicketIds(parts: Part[]): Find[] {
  return parts.flatMap((part) => ticketIds(part.text, { anyCase: part.anyCase }).map((id) => ({ where: part.where, id })));
}

interface Commit {
  sha: string;
  commit: { message: string };
}

/** The pull request's commits, as GitHub lists them (at most 250). */
async function commits(env: Record<string, string | undefined>): Promise<Commit[]> {
  const found: Commit[] = [];
  for (let page = 1; ; page += 1) {
    const url = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/pulls/${env.PR_NUMBER}/commits?per_page=100&page=${page}`;
    const response = await fetch(url, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!response.ok) throw new Error(`GET ${url}: ${response.status} ${await response.text()}`);
    const batch = (await response.json()) as Commit[];
    found.push(...batch);
    if (batch.length < 100) return found;
  }
}

async function main(): Promise<void> {
  const env = process.env;
  for (const name of ['GITHUB_API_URL', 'GITHUB_REPOSITORY', 'GITHUB_TOKEN', 'PR_NUMBER']) {
    if (!env[name]) throw new Error(`${name} is not set. This script runs in .github/workflows/pr-text.yml.`);
  }
  const parts: Part[] = [
    { where: 'The title', text: env.PR_TITLE ?? '' },
    { where: 'The description', text: env.PR_BODY ?? '' },
  ];
  if (env.PR_BRANCH) parts.push({ where: 'The branch name', text: env.PR_BRANCH, anyCase: true });
  const list = await commits(env);
  for (const commit of list) parts.push({ where: `Commit ${commit.sha.slice(0, 7)}`, text: commit.commit.message });

  const finds = findTicketIds(parts);
  if (finds.length === 0) {
    process.stdout.write(`No ticket IDs in the title, description, ${env.PR_BRANCH ? 'branch name, ' : ''}or ${list.length} commit message${list.length === 1 ? '' : 's'}.\n`);
    return;
  }
  for (const find of finds) {
    process.stdout.write(`::error title=Ticket ID in the pull request::${find.where} carries ${find.id}.\n`);
  }
  process.stdout.write([
    '',
    'Pull requests in this repository carry no issue-tracker IDs (see CONTRIBUTING.md). To fix it:',
    '- the title or description: edit it, and this check runs again;',
    '- a commit message: reword the commit and force-push the branch;',
    '- the branch name: push the commits to a new branch and open a new pull request from it.',
    'Refer to GitHub issues and pull requests as #123. If a find is a standard name rather than a',
    'ticket ID, add its prefix to ALLOWED in scripts/pr-text-check.ts.',
    '',
  ].join('\n'));
  process.exitCode = 1;
}

if (process.argv[1] === import.meta.filename) await main();
