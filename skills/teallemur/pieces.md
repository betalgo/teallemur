# Designs written as pieces

A second way to write a design repo, for any kind of design: apps, posts,
posters, logos. Everything shared is written once: words, colours, a button, a
logo. Teal Lemur makes every page from it. A person looks through the result,
clicks the buttons, and sees each update as a short list of changes.
It needs `teallemur` 0.18 or later.

Four ideas:

- **Pieces** are the things that are designed. A finished design is a piece (a
  page, a post). So is a **part** other designs are made from (a logo, a card).
- **Versions** are the ways every design can look: devices, languages, themes.
  The project names its own. **States** are the situations one design can be in:
  empty, closed, wrong password. The same page in two states is one piece.
- **Connections** are what leads to what. A button that opens a page is one.
- **Details** are facts a person should see next to a design: what it is for,
  when it goes out.

The examples below are one small project, a café that takes orders ahead.

## The folder

```text
design.json                 names, versions, and the list of pieces
content.json                the words and numbers in the designs
content.es.json             only what differs for the version option "es"
design-system/tokens.css    every colour and font, as custom properties
style.css                   ordinary CSS, using those properties
pieces/logo.html            one file per piece: only what goes in its <body>
assets/                     pictures; design-system/assets/ for fonts and files to hand out
```

`README.md`, `AGENTS.md`, `docs/`, `scripts/`, `archive/` and `.github/` may be
there too. Nothing else at the top.

## design.json

```json
{
  "schemaVersion": 2,
  "name": "Corner Café",
  "slug": "corner-cafe",
  "versions": {
    "device": { "label": "Device", "options": { "desktop": "Desktop", "phone": "Phone" }, "groups": ["pages"] },
    "format": { "label": "Format", "options": { "square": "Square", "story": "Story" }, "groups": ["posts"] },
    "language": { "label": "Language", "options": { "en": "English", "es": "Español" } }
  },
  "size": { "desktop": [1280, 800], "phone": [390, 844] },
  "groups": { "pages": "Order page", "posts": "Posts", "parts": "Parts" },
  "pieces": {
    "order": {
      "name": "Order", "group": "pages",
      "states": { "normal": "Open", "closed": { "name": "Closed", "details": { "When": "Outside opening hours" } } },
      "details": { "Purpose": "Someone orders on their way to {{brand}}" }
    },
    "placed": { "name": "Order placed", "group": "pages" },
    "post": { "name": "Order ahead", "group": "posts", "size": { "square": [1080, 1080], "story": [1080, 1920] } },
    "logo": { "name": "Logo", "group": "parts", "part": true, "size": [420, 120] },
    "item": {
      "name": "Something to order", "group": "parts", "part": true, "size": [420, 104],
      "sample": { "choice": { "name": "Flat white", "price": "€3.20" } }
    }
  },
  "connections": [{ "from": "post", "to": "order", "note": "the link in the post" }],
  "maps": {
    "first-order": {
      "name": "A first order",
      "at": { "post": [0, 0], "order": [1, 0], "order:closed": [1, 1], "placed": [2, 0] },
      "plays": [{ "name": "On the way to work", "steps": ["post", "order", "placed"] }]
    }
  }
}
```

- **`slug`** never changes once people have links to the project.
- **`versions`** apply to every design, or to those in their `groups`: a poster
  has no phone and desktop. One image in several sizes is one piece with a
  version for its formats. A design that lacks an option says which it has:
  `"only": { "language": ["en"] }`. When you add an option, look at every piece:
  the ones that don't have it need `only`.
- **`states`** belong to one piece. `normal` is the usual one, and every piece
  has it. Elsewhere a state is written `order:closed`.
- **`size`** is the window a design is shown in, in pixels: one, or one per
  option. A piece's own comes before the project's. A page may be longer than its
  window; a post or a poster may not.
- **`part`** marks what other pieces are made from. It is also shown on its own,
  once, in the first option of each version. So every part needs a `size` of its
  own, and a part that takes values needs a `sample` of them.
- **`class`** puts classes on a piece's `<body>`.
- **`connections`** are for what leads on without a button. Buttons say it
  themselves.
- **`groups`** are the project's sections, in order. Name in `designSystem` the
  ones with what the designs are made of, such as component sheets and the
  brand: `"designSystem": ["sheets", "brand"]`. A project page with more than six
  cards shows them behind one, "Design system", and the other groups behind
  another. Groups with only parts count by themselves. This needs Teal Lemur
  0.19 or newer; an older `check` refuses `designSystem`.
- **`maps`** are stories: `at` is `[column, row]`, and `plays` are walks through
  it. Each step of a walk needs a button or a connection that leads to it.
- Also possible: `"word": ["page", "pages"]`, what the project calls its designs
  (default: design, designs); `"stories"`, what it calls its maps; `"about"`, one
  line about it; `"lang"`, the language of the pages, where `"{{lang}}"` takes it
  from the content.
- **`styles`** lists the CSS files in order. Leave it out for `tokens.css`,
  `components.css` (both in `design-system/`) and `style.css`.

## content.json

```json
{
  "brand": "Corner Café",
  "order": {
    "title": "What can we make you?",
    "button": "Order for {{order.total}}",
    "total": "€6.00",
    "items": [
      { "name": "Flat white", "price": "€3.20", "note": "Oat milk, no extra charge" },
      { "name": "Cinnamon bun", "price": "€2.80" }
    ]
  },
  "placed": { "minutes": "8", "title": "Ready in {{placed.minutes}} minutes" }
}
```

