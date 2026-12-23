// The command line. Exit codes: 0 success, 1 check findings (or a build that
// failed the check), 2 usage or I/O error.

import { fileURLToPath } from 'node:url';
import { isDir } from './files.ts';
import { checkRepo, formatFinding } from './check/index.ts';
import { isFullSha } from './build/git.ts';
import { UsageError, buildProduct } from './build/index.ts';
import { buildHub } from './hub.ts';
import { BROWSER_VARIABLE, findBrowser } from './look/browser.ts';
import { look } from './look/index.ts';
import { COMMAND } from './product.ts';
import { readReviews, type Review } from './reviews.ts';

/** The package version, set by the bundler. */
declare const TOOL_VERSION: string;

const USAGE = `Usage:
  ${COMMAND} check <repo> [--base <dir>]
  ${COMMAND} build <repo> --out <dir> [--commit <sha>] [--base <dir> [--base-commit <sha>]] [--label <text>] [--reviews <file>] [--framed]
  ${COMMAND} look <repo> --out <dir> [--compare <dir>] [--only <name,name>]
  ${COMMAND} hub --out <dir> --title <text> [--reviews <file>]
  ${COMMAND} --version | --help
`;

/** Writes one line to stderr, prefixed with the command name. */
function say(message: string): void {
  process.stderr.write(`${COMMAND}: ${message}\n`);
}

interface Parsed {
  positionals: string[];
  flags: Map<string, string>;
  /** The valueless options given. */
  switches: Set<string>;
}

/** `allowed` options take a value; `switches` are options without one. */
function parse(args: string[], allowed: string[], switches: string[] = []): Parsed {
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  const given = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
      if (switches.includes(name)) {
        if (eq >= 0) throw new UsageError(`--${name} takes no value`);
        if (given.has(name)) throw new UsageError(`--${name} given twice`);
        given.add(name);
        continue;
      }
      if (!allowed.includes(name)) throw new UsageError(`unknown option --${name}`);
      let value: string | undefined;
      if (eq >= 0) value = arg.slice(eq + 1);
      else {
        value = args[i + 1];
        i++;
      }
      if (value === undefined || value === '') throw new UsageError(`--${name} needs a value`);
      if (flags.has(name)) throw new UsageError(`--${name} given twice`);
      flags.set(name, value);
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags, switches: given };
}

/** The reviews file's list, or null when there is none to show; problems are printed, never fatal. */
function reviewsFrom(path: string | undefined): Review[] | null | undefined {
  if (path === undefined) return undefined;
  const file = readReviews(path);
  for (const w of file.warnings) say(w);
  return file.reviews;
}

function requireDir(path: string, what: string): string {
  if (!isDir(path)) throw new UsageError(`${what} "${path}" is not a directory`);
  return path;
}

function optionalSha(flags: Map<string, string>, name: string): string | undefined {
  const sha = flags.get(name);
  if (sha !== undefined && !isFullSha(sha)) throw new UsageError(`--${name} needs a full commit SHA (40 to 64 lowercase hex characters), not "${sha}"`);
  return sha;
}

