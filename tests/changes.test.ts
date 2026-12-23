import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { checkRepo } from '../src/check/index.ts';
import type { Manifest, ProjectChange, ProjectData } from '../src/model.ts';
import { aroundTheChange, compareProjects, single } from '../src/pieces/changes.ts';
import type { PiecesJson } from '../src/pieces/project.ts';
import { PASS, PIECES, cleanup, copyPass, runCli, tempDir } from './helpers.ts';

after(cleanup);

type Files = Record<string, string | null>;

/** The café with some files written another way; null takes a file away. */
function cafe(files: Files = {}, design: (d: PiecesJson) => void = () => undefined): string {
  const repo = copyPass(PIECES);
  const d = JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as PiecesJson;
  design(d);
  writeFileSync(join(repo, 'design.json'), JSON.stringify(d, null, 2));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    if (text === null) rmSync(join(repo, path));
    else writeFileSync(join(repo, path), text);
  }
  return repo;
}

function compare(before: string, after: string): { changes: ProjectChange[]; unseen: string[] } {
  const sides = [before, after].map((root) => {
    const { project, files, findings } = checkRepo(root);
    assert.deepEqual(findings, []);
    assert.ok(project);
    return { root, files, project };
  });
  return compareProjects(sides[0] as (typeof sides)[number], sides[1] as (typeof sides)[number]);
}

/** Each change as "kind: text", with the designs and states it shows on. */
const told = (changes: ProjectChange[]): [string, string[]][] =>
  changes.map((c) => [`${c.kind}: ${c.text}`, [...new Set(c.places.map((p) => (p.after ?? p.before ?? '').replace('pages/', '').split('--').slice(0, 2).join(':')))]]);
const edited = (path: string, from: string | RegExp, to: string): Files => {
  const text = readFileSync(join(PIECES, path), 'utf8');
  assert.notEqual(text.replace(from, to), text);
  return { [path]: text.replace(from, to) };
};

const NAMES = { home: (JSON.parse(readFileSync(join(PIECES, 'design.json'), 'utf8')) as PiecesJson).pieces['home']?.name };

