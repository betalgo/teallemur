import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { parseHTML } from 'linkedom';
import { buildProduct } from '../src/build/index.ts';
import type { ProjectData } from '../src/model.ts';
import { doorSizes, mapLinks, pageFor, placeHash, readPlace, search, shelves, stepName, versionsOf } from '../src/viewer/places.ts';
import { mountProject } from '../src/viewer/project.ts';
import { PIECES, ROOT, cleanup, copyPass, tempDir } from './helpers.ts';

after(cleanup);

/** The viewer's data as the build writes it into the page. */
function built(options: { framed?: boolean; reviews?: boolean; repo?: string; base?: string } = {}): ProjectData {
  const out = tempDir();
  const review = { product: 'corner-cafe', title: 'A warmer red', number: 7, url: 'https://example.com/pull/7', previewUrl: 'https://example.com/preview', updatedAt: '2026-12-23T10:00:00Z' };
  const result = buildProduct({
    repo: options.repo ?? PIECES,
    out,
    ...(options.base ? { base: options.base, label: 'PR 12: A warmer red' } : {}),
    viewerAssets: join(ROOT, 'dist', 'viewer'),
    ...(options.framed ? { framed: true } : {}),
    ...(options.reviews ? { reviews: [review, { ...review, product: 'another', title: 'Not ours' }] } : {}),
  });
  assert.deepEqual(result.findings, []);
  const { document } = parseHTML(readFileSync(join(out, 'corner-cafe', 'index.html'), 'utf8'));
  return JSON.parse(document.getElementById('dv-data')?.textContent ?? '') as ProjectData;
}

/** The café with more sections than its page has room for: three of pages, and its sheets and parts. */
function many(options: Parameters<typeof built>[0] = {}): ProjectData {
  const data = built(options);
  const [first] = data.pieces;
  assert.ok(first);
  const [pages, ...rest] = data.groups;
  assert.ok(pages);
  data.groups = [pages, { id: 'menu', title: 'Menu' }, ...rest, { id: 'sheets', title: 'Component sheets', system: true }];
  data.files = { href: 'files/', count: 2, pictures: [] };
  const like = (id: string, group: string): void => {
    data.pieces.push({ ...first, id, name: id, group });
    data.pages.push(...data.pages.filter((p) => p.piece === first.id).map((p) => ({ ...p, piece: id })));
  };
  like('drinks', 'menu');
  like('food', 'menu');
  like('sheet-buttons', 'sheets');
  return data;
}

