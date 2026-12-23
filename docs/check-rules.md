# Check rules

Rule IDs are stable; new rules get new IDs.

| Rule ID | Fails when |
|---|---|
| `design-json/missing` | `design.json` does not exist. |
| `design-json/invalid` | `design.json` is not valid JSON, does not match the schema, or repeats a viewport or flow id. |
| `layout/unknown-top-level` | A top-level file or folder is not part of the layout above. |
| `screens/bad-path` | A file under `screens/` (or an option's `screens/`) is not `<flow>/<screen>--<state>.html` in lowercase kebab-case, or `screens/_shared/` holds something other than `.css` files. |
| `screens/unknown-flow` | A folder under `screens/` is not a flow in `design.json`. |
| `html/missing-title` | A screen, component page, brand page or option screen has no `<title>`. |
| `html/missing-tokens-link` | Such a page has no relative `<link rel="stylesheet">` to `design-system/tokens.css`. |
| `html/missing-components-link` | Such a page has no relative `<link rel="stylesheet">` to `design-system/components.css`. |
| `tokens/colour-literal` | A hex colour, a colour function without `var()` (`rgb()`, `hsl()`, `oklch()`, ...), or a named colour appears outside `tokens.css`, in CSS, `<style>`, `style=""` or colour attributes such as `fill`. `transparent` and `currentColor` are allowed. |
| `tokens/font-family-literal` | A font family name appears in `font-family` or `font` outside `tokens.css`. Generic families (`sans-serif`, `monospace`, `system-ui`, ...) are allowed. |
| `urls/external-url` | An `http(s)://` or `//` URL appears in `src`, `href`, `srcset`, `poster`, `xlink:href`, `url()` or `@import`. |
| `urls/external-script` | A `<script src>` points outside the site. |
| `viewports/unknown` | `design:viewports` names a viewport that `design.json` does not define. |
| `frames/unknown` | `design:frame` names a media template the tool does not have. |
| `frames/size` | A page names a media template made for one upload size (`linkedin-profile`, `linkedin-company`) but is shown at a viewport of another size, for example because it leaves out `design:viewports`. |
| `downloads/outside-assets` | `design:download` is not a relative path to a file under `design-system/assets/` (it is absolute, external, has a query, fragment or backslash, names a folder, or points elsewhere). |
| `downloads/missing` | `design:download` names a file under `design-system/assets/` that is not in the repo. |
| `explorations/missing-readme` | An exploration folder has no `README.md`. |
| `explorations/bad-option` | An exploration has a folder other than `a`, `b`, `c` or `d`. |
| `archive/removed-without-archive` | With `--base`: a screen, component page or asset exists in the base but not in the head, and not at `archive/<folder>/<original path>`. |

A repo [written as pieces](../skills/teallemur/pieces.md) keeps the
`design-json/`, `layout/`, `tokens/`, `urls/`, `frames/` and `downloads/` rules
(the last two for `"frame"` and `"download"` in `design.json`), and has these:

| Rule ID | Fails when |
|---|---|
| `content/invalid` | A content file is not valid JSON, is not an object, or is `content.<option>.json` for an option no version has. |
| `pieces/bad-template` | A tag in a piece is incomplete, never closed or closed twice, or a piece is put inside itself. |
| `pieces/missing-word` | A piece, a content value or a detail uses a `{{name}}` that isn't there, or that is a list or a group. |
| `pieces/unknown-piece` | A `<piece>` names a piece that is not in `design.json`. |
| `pieces/unknown-version` | `<only>`, `"only"` or `"size"` names a version, an option or a state the project doesn't have. |
| `pieces/missing-size` | A piece has no size for one of its versions, and the project has none for it. |
| `pieces/missing-file` | A piece has no file, a file in `styles` doesn't exist, or a design shows a picture that isn't in `assets/` or `design-system/`. |
| `pieces/unlisted-file` | A file under `pieces/` belongs to no piece in `design.json`. |
| `pieces/too-many` | The project would expand to more than 2,000 pages, one page is longer than 10 million characters, or all pages together are longer than 150 million. |
| `connections/unknown-step` | A button, a connection, a map or a walk names a design or a state that doesn't exist, or a walk leaves its map. |
| `connections/same-place` | Two steps of a map are less than one column and one row apart. |
| `connections/nothing-leads` | A walk goes from one step to the next, but no button or connection leads there. |

The token and URL rules look at the pages the pieces expand to and report the
line in the piece, the content or the CSS that causes it. One piece of advice is
printed to stderr as a warning and never fails the check:
`content/split-sentence`, for a sentence put together from several content
values. It goes by how the words look, so it can miss one.

In a repo of screens, the token and URL rules scan `.html`, `.css` and (URL rules only) `.svg` files
under `design-system/`, `screens/` and `explorations/`. `archive/` and `docs/`
are not scanned. SVG assets may contain colour literals.