describe('what an update changes', () => {
  test('nothing, when nothing changed', () => {
    assert.deepEqual(compare(cafe(), cafe()), { changes: [], unseen: [] });
  });

  test('a word is one line, on every page that says it', () => {
    const { changes } = compare(cafe(), cafe(edited('content.json', '"title": "Your orders"', '"title": "What you ordered"')));
    // The Spanish words have a title of their own, so only the English pages change.
    assert.deepEqual(told(changes), [['Words: “Your orders” is now “What you ordered”', ['home:normal', 'home:empty']]]);
    assert.ok(changes[0]?.places.every((p) => p.after?.endsWith('--en.html') && p.before === p.after));
  });

  test('a word other sentences hold is one line for all of them', () => {
    const { changes } = compare(cafe(), cafe(edited('content.json', '"brand": "Corner Café"', '"brand": "Corner"')));
    assert.deepEqual(told(changes), [['Words: “Corner Café” is now “Corner”', ['sign-in:normal', 'sign-in:wrong', 'home:normal', 'home:empty', 'poster:normal', 'logo:normal']]]);
  });

  test('a word of one version names the version', () => {
    const { changes } = compare(cafe(), cafe(edited('content.es.json', 'Entrar', 'Pasa')));
    assert.deepEqual(told(changes), [['Words: “Entrar” in Español is now “Pasa”', ['sign-in:normal', 'sign-in:wrong']]]);
  });

  test('a list that grew is one change, not one per item', () => {
    const { changes } = compare(cafe(), cafe(edited('content.json', '"orders": [', '"orders": [{ "name": "Water", "price": "1.00" },')));
    assert.deepEqual(told(changes), [['Words: The list “orders” has 3 items, had 2', ['home:normal']]]);
  });

  test('a colour is one line, on the pages whose style uses it', () => {
    const { changes } = compare(cafe(), cafe(edited('design-system/tokens.css', '#a3243b', '#1d4ed8')));
    assert.deepEqual(told(changes), [['Colour: The colour “berry” is now #1d4ed8, was #a3243b', ['sign-in:wrong']]]);
    assert.deepEqual(changes[0]?.colours, { was: '#a3243b', now: '#1d4ed8' });
  });

  test('a colour made from another changes with it', () => {
    const tokens = (berry: string): Files => ({ 'design-system/tokens.css': `:root { --paper: #fffaf2; --ink: var(--berry); --berry: ${berry}; --font: Georgia, serif; }\n` });
    const { changes } = compare(cafe(tokens('#a3243b')), cafe(tokens('#1d4ed8')));
    assert.ok(told(changes)[0]?.[1].includes('home:normal'));
  });

  test('a part that changed is one line, on every design made from it', () => {
    const { changes } = compare(cafe(), cafe(edited('pieces/logo.html', '<span class="logo">', '<span class="logo logo--big">')));
    assert.deepEqual(told(changes), [['Design: “Logo” has changed', ['sign-in:normal', 'sign-in:wrong', 'home:normal', 'home:empty', 'poster:normal', 'logo:normal']]]);
  });

  test('a button or words a design gained or lost are named', () => {
    const sheet = (from: string, to: string): Files => edited('pieces/sign-in.html', from, to);
    const link = sheet('</main>', '<a href="#" data-goes="poster">{{poster}}</a>\n</main>');
    const text = (before: Files, after: Files): string | undefined => compare(cafe(before), cafe(after)).changes[0]?.text;
    assert.equal(text({}, link), '“Sign in” has a new link: “Order ahead, skip the line”');
    assert.equal(text(link, {}), '“Sign in” no longer has the link “Order ahead, skip the line”');
    assert.equal(text({}, sheet('</main>', '<p>{{poster}}</p>\n</main>')), '“Sign in” now also says “Order ahead, skip the line”');
  });

  test('a part that came or went is one line, on every design it is on', () => {
    const star = { ...edited('pieces/home.html', /$/, '<piece name="star"/>'), ...edited('pieces/poster.html', /$/, '<piece name="star"/>'), 'pieces/star.html': '<a class="star" href="#">by betalgo</a>' };
    const [plain, starred] = [cafe(), cafe(star, (d) => void (d.pieces['star'] = { name: 'Star', group: 'parts', part: true, size: [80, 40] }))];
    const on = ['home:normal', 'home:empty', 'poster:normal'];
    assert.deepEqual(told(compare(plain, starred).changes), [['New: New part: “Star”', ['star:normal', ...on]]]);
    const { changes } = compare(starred, plain);
    assert.deepEqual(changes.map((c) => `${c.kind}: ${c.text}`), ['Gone: “Star” is gone']);
    assert.deepEqual(new Set(told(changes)[0]?.[1]), new Set(['star:normal', ...on]));
    assert.ok(changes[0]?.places.every((p) => (p.before?.startsWith('pages/star--') ? p.after === null : p.after === p.before)));
  });

  test('a design that gained a part and something else says the something else', () => {
    const files = { ...edited('pieces/home.html', /$/, '<piece name="star"/><a href="#">Help</a>'), 'pieces/star.html': '<a href="#">by betalgo</a>' };
    const { changes } = compare(cafe(), cafe(files, (d) => void (d.pieces['star'] = { name: 'Star', group: 'parts', part: true, size: [80, 40] })));
    assert.deepEqual(changes.map((c) => c.text), ['New part: “Star”', `“${NAMES.home}” has a new link: “Help”`]);
  });

  test('a class that comes with its own rules is told by the rules, any other by the design', () => {
    const dress = (d: PiecesJson): void => void ((d.pieces['home'] as { class?: string }).class += ' roomy');
    const css = readFileSync(join(PIECES, 'style.css'), 'utf8');
    assert.deepEqual(compare(cafe(), cafe({ 'style.css': `${css}\n.roomy { padding: 40px; }\n` }, dress)).changes.map((c) => c.text), ['The style everything shares has changed']);
    assert.deepEqual(compare(cafe({ 'style.css': `${css}\n.roomy { padding: 40px; }\n` }), cafe({ 'style.css': `${css}\n.roomy { padding: 40px; }\n` }, dress)).changes.map((c) => c.text), [`“${NAMES.home}” has changed`]);
  });

  test('what a style says in other ways than its values is told too', () => {
    const css = readFileSync(join(PIECES, 'style.css'), 'utf8');
    const between = (a: string, b: string): string[] => compare(cafe({ 'style.css': css + a }), cafe({ 'style.css': css + b })).changes.map((c) => c.text);
    const shared = 'The style everything shares has changed';
    assert.deepEqual(between('h1 { margin: 1px; }', 'h1 { margin: 1px !important; }'), [shared]);
    assert.deepEqual(between('h1 { margin: 1px; }\n[data-state] { margin: 2px; }\nh1 { margin: 3px; }', '[data-state] { margin: 2px; }\nh1 { margin: 3px; }\nh1 { margin: 1px; }'), [shared]);
    // Moved, but nothing it says is said by a rule it changed places with.
    assert.deepEqual(between('h1 { margin: 1px; }\nh2 { color: inherit; }', 'h2 { color: inherit; }\nh1 { margin: 1px; }'), []);
    assert.deepEqual(between('@property --x { syntax: "<length>"; inherits: true; initial-value: 0px; }', '@property --x { syntax: "<length>"; inherits: true; initial-value: 9px; }'), [shared]);
    assert.deepEqual(between('h1 { @media (min-width: 1px) { margin: 1px; } }', 'h1 { @media (min-width: 1px) { margin: 2px; } }'), [shared]);
  });

  test('an animation is told where it is played', () => {
    const css = (to: string): Files => ({ 'style.css': `${readFileSync(join(PIECES, 'style.css'), 'utf8')}@keyframes turn { from { left: 0; } to { left: ${to}; } }\n[data-piece="poster"] h1 { animation: 2s turn; }` });
    assert.deepEqual(told(compare(cafe(css('1px')), cafe(css('2px'))).changes).map(([, on]) => on), [['poster:normal']]);
  });

  test('a class that goes with its rule is told, though the words stay the same', () => {
    const style = `${readFileSync(join(PIECES, 'style.css'), 'utf8')}`;
    const roomy = (d: PiecesJson): void => void ((d.pieces['home'] as { class?: string }).class += ' roomy');
    assert.deepEqual(compare(cafe({ 'style.css': `${style}.roomy { margin: 9px; }` }, roomy), cafe()).changes.map((c) => c.text), ['The style everything shares has changed']);
  });

  test('where a design is shown in use, and what it hands out, are told', () => {
    const own = (more: object) => (d: PiecesJson): void => void Object.assign(d.pieces['poster'] ?? {}, { size: [1080, 1350] }, more);
    const files = { 'design-system/assets/a.png': 'a' };
    assert.deepEqual(compare(cafe(files, own({})), cafe(files, own({ frame: 'linkedin-feed-post', download: 'design-system/assets/a.png' }))).changes.map((c) => [c.text, c.was, c.now]), [
      ['Where “Window poster” is shown in use has changed', null, 'linkedin-feed-post'],
      ['The files to download for “Window poster” have changed', null, 'design-system/assets/a.png'],
    ]);
  });

  test('a section with another name is one line, not one for each design in it', () => {
    const { changes } = compare(cafe(), cafe({}, (d) => void (d.groups = Object.fromEntries(Object.entries(d.groups).map(([g, title]) => [g, g === 'pages' ? 'Screens' : title])))));
    assert.deepEqual(changes.map((c) => [c.kind, c.now]), [['Details', 'Screens']]);
  });

  test('a version the project no longer has is gone once, and what is left is compared with its first option', () => {
    const files = { 'content.es.json': null, ...edited('content.json', '"title": "Your orders"', '"title": "What you ordered"') };
    const { changes } = compare(cafe(), cafe(files, (d) => {
      delete d.versions?.['language'];
      for (const p of Object.values(d.pieces)) delete p.only?.['language'];
    }));
    assert.deepEqual(changes.map((c) => c.text), ['The language “Español” is gone', '“Your orders” is now “What you ordered”']);
  });

  test('a number is told by its name', () => {
    const { changes } = compare(cafe(), cafe(edited('content.json', '"price": "2.80"', '"price": "2.50"')));
    assert.equal(changes[0]?.text, 'The price of “Cinnamon bun” is now 2.50, was 2.80');
  });

  test('many values of one list are one line, after the ones that stand alone', () => {
    const menu = (price: (i: number) => string, title: string): Files => {
      const content = JSON.parse(readFileSync(join(PIECES, 'content.json'), 'utf8')) as { home: { title: string; orders: unknown[] } };
      content.home = { ...content.home, title, orders: [0, 1, 2, 3].map((i) => ({ name: `Coffee ${i}`, price: price(i) })) };
      return { 'content.json': JSON.stringify(content) };
    };
    assert.deepEqual(told(compare(cafe(menu((i) => `3.${i}0`, 'Orders')), cafe(menu((i) => `4.${i}0`, 'Your orders'))).changes), [
      ['Words: “Orders” is now “Your orders”', ['home:normal', 'home:empty']],
      ['Words: 4 numbers in “orders” have changed', ['home:normal']],
    ]);
    // Three are few enough to be told one by one.
    assert.deepEqual(compare(cafe(menu((i) => `3.${i}0`, 'Orders')), cafe(menu((i) => (i ? `4.${i}0` : '3.00'), 'Orders'))).changes.map((c) => c.text), [1, 2, 3].map((i) => `The price of “Coffee ${i}” is now 4.${i}0, was 3.${i}0`));
  });

  test('a number a design only draws with is told with its list, not as something to read', () => {
    const drawn = (share: number): Files => ({
      ...edited('content.json', '"price": "2.80"', `"price": "2.80", "share": ${share}`),
      ...edited('pieces/card.html', /$/, '<each in="orders"><i style="--share: {{share?}}"></i></each>'),
    });
    assert.deepEqual(told(compare(cafe(drawn(20)), cafe(drawn(35))).changes), [['Words: 1 number in “orders” has changed', ['home:normal']]]);
  });

  test('a change in one state shows only there', () => {
    const { changes } = compare(cafe(), cafe(edited('pieces/home.html', '<p>{{home.nothing}}</p>', '<p><b>{{home.nothing}}</b></p>')));
    assert.deepEqual(told(changes), [['Design: “Home” has changed', ['home:empty']]]);
  });

  test('a rule belongs to the piece it dresses, or to everyone', () => {
    const style = (extra: string): Files => ({ 'style.css': `${readFileSync(join(PIECES, 'style.css'), 'utf8')}${extra}` });
    assert.deepEqual(told(compare(cafe(), cafe(style('.logo img { width: 40px; }'))).changes), [['Design: “Logo” looks different', ['sign-in:normal', 'sign-in:wrong', 'home:normal', 'home:empty', 'poster:normal', 'logo:normal']]]);
    assert.deepEqual(told(compare(cafe(), cafe(style('h1 { font-weight: 400; }'))).changes)[0]?.[0], 'Style: The style everything shares has changed');
    const phone = compare(cafe(), cafe(style('@media (max-width: 500px) { .card { padding: 4px; } }'))).changes;
    assert.ok(phone[0]?.places.every((p) => /--phone--/.test(p.after ?? '')) || phone[0]?.places.some((p) => p.after?.includes('card')));
  });

  test('a rule that also gets another selector has not changed for the one it had', () => {
    const before = cafe({ 'style.css': '[data-device="phone"] h1 { font-size: 24px; }\n' });
    const after = cafe({ 'style.css': ':is([data-device="phone"], [data-device="watch"]) h1 { font-size: 24px; }\n' });
    assert.deepEqual(compare(before, after).changes, []);
  });

  test('a new design, a new state and a new version each get a line, and nothing else for what they brought', () => {
    const { changes } = compare(
      cafe(),
      cafe({ 'pieces/menu.html': '<h1 class="menu">{{menu}}</h1>\n', ...edited('content.json', '"poster":', '"menu": "On the board today",\n  "poster":'), ...edited('pieces/home.html', '<only state="empty">', '<only state="late"><p>{{brand}}</p></only>\n<only state="empty">') }, (d) => {
        d.pieces.menu = { name: 'Menu', group: 'pages' };
        d.pieces.home!.states = { ...d.pieces.home!.states, late: 'After closing' };
        d.versions!.language!.options.tr = 'Türkçe';
      }),
    );
    assert.deepEqual(told(changes), [
      ['New: New page: “Menu”', ['menu:normal']],
      ['New version: New language: “Türkçe”', ['sign-in:normal', 'sign-in:wrong', 'home:normal', 'home:empty', 'home:late', 'poster:normal']],
      ['New state: “Home” has a new state: “After closing”', ['home:late']],
    ]);
    assert.ok(changes.every((c) => c.places.every((p) => p.before === null)));
  });

  test('a first version dimension leaves the pages there were unchanged', () => {
    const { changes } = compare(cafe({ 'content.es.json': null }, (d) => void delete d.versions!.language), cafe());
    assert.deepEqual(changes.map((c) => c.text), ['New language: “Español”']);
  });

  test('what is gone is shown as it was', () => {
    const { changes } = compare(cafe(), cafe({ 'pieces/poster.html': null }, (d) => {
      delete d.pieces.poster;
      d.connections = [];
      d.maps = {};
    }));
    const gone = changes.find((c) => c.text === '“Window poster” is gone');
    assert.deepEqual(gone?.places[0], { before: 'pages/poster--normal--desktop--en.html', after: null });
    assert.ok(changes.some((c) => c.text === 'The story “Getting in” is gone'));
  });

  test('details, names, sizes and stories are told with what they were', () => {
    const { changes } = compare(cafe(), cafe({}, (d) => {
      d.pieces['sign-in']!.details = { Purpose: 'Lets a regular into {{brand}}' };
      d.pieces.home!.name = 'Orders';
      d.pieces.poster!.size = [900, 1200];
      d.maps!.start!.name = 'First visit';
    }));
    const by = (text: string): ProjectChange | undefined => changes.find((c) => c.text === text);
    assert.equal(by('“Purpose” of “Sign in” has changed')?.was, 'Lets a customer into Corner Café');
    assert.ok(by('“Home” is now called “Orders”'));
    assert.ok(by('“Window poster” is now 900 × 1200, was 600 × 800'));
    assert.equal(by('The story “First visit” has changed')?.map, 'start');
    assert.equal(changes.length, 4);
  });

  test('a picture that changed is told where it shows', () => {
    const { changes } = compare(cafe(), cafe(edited('assets/cup.svg', 'M4 6h13v7', 'M4 6h12v7')));
    assert.deepEqual(told(changes)[0]?.[0], 'Picture: The picture cup.svg has changed');
    assert.ok(told(changes)[0]?.[1].includes('poster:normal'));
  });

  test('what no design shows is said too', () => {
    const { changes, unseen } = compare(cafe(edited('content.json', '"poster":', '"old": "Closed on Monday",\n  "poster":')), cafe({ ...edited('content.json', '"poster":', '"old": "Closed on Sunday",\n  "poster":'), 'README.md': '# Another readme\n' }));
    assert.deepEqual(changes, []);
    assert.deepEqual(unseen, ['“Closed on Monday” is now “Closed on Sunday”', 'README.md']);
  });

  test('every page that differs is in at least one line', () => {
    const before = cafe();
    const after = cafe({ ...edited('content.json', 'Order ahead', 'Order early'), ...edited('pieces/card.html', '<h2>', '<h2 class="big">'), ...edited('style.css', '24px', '22px'), ...edited('design-system/tokens.css', '#2b2118', '#000000') });
    const { changes } = compare(before, after);
    const told = new Set(changes.flatMap((c) => c.places.map((p) => p.after)));
    const [a, b] = [checkRepo(before).project, checkRepo(after).project];
    for (const page of b?.pages ?? []) {
      if (a?.pages.find((p) => p.path === page.path)?.html !== page.html) assert.ok(told.has(page.path), page.path);
    }
  });

  test('a language without spaces is cut where the characters part', () => {
    const [x, y] = aroundTheChange(`${'あ'.repeat(60)}前`, `${'あ'.repeat(60)}後`);
    assert.notEqual(x, y);
    assert.ok(x.length < 20);
  });

  test('long sentences are cut down to where they part', () => {
    const long = 'Install the app on the repos that hold your design. It reads them and never writes to them.';
    assert.deepEqual(aroundTheChange(long, long.replace('reads', 'only reads')), ['…design. It reads them…', '…design. It only reads them…']);
    assert.deepEqual(aroundTheChange('Members', 'People'), ['Members', 'People']);
  });

  test('a selector is written out along every way through it', () => {
    assert.deepEqual(single('.a:is(.b, .c:where(.d, .e)) .f, .g').sort(), ['.a.b .f', '.a.c.d .f', '.a.c.e .f', '.g']);
    assert.deepEqual(single('.a:not(.b)'), ['.a:not(.b)']);
  });
});

