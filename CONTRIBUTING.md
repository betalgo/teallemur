# Contributing to Teal Lemur

Thanks for helping. Bug reports, fixes and improvements are welcome.

## Before you start

- **Small fixes** (a bug, a typo, a missing test): send a pull request.
- **Anything bigger** (a new check rule, a new command or option, a change to
  the output): open an issue first, so we can agree on the change before you
  build it.
- **Security problems:** don't open an issue. Follow [SECURITY.md](SECURITY.md).

Keep each pull request to one topic. Every contribution comes in under the
[contribution terms](#contribution-terms) at the end of this page: read them
before you send a pull request.

## Run it locally

You need Node.js 24 or later.

```sh
npm ci                                      # installs dev dependencies and builds dist/
npm run typecheck                           # tsc, no emit
npm test                                    # bundles, then runs every test
node dist/cli.js check examples/harbor      # try it on the example design repo
```

## What a good change looks like

- **Tests prove behaviour,** not wording: rule IDs, output paths,
  classifications and exit codes. A test that compares a sentence breaks the
  next time someone improves the sentence.
- **A new check rule** needs a failing fixture in
  `tests/fixtures/fail/<name>/`. A test fails if a rule in
  `src/check/rules.ts` has no fixture. See the [development guide](docs/development.md) for the fixture format.
- **No runtime dependencies.** Development dependencies stay few and pinned.
  Ask in an issue before adding one.
- **Viewer pages load nothing from outside their own site:** no analytics,
  external fonts, CDNs or external scripts.
- **Docs match the code.** If you change what a command does, update the
  README or the page in `docs/` in the same pull request.
- **The viewer's look** (tokens, component styles, fonts and mark under
  `src/viewer/design/`) is copied from a private design repo, and the next sync
  overwrites hand edits. Open an issue to suggest a change to it.
- **Leave `version` in `package.json` alone.** The maintainers set it, and the
  changelog, when they release.
- **No issue-tracker IDs** such as `ABC-123` in the pull request's title,
  description, commit messages or branch name. A check fails the pull request
  when it finds one. Refer to GitHub issues and pull requests as `#123`.
  Standard names such as `UTF-8`, `ISO-8601` or `CVE-2025-1234` are fine; if
  the check flags one, say so in the pull request.

## For maintainers

Everything in this repository is public: pull requests, commits, branch names,
code comments and docs. Write them for outside contributors: no internal
ticket IDs, links, documents or people's names, and no internal repository
other than the design repo that `design-source.json` already names. To connect
a pull request to an internal ticket, add the pull request's link to the
ticket, in the tracker.

Don't merge a pull request from someone outside Betalgo unless its
contribution terms box is ticked.

## Contribution terms

These terms apply to every contribution you send to Teal Lemur: code, docs,
tests, examples or anything else.

1. **The licence.** Teal Lemur is source-available under the Functional
   Source License (FSL-1.1-MIT), in [LICENSE](LICENSE). Each version becomes
   MIT open source two years after its release.
2. **You keep your copyright.** The copyright in your contribution stays
   yours.
3. **You give Betalgo Up Ltd a licence to your contribution.** By
   contributing, you give Betalgo Up Ltd a permanent, worldwide,
   non-exclusive, royalty-free and irrevocable licence to use, copy, change,
   publish, distribute, sublicense and relicense your contribution, under
   FSL-1.1-MIT, MIT or any other terms Betalgo Up Ltd chooses, including in its
   hosted service. This licence covers your copyright and any patent of yours
   that the contribution needs.
4. **It's yours to give.** You confirm that the contribution is your own work,
   or that you have the right to submit it on these terms (for example, your
   employer's permission).
5. **How to agree.** Tick "I agree to the contribution terms in
   CONTRIBUTING.md" in the pull request template. A pull request without the
   tick isn't merged.

Changes by Betalgo itself (its people and its agents) don't need the tick.
