import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { checkRepo } from '../src/check/index.ts';
import { PAGE_BUDGET, expandPiece, parseTemplate, type Scope } from '../src/pieces/template.ts';
import type { Page, Project } from '../src/pieces/project.ts';
import { FAIL, PIECES, cleanup, copyPass, materialise, readFailFixture, runCli, tempDir } from './helpers.ts';

after(cleanup);

interface Given {
  own?: Scope;
  content?: Scope;
  state?: string;
  versions?: Record<string, string>;
  pieces?: Record<string, string>;
}

/** Expands one template and returns its HTML with the problems found on the way. */
function expanded(src: string, given: Given = {}): { html: string; problems: string[] } {
  const templates = new Map(Object.entries({ ...given.pieces, page: src }).map(([k, v]) => [k, parseTemplate(v)]));
  const problems = [...templates.values()].flatMap((t) => t.errors.map((e) => e.message));
  const html = expandPiece('page', given.own ?? {}, {
    versions: given.versions ?? {},
    state: given.state ?? 'normal',
    content: given.content ?? {},
    template: (name) => templates.get(name) ?? null,
    problem: (piece, _, rule) => void problems.push(`${piece} ${rule}`),
    used: () => undefined,
    budget: PAGE_BUDGET,
  });
  return { html, problems };
}

/** The HTML of a template that must expand without problems. */
function html(src: string, given: Given = {}): string {
  const r = expanded(src, given);
  assert.deepEqual(r.problems, []);
  return r.html;
}

function project(repo: string): Project {
  const { findings, project: p } = checkRepo(repo);
  assert.deepEqual(findings, []);
  assert.ok(p);
  return p;
}

function page(p: Project, path: string): Page {
  const found = p.pages.find((x) => x.path === `pages/${path}.html`);
  assert.ok(found, `no page ${path}; there are ${p.pages.map((x) => x.path).join(', ')}`);
  return found;
}