describe('places in a project', () => {
  let data: ProjectData;
  before(() => {
    data = built();
  });

  test('every design, section and the project have an address that leads back to them', () => {
    const versions = versionsOf(data, { device: 'phone', language: 'es' });
    for (const place of [{ view: 'design', piece: 'sign-in', state: 'wrong' }, { view: 'design', piece: 'home', state: 'normal' }, { view: 'group', group: 'pages' }, { view: 'maps' }, { view: 'map', map: 'start' }, { view: 'design', piece: 'sign-in', state: 'normal', walk: { map: 'start', play: 0, step: 1 } }] as const) {
      assert.deepEqual(readPlace(data, placeHash(place, versions)), { place, versions });
    }
    assert.deepEqual(readPlace(data, placeHash({ view: 'project' }, versions)).place, { view: 'project' });
  });

  test('an address nobody made opens the project, in versions that exist', () => {
    for (const hash of ['', '#', '#/nothing', '#/home:nothing', '#/group/nothing', '#/constructor', '#/%', '#/map/nothing']) {
      assert.deepEqual(readPlace(data, hash).place, { view: 'project' }, hash);
    }
    assert.deepEqual(readPlace(data, '#/home?device=watch&language=es&x=1').versions, { device: 'desktop', language: 'es' });
  });

  test('a design may be called what the viewer calls a page of its own', () => {
    const data = built();
    const [first] = data.pieces;
    assert.ok(first);
    const named = { ...data, pieces: [...data.pieces, { ...first, id: 'maps' }] };
    assert.equal(readPlace(named, '#/maps').place.view, 'design');
    assert.equal(readPlace(named, placeHash({ view: 'maps' }, {})).place.view, 'maps');
    assert.equal(readPlace(data, '#/maps').place.view, 'maps');
  });

  test('a project page has six doors at the most; with more, its sections go behind two', () => {
    assert.deepEqual(shelves(data), {});
    assert.deepEqual(readPlace(data, '#/pages/').place, { view: 'project' });
    const big = many();
    const titles = (groups?: { title: string }[]): string[] | undefined => groups?.map((g) => g.title);
    assert.deepEqual([titles(shelves(big).pages), titles(shelves(big).system)], [['Pages', 'Menu', 'Posters'], ['Parts', 'Component sheets']]);
    const versions = versionsOf(big);
    for (const shelf of ['pages', 'system'] as const) assert.deepEqual(readPlace(big, placeHash({ view: 'shelf', shelf }, versions)), { place: { view: 'shelf', shelf }, versions });
    assert.deepEqual(readPlace(big, '#/pages').place, { view: 'shelf', shelf: 'pages' });
    // A design called "pages" keeps the address without the slash.
    const [first] = big.pieces;
    assert.ok(first);
    assert.equal(readPlace({ ...big, pieces: [...big.pieces, { ...first, id: 'pages' }] }, '#/pages').place.view, 'design');
  });

  test('what designs are made of is what the project says, and every group of parts', () => {
    const system = (d: ProjectData): string[] => d.groups.filter((g) => g.system).map((g) => g.id);
    assert.deepEqual(system(data), ['parts']);
    const repo = copyPass(PIECES);
    const design = JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as Record<string, any>;
    writeFileSync(join(repo, 'design.json'), JSON.stringify({ ...design, designSystem: ['posters'] }));
    assert.deepEqual(system(built({ repo })), ['posters', 'parts']);
  });

  test('one section alone keeps its own door', () => {
    const big = many();
    const only = { ...big, groups: big.groups.map((g) => (g.id === 'pages' ? g : { ...g, system: true as const })) };
    assert.deepEqual(Object.keys(shelves(only)), ['system']);
    const { overview: _, ...plain } = big;
    const none = { ...plain, groups: [...big.groups.map((g) => ({ id: g.id, title: g.title })), { id: 'extra', title: 'Extra' }], pieces: [...big.pieces, ...big.pieces.slice(0, 1).map((p) => ({ ...p, id: 'extra', group: 'extra' }))] };
    assert.deepEqual(Object.keys(shelves(none)), ['pages']);
  });

  test('a walk counts only while its address names the page it is at', () => {
    const walk = (hash: string): unknown => (readPlace(data, hash).place as { walk?: unknown }).walk;
    assert.deepEqual(walk('#/home?play=start.0.3'), { map: 'start', play: 0, step: 3 });
    for (const hash of ['#/home?play=start.0.1', '#/home?play=start.4.0', '#/home?play=other.0.3', '#/home?play=x']) assert.equal(walk(hash), undefined, hash);
  });

  test('a map draws what its walks follow, with the words on the button', () => {
    const [map] = data.maps;
    assert.ok(map);
    assert.deepEqual(mapLinks(data, map, versionsOf(data)), [
      { from: 'poster', to: 'sign-in', label: 'the code on the poster' },
      { from: 'sign-in', to: 'sign-in:wrong', label: 'Sign in' },
      { from: 'sign-in:wrong', to: 'home', label: 'Sign in' },
    ]);
    // Without walks: everything that leads from one of its steps to another.
    assert.deepEqual(mapLinks(data, { ...map, plays: [] }, versionsOf(data)).map((l) => `${l.from} ${l.to}`).sort(), ['poster sign-in', 'sign-in home', 'sign-in sign-in:wrong', 'sign-in:wrong home']);
  });

  test('a design that does not come in a version shows its closest page', () => {
    assert.equal(pageFor(data, 'poster', 'normal', { device: 'phone', language: 'es' })?.path, 'pages/poster--normal--desktop--es.html');
    assert.equal(pageFor(data, 'home', 'empty', { device: 'phone', language: 'es' })?.path, 'pages/home--empty--phone--es.html');
    assert.equal(pageFor(data, 'home', 'nothing', {}), null);
  });

  test('a step is named by its design, and by its state alone from the same design', () => {
    assert.equal(stepName(data, 'home'), 'Home');
    assert.equal(stepName(data, 'sign-in:wrong'), 'Sign in: Wrong password');
    assert.equal(stepName(data, 'sign-in:wrong', 'sign-in'), 'Wrong password');
  });

  test('search looks at names, sections and states', () => {
    const found = (q: string): string[] => search(data, q).map((p) => p.id);
    assert.deepEqual(found('sign'), ['sign-in']);
    assert.deepEqual(found('PASSWORD pages'), ['sign-in']);
    assert.deepEqual(found('parts'), ['logo', 'card']);
    assert.deepEqual(found('nothing here'), []);
    assert.deepEqual(found('  '), []);
  });

  test('doors always fill their rows', () => {
    const width = { third: 2, half: 3, wide: 4 };
    for (const story of [false, true]) {
      for (let n = 2; n < 14; n++) {
        const sizes = doorSizes(n, story);
        assert.equal(sizes.length, n);
        assert.equal(sizes.reduce((sum, s) => sum + width[s], 0) % 6, 0, `${n} doors`);
      }
    }
  });
});

