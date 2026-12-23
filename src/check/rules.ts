// Every check rule, by stable ID. IDs are part of the CLI contract: never
// rename one; add a new ID instead.

export const RULES = {
  'design-json/missing': 'design.json is missing.',
  'design-json/invalid': 'design.json is not valid JSON or does not match the schema.',
  'layout/unknown-top-level': 'A top-level entry is outside the standard layout.',
  'screens/bad-path': 'A file under screens/ is not screens/<flow>/<screen>--<state>.html or screens/_shared/<name>.css.',
  'screens/unknown-flow': 'A folder under screens/ is not a flow in design.json.',
  'html/missing-title': 'A screen, component page or brand page has no <title>.',
  'html/missing-tokens-link': 'A screen, component page or brand page does not link design-system/tokens.css.',
  'html/missing-components-link': 'A screen, component page or brand page does not link design-system/components.css.',
  'tokens/colour-literal': 'A colour literal is used outside design-system/tokens.css.',
  'tokens/font-family-literal': 'A font family name is used outside design-system/tokens.css.',
  'urls/external-url': 'An http(s) URL is used in src, href, srcset, poster or url().',
  'urls/external-script': 'A <script src> loads an external script.',
  'viewports/unknown': 'A design:viewports value names a viewport that design.json does not define.',
  'frames/unknown': 'A design:frame value names a media template that the tool does not have.',
  'frames/size': 'A page names a media template for one upload size but is shown at another size.',
  'downloads/outside-assets': 'A design:download value does not name a file under design-system/assets/.',
  'downloads/missing': 'A design:download value names a file that is not in the repo.',
  'explorations/missing-readme': 'An exploration has no README.md.',
  'explorations/bad-option': 'An exploration has an option folder other than a, b, c or d.',
  'archive/removed-without-archive': 'A screen, component page or asset in the base is missing in the head and was not moved to archive/.',

  // A repo written as pieces (schemaVersion 2).
  'content/invalid': 'A content file is not valid JSON, is not an object, or names an option no version has.',
  'pieces/bad-template': 'A piece has a tag that is incomplete, never closed or closed twice, or is put inside itself.',
  'pieces/missing-word': 'A piece, the content or a detail uses a name the content does not have.',
  'pieces/unknown-piece': 'A <piece> names a piece that design.json does not list.',
  'pieces/unknown-version': 'A version, option or state is named that the project does not define.',
  'pieces/missing-size': 'A piece has no size for one of its versions.',
  'pieces/missing-file': 'A piece, a stylesheet or a picture a design shows is not in the repo.',
  'pieces/unlisted-file': 'A file under pieces/ does not belong to a piece in design.json.',
  'pieces/too-many': 'The project would expand to more pages than the tool builds, or one page is far too long.',
  'connections/unknown-step': 'A button, a connection, a map or a walk names a design or state that does not exist.',
  'connections/same-place': 'Two steps of a map stand on the same place.',
  'connections/nothing-leads': 'A walk goes from one step to another that no button or connection leads to.',
} as const;

/** Advice, by stable ID. It is printed but never fails the check. */
export const WARNINGS = {
  'content/split-sentence': 'A sentence is split over several content values.',
} as const;

export type RuleId = keyof typeof RULES;