describe('the template language', () => {
  test('places words, numbers and list items', () => {
    const content = { shop: { name: 'Corner', tables: 12 }, days: ['Mon', 'Tue'], menu: [{ name: 'Tea', price: 2 }, { name: 'Bun', price: 3 }] };
    assert.equal(html('<p>{{shop.name}} has {{ shop.tables }}</p>', { content }), '<p>Corner has 12</p>');
    assert.equal(html('<each in="days">{{.}} </each>', { content }), 'Mon Tue ');
    assert.equal(html('<each in="menu">{{name}} {{price}} at {{shop.name}};</each>', { content }), 'Tea 2 at Corner;Bun 3 at Corner;');
  });

  test('keeps content for the states, versions and values it names', () => {
    const src = '<only state="wrong empty">A</only><only state="normal">B</only><only device="phone" state="wrong">C</only><only has="note">D</only>';
    assert.equal(html(src, { state: 'wrong', versions: { device: 'phone' } }), 'AC');
    assert.equal(html(src, { state: 'wrong', versions: { device: 'desktop' }, content: { note: 'x' } }), 'AD');
    assert.equal(html(src, { content: { note: '' } }), 'B');
  });

  test('puts pieces inside pieces, with what is written between the tags', () => {
    const pieces = {
      card: '<section><h2>{{title}}</h2>{{inside}}<piece name="badge" text="{{title}}!"/></section>',
      badge: '<b>{{text}}</b>',
      list: '<ul><each in="rows"><li>{{.}}</li></each></ul>',
    };
    const content = { word: 'Tea', days: ['Mon', 'Tue'] };
    assert.equal(
      html('<piece name="card" title="{{word}}"><piece name="card" title="In">{{word}}</piece></piece>', { pieces, content }),
      '<section><h2>Tea</h2><section><h2>In</h2>Tea<b>In!</b></section><b>Tea!</b></section>',
    );
    assert.equal(html('<piece name="list" rows="{{days}}"/>', { pieces, content }), '<ul><li>Mon</li><li>Tue</li></ul>');
  });

  test('a value given to a part does not hide a content group of the same name', () => {
    const pieces = { bar: '{{workspace}} in {{workspace.title}}' };
    assert.equal(html('<piece name="bar" workspace="Boards"/>', { pieces, content: { workspace: { title: 'Harbor' } } }), 'Boards in Harbor');
  });

  test('a part does not see the values around it', () => {
    const { problems } = expanded('<each in="menu"><piece name="row"/></each>', { pieces: { row: '{{price}}' }, content: { menu: [{ price: 2 }] } });
    assert.deepEqual(problems, ['row pieces/missing-word']);
  });

  test('a sentence in the content can hold other content', () => {
    const content = { brand: 'Corner', city: 'Porto', long: '{{brand}} of {{city}}', hello: 'Welcome to <b>{{long}}</b>.' };
    assert.equal(html('<p>{{hello}}</p>', { content }), '<p>Welcome to <b>Corner of Porto</b>.</p>');
  });

  test('a value in an attribute is text, and keeps the attribute whole', () => {
    const content = { hello: 'Say "<b>hi</b>" &amp; wave' };
    assert.equal(html('<p title="{{hello}}">{{hello}}</p>', { content }), '<p title="Say &quot;hi&quot; &amp; wave">Say "<b>hi</b>" &amp; wave</p>');
    assert.equal(html('<!-- don\'t --><p title="a > b" class="x<only state="normal"> y</only>" data-x="{{hello}}">', { content }), '<!-- don\'t --><p title="a > b" class="x y" data-x="Say &quot;hi&quot; &amp; wave">');
    assert.equal(html('<{{tag}} title="{{hello}}"></{{tag}}>', { content, own: { tag: 'a' } }), '<a title="Say &quot;hi&quot; &amp; wave"></a>');
  });

  test('a value may be missing only when it says so', () => {
    assert.equal(html('a{{note?}}b'), 'ab');
    assert.deepEqual(expanded('a{{note}}b'), { html: 'ab', problems: ['page pieces/missing-word'] });
    assert.deepEqual(expanded('{{list}}', { content: { list: ['a'] } }).problems, ['page pieces/missing-word']);
  });

  test('says what is wrong with a tag instead of guessing', () => {
    for (const src of ['<only state="a">x', 'x</each>', '<each>x</each>', '<piece/>', '<only>x</only>', '<each in="a"><only state="b"></each></only></each>', '{{a + b}}', '<piece name=logo />']) {
      assert.ok(parseTemplate(src).errors.length > 0, src);
    }
  });

  test('never evaluates anything', () => {
    const { html: out } = expanded('{{constructor?}}{{__proto__?}}{{toString?}}', { content: { a: 'x' } });
    assert.equal(out, '');
  });

  test('other tags that start the same way are ordinary HTML', () => {
    assert.equal(html('<piece-of-cake>x</piece-of-cake>'), '<piece-of-cake>x</piece-of-cake>');
  });

  test('a page that grows without end stops and says so', () => {
    const list = Array.from({ length: 1000 }, () => 'x');
    const { problems } = expanded('<each in="l"><each in="l"><each in="l">{{.}}</each></each></each>', { content: { l: list } });
    assert.ok(problems.includes('page pieces/too-many'));
  });
});