describe('the project viewer', () => {
  let app: HTMLElement;
  let win: { location: { hash: string }; dispatchEvent(e: unknown): boolean; Event: typeof Event };

  /** Mounts the real viewer in a DOM without layout, at an address. */
  function open(data: ProjectData, hash = ''): void {
    const { document, window } = parseHTML('<!doctype html><html><body><div id="app"></div></body></html>');
    window.HTMLElement.prototype.focus = () => undefined;
    Object.assign(window, { location: { hash }, history: { replaceState: (_: unknown, __: string, to: string) => void (window.location.hash = to) } });
    Object.assign(globalThis, {
      document,
      window,
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      IntersectionObserver: class {
        observe() {}
        unobserve() {}
      },
      getComputedStyle: () => ({ getPropertyValue: () => '0' }),
    });
    win = window as unknown as typeof win;
    app = document.getElementById('app') as unknown as HTMLElement;
    mountProject(data, app);
  }
  const goTo = (hash: string): void => {
    win.location.hash = hash;
    win.dispatchEvent(new win.Event('hashchange'));
  };
  const texts = (selector: string): string[] => [...app.querySelectorAll(selector)].map((el) => el.textContent.trim());
  const info = (title: string): Element | undefined => [...app.querySelectorAll('.info__part')].find((p) => p.querySelector('h2')?.textContent === title);
  const click = (selector: string, text: string): void => {
    const el = [...app.querySelectorAll(selector)].find((e) => e.textContent.trim() === text);
    assert.ok(el, `no ${selector} "${text}"`);
    el.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));
  };

  test('the project page has a door for each section the project has, and its colours', () => {
    open(built());
    assert.deepEqual(texts('.door__title'), ['Stories', 'Pages', 'Posters', 'Parts', 'Colours and type']);
    assert.deepEqual(texts('.door__meta'), ['Getting in', '2 pages', '1 page', '2 parts', '3 colours · 1 font']);
    assert.equal(app.querySelector('.review-panel'), null);
  });

  test('a project with many sections has its pages behind one door and its design system behind another', () => {
    open(many());
    assert.deepEqual(texts('.door__title'), ['Stories', 'Pages', 'Design system', 'Files']);
    assert.deepEqual(texts('.door__meta'), ['Getting in', 'Pages, Menu, Posters', 'Colours and type, Parts, Component sheets', '2 images']);
    const at = '?device=desktop&language=en';
    assert.deepEqual([...app.querySelectorAll('.door')].slice(1, 3).map((d) => d.getAttribute('href')), [`#/pages/${at}`, `#/system/${at}`]);
    goTo(`#/pages/${at}`);
    assert.equal(app.querySelector('h1')?.textContent, 'Pages');
    assert.deepEqual(texts('.door__title'), ['Pages', 'Menu', 'Posters']);
    goTo(`#/system/${at}`);
    assert.equal(app.querySelector('h1')?.textContent, 'Design system');
    assert.deepEqual(texts('.door__title'), ['Colours and type', 'Parts', 'Component sheets']);
  });

  test('a section behind a door leads back to it', () => {
    const at = '?device=desktop&language=en';
    const back = (): (string | null)[] => [...app.querySelectorAll('.dv-crumb a')].map((a) => a.getAttribute('href'));
    open(many(), `#/group/menu${at}`);
    assert.deepEqual(back(), ['#/', `#/pages/${at}`]);
    open(built(), `#/group/pages${at}`);
    assert.deepEqual(back(), ['#/']);
  });

  test('a section with one design opens it straight away', () => {
    open(built());
    const hrefs = [...app.querySelectorAll('.door')].map((d) => d.getAttribute('href'));
    assert.deepEqual(hrefs.slice(0, 3), ['#/map/start?device=desktop&language=en', '#/group/pages?device=desktop&language=en', '#/poster?device=desktop&language=en']);
  });

  test('only this project’s pull requests wait for review', () => {
    open(built({ reviews: true }));
    assert.deepEqual(texts('.review-row__title'), ['A warmer red']);
    assert.deepEqual([...app.querySelectorAll('.review-row a')].map((a) => a.getAttribute('href')), ['https://example.com/preview', 'https://example.com/pull/7']);
  });

  test('a design says its states, where its buttons lead and what it is made from', () => {
    open(built(), '#/sign-in:wrong?device=phone&language=en');
    assert.equal(app.querySelector('.dv-use__frame')?.getAttribute('src'), 'pages/sign-in--wrong--phone--en.html');
    assert.deepEqual(texts('.pick'), ['Normal', 'Wrong password']);
    assert.equal(app.querySelector('.pick[aria-pressed="true"]')?.textContent, 'Wrong password');
    assert.deepEqual(texts('.leads li > span:first-child'), ['Sign in']);
    assert.deepEqual([...(info('Where its buttons lead')?.querySelectorAll('a') ?? [])].map((a) => [a.textContent, a.getAttribute('href')]), [
      ['Home', '#/home?device=phone&language=en'],
      ['Wrong password', '#/sign-in:wrong?device=phone&language=en'],
    ]);
    assert.deepEqual([...(info('Details')?.querySelectorAll('dt') ?? [])].map((d) => d.textContent), ['Size', 'Purpose', 'Note']);
    assert.deepEqual([...(info('Made from')?.querySelectorAll('a') ?? [])].map((a) => a.textContent), ['Logo']);
  });

  test('switching a version stays on the design and does not add a step to go back over', () => {
    open(built(), '#/sign-in?device=desktop&language=en');
    click('.switcher button', 'Phone');
    assert.equal(win.location.hash, '#/sign-in?device=phone&language=en');
    assert.equal(app.querySelector('.switcher [aria-pressed="true"]')?.textContent, 'Phone');
    click('.size-menu__option', 'Español');
    assert.equal(win.location.hash, '#/sign-in?device=phone&language=es');
  });

  test('the design on screen stays until the next one has loaded', () => {
    open(built(), '#/sign-in?device=desktop&language=en');
    goTo('#/home?device=desktop&language=en');
    const frames = [...app.querySelectorAll('.dv-use__frame')];
    assert.deepEqual(frames.map((f) => f.classList.contains('is-coming')), [false, true]);
    frames[1]?.dispatchEvent(new win.Event('load'));
    assert.deepEqual([...app.querySelectorAll('.dv-use__frame')].map((f) => f.getAttribute('src')), ['pages/home--normal--desktop--en.html']);
    assert.equal(app.querySelector('.info h1')?.textContent, 'Home');
  });

  test('a design that does not come in a version says so and shows the one it has', () => {
    open(built(), '#/poster?device=phone&language=en');
    assert.match(app.querySelector('.notice')?.textContent ?? '', /no Phone version of this page\. This is Desktop\./);
    assert.equal(app.querySelector('.switcher [aria-pressed="true"]')?.textContent, 'Desktop');
    assert.deepEqual([...app.querySelectorAll('.switcher button')].map((b) => b.hasAttribute('disabled')), [false, true]);
  });

  test('a connection without a button shows on both sides', () => {
    open(built(), '#/poster');
    assert.match(info('What comes before and after')?.textContent ?? '', /After it.*Sign in.*the code on the poster/);
    goTo('#/sign-in');
    assert.match(info('What comes before and after')?.textContent ?? '', /Before it.*Window poster/);
  });

  test('a part says where it is used and has no versions of its own', () => {
    open(built(), '#/logo');
    assert.deepEqual([...(info('Used in')?.querySelectorAll('a') ?? [])].map((a) => a.textContent), ['Sign in', 'Home', 'Window poster']);
    assert.equal(app.querySelector('.switcher, .size-menu'), null);
  });

  test('an image has its file to download, and shows in the outline of its site', () => {
    const repo = copyPass(PIECES);
    const design = JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as Record<string, any>;
    mkdirSync(join(repo, 'design-system/assets'), { recursive: true });
    writeFileSync(join(repo, 'design-system/assets/order ahead.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"/>');
    Object.assign(design.pieces.poster, { download: 'design-system/assets/order ahead.svg', frame: 'linkedin-feed-post' });
    writeFileSync(join(repo, 'design.json'), JSON.stringify(design));
    open(built({ repo }), '#/poster');
    const link = app.querySelector('.dv-downloads a');
    assert.deepEqual([link?.textContent, link?.getAttribute('href'), link?.getAttribute('download')], ['Download SVG', 'design-system/assets/order%20ahead.svg', 'order ahead.svg']);
    click('.pick', 'LinkedIn feed post, on a phone');
    assert.match(win.location.hash, /on=phone/);
    assert.equal(app.querySelector('.outline')?.getAttribute('data-outline'), 'linkedin-feed-post-phone');
    click('.pick', 'On its own');
    assert.equal(app.querySelector('.outline'), null);
  });

  test('nothing in the viewer approves, edits or decides', () => {
    for (const hash of ['', '#/group/pages', '#/sign-in', '#/logo', '#/map/start', '#/home?play=start.0.3']) {
      open(built({ reviews: true }), hash);
      assert.deepEqual(texts('button, a').filter((t) => /approve|edit|choose|accept|reject|comment/i.test(t)), []);
    }
  });

  test('a map has every step in its place, its ways on for phones, and its walks', () => {
    open(built(), '#/map/start?device=phone&language=en');
    assert.deepEqual(texts('.dv-map__name'), ['Window poster', 'Sign in', 'Sign inWrong password', 'Home']);
    assert.deepEqual([...app.querySelectorAll('.dv-map iframe')].map((f) => f.getAttribute('src')), ['poster--normal--desktop--en', 'sign-in--normal--phone--en', 'sign-in--wrong--phone--en', 'home--normal--phone--en'].map((p) => `pages/${p}.html`));
    assert.deepEqual(texts('.map__exits a'), ['the code on the posterSign in', 'Sign inWrong password', 'Sign inHome']);
    assert.equal(app.querySelectorAll('.map__line').length, 3);
    assert.equal(app.querySelector('.dv-plays a')?.getAttribute('href'), '#/poster?device=phone&language=en&play=start.0.0');
  });

  test('in a story the bar says where it is, and next and back move along it', () => {
    open(built(), '#/sign-in?device=phone&language=en&play=start.0.1');
    const now = (): string | undefined => app.querySelector('.play-bar [aria-current="step"]')?.textContent;
    assert.equal(now(), 'Sign in, 2 of 4');
    assert.equal(app.querySelectorAll('.dv-crumb a')[1]?.textContent, 'Getting in');
    app.querySelector('[data-key="walk:on"]')?.dispatchEvent(new win.Event('click'));
    assert.equal(win.location.hash, '#/sign-in:wrong?device=phone&language=en&play=start.0.2');
    app.querySelector('[data-key="walk:on"]')?.dispatchEvent(new win.Event('click'));
    assert.equal(now(), 'Home, 4 of 4');
    assert.ok(app.querySelector('[data-key="walk:on"]')?.hasAttribute('disabled'));
    app.querySelector('[data-key="walk:back"]')?.dispatchEvent(new win.Event('click'));
    assert.equal(win.location.hash, '#/sign-in:wrong?device=phone&language=en&play=start.0.2');
    goTo('#/home');
    assert.equal(app.querySelector('.play-bar'), null);
  });

  /** The café with a warmer red, "Your orders" renamed and the poster new, against the café before that. */
  function update(): ProjectData {
    const [base, repo] = [copyPass(PIECES), copyPass(PIECES)];
    const write = (root: string, file: string, change: (text: string) => string): void => writeFileSync(join(root, file), change(readFileSync(join(root, file), 'utf8')));
    write(repo, 'design-system/tokens.css', (s) => s.replace('#a3243b', '#d4402b'));
    write(repo, 'content.json', (s) => s.replace('Your orders', 'What you ordered'));
    write(repo, 'design.json', (s) => s.replace('"empty": "Nothing ordered yet"', '"empty": "Nothing ordered yet", "late": "After closing"'));
    return built({ base, repo });
  }

  test('a preview opens on the list of changes, the first one shown before and after', () => {
    open(update());
    assert.equal(app.querySelector('.dv-update h1')?.textContent, 'A warmer red');
    assert.equal(app.querySelector('.dv-update__meta')?.textContent, '3 changes on 2 pages');
    assert.equal(app.querySelector('.dv-update__foot a')?.textContent, 'Open the project with this update');
    assert.deepEqual(texts('.pick__name'), ['“Home” has a new state: “After closing”', 'The colour “berry” is now #d4402b, was #a3243b', '“Your orders” is now “What you ordered”']);
    assert.deepEqual(texts('.pick__meta'), ['New state · 1 page', 'Colour · 1 page', 'Words · 1 page']);
    assert.deepEqual(texts('.dv-place .compare-side__label'), ['New']);
  });

  test('choosing a change shows the places it appears, before and after', () => {
    open(update(), '#/update/3');
    assert.deepEqual(texts('.dv-place h3'), ['Home', 'Home: Nothing ordered yet', 'Home: After closing'].slice(0, 2));
    assert.deepEqual(texts('.dv-place:first-of-type .compare-side__label'), ['Before', 'After']);
    click('.pick', 'The colour “berry” is now #d4402b, was #a3243bColour · 1 page');
    assert.equal(win.location.hash, '#/update/2?device=desktop&language=en');
    assert.deepEqual(texts('.dv-place h3'), ['Sign in: Wrong password']);
    assert.equal(app.querySelectorAll('.dv-chip').length, 2);
    click('.dv-update__on .switcher button', 'Overlay');
    assert.ok(app.querySelector('.dv-overlay input[type="range"]'));
  });

  test('a new part is shown first, then the designs it is on', () => {
    const [base, repo] = [copyPass(PIECES), copyPass(PIECES)];
    writeFileSync(join(repo, 'pieces/star.html'), '<a href="#">by betalgo</a>');
    writeFileSync(join(repo, 'pieces/home.html'), `${readFileSync(join(repo, 'pieces/home.html'), 'utf8')}<piece name="star"/>`);
    const design = JSON.parse(readFileSync(join(repo, 'design.json'), 'utf8')) as { pieces: Record<string, unknown> };
    design.pieces['star'] = { name: 'Star', group: 'parts', part: true, size: [80, 40] };
    writeFileSync(join(repo, 'design.json'), JSON.stringify(design));
    open(built({ base, repo }));
    assert.deepEqual(texts('.pick'), ['New part: “Star”New · 1 page']);
    assert.deepEqual(texts('.dv-place h3'), ['Star', 'Home', 'Home: Nothing ordered yet']);
    assert.deepEqual(texts('.dv-place .compare-side__label'), ['New', 'Before', 'After', 'Before', 'After']);
  });

  test('the whole project can be used as it is now, or with the update', () => {
    open(update(), '#/home');
    assert.equal(app.querySelector('.dv-use__frame')?.getAttribute('src'), 'pages/home--normal--desktop--en.html');
    assert.deepEqual([...app.querySelectorAll('.dv-here a')].map((a) => a.textContent), ['“Home” has a new state: “After closing”', '“Your orders” is now “What you ordered”']);
    click('.size-menu__option', 'Now');
    assert.equal(win.location.hash, '#/home?device=desktop&language=en&now=1');
    assert.deepEqual([...app.querySelectorAll('.dv-use__frame')].pop()?.getAttribute('src'), '_base/pages/home--normal--desktop--en.html');
    assert.deepEqual(texts('.pick'), ['Normal', 'Nothing ordered yet']);
    assert.ok([...app.querySelectorAll('.dv-crumb a, .leads a, .parts a')].every((a) => /now=1/.test(a.getAttribute('href') ?? '')));
  });

  test('a design that is new cannot be shown as it is now', () => {
    open(update(), '#/home:late');
    const now = [...app.querySelectorAll('.size-menu__option')].find((o) => o.textContent.trim() === 'Now');
    assert.ok(now?.hasAttribute('disabled'));
  });

  test('framed, the bar leaves out the mark and name', () => {
    open(built({ framed: true }), '#/sign-in');
    assert.ok(app.querySelector('.top-bar--in-app'));
    assert.equal(app.querySelector('.lockup'), null);
    open(built(), '#/sign-in');
    assert.ok(app.querySelector('.lockup'));
  });
});