## A piece

```html
<piece name="top-bar" current="orders"/>
<h1>{{order.title}}</h1>
<only state="closed"><p>{{order.closed}}</p></only>
<only state="normal">
  <ul><each in="order.items"><piece name="item" choice="{{.}}"/></each></ul>
  <button data-goes="placed order:closed">{{order.button}}</button>
</only>
<piece name="card" title="{{order.offer}}"><p>What stands here goes inside the card.</p></piece>
```

- **`{{order.title}}`** comes from `content.json`. `{{note?}}` may be missing.
- **`<each in="order.items">`** repeats for every item. Inside, use the item's
  own names (`{{price}}`), or `{{.}}` for the item itself.
- **`<piece name="card" title="…">`** puts another piece here. Inside
  `card.html`, `{{title}}` is what you gave it and `{{inside}}` is what you wrote
  between the tags. A part sees only the content and what its tag gives it. To
  hand over a whole item or list, give it alone: `choice="{{.}}"`, then
  `{{choice.price}}` in the part.
- **`<only state="closed">`** keeps its content for that state. It works with
  versions (`device="phone"`), with several (`state="closed empty"`) and with a
  value that may be missing (`has="choice.note"`).
- **`data-goes="placed"`** says where a button or link leads. When it can end in
  several places, list them, the usual one first. One without it does nothing.
- Pictures: `<img src="../assets/cup.svg">`.

There is nothing else: no sums, no conditions, no code. CSS can do sums:
`style="--value: {{count}}"`, then `calc(var(--value) * 2px)`.

## A new project

**The brief comes first.** For a new product, write `docs/brief.md`, ask the
person to agree it, and stop there. Write no pieces, options or colours until they
have.

Then start with the designs that were asked for and the versions the brief names,
and nothing more. Write `design.json`, the colours and fonts in
`design-system/tokens.css`, the words in `content.json`, then a file per piece.
Make a part as soon as two designs share something.

**When the brief is agreed and the direction is open,** make the options a version
of the whole project:
`"look": { "label": "Look", "options": { "a": "Paper", "b": "Board" } }`. They
differ in `style.css` (`[data-look="b"] .card { … }`), and with `<only look="b">`
where the layout does. The person switches between them on the same design. After
the pick, keep that option's CSS and layout and remove the version. Keep a picture
of each of the others in `archive/<yyyy-mm-dd>-<topic>/`, with a `README.md` that
names the pick.

## Words

- **Keep a sentence whole**, and put names in it:
  `"lede": "Ready in {{placed.minutes}} minutes."` Names in the content are always
  full names from the content. Never build a sentence from three values.
- Never write a word, a price or a date in two places. Give it a name and use it.
  A value may hold other names, so a price is one number with its look around it:
  `"price": "40"`, `"priceText": "€{{price}}"`, and in `content.de.json`
  `"priceText": "{{price}} €"`.
- `content.<option>.json` works for any option of any version, and holds only what
  differs. Groups are merged; a list there replaces the whole list.
- Content may hold simple markup such as `<b>`.

## Styling

- Each design is a page in a window of its own, so ordinary CSS works: `body`,
  `:root`, `@media`, `position: fixed`.
- What is shown is on `<html>`: `data-piece`, `data-state`, and one per version.
  `[data-piece="post"] h1 { … }`, `[data-language="es"] .title { … }`.
- For width, use `@media` as the real thing would, not `[data-device]`.
- Colours and fonts are written only in `design-system/tokens.css`.

## Images for other sites

Only when a design is one: a banner, a profile picture, a post.

- **`"download"`** names the finished file to hand out, made from the design and
  kept under `design-system/assets/`: a path, a list, or one per option
  (`{ "square": "design-system/assets/exports/ahead-square.png" }`). A state can
  have its own. The viewer shows a Download button.
- **`"frame"`** names the outline of the page it will stand on:
  `linkedin-profile`, `linkedin-company` or `linkedin-feed-post`. The viewer then
  shows the image on its own and in place, with what covers it.
- What a site covers can also be a state of the design, drawn over it, so that
  `normal` stays exactly the finished image.
- A design that moves shows its still when `prefers-reduced-motion` asks for less.
  That still is what `look` takes a picture of. Its script goes in a file:
  `<script src="../assets/snow.js"></script>`.

## Before you say you're done

1. `teallemur check .` names every mistake by file and line.
2. `teallemur look . --out ../pictures` saves a picture of every design in every
   version and lists what is cut off. **Open the pictures and look at them.** The
   list can't tell you whether something looks right. `--only order` takes just
   that piece's.
3. Ask yourself: is anything written twice? Would a new price take more than one
   edit? Which situation is missing: nothing there yet, something went wrong, a
   very long name?

**Moving designs that exist.** Take their pictures first, name them as `look`
will (`<piece>--<state>--<option>.png`), then run `look` with
`--compare <that folder>`. It says how much each picture differs, and where. Move
the old files to `archive/`; don't delete them.

**An update** is reviewed as a list of changes made from what you edited. One
edit in the right place is one line. So change the part, not the five pages that
use it, and keep one topic per pull request. A number is told by its key and by
the `name`, `title` or `label` next to it ("The price of “Flat white” is now 3.40,
was 3.20"), so give keys plain names and keep a thing's name beside its numbers.