describe('a repo written as pieces', () => {
  test('expands to one page per piece, state and version', () => {
    const p = project(PIECES);
    assert.deepEqual(
      p.pages.map((x) => x.path.slice('pages/'.length, -'.html'.length)),
      [
        ...['desktop--en', 'desktop--es', 'phone--en', 'phone--es'].flatMap((v) => [`sign-in--normal--${v}`, `sign-in--wrong--${v}`]),
        ...['desktop--en', 'desktop--es', 'phone--en', 'phone--es'].flatMap((v) => [`home--normal--${v}`, `home--empty--${v}`]),
        'poster--normal--desktop--en',
        'poster--normal--desktop--es',
        'logo--normal--desktop--en',
        'card--normal--desktop--en',
      ],
    );
  });

  test('a page says its piece, state and versions, and has its size', () => {
    const p = project(PIECES);
    const wrong = page(p, 'sign-in--wrong--phone--es');
    assert.deepEqual([wrong.width, wrong.height], [390, 844]);
    assert.match(wrong.html, /<html lang="es" data-piece="sign-in" data-state="wrong" data-device="phone" data-language="es">/);
    assert.deepEqual([page(p, 'poster--normal--desktop--en').width, page(p, 'poster--normal--desktop--en').height], [600, 800]);
    assert.match(page(p, 'home--normal--desktop--en').html, /<body class="app">/);
  });

  test('a version option changes only the words it names', () => {
    const es = page(project(PIECES), 'sign-in--wrong--desktop--es').html;
    assert.match(es, /<h1>Entra en Corner Café<\/h1>/);
    assert.match(es, /Wrong email or password\./);
  });

  test('knows what each piece is made from and where its buttons lead', () => {
    const p = project(PIECES);
    assert.deepEqual(p.madeFrom, { 'sign-in': ['logo'], home: ['logo', 'card'], poster: ['logo'], logo: [], card: [] });
    assert.deepEqual(page(p, 'sign-in--normal--desktop--en').leads, [{ label: 'Sign in', to: ['home', 'sign-in:wrong'] }]);
  });

  test('a state adds its own details to the piece’s', () => {
    const p = project(PIECES);
    assert.deepEqual(page(p, 'sign-in--normal--desktop--en').details, { Purpose: 'Lets a customer into Corner Café' });
    assert.deepEqual(page(p, 'sign-in--wrong--desktop--en').details, { Purpose: 'Lets a customer into Corner Café', Note: 'The email stays, the password is emptied' });
  });

  test('a version can be for some groups only', () => {
    const repo = copyPass(PIECES);
    const design = JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as Record<string, any>;
    design.versions.device.groups = ['pages'];
    delete design.pieces.poster.only;
    design.versions.format = { label: 'Format', options: { a2: 'A2', a4: 'A4' }, groups: ['posters'] };
    design.pieces.poster.size = { a2: [600, 800], a4: [300, 400] };
    writeFileSync(join(repo, 'design.json'), JSON.stringify(design));
    const p = project(repo);
    assert.deepEqual(p.pages.filter((x) => x.piece === 'poster').map((x) => [x.path, x.width]), [['pages/poster--normal--en--a2.html', 600], ['pages/poster--normal--en--a4.html', 300], ['pages/poster--normal--es--a2.html', 600], ['pages/poster--normal--es--a4.html', 300]]);
    assert.doesNotMatch(page(p, 'poster--normal--en--a2').html, /data-device/);
    assert.equal(p.pages.filter((x) => x.piece === 'home').length, 8);
  });

  test('designSystem names groups that exist', () => {
    const repo = copyPass(PIECES);
    const design = JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as Record<string, any>;
    design.designSystem = ['posters', 'sheets'];
    writeFileSync(join(repo, 'design.json'), JSON.stringify(design));
    const { findings } = checkRepo(repo);
    assert.deepEqual(findings.map((f) => [f.rule, f.message]), [['design-json/invalid', 'group "sheets" is not in groups']]);
  });

  test('files to hand out and media templates go with the option they are for', () => {
    const repo = copyPass(PIECES);
    const design = JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as Record<string, any>;
    mkdirSync(join(repo, 'design-system/assets'), { recursive: true });
    cpSync(join(repo, 'assets/cup.svg'), join(repo, 'design-system/assets/cup.svg'));
    design.pieces.poster.download = { en: 'design-system/assets/cup.svg' };
    design.pieces.poster.frame = 'linkedin-feed-post';
    design.pieces['sign-in'].states.wrong.download = ['design-system/assets/cup.svg'];
    writeFileSync(join(repo, 'design.json'), JSON.stringify(design));
    const p = project(repo);
    assert.deepEqual(['en', 'es'].map((o) => page(p, `poster--normal--desktop--${o}`).downloads?.map((d) => [d.path, d.format])), [[['design-system/assets/cup.svg', 'SVG']], undefined]);
    assert.equal(page(p, 'poster--normal--desktop--es').frame, 'linkedin-feed-post');
    assert.deepEqual(['normal', 'wrong'].map((s) => page(p, `sign-in--${s}--phone--en`).downloads?.length), [undefined, 1]);
  });

  test('a problem in a part is reported once, in the part', () => {
    const { findings } = checkRepo(materialise(readFailFixture('pieces-colour-literal')));
    assert.deepEqual(findings.map((f) => `${f.path}:${f.line}`), ['pieces/logo.html:2']);
  });

  test('the page limit names the versions that cause it', () => {
    const { findings } = checkRepo(materialise(readFailFixture('pieces-too-many')));
    assert.match(findings[0]?.message ?? '', /Device \(2\).*Language \(2\).*Table \(400\)/);
  });

  test('a split sentence is advice and does not fail the check', () => {
    const repo = copyPass(PIECES);
    writeFileSync(join(repo, 'content.es.json'), '{ "lang": "es" }\n');
    const content = JSON.parse(readFileSync(join(repo, 'content.json'), 'utf8')) as Scope;
    writeFileSync(join(repo, 'content.json'), JSON.stringify({ ...content, opens: 'opens at eight every day' }));
    writeFileSync(join(repo, 'pieces/poster.html'), '<h1>{{poster}}</h1>\n<p><b>{{brand}}</b> {{opens}}</p>\n<piece name="logo"/>\n');
    const { findings, warnings } = checkRepo(repo);
    assert.deepEqual(findings, []);
    assert.deepEqual(warnings.map((w) => `${w.path}:${w.line} ${w.rule}`), ['pieces/poster.html:2 content/split-sentence']);
    const cli = runCli(['check', repo]);
    assert.deepEqual([cli.status, cli.stdout], [0, '']);
    assert.match(cli.stderr, /content\/split-sentence/);
  });
});