async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE);
    return command === undefined ? 2 : 0;
  }
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${TOOL_VERSION}\n`);
    return 0;
  }

  if (command === 'check') {
    const { positionals, flags } = parse(rest, ['base']);
    if (positionals.length !== 1) throw new UsageError('check needs exactly one <repo>');
    const repo = requireDir(positionals[0] ?? '', 'repo');
    const base = flags.get('base');
    if (base !== undefined) requireDir(base, '--base');
    const { findings, warnings } = checkRepo(repo, base === undefined ? {} : { base });
    for (const w of warnings) say(`warning: ${formatFinding(w)}`);
    for (const f of findings) process.stdout.write(`${formatFinding(f)}\n`);
    say(findings.length === 0 ? 'check passed' : `${findings.length} error${findings.length === 1 ? '' : 's'}`);
    return findings.length === 0 ? 0 : 1;
  }

  if (command === 'build') {
    const { positionals, flags, switches } = parse(rest, ['out', 'commit', 'base', 'base-commit', 'label', 'reviews'], ['framed']);
    if (positionals.length !== 1) throw new UsageError('build needs exactly one <repo>');
    const repo = requireDir(positionals[0] ?? '', 'repo');
    const out = flags.get('out');
    if (out === undefined) throw new UsageError('build needs --out <dir>');
    const base = flags.get('base');
    if (base !== undefined) requireDir(base, '--base');
    const commit = optionalSha(flags, 'commit');
    const baseCommit = optionalSha(flags, 'base-commit');
    if (baseCommit !== undefined && base === undefined) throw new UsageError('--base-commit needs --base <dir>');
    const label = flags.get('label');
    if (base !== undefined && flags.has('reviews')) throw new UsageError('--reviews is for a board; it cannot be combined with --base');
    const reviews = reviewsFrom(flags.get('reviews'));
    const result = buildProduct({
      repo,
      out,
      ...(base === undefined ? {} : { base }),
      ...(commit === undefined ? {} : { commit }),
      ...(baseCommit === undefined ? {} : { baseCommit }),
      ...(label === undefined ? {} : { label }),
      ...(reviews === undefined ? {} : { reviews }),
      ...(switches.has('framed') ? { framed: true } : {}),
      viewerAssets: fileURLToPath(new URL('./viewer/', import.meta.url)),
    });
    for (const f of result.findings) process.stdout.write(`${formatFinding(f)}\n`);
    if (result.findings.length > 0) {
      say(
        `check failed with ${result.findings.length} error${result.findings.length === 1 ? '' : 's'}; ` +
          (result.productDir ? `wrote an error page to ${result.productDir}` : 'nothing written (no usable slug in design.json)'),
      );
      return 1;
    }
    say(`wrote ${result.productDir}`);
    return 0;
  }

  if (command === 'look') {
    const { positionals, flags } = parse(rest, ['out', 'compare', 'only']);
    if (positionals.length !== 1) throw new UsageError('look needs exactly one <repo>');
    const repo = requireDir(positionals[0] ?? '', 'repo');
    const out = flags.get('out');
    if (out === undefined) throw new UsageError('look needs --out <dir>');
    const compare = flags.get('compare');
    if (compare !== undefined) requireDir(compare, '--compare');
    const only = flags.get('only')?.split(',').map((s) => s.trim()).filter(Boolean);
    const browser = findBrowser();
    if (browser === null) {
      const named = process.env[BROWSER_VARIABLE];
      say(named ? `${BROWSER_VARIABLE} names ${named}, which isn't there` : `no browser found to take pictures with; install Chrome, Edge or Chromium, or name one in ${BROWSER_VARIABLE}`);
      return 2;
    }
    const r = await look({ repo, out, ...(compare === undefined ? {} : { compare }), ...(only ? { only } : {}) }, browser);
    for (const f of r.findings) process.stdout.write(`${formatFinding(f)}\n`);
    if (r.findings.length > 0) {
      say(`${r.findings.length} error${r.findings.length === 1 ? '' : 's'}; no pictures taken`);
      return 1;
    }
    for (const p of r.problems) process.stdout.write(`${p}\n`);
    for (const c of r.compared) if (!c.same) process.stdout.write(`${c.name}: ${c.text}\n`);
    const pictures = `${r.pictures.length} picture${r.pictures.length === 1 ? '' : 's'}`;
    if (r.long.length > 0) say(`longer than its window, which is right for a page that scrolls and wrong for an image: ${r.long.join('; ')}`);
    if (compare !== undefined) say(`${r.compared.filter((c) => c.same).length} of ${pictures} the same as in ${compare}`);
    say(`${pictures} saved in ${out}${r.problems.length === 0 ? '; nothing is cut off. Now look at them' : `; ${r.problems.length} thing${r.problems.length === 1 ? '' : 's'} to fix`}`);
    return r.problems.length > 0 || r.compared.some((c) => !c.same) ? 1 : 0;
  }

  if (command === 'hub') {
    const { positionals, flags } = parse(rest, ['out', 'title', 'reviews']);
    if (positionals.length > 0) throw new UsageError('hub takes no positional arguments');
    const out = flags.get('out');
    const title = flags.get('title');
    if (out === undefined || title === undefined) throw new UsageError('hub needs --out <dir> and --title <text>');
    requireDir(out, '--out');
    const reviews = reviewsFrom(flags.get('reviews'));
    const result = buildHub(out, title, {
      viewerAssets: fileURLToPath(new URL('./viewer/', import.meta.url)),
      version: TOOL_VERSION,
      ...(reviews === undefined ? {} : { reviews }),
    });
    say(`wrote ${result.path} with ${result.products.length} product${result.products.length === 1 ? '' : 's'}`);
    return 0;
  }

  throw new UsageError(`unknown command "${command}"`);
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) {
    say(`${e.message}\n`);
    process.stderr.write(USAGE);
  } else {
    say(e instanceof Error ? (e.stack ?? e.message) : String(e));
  }
  process.exitCode = 2;
}
