# Changelog

What changed in each release of Teal Lemur, and what readers of its output
need to update. Releases are semver tags.

## 0.19.0

A big project's page is calmer. It showed one card for every section; now it
shows six at the most.

- **With more than six cards,** the groups go behind one card, named with the
  project's `word`, such as "Pages", and what the designs are made of behind
  another, "Design system": colours and type, component sheets, the brand,
  parts. Each opens a page with one card per section. Smaller projects look as
  they did.
- **`designSystem`,** a new optional field of a `design.json` written as
  pieces, names the groups with what the designs are made of, such as
  `["sheets", "brand"]`. Groups with only parts always count. Older versions
  refuse the field, so move your `TEALLEMUR` pin before you use it.
- **A card keeps its picture inside its edge.** A long list of names pushed it
  out of view at laptop width.
- **An update's page** says "Open the project with this update" on its button.
- **`check` and `build` work in a git worktree,** where `.git` is a file.
- **The agent skill** starts a new design repo as pieces.

Commands, options and the manifest do not change. Every address of a project's
pages still works; `#/pages/` and `#/system/` are new.

## 0.18.1

In a project's top bar, names are cut only where there is no room for them.

Commands, the output, the manifest and `check` do not change.

## 0.18.0

**This release has a security fix.** A `design.json` made to do harm could make
`build` empty and write a folder outside the output folder, and a link in a
repo could show a file from outside it. Update if you build repos from people
you don't know.

A design repo can now be written as **pieces**: small HTML templates, words in
`content.json`, and a `design.json` with `"schemaVersion": 2` that names the
designs, their states and versions, and what leads to what. A word, a logo or
a colour is written once, however many designs show it. `build` expands the
pieces into plain static pages and never runs code from the repo. Read
[the guide](skills/teallemur/pieces.md), and copy
[examples/corner-cafe](examples/corner-cafe/) to start.

For a repo written as pieces, the viewer shows:

- **a page for the project,** with a way in to each section, its colours and
  its files, and open pull requests first;
- **designs you can use:** a button leads to the design it opens. Beside the
  design are its states, details, finished files to download, and what it is
  made from;
- **stories as maps,** with a line from each button to the page it opens. A
  story can be played;
- **a preview as a short list of changes.** Each change is one line, however
  many designs it shows on, with every place before and after.