describe('a preview of a project written as pieces', () => {
  function preview(repo: string, base: string): { data: ProjectData; manifest: Manifest; dir: string } {
    const out = tempDir();
    const r = runCli(['build', repo, '--base', base, '--label', 'PR 12: A warmer red', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const dir = join(out, 'corner-cafe');
    const json = /id="dv-data">(.*?)<\/script>/s.exec(readFileSync(join(dir, 'index.html'), 'utf8'))?.[1] ?? '';
    return { data: JSON.parse(json) as ProjectData, manifest: JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8')) as Manifest, dir };
  }

  test('holds both sides, and every page it compares is there', () => {
    const { data, manifest, dir } = preview(cafe(edited('design-system/tokens.css', '#a3243b', '#1d4ed8')), cafe());
    assert.deepEqual([data.update?.name, data.update?.title], ['PR 12', 'A warmer red']);
    assert.equal(data.update?.changes.length, 1);
    for (const p of data.update?.changes.flatMap((c) => c.places) ?? []) for (const path of [p.before, p.after]) assert.ok(path && existsSync(join(dir, path)), String(path));
    assert.match(readFileSync(join(dir, '_base/design-system/tokens.css'), 'utf8'), /#a3243b/);
    assert.equal(manifest.kind, 'preview');
    assert.equal(manifest.classification?.changed.length, 4);
  });

  test('a repo that wasn’t written as pieces before says so and lists nothing', () => {
    const base = join(tempDir(), 'old');
    mkdirSync(base);
    const { data } = preview(cafe(), copyPass(PASS));
    assert.deepEqual(data.update?.changes, []);
    assert.match(data.update?.note ?? '', /writes the project as pieces/);
  });
});