describe('building a repo written as pieces', () => {
  const out = tempDir();
  const built = runCli(['build', PIECES, '--out', out]);
  const dir = join(out, 'corner-cafe');

  test('writes every page as a plain file that needs no script', () => {
    assert.equal(built.status, 0, built.stderr);
    const written = readdirSync(join(dir, 'pages')).sort();
    const pages = project(PIECES).pages;
    assert.deepEqual(written, pages.map((p) => p.path.slice('pages/'.length)).sort());
    for (const p of pages) {
      const text = readFileSync(join(dir, p.path), 'utf8');
      assert.equal(text, p.html);
      assert.doesNotMatch(text, /<script|<only|<each|<piece[ />]|\{\{/);
    }
  });

  test('every file a page loads is in the build', () => {
    for (const p of project(PIECES).pages) {
      for (const m of p.html.matchAll(/(?:src|href)="(\.\.\/[^"]+)"/g)) assert.ok(existsSync(join(dir, 'pages', m[1] ?? '')), `${p.path} loads ${m[1]}`);
    }
  });

  test('the manifest names the project, its designs and a cover, as other boards do', () => {
    const manifest = JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(manifest.product, { name: 'Corner Café', slug: 'corner-cafe' });
    assert.equal(manifest.kind, 'board');
    assert.equal(manifest.screens, 5);
    assert.equal(manifest.frames, 20);
    assert.deepEqual(manifest.cover, { path: 'pages/sign-in--normal--desktop--en.html', viewport: { id: 'desktop', width: 1440, height: 900 } });
  });

  test('its colours and its files lead back to the project, not to a board', () => {
    const repo = copyPass(PIECES);
    mkdirSync(join(repo, 'design-system/assets'), { recursive: true });
    writeFileSync(join(repo, 'design-system/assets/cup.svg'), readFileSync(join(repo, 'assets/cup.svg')));
    const site = tempDir();
    assert.equal(runCli(['build', repo, '--out', site]).status, 0);
    for (const page of ['_overview', '_files']) {
      const html = readFileSync(join(site, 'corner-cafe', page, 'index.html'), 'utf8');
      assert.match(html, /href="\.\.\/"[^]*?Back to the project/);
      assert.doesNotMatch(html.replace(/<style[^]*?<\/style>/g, '').replace(/<[^>]*>/g, ' '), /\bboard\b|\btokens?\b(?!\.css)/i);
    }
  });

  test('a project that fails the check builds the error page, as other repos do', () => {
    const bad = join(FAIL, 'pieces-missing-word');
    assert.ok(existsSync(bad));
    const to = tempDir();
    const r = runCli(['build', materialise(readFailFixture('pieces-missing-word')), '--out', to]);
    assert.equal(r.status, 1);
    assert.match(readFileSync(join(to, 'corner-cafe', 'index.html'), 'utf8'), /pieces\/missing-word/);
  });
});