See [the viewer](docs/viewer.md#a-project-written-as-pieces).

`teallemur look <repo> --out <dir>` is new. It saves a picture of every design,
lists text that is cut off, and with `--compare` says how much each picture
differs from an older one. It works for both kinds of repo and needs Chrome,
Edge or Chromium. See [`look`](docs/commands.md#look).

Repos with `"schemaVersion": 1` check and build as before, and their boards,
previews and manifest do not change.

## 0.17.0

`build` has two new options, `--commit <sha>` and `--base-commit <sha>`, that
name the commits it builds: the repo's, and the `--base` folder's. Use them
when a folder has no git history, such as an unpacked source archive. Without
them, a preview of such folders says "Base unknown" and "Head unknown", and a
board shows no commit. With them, every page that shows a commit, the hub card
and the manifest show the ones you name. Each takes a full SHA and wins over
the commit git reports. A commit named this way has no date (`null` in the
manifest), unless git reports the same commit. See
[`build`](docs/commands.md#build).

Without the two options, boards, previews and the manifest do not change.
`check` does not change.

The example GitHub Actions workflows in [examples/ci](examples/ci/) run on
Node 26. Teal Lemur still runs on Node 24 or later.

The README's steps for installing a release straight from GitHub work with
npm 12, which installs from git only when the project allows it.

## 0.16.0

`build` has a new option, `--framed`, for a board shown inside a page that
already shows the Teal Lemur name, so the name doesn't show twice. With it,
the top bar of every page the build writes (the board, a preview and its full
board, the design system overview, the Files page and the error page) leaves
out the Teal Lemur mark and name and is slimmer. The product name, the screen
count, the sizes, search and the **Screens** button on phones stay. See
[`build`](docs/commands.md#build).

Without `--framed`, boards and previews look as before, and the manifest and
`check` do not change.

## 0.15.0

Contributions come in under the
[contribution terms](CONTRIBUTING.md#contribution-terms) in CONTRIBUTING. To
agree to them, tick the box in the pull request template.

Commands, options, the output, the manifest and `check` do not change.

## 0.14.0

The package installs one command, `teallemur`. The earlier command names,
`designroom` and `design-viewer`, are removed: a script or workflow that still
calls either one must call `teallemur` instead, with the same commands and
options.

Two example GitHub Actions workflows in [examples/ci](examples/ci/) run Teal
Lemur for you, installed from npm at the version set in their `TEALLEMUR`
line. `design-repo.yml`, for the repo that holds your design, checks each pull
request and builds its before-and-after preview, builds the board on a push
to `main`, and needs no secret. `design-hub.yml` builds the boards of several
design repos and a hub page that lists them; for private design repos it
needs a read-only token or a GitHub App of your own. Each run uploads the site
as an artifact, and where you host it is up to you. See
[Run it in GitHub Actions](README.md#run-it-in-github-actions).

The README now points to [hosted Teal Lemur](https://teallemur.com), which
builds boards and previews for teams that would rather not run the tool
themselves.

Publishing to npm is now keyless. The release workflow signs in to npm with
trusted publishing, so no npm token is stored. As before, each version
carries a provenance statement that links it to the run that built it.

Options, the build's output, the manifest and `check` do not change.

## 0.13.1

The first release on npm: install it with `npm install --save-dev teallemur`.
Each version on npm is published by this repository's CI from a GitHub
release, with a provenance statement that links it to the run that built it.
Installing from a git tag (`github:betalgo/teallemur#v0.13.1`) still works.

The viewer ships its three fonts as WOFF2 instead of TTF: the same fonts at
less than half the size, 375 kB instead of 818 kB. In the build's output, the
font files in `_viewer/assets/fonts/` change name and format to match. Nothing
in the viewer looks different.

The example design repo [examples/harbor](examples/harbor/) now has a look of
its own, cool white and blue with sans-serif headings, instead of sharing the
viewer's paper and serif, and the README's pictures are taken again from it.

For maintainers, CI compares the viewer's design files with the commit they
are pinned to, a weekly job opens a pull request when that design changes, and
a check fails pull requests whose text carries an issue-tracker ID.

Commands, options, the manifest, the board and preview data, and `check` do
not change.

## 0.13.0

The first public release. It adds a README with screenshots, the reference in
[docs/](docs/README.md), the example design repo
[examples/harbor](examples/harbor/), and CONTRIBUTING and SECURITY notes.
Commands, options, the output, the manifest and `check` do not change.

## 0.12.1

In 0.12.1, a bug fix, each changed and added page in a preview, and each
option, shows its whole page, top to bottom, instead of only its size's
first screen, so a change low on a long page is seen by scrolling the
preview rather than by opening the focus view (see
[Preview page order](docs/viewer.md)). Before and after show at one height,
the taller page's, side by side and in the overlay. A page that fits its
size, scrolls inside its own areas or does not scroll keeps the size's
height, and board frames still show the first screen only. A part sized to
the screen (`100vh`) stays the size's screen high instead of stretching with
the taller frame, in previews and in the focus view's **Full height**.
Commands, options, the manifest, the build's output, the viewer data and
`check` do not change.

## 0.12.0

In 0.12.0 a preview shows its changed and added pages, and new or changed
options, at one size at a time instead of at every size, picked with the
board's size control in the preview's top bar (see
[Preview page order](docs/viewer.md)). It always opens at the product's main
size, `desktop` (or the first size in `design.json`); a size picked holds for
that visit only and is not stored. A page without that size shows at its
own first size. A preview of a board of own sizes shows each page at its own
size, with no size control. Preview data gains the optional `ownSizes` field
the board already had.
Commands, options, the manifest, the build's output and `check` do not change:
previews still carry every size, and deep links to any of them still work.

## 0.11.0

In 0.11.0 a board whose every screen page declares one size of its own
(`design:viewports` with one id, as for images made for other sites) shows
every page at once, each at its own size, with no size control; a board with
more than four sizes picks them in one **Size** menu instead of a row of
buttons; and Files leaves the board for a page of its own,
`<slug>/_files/index.html`, opened from a Files card next to the Overview card
and from the sidebar's Files row (see [The viewer](docs/viewer.md) and
[Downloads](docs/downloads.md)). Board data gains an optional `ownSizes` field and an
optional `filesHref` on the design system section. Commands, options, the
manifest and `check` do not change.

## 0.10.0

In 0.10.0 a page can name a ready file with
`<meta name="design:download" content="../../design-system/assets/exports/cover.png">`,
and the board, the focus view and previews show a Download button for it; the
design system ends with **Files**, every image under `design-system/assets/`
with its own Download (see [Downloads](docs/downloads.md)). Board data gains optional
`download` fields on frames, `assets` on the design system section and
`change` on previews, and `check` gains the rules `downloads/outside-assets`
and `downloads/missing`. Commands, options, output layout and the manifest do
not change.

## 0.9.0

In 0.9.0 a page can name a media template with
`<meta name="design:frame" content="linkedin-profile">`, and the board shows it
in the template's outline at desktop and phone width and on its own (see
[Media templates](docs/media-templates.md)). Board data gains an optional `frame`
field on frames, and `check` gains the rules `frames/unknown` and
`frames/size`. Commands,
options, output layout and the manifest do not change.

## 0.8.0

In 0.8.0 the viewer takes the new mark from its design repo: two amber eyes
on a teal rounded square, shown as an image of `assets/mark.svg` in its own
colours instead of a one-colour mask, and the 16 px master as the favicon.
Commands, options, output layout and the manifest do not change.

## 0.7.0

In 0.7.0 `build` and `hub` take an optional `--reviews <file>` (see
[Reviews file](docs/commands.md#reviews-file)), and board data gains an optional `reviews`
field. Nothing else changes: without the option the output is as before, and
the manifest contract stays `board.json` with `generator: "design-board"`.

## 0.6.0

In 0.6.0 the tool is renamed Teal Lemur, and the manifest contract stops
carrying the tool's name, so later renames never change it. The per-product
manifest is `board.json`, its marker is `generator: "design-board"`, and a new
`tool` field names the tool for information only. Builds write only this
manifest, and hubs read only this filename and marker. Hubs consuming 0.5.0
output (`designroom.json` with `generator: "designroom"`) must update with the
builder; there is no fallback to the old contract. The command is `teallemur`;
`designroom` and `design-viewer` still work as aliases.

The `_viewer/` asset folder and the browser sidebar storage keys stay unchanged
to preserve assets and saved preferences.

## 0.5.0

In 0.5.0 the manifest gains an optional `cover` field (read by the hub for its
thumbnails), the board data gains a `design-system` section that replaces the
separate brand and components sections, and builds write a design system
overview to `<slug>/_overview/`. The manifest's `formatVersion` stays `1`; a
0.5.0 hub lists 0.4.0 boards without thumbnails.
