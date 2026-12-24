// A project written as pieces: its own page with a door to each section, the
// sections, its stories as maps, and every design in a window of its own that
// can be used. A click on a button in a design goes where the design says it
// leads. A story can be played: the pages follow each other by themselves.

import { mediaTemplate } from '../media/templates.ts';
import type { AssetFile, Lead, ProjectChange, ProjectData, ProjectMap, ProjectPage, ProjectPiece } from '../model.ts';
import { debounce, h, icon, lockup, media, px, usingKeyboard } from './dom.ts';
import { bytesText, count, day, fileName, pixelText, prNumber } from './format.ts';
import { overlayStage, type ComparisonState } from './comparison.ts';
import { fitScale, minColumn } from './layout.ts';
import { FrameLoader } from './loader.ts';
import { outlineWith, type Width } from './media.ts';
import { asItIs, doorSizes, offered, pageFor, placeHash, readPlace, readStep, search, sectionsOf, shelves, stepName, stepOf, walkSteps, type DoorSize, type Place, type Shelf, type Versions, type Walk } from './places.ts';
import { MAX_SIZE_BUTTONS, optionMenu } from './sizemenu.ts';
import { button, goesTo, storyMap, type StoryMap } from './story-map.ts';
import { searchField } from './topbar.ts';
import { PageHeights } from './wholepage.ts';

const PHONE = '(max-width: 767px)';
const CALM = '(prefers-reduced-motion: reduce)';
/** While a story plays: how long a page is looked at before the button is shown, and how long the button is. */
const LOOK = 1300;
const PRESS = 1300;

interface Door {
  href: string;
  title: string;
  meta: string;
  picture: (room: number) => HTMLElement;
}

export function mountProject(data: ProjectData, app: HTMLElement): void {
  new ProjectViewer(data, app).start();
}

class ProjectViewer {
  private place: Place = { view: 'project' };
  private versions: Versions = {};
  private loader: FrameLoader | null = null;
  private window: DesignWindow | null = null;
  private map: StoryMap | null = null;
  private playing = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly scrolled = new Map<string, number>();
  private hash = '';
  private query = '';
  /** What is shown: the project, or in a preview the project as it is without the update. */
  private data: ProjectData;
  private readonly whole: ProjectData;
  private readonly app: HTMLElement;
  private readonly comparing: ComparisonState = { overlay: false, split: 50 };

  constructor(data: ProjectData, app: HTMLElement) {
    this.data = data;
    this.whole = data;
    this.app = app;
    const changes = data.update?.changes ?? [];
    for (const c of changes) if (c.placesOf !== undefined) c.places = changes[c.placesOf]?.places ?? [];
  }

  start(): void {
    this.app.classList.add('dv-project');
    // Going to an address sends both, one after the other; the second finds the page already there.
    const moved = (): void => {
      if (window.location.hash !== this.hash) this.render();
    };
    window.addEventListener('hashchange', moved);
    window.addEventListener('popstate', moved);
    document.addEventListener('keydown', this.onKey);
    this.render();
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const typing = (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
    if (typing) return;
    const walk = this.place.view === 'design' ? this.place.walk : undefined;
    if (walk && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      this.playing = false;
      this.walkTo(walk, walk.step + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (e.key === 'Escape' && this.place.view !== 'project') {
      e.preventDefault();
      window.location.hash = this.up();
    } else if (e.key === '/' && this.place.view === 'project') {
      e.preventDefault();
      this.focusSearch();
    }
  };
  private focusSearch: () => void = () => undefined;

  /** One level up: from a story being played to its map, from a design to its section, from there to the door it is behind or to the project. */
  private up(): string {
    if (this.place.view === 'design' && this.place.walk) return this.link({ view: 'map', map: this.place.walk.map });
    if (this.place.view === 'map' && this.data.maps.length > 1) return this.link({ view: 'maps' });
    const group = this.place.view === 'design' ? this.piece(this.place.piece)?.group : undefined;
    if (group) return this.link({ view: 'group', group });
    const shelf = this.place.view === 'group' ? this.shelfOf(this.place.group) : null;
    return this.link(shelf ? { view: 'shelf', shelf } : { view: 'project' });
  }

  private piece(id: string): ProjectPiece | undefined {
    return this.data.pieces.find((p) => p.id === id);
  }

  private get now(): boolean {
    return this.data !== this.whole;
  }

  private link(place: Place): string {
    return placeHash(place, this.versions, this.now);
  }

  private designLink(piece: string, state = 'normal'): string {
    return this.link({ view: 'design', piece, state });
  }

  private pickVersion(version: string, option: string): void {
    this.versions = { ...this.versions, [version]: option };
    // Looking at the same thing another way isn't a step to go back over.
    window.history.replaceState(null, '', this.link(this.place));
    this.render();
  }

  private render(): void {
    const hash = window.location.hash;
    const before = this.whole.update?.before;
    this.data = before && asItIs(hash) ? before : this.whole;
    const main = this.app.querySelector('main');
    if (main) this.scrolled.set(this.hash, main.scrollTop);
    const read = readPlace(this.data, hash);
    // The project's page has no versions in its address; the ones picked last stay.
    if (read.place.view !== 'project' || Object.keys(this.versions).length === 0) this.versions = read.versions;
    const sameView = main !== null && this.place.view === read.place.view;
    this.place = read.place;
    this.hash = hash;

    clearTimeout(this.timer);
    this.map?.close();
    this.map = null;
    const active = document.activeElement as HTMLElement | null;
    const key = active?.dataset?.key;
    if (this.place.view === 'design') this.design(this.place);
    else {
      this.window?.close();
      this.window = null;
      const { place } = this;
      const map = place.view === 'map' ? this.data.maps.find((m) => m.id === place.map) : undefined;
      if (place.view === 'update') this.update(place.change);
      else if (map) this.story(map);
      else if (place.view === 'group') this.group(place.group);
      else if (place.view === 'maps') this.stories();
      else if (place.view === 'shelf') this.shelf(place.shelf);
      else this.project();
    }
    const next = this.app.querySelector('main');
    if (next && next !== main) next.scrollTop = this.scrolled.get(hash) ?? 0;
    // Keeps the keyboard where it was; on another page it starts at the page.
    const again = key ? [...this.app.querySelectorAll<HTMLElement>('[data-key]')].find((el) => el.dataset.key === key) : undefined;
    const lost = active !== null && active !== document.body && !this.app.contains(active);
    if (again && !again.hasAttribute('disabled')) again.focus({ focusVisible: usingKeyboard() } as FocusOptions);
    else if (again && key?.startsWith('walk:')) this.app.querySelector<HTMLElement>('[data-key="walk:play"]')?.focus({ focusVisible: usingKeyboard() } as FocusOptions);
    else if ((!sameView && main) || lost) next?.focus({ preventScroll: true });
  }

  /** Puts a view's bars and main part on the page, dropping what the last one was loading. */
  private put(title: string, ...parts: HTMLElement[]): void {
    document.title = title === this.data.product.name ? title : `${title} · ${this.data.product.name}`;
    this.app.replaceChildren(...parts);
  }

  private newLoader(): FrameLoader {
    this.loader?.clear();
    // Every picture here is one someone looks at, however narrow it is on a phone.
    this.loader = new FrameLoader(null, '300px', 1);
    return this.loader;
  }

  // ------------------------------------------------------------- the bars

  private bar(start: HTMLElement, main: HTMLElement | null, ...end: (HTMLElement | null)[]): HTMLElement {
    const framed = this.whole.framed === true;
    const sides = this.sideMenu();
    // On phones two menus leave no room for the way back; they get a row of their own.
    const menus = [...end, sides].filter((e) => e?.classList.contains('size-menu')).length;
    return h(
      'header',
      { class: `top-bar${main ? ' top-bar--centered top-bar--board' : ''}${framed ? ' top-bar--in-app' : ''}${menus > 1 ? ' dv-bar--menus' : ''}` },
      h('div', { class: 'top-bar__start' }, framed ? null : h('a', { class: 'dv-home', attrs: { href: '#/', 'aria-label': this.data.product.name } }, lockup(true)), start),
      main ? h('div', { class: 'top-bar__center' }, main) : h('span', { class: 'top-bar__spacer' }),
      h('div', { class: 'top-bar__end' }, ...end, sides),
    );
  }

  /** In a preview: the whole project as it is now, or with the update. */
  private sideMenu(): HTMLElement | null {
    const { update } = this.whole;
    if (!update?.before || this.place.view === 'update') return null;
    const { place } = this;
    // A design that comes or goes with the update is there on one side only.
    const there = (side: ProjectData): boolean =>
      place.view === 'design' ? readStep(side, stepOf(place)) !== null : place.view === 'group' ? side.pieces.some((p) => p.group === place.group) : place.view === 'map' ? side.maps.some((m) => m.id === place.map) : place.view === 'shelf' ? shelves(side)[place.shelf] !== undefined : true;
    const sides = [{ id: 'now', name: 'Now' }, { id: 'update', name: 'With the update' }];
    const menu = optionMenu('Version', sides, this.now ? 'now' : 'update', (id) => {
      window.history.replaceState(null, '', placeHash(place.view === 'design' ? { view: 'design', piece: place.piece, state: place.state } : place, this.versions, id === 'now'));
      this.render();
    }, { disabled: (id) => !there(id === 'now' ? (update.before as ProjectData) : this.whole) }).el;
    menu.querySelector('.size-menu__button')?.setAttribute('data-key', 'side');
    return menu;
  }

  private crumbs(steps: { text: string; href: string }[], here: string): HTMLElement {
    const nav = h('nav', { class: 'crumb dv-crumb', attrs: { 'aria-label': 'In this project' } });
    steps.forEach((s, i) => {
      // On phones only the way back to the project fits beside the name.
      const extra = i > 0 ? ' desktop-only' : '';
      nav.append(h('a', { class: extra.trim(), text: s.text, attrs: { href: s.href, dir: 'auto' } }), h('span', { class: `crumb__sep${extra}`, text: '/', attrs: { 'aria-hidden': 'true' } }));
    });
    nav.append(h('b', { text: here, attrs: { dir: 'auto' } }));
    return nav;
  }

  /**
   * The project's versions: up to four options of the first as buttons in the
   * middle, the rest as menus. What isn't in `only` is greyed out.
   */
  private versionControls(only: Map<string, Set<string>>, shown: Versions = this.versions): { main: HTMLElement | null; menus: HTMLElement[] } {
    const lacks = (v: string, o: string): boolean => !only.get(v)?.has(o);
    let main: HTMLElement | null = null;
    const menus: HTMLElement[] = [];
    // A version none of these designs comes in has no control: a poster has no phone and desktop.
    const here = this.data.versions.filter((v) => v.options.length > 1 && [...(only.get(v.id) ?? [])].some(Boolean));
    here.forEach((v, i) => {
      const current = shown[v.id] ?? this.versions[v.id] ?? '';
      if (i === 0 && v.options.length <= MAX_SIZE_BUTTONS) {
        main = h('div', { class: 'switcher', attrs: { role: 'group', 'aria-label': v.label } });
        for (const o of v.options) {
          const button = h('button', { text: o.name, attrs: { type: 'button', 'aria-pressed': String(o.id === current), disabled: lacks(v.id, o.id), 'data-key': `${v.id}:${o.id}` } });
          button.addEventListener('click', () => this.pickVersion(v.id, o.id));
          main.append(button);
        }
        return;
      }
      const menu = optionMenu(v.label, v.options, current, (id) => this.pickVersion(v.id, id), { disabled: (id) => lacks(v.id, id) }).el;
      menu.querySelector('.size-menu__button')?.setAttribute('data-key', v.id);
      menus.push(menu);
    });
    return { main, menus };
  }

  // -------------------------------------------------------- the project's page

  private project(): void {
    const { name } = this.data.product;
    const what = `Search ${name}`;
    const desk = searchField(false, what);
    const phone = searchField(true, what);
    const row = h('div', { class: 'dv-search-row phone-only', attrs: { hidden: true } }, phone.el);
    const toggle = h('button', { class: 'button button--quiet button--icon phone-only', attrs: { type: 'button', 'aria-label': what, 'aria-expanded': 'false' } }, icon('search'));
    const openRow = (open: boolean): void => {
      row.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) phone.input.focus();
    };
    toggle.addEventListener('click', () => openRow(row.hidden !== false));
    this.focusSearch = () => (media(PHONE).matches ? openRow(true) : desk.input.focus());

    const wall = h('main', { class: 'dv-wall', attrs: { tabindex: -1 } });
    const fill = (): void => {
      // A search still waiting when someone leaves the page has nowhere to show.
      if (!this.app.contains(wall)) return;
      const loader = this.newLoader();
      const found = search(this.data, this.query);
      const searching = this.query.trim() !== '';
      for (const f of [desk, phone]) {
        f.status.replaceChildren(searching ? h('span', { class: 'search-field__count', text: found.length === 0 ? 'None found' : `${found.length} found` }) : f === desk ? h('kbd', { class: 'kbd', text: '/' }) : '');
      }
      if (searching) wall.replaceChildren(found.length > 0 ? this.grid(found, loader) : h('p', { class: 'dv-empty', text: `Nothing in ${name} is called that.` }));
      else wall.replaceChildren(...[this.waiting(), this.doors(loader)].filter((el): el is HTMLElement => el !== null));
    };
    const later = debounce(fill, 150);
    for (const { input } of [desk, phone]) {
      input.value = this.query;
      input.addEventListener('input', () => {
        this.query = input.value;
        for (const f of [desk, phone]) if (f.input !== input) f.input.value = input.value;
        later();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !input.value) return;
        e.preventDefault();
        this.query = '';
        for (const f of [desk, phone]) f.input.value = '';
        fill();
      });
    }

    const start = h('div', { class: 'top-bar__product' }, h('strong', { text: name }));
    this.put(name, this.bar(start, null, desk.el, toggle), row, wall);
    fill();
  }

  /** In a preview, the way back to what the update changes; otherwise the open pull requests. First on the page. */
  private waiting(): HTMLElement | null {
    const { update } = this.whole;
    if (update) {
      const row = h(
        'li',
        { class: 'review-row' },
        h('span', { class: 'review-row__product', text: update.name ?? 'Update' }),
        h('p', { class: 'review-row__title', text: update.title ?? 'What this update changes' }),
        h('span', { class: 'review-row__updated', text: this.now ? 'Not in what you see now' : this.updateSize() }),
        h('span', { class: 'review-row__actions' }, h('a', { class: 'button', text: 'See the changes', attrs: { href: placeHash({ view: 'update', change: 0 }, this.versions) } })),
      );
      return h('section', { class: 'review-panel dv-reviews', attrs: { 'data-open': 'true', 'aria-label': 'Waiting for review' } }, h('ul', { class: 'review-list' }, row));
    }
    const reviews = this.data.reviews ?? [];
    if (reviews.length === 0) return null;
    const out = (href: string, text: string, quiet: boolean): HTMLElement =>
      h('a', { class: `button${quiet ? ' button--quiet' : ''}`, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } }, text, icon('external'));
    return h(
      'section',
      { class: 'review-panel dv-reviews', attrs: { 'data-open': 'true', 'aria-labelledby': 'dv-waiting' } },
      h('div', { class: 'section-head' }, h('h2', { text: 'Waiting for review', attrs: { id: 'dv-waiting' } })),
      h(
        'ul',
        { class: 'review-list' },
        ...reviews.map((r) =>
          h(
            'li',
            { class: 'review-row' },
            h('span', { class: 'review-row__product', text: prNumber(r.number) }),
            h('p', { class: 'review-row__title', text: r.title }),
            h('span', { class: 'review-row__updated', text: r.updatedAt ? `Updated ${day(r.updatedAt)}` : '' }),
            h('span', { class: 'review-row__actions' }, r.previewUrl ? out(r.previewUrl, 'See the changes', false) : null, out(r.url, 'Pull request', true)),
          ),
        ),
      ),
    );
  }

  /** One way in per section the project has, then its colours and its files. */
  private doors(loader: FrameLoader): HTMLElement {
    const doors: Door[] = [];
    const { maps } = this.data;
    const [story] = maps;
    if (story) {
      doors.push({
        href: this.link(maps.length === 1 ? { view: 'map', map: story.id } : { view: 'maps' }),
        title: this.data.stories,
        meta: maps.map((m) => m.name).join(', '),
        picture: (room) => this.storyRow(story, room, loader),
      });
    }
    const { files } = this.data;
    const behind = shelves(this.data);
    const colours = this.colours();
    if (behind.pages || behind.system) {
      const own = (system: boolean): Door[] => this.sections(sectionsOf(this.data).filter((g) => (g.system === true) === system), loader);
      doors.push(...(behind.pages ? [this.shelfDoor('pages', behind.pages, loader)] : own(false)));
      doors.push(...(behind.system ? [this.shelfDoor('system', behind.system, loader)] : [...own(true), ...colours]));
    } else {
      doors.push(...this.sections(this.data.groups, loader), ...colours);
    }
    if (files) {
      doors.push({
        href: files.href,
        title: 'Files',
        meta: count(files.count, 'image'),
        picture: () => h('div', { class: 'door__picture dv-door-files' }, ...files.pictures.map((src) => h('img', { attrs: { src: src.split('/').map(encodeURIComponent).join('/'), alt: '', loading: 'lazy' } }))),
      });
    }
    return this.doorGrid(doors, doorSizes(doors.length, story !== undefined));
  }

  private sections(groups: ProjectData['groups'], loader: FrameLoader): Door[] {
    return groups.flatMap((g) => {
      const pieces = this.data.pieces.filter((p) => p.group === g.id);
      const [first] = pieces;
      if (!first) return [];
      return [
        {
          href: pieces.length === 1 ? this.designLink(first.id) : this.link({ view: 'group', group: g.id }),
          title: g.title,
          meta: pieces.every((p) => p.part) ? count(pieces.length, 'part') : count(pieces.length, ...this.data.word),
          picture: (room: number) => this.doorPicture(pieces, room, loader),
        },
      ];
    });
  }

  /** The door to the project's colours and type, if it has any. */
  private colours(): Door[] {
    const { overview } = this.data;
    if (!overview) return [];
    return [
      {
        href: overview.href,
        title: 'Colours and type',
        meta: [overview.colours > 0 ? count(overview.colours, 'colour') : '', overview.fontStacks.length > 0 ? count(overview.fontStacks.length, 'font') : ''].filter(Boolean).join(' · '),
        picture: () => h('div', { class: 'door__picture door__picture--flush' }, h('span', { class: 'dv-palette' }, ...overview.palette.map((c) => h('i', { style: { background: c } })))),
      },
    ];
  }

  // ---------------------------------------------- many sections behind a door

  private shelfTitle(shelf: Shelf): string {
    const [, many] = this.data.word;
    return shelf === 'system' ? 'Design system' : `${many.charAt(0).toUpperCase()}${many.slice(1)}`;
  }

  /** The door a section is behind; null when it has its own on the project page. */
  private shelfOf(group: string): Shelf | null {
    const all = shelves(this.data);
    return (['pages', 'system'] as const).find((s) => all[s]?.some((g) => g.id === group)) ?? null;
  }

  private shelfDoor(shelf: Shelf, groups: ProjectData['groups'], loader: FrameLoader): Door {
    const [colours] = shelf === 'system' ? this.colours() : [];
    const pieces = this.data.pieces.filter((p) => groups.some((g) => g.id === p.group));
    return {
      href: this.link({ view: 'shelf', shelf }),
      title: this.shelfTitle(shelf),
      meta: [...(colours ? [colours.title] : []), ...groups.map((g) => g.title)].join(', '),
      picture: colours?.picture ?? ((room) => this.doorPicture(pieces, room, loader)),
    };
  }

  private shelf(shelf: Shelf): void {
    const loader = this.newLoader();
    const title = this.shelfTitle(shelf);
    const doors = [...(shelf === 'system' ? this.colours() : []), ...this.sections(shelves(this.data)[shelf] ?? [], loader)];
    const wall = h('main', { class: 'dv-wall', attrs: { tabindex: -1 } }, h('section', null, h('div', { class: 'section-head' }, h('h1', { class: 'dv-title', text: title })), this.doorGrid(doors, doorSizes(doors.length))));
    this.put(title, this.bar(this.crumbs([{ text: this.data.product.name, href: this.link({ view: 'project' }) }], title), null), wall);
  }

  private doorGrid(doors: Door[], sizes: DoorSize[]): HTMLElement {
    return h(
      'nav',
      { class: 'door-grid dv-doors', attrs: { 'aria-label': this.data.product.name } },
      ...doors.map((d, i) => {
        const size = sizes[i] ?? 'third';
        const extra: Record<DoorSize, string> = { third: '', half: ' door--half', wide: ' door--wide' };
        const picture = d.picture(ROOM[size]);
        picture.setAttribute('aria-hidden', 'true');
        return h('a', { class: `door${extra[size]}`, attrs: { href: d.href } }, picture, h('div', { class: 'door__body' }, h('span', { class: 'door__title', text: d.title }), h('span', { class: 'door__meta', text: d.meta })));
      }),
    );
  }

  /** The section's designs side by side, as many as fit. A design too wide for the door shows in another version; one alone brings its other versions. */
  private doorPicture(pieces: ProjectPiece[], most: number, loader: FrameLoader): HTMLElement {
    const room = roomOf(most);
    const main = this.data.versions[0];
    const pages = pieces.map((p) => pageFor(this.data, p.id, 'normal', this.versions));
    const others = main ? main.options.flatMap((o) => pieces.map((p) => pageFor(this.data, p.id, 'normal', { ...this.versions, [main.id]: o.id }))) : [];
    const all = [...new Set([...pages, ...others].filter((p): p is ProjectPage => p !== null))];
    const shown: ProjectPage[] = [];
    let left = room;
    const add = (wanted: (page: ProjectPage) => boolean): void => {
      for (const page of all) {
        const width = Math.min(page.width, (page.width / page.height) * DOOR_HEIGHT);
        if (width > left || shown.includes(page) || !wanted(page)) continue;
        shown.push(page);
        left -= width + DOOR_GAP;
      }
    };
    add((page) => !shown.some((s) => s.piece === page.piece));
    if (shown.length === 1) add(() => true);
    if (shown.length === 0) shown.push(...all.slice(0, 1));
    return h(
      'div',
      { class: 'door__picture' },
      ...shown.map((page) => {
        const shot = this.shot(page, loader);
        shot.style.setProperty('--ratio', String(page.width / page.height));
        return shot;
      }),
    );
  }

  /** A story's first pages in a row, joined by lines, as many as can still be recognised. */
  private storyRow(map: ProjectMap, most: number, loader: FrameLoader): HTMLElement {
    const room = roomOf(most);
    const steps = map.plays[0]?.steps ?? [...map.at].sort((a, b) => a.column - b.column || a.row - b.row).map((a) => a.step);
    const pages = steps.flatMap((step) => {
      const at = readStep(this.data, step);
      const page = at && pageFor(this.data, at.piece, at.state, this.versions);
      return page ? [page] : [];
    });
    const joined = 26;
    let shown = pages.length;
    const height = (): number => Math.min(DOOR_HEIGHT, (room - joined * (shown - 1)) / pages.slice(0, shown).reduce((sum, p) => sum + p.width / p.height, 0));
    while (shown > 1 && height() < 64) shown--;
    const together = pages.slice(0, shown).reduce((sum, p) => sum + p.width / p.height, 0);
    return h(
      'div',
      { class: 'door__picture dv-story-row' },
      ...pages.slice(0, shown).map((page) => {
        const shot = this.shot(page, loader);
        const ratio = page.width / page.height;
        shot.style.width = `min(${Math.round(ratio * DOOR_HEIGHT)}px, (100% - ${joined * (shown - 1)}px) * ${Math.round((ratio / together) * 1000) / 1000})`;
        return shot;
      }),
    );
  }

  // -------------------------------------------------------------- stories

  private stories(): void {
    const loader = this.newLoader();
    const { stories, maps, product } = this.data;
    const doors = maps.map((m) => ({ href: this.link({ view: 'map', map: m.id }), title: m.name, meta: count(m.at.length, 'step'), picture: (room: number) => this.storyRow(m, room, loader) }));
    const wall = h('main', { class: 'dv-wall', attrs: { tabindex: -1 } }, h('section', null, h('div', { class: 'section-head' }, h('h1', { class: 'dv-title', text: stories })), this.doorGrid(doors, doors.map(() => 'half'))));
    this.put(stories, this.bar(this.crumbs([{ text: product.name, href: this.link({ view: 'project' }) }], stories), null), wall);
  }

  private story(map: ProjectMap): void {
    const { stories, maps, product } = this.data;
    const pieces = [...new Set(map.at.map((a) => readStep(this.data, a.step)?.piece ?? ''))];
    const only = new Map(this.data.versions.map((v) => [v.id, new Set(pieces.flatMap((p) => [...(offered(this.data, p).get(v.id) ?? [])]))]));
    const { main, menus } = this.versionControls(only);
    this.loader?.clear();
    const drawn = storyMap(this.data, map, this.versions, (step) => {
      const at = readStep(this.data, step);
      return at ? this.designLink(at.piece, at.state) : '#/';
    });
    this.map = drawn;
    const plays = map.plays.map((play, i) => {
      const first = readStep(this.data, play.steps[0] ?? '');
      const link = h('a', { class: `button${i === 0 ? ' button--primary' : ''}`, attrs: { href: first ? this.link({ view: 'design', ...first, walk: { map: map.id, play: i, step: 0 } }) : '#/', 'data-key': `play:${i}` } }, icon('play'), play.name);
      link.addEventListener('click', () => (this.playing = !media(CALM).matches));
      for (const [on, off] of [['pointerenter', 'pointerleave'], ['focus', 'blur']] as const) {
        link.addEventListener(on, () => drawn.highlight(i));
        link.addEventListener(off, () => drawn.highlight(null));
      }
      return link;
    });
    const head = h('div', { class: 'dv-story-head' }, h('h1', { text: map.name }), plays.length > 0 ? h('div', { class: 'dv-plays' }, ...plays) : null);
    const steps = [{ text: product.name, href: this.link({ view: 'project' }) }, ...(maps.length > 1 ? [{ text: stories, href: this.link({ view: 'maps' }) }] : [])];
    this.put(map.name, this.bar(this.crumbs(steps, map.name), main, ...menus), h('main', { class: 'dv-wall', attrs: { tabindex: -1 } }, h('section', null, head, h('div', { class: 'dv-map-scroll' }, drawn.el))));
  }

  /** Moves a walk to another of its steps. It isn't a step to go back over: Back leads to the map. */
  private walkTo(walk: Walk, step: number): void {
    const at = readStep(this.data, walkSteps(this.data, walk)[step] ?? '');
    if (!at) return;
    window.history.replaceState(null, '', this.link({ view: 'design', ...at, walk: { ...walk, step } }));
    this.render();
  }

  /** The page a walk is at is on screen: shows the button it presses next and, while it plays, presses it. */
  private walkOn(walk: Walk): void {
    clearTimeout(this.timer);
    const next = walkSteps(this.data, walk)[walk.step + 1];
    if (next === undefined) return;
    if (!this.playing) {
      this.window?.ring(next);
      return;
    }
    this.timer = setTimeout(() => {
      this.window?.ring(next);
      this.timer = setTimeout(() => this.walkTo(walk, walk.step + 1), PRESS);
    }, LOOK);
  }

  private playBar(walk: Walk): HTMLElement {
    const steps = walkSteps(this.data, walk);
    const last = walk.step === steps.length - 1;
    if (last) this.playing = false;
    const act = (key: string, props: { label?: string; disabled?: boolean }, run: () => void, ...inside: (Element | string)[]): HTMLElement => {
      const b = h('button', { class: `button${props.label ? ' button--icon' : ''}`, attrs: { type: 'button', 'aria-label': props.label, disabled: props.disabled ?? false, 'data-key': `walk:${key}` } }, ...inside);
      b.addEventListener('click', run);
      return b;
    };
    const move = (by: number) => (): void => {
      this.playing = false;
      this.walkTo(walk, walk.step + by);
    };
    const play = (): void => {
      if (last) {
        this.playing = !media(CALM).matches;
        this.walkTo(walk, 0);
        return;
      }
      this.playing = !this.playing;
      this.render();
    };
    // A long story shows the steps around this one.
    const from = steps.length > 5 ? Math.max(0, Math.min(walk.step - 1, steps.length - 4)) : 0;
    const shown = steps.length > 5 ? steps.slice(from, from + 4) : steps;
    const place = `, ${walk.step + 1} of ${steps.length}`;
    return h(
      'div',
      { class: 'play-bar', attrs: { role: 'group', 'aria-label': 'Playing a story' } },
      h('span', { class: 'play-bar__title', text: this.data.maps.find((m) => m.id === walk.map)?.plays[walk.play]?.name ?? '' }),
      h('ol', { class: 'play-bar__steps' }, ...shown.map((s, i) => h('li', { attrs: { 'aria-current': from + i === walk.step ? 'step' : null } }, h('span', null, stepName(this.data, s), from + i === walk.step ? h('span', { class: steps.length > 5 ? '' : 'dv-phone-text', text: place }) : null)))),
      h(
        'div',
        { class: 'play-bar__buttons' },
        act('back', { label: 'Previous page', disabled: walk.step === 0 }, move(-1), icon('previous')),
        act('play', {}, play, icon(this.playing ? 'pause' : 'play'), last ? 'Play again' : this.playing ? 'Pause' : 'Play'),
        act('on', { label: 'Next page', disabled: last }, move(1), icon('next')),
        h('a', { class: 'button button--quiet button--icon', attrs: { href: this.link({ view: 'map', map: walk.map }), 'aria-label': 'Stop and go back to the map' } }, icon('close')),
      ),
    );
  }

  // ------------------------------------------------------------- a section

  private group(id: string): void {
    const pieces = this.data.pieces.filter((p) => p.group === id);
    const title = this.data.groups.find((g) => g.id === id)?.title ?? id;
    const only = new Map(this.data.versions.map((v) => [v.id, new Set(pieces.flatMap((p) => [...(offered(this.data, p.id).get(v.id) ?? [])]))]));
    const { main, menus } = pieces.every((p) => p.part) ? { main: null, menus: [] } : this.versionControls(only);
    const wall = h('main', { class: 'dv-wall', attrs: { tabindex: -1 } }, this.grid(pieces, this.newLoader(), title));
    const shelf = this.shelfOf(id);
    const over = shelf ? [{ text: this.shelfTitle(shelf), href: this.link({ view: 'shelf', shelf }) }] : [];
    this.put(title, this.bar(this.crumbs([{ text: this.data.product.name, href: this.link({ view: 'project' }) }, ...over], title), main, ...menus), wall);
  }

  private grid(pieces: ProjectPiece[], loader: FrameLoader, title?: string): HTMLElement {
    const pages = pieces.map((p) => pageFor(this.data, p.id, 'normal', this.versions));
    const grid = h('div', { class: 'frame-grid dv-grid' });
    grid.style.setProperty('--dv-min', px(minColumn(Math.max(0, ...pages.map((p) => p?.width ?? 0)))));
    pieces.forEach((p, i) => {
      const page = pages[i];
      if (!page) return;
      const shot = this.shot(page, loader);
      const more = [this.instead(page), p.states.length > 1 ? count(p.states.length, 'state') : ''].filter(Boolean);
      grid.append(h('a', { class: 'step', attrs: { href: this.designLink(p.id) } }, h('span', { class: 'step__name' }, h('span', { text: p.name }), ...more.map((text) => h('span', { class: 'tag', text }))), shot));
    });
    const words: [string, string] = pieces.every((p) => p.part) ? ['part', 'parts'] : this.data.word;
    return h('section', null, title ? h('div', { class: 'section-head' }, h('h1', { class: 'dv-title', text: title }), h('span', { class: 'section-head__meta', text: count(pieces.length, ...words) })) : null, grid);
  }

  /** The versions a page shows because its design doesn't come in the ones picked, for example "Desktop". */
  private instead(page: ProjectPage): string {
    if (this.piece(page.piece)?.part) return '';
    const other = this.data.versions.filter((v) => page.versions[v.id] !== undefined && page.versions[v.id] !== this.versions[v.id]);
    return other.map((v) => v.options.find((o) => o.id === page.versions[v.id])?.name ?? '').join(', ');
  }

  /** A page's picture, drawn at its real size and scaled to its box. */
  private shot(page: ProjectPage, loader: FrameLoader): HTMLElement {
    const { width, height } = page;
    const view = h('div', { class: 'dv-view', style: { width: px(width), height: px(height) } });
    const shot = h('div', { class: 'frame__shot dv-shot', style: { 'aspect-ratio': `${width} / ${height}`, 'max-width': px(width) } }, view);
    loader.scale(shot, width);
    loader.observe(view, () => h('iframe', { class: 'dv-iframe', attrs: { src: page.path, width, height, tabindex: -1, 'aria-hidden': 'true', title: '' } }));
    return shot;
  }

  // -------------------------------------------------------------- an update

  /** The designs a change shows on; the parts it shows on when it shows on no design. */
  private changed(change: ProjectChange): ProjectPiece[] {
    const { before } = this.whole.update ?? {};
    const pages = new Map([...(before?.pages ?? []), ...this.whole.pages].map((p) => [p.path, p.piece]));
    const ids = new Set(change.places.map((p) => pages.get(p.after ?? p.before ?? '')));
    const pieces = [...this.whole.pieces, ...(before?.pieces ?? []).filter((p) => !this.whole.pieces.some((q) => q.id === p.id))].filter((p) => ids.has(p.id));
    const designs = pieces.filter((p) => !p.part);
    return designs.length > 0 ? designs : pieces;
  }

  private on(pieces: ProjectPiece[]): string {
    if (pieces.length === 0) return '';
    return pieces.every((p) => p.part) ? count(pieces.length, 'part') : count(pieces.length, ...this.whole.word);
  }

  private updateSize(): string {
    const changes = this.whole.update?.changes ?? [];
    const on = this.on([...new Set(changes.flatMap((c) => this.changed(c)))].filter((p, _, all) => !p.part || all.every((q) => q.part)));
    return `${count(changes.length, 'change')}${on ? ` on ${on}` : ''}`;
  }

  private update(at: number): void {
    const { update, product } = this.whole;
    if (!update) return;
    const loader = this.newLoader();
    const change = update.changes[at];
    const title = update.title ?? 'What changes';
    const list = update.changes.map((c, i) => {
      const pick = h('button', { class: 'pick', attrs: { type: 'button', 'aria-pressed': String(i === at), 'data-key': `change:${i}` } }, h('span', { class: 'pick__name', text: c.text }), h('span', { class: 'pick__meta', text: [c.kind, this.on(this.changed(c))].filter(Boolean).join(' · ') }));
      pick.addEventListener('click', () => {
        const list = this.app.querySelector('.dv-update__list')?.scrollTop ?? 0;
        window.history.replaceState(null, '', placeHash({ view: 'update', change: i }, this.versions));
        this.render();
        // On phones what the change looks like stands under the list, on a laptop beside it.
        if (media(PHONE).matches) this.app.querySelector('.dv-update__show')?.scrollIntoView({ block: 'start' });
        else this.app.querySelector('.dv-update__list')?.scrollTo?.(0, list);
      });
      return h('li', null, pick);
    });
    const unseen = update.unseen.length === 0 ? null : h('details', { class: 'dv-unseen' }, h('summary', { text: `${count(update.unseen.length, 'change')} that no design shows` }), h('ul', null, ...update.unseen.map((text) => h('li', { text }))));
    const side = h(
      'section',
      { class: 'dv-update__list', attrs: { 'aria-label': 'Changes' } },
      h('h1', { text: title }),
      h('p', { class: 'dv-update__meta', text: update.note ?? (update.changes.length === 0 ? 'Nothing you can see changes.' : this.updateSize()) }),
      list.length > 0 ? h('ul', { class: 'pick-list pick-list--roomy' }, ...list) : null,
      unseen,
      h('div', { class: 'dv-update__foot' }, h('a', { class: 'button', text: 'Open the project with this update', attrs: { href: '#/' } })),
    );
    const show = h('section', { class: 'dv-update__show', attrs: { 'aria-label': 'Before and after' } });
    if (change) this.changeShown(change, show, loader);
    const pages = new Set(change?.places.flatMap((p) => [p.after, p.before]) ?? []);
    const all = [...this.whole.pages, ...(update.before?.pages ?? [])].filter((p) => pages.has(p.path));
    const only = new Map(this.data.versions.map((v) => [v.id, new Set(all.map((p) => p.versions[v.id] ?? ''))]));
    const { main, menus } = this.versionControls(only);
    this.put(update.name ?? title, this.bar(this.crumbs([{ text: product.name, href: this.link({ view: 'project' }) }], update.name ?? 'Update'), main, ...menus), h('main', { class: 'dv-update', attrs: { tabindex: -1 } }, side, show));
  }

  /** One change: every place it shows, before and after, in the versions picked or the closest it shows in. */
  private changeShown(change: ProjectChange, into: HTMLElement, loader: FrameLoader): void {
    const { before } = this.whole.update ?? {};
    const pages = new Map([...(before?.pages ?? []), ...this.whole.pages].map((p) => [p.path, p]));
    const shown = this.changed(change);
    const head = h('div', { class: 'dv-update__on' }, h('h2', { text: change.text }));
    into.append(head);
    if (change.colours) {
      const chip = (colour: string | null): HTMLElement | null => (colour ? h('span', { class: 'dv-chip', style: { background: colour } }) : null);
      head.prepend(h('span', { class: 'dv-chips', attrs: { 'aria-hidden': 'true' } }, chip(change.colours.was), chip(change.colours.now)));
    }
    const places = new Map<string, { after: ProjectPage | null; before: ProjectPage | null; score: number }>();
    for (const p of change.places) {
      const [a, b] = [p.after ? (pages.get(p.after) ?? null) : null, p.before ? (pages.get(p.before) ?? null) : null];
      const page = a ?? b;
      // A part that came or went is the change itself, so it is there beside the designs it is on.
      if (!page || !(shown.some((s) => s.id === page.piece) || !a || !b)) continue;
      const score = this.data.versions.reduce((n, v) => n * 2 + (page.versions[v.id] === this.versions[v.id] ? 1 : 0), 0);
      const known = places.get(stepOf(page));
      if (!known || score > known.score) places.set(stepOf(page), { after: a, before: b, score });
    }
    if (change.was !== undefined || change.now !== undefined) {
      const side = (word: string, text: string | null | undefined): HTMLElement => h('div', { class: 'compare-side' }, h('p', { class: 'compare-side__label', text: word }), h('p', { class: 'dv-said', text: text ?? 'Nothing' }));
      into.append(h('section', { class: 'dv-place' }, h('div', { class: 'compare-pair' }, side('Before', change.was), side('After', change.now))));
      return;
    }
    if (change.map !== undefined) into.append(h('p', { class: 'dv-update__meta' }, h('a', { class: 'button', text: 'Open the story', attrs: { href: placeHash({ view: 'map', map: change.map }, this.versions) } })));

    const both = [...places.values()].some((p) => p.after && p.before);
    const draw: (() => void)[] = [];
    if (both) {
      const modes = (['Side by side', 'Overlay'] as const).map((text, i) => {
        const b = h('button', { text, attrs: { type: 'button', 'aria-pressed': String(this.comparing.overlay === (i === 1)) } });
        b.addEventListener('click', () => {
          this.comparing.overlay = i === 1;
          modes.forEach((m, j) => m.setAttribute('aria-pressed', String(i === j)));
          for (const again of draw) again();
        });
        return b;
      });
      head.append(h('div', { class: 'switcher', attrs: { role: 'group', 'aria-label': 'Compare' } }, ...modes));
    }
    for (const [step, place] of places) {
      const page = (place.after ?? place.before) as ProjectPage;
      const data = place.after ? this.whole : (before as ProjectData);
      const href = placeHash({ view: 'design', piece: page.piece, state: page.state }, this.versions, !place.after);
      const pair = h('div');
      into.append(h('section', { class: 'dv-place' }, h('h3', null, h('a', { text: stepName(data, step), attrs: { href } }), this.versionNote(page)), pair));
      const render = (): void => this.pair(pair, place, loader, change.words);
      draw.push(render);
      render();
    }
  }

  /** Says which version a page is in when it isn't the one picked. */
  private versionNote(page: ProjectPage): HTMLElement | null {
    const text = this.piece(page.piece)?.part ? '' : this.instead(page);
    return text ? h('span', { class: 'tag', text }) : null;
  }

  /** A page before and after, whole: next to each other or on top of each other. One alone when it is new or gone. Changed words are marked. */
  private pair(into: HTMLElement, { before, after }: { before: ProjectPage | null; after: ProjectPage | null }, loader: FrameLoader, words: ProjectChange['words']): void {
    for (const view of into.querySelectorAll<HTMLElement>('.dv-view')) loader.forget(view);
    const sides = [{ page: before, word: 'Before', root: 'base' as const }, { page: after, word: 'After', root: 'head' as const }].flatMap((s) => (s.page ? [{ ...s, page: s.page }] : []));
    const heights = new PageHeights(new Map(sides.map((s) => [s.word, s.page])));
    const group = heights.group(sides.map((s) => ({ path: s.page.path, root: s.root, viewport: s.word })));
    const view = (s: (typeof sides)[number], extra = ''): HTMLElement => {
      const { width, height } = s.page;
      const host = h('div', { class: `dv-view${extra}`, style: { width: px(width), height: px(height) } });
      const make = (): HTMLIFrameElement => {
        const frame = h('iframe', { class: 'dv-iframe', attrs: { src: s.page.path, title: `${s.word}: ${this.piece(s.page.piece)?.name ?? ''}`, width, height, tabindex: -1 } });
        const text = s.root === 'base' ? words?.was : words?.now;
        if (text) frame.addEventListener('load', () => markWords(host, frame.contentDocument, text));
        return frame;
      };
      loader.observe(host, group.frames({ path: s.page.path, root: s.root, viewport: s.word }, make));
      group.fit((tall) => { host.style.height = px(tall); });
      return host;
    };
    const [first, second] = sides;
    if (this.comparing.overlay && first && second && first.page.width === second.page.width) {
      into.className = 'dv-over';
      const size = second.page;
      const stage = overlayStage([view(second, ' dv-compare-layer'), view(first, ' dv-compare-layer')], size, loader, this.comparing, 'Line between before and after');
      group.fit((tall) => { stage.style.setProperty('aspect-ratio', `${size.width} / ${tall}`); });
      into.replaceChildren(stage);
      return;
    }
    into.className = sides.length > 1 ? 'compare-pair' : 'dv-single';
    into.replaceChildren(
      ...sides.map((s) => {
        const { width, height } = s.page;
        const shot = h('div', { class: 'frame__shot dv-shot', style: { 'aspect-ratio': `${width} / ${height}`, 'max-width': px(width) } }, view(s));
        group.fit((tall) => { shot.style.setProperty('aspect-ratio', `${width} / ${tall}`); });
        loader.scale(shot, width);
        return h('div', { class: 'compare-side' }, h('p', { class: 'compare-side__label', text: sides.length > 1 ? s.word : after ? 'New' : 'Gone' }), shot);
      }),
    );
  }

  // -------------------------------------------------------------- a design

  private design(at: { piece: string; state: string; walk?: Walk; on?: Width }): void {
    const piece = this.piece(at.piece);
    const page = pageFor(this.data, at.piece, at.state, this.versions);
    if (!piece || !page) return;
    const group = this.data.groups.find((g) => g.id === piece.group);
    const { main, menus } = piece.part ? { main: null, menus: [] } : this.versionControls(offered(this.data, piece.id), page.versions);
    const { walk } = at;
    const map = this.data.maps.find((m) => m.id === walk?.map);
    const over = map ? [{ text: map.name, href: this.link({ view: 'map', map: map.id }) }] : group ? [{ text: group.title, href: this.link({ view: 'group', group: group.id }) }] : [];
    const crumbs = this.crumbs([{ text: this.data.product.name, href: this.link({ view: 'project' }) }, ...over], piece.name);
    const bar = this.bar(crumbs, main, ...menus);
    const info = this.info(piece, at.state, page, at.on);

    // From one design to the next the window stays, so the design changes without a flash.
    if (this.window) {
      this.app.querySelector('header')?.replaceWith(bar);
      this.window.el.querySelector('aside')?.replaceWith(info);
      document.title = `${piece.name} · ${this.data.product.name}`;
    } else {
      this.loader?.clear();
      this.window = new DesignWindow((steps) => {
        const to = readStep(this.data, steps[0] ?? '');
        const now = this.place.view === 'design' ? this.place.walk : undefined;
        const next = now && walkSteps(this.data, now)[now.step + 1];
        // Pressing the button the story presses next stays in the story, also where that button usually leads elsewhere.
        if (now && next !== undefined && steps.includes(next)) this.walkTo(now, now.step + 1);
        else if (to) window.location.hash = this.designLink(to.piece, to.state);
      }, this.onKey);
      this.window.el.append(info);
      this.put(piece.name, bar, this.window.el);
    }
    this.app.querySelector('.play-bar')?.remove();
    if (walk) this.app.append(this.playBar(walk));
    this.window.show(page, piece.name, () => walk && this.walkOn(walk));
    this.window.showOn(page, piece.name, at.on);
  }

  /** In a preview: which of the update's changes show on this design. */
  private changesHere(piece: string): HTMLElement | null {
    const { update } = this.whole;
    const here = (update?.changes ?? []).flatMap((c, i) => (this.changed(c).some((p) => p.id === piece) ? [{ text: c.text, i }] : []));
    if (here.length === 0) return null;
    return h('section', { class: 'info__part' }, h('h2', { text: this.now ? 'What the update changes here' : 'What this update changed here' }), h('ul', { class: 'dv-here' }, ...here.map(({ text, i }) => h('li', null, h('a', { text, attrs: { href: placeHash({ view: 'update', change: i }, this.versions) } })))));
  }

  /** An image can be seen on its own, or as the site it is made for shows it. */
  private whereShown(piece: string, state: string, page: ProjectPage, on: Width | undefined): HTMLElement | null {
    const template = mediaTemplate(page.frame);
    if (!template) return null;
    const ways: [Width | undefined, string][] = [[undefined, 'On its own'], ['desktop', `${template.name}, on a computer`], ['phone', `${template.name}, on a phone`]];
    return h(
      'ul',
      { class: 'pick-list' },
      ...ways.map(([way, text]) => {
        const pick = h('button', { class: 'pick', attrs: { type: 'button', 'aria-pressed': String(way === on), 'data-key': `on:${way ?? ''}` } }, h('span', { class: 'pick__name', text }));
        pick.addEventListener('click', () => {
          window.history.replaceState(null, '', this.link({ view: 'design', piece, state, ...(way ? { on: way } : {}) }));
          this.render();
        });
        return h('li', null, pick);
      }),
    );
  }

  /** The finished files, exactly as they are in the project's files. */
  private downloads(files: AssetFile[] | undefined): HTMLElement | null {
    if (!files || files.length === 0) return null;
    return h(
      'ul',
      { class: 'dv-downloads' },
      ...files.map((f) =>
        h(
          'li',
          null,
          h('a', { class: 'button', attrs: { href: `${this.now ? '_base/' : ''}${f.path.split('/').map(encodeURIComponent).join('/')}`, download: fileName(f.path), 'data-download': f.path } }, icon('download'), `Download ${f.format}`),
          h('span', { text: [pixelText(f), bytesText(f.bytes)].filter(Boolean).join(' · ') }),
        ),
      ),
    );
  }

  private info(piece: ProjectPiece, state: string, page: ProjectPage, on: Width | undefined): HTMLElement {
    const step = stepOf({ piece: piece.id, state });
    const [one] = this.data.word;
    const part = (title: string, body: HTMLElement | null): HTMLElement | null => (body ? h('section', { class: 'info__part' }, h('h2', { text: title }), body) : null);
    const toStep = (to: string): HTMLElement => {
      const at = readStep(this.data, to);
      return h('a', { text: stepName(this.data, to, piece.id), attrs: { href: at ? this.designLink(at.piece, at.state) : '#/' } });
    };
    const rows = (list: { label: string; to: string[]; note?: string | undefined }[]): HTMLElement | null =>
      list.length === 0 ? null : h('ul', { class: 'leads' }, ...list.map((l) => h('li', null, h('span', { text: l.label }), icon('forward'), h('span', null, ...l.to.map(toStep), l.note ? h('span', { class: 'dv-lead-note', text: l.note }) : null))));
    const toPieces = (ids: string[]): HTMLElement | null =>
      ids.length === 0 ? null : h('ul', { class: 'parts' }, ...ids.map((id) => h('li', null, h('a', { text: this.piece(id)?.name ?? id, attrs: { href: this.designLink(id) } }))));

    const missing = piece.part ? [] : this.data.versions.filter((v) => page.versions[v.id] !== undefined && page.versions[v.id] !== this.versions[v.id]);
    const name = (v: ProjectData['versions'][number], id: string | undefined): string => v.options.find((o) => o.id === id)?.name ?? '';
    const states =
      piece.states.length < 2
        ? null
        : h(
            'ul',
            { class: 'pick-list' },
            ...piece.states.map((s) => {
              const pick = h('button', { class: 'pick', attrs: { type: 'button', 'aria-pressed': String(s.id === state), 'data-key': `state:${s.id}` } }, h('span', { class: 'pick__name', text: s.name }));
              pick.addEventListener('click', () => (window.location.hash = this.designLink(piece.id, s.id)));
              return h('li', null, pick);
            }),
          );
    const facts = h('dl', { class: 'facts' }, ...[['Size', `${page.width} × ${page.height}`], ...Object.entries(page.details)].map(([k, v]) => h('div', null, h('dt', { text: k ?? '' }), h('dd', { text: v ?? '' }))));
    const nearby = this.data.connections.flatMap((c) => [
      ...(c.to === step ? [{ label: 'Before it', to: [c.from], note: c.note }] : []),
      ...(c.from === step ? [{ label: 'After it', to: [c.to], note: c.note }] : []),
    ]);
    const usedIn = this.data.pieces.filter((p) => p.madeFrom.includes(piece.id)).sort((a, b) => Number(a.part) - Number(b.part));

    return h(
      'aside',
      { class: 'info', attrs: { 'aria-label': `About this ${piece.part ? 'part' : one}` } },
      h('h1', { text: piece.name, attrs: { dir: 'auto' } }),
      this.changesHere(piece.id),
      ...missing.map((v) => h('section', { class: 'info__part' }, h('p', { class: 'notice' }, h('span', { class: 'notice__text', text: `There is no ${name(v, this.versions[v.id])} version of this ${one}. This is ${name(v, page.versions[v.id])}.` })))),
      part('State', states),
      part('Where you see it', this.whereShown(piece.id, state, page, on)),
      part('Download', this.downloads(page.downloads)),
      part('Where its buttons lead', rows(sameOnce(page.leads))),
      part('Details', facts),
      part('What comes before and after', rows(nearby)),
      part('Made from', toPieces(piece.madeFrom)),
      part('Used in', toPieces(usedIn.map((p) => p.id))),
    );
  }
}

/** The room for pictures in a door of each size, in CSS pixels on a laptop, and how tall they are. */
const ROOM: Record<DoorSize, number> = { third: 350, half: 560, wide: 780 };
const DOOR_HEIGHT = 144;
const DOOR_GAP = 14;
const roomOf = (most: number): number => (media(PHONE).matches ? Math.min(most, window.innerWidth - 80) : most);

/** Draws a ring around the places a page says these words. */
function markWords(host: HTMLElement, doc: Document | null, text: string): void {
  if (!doc?.body) return;
  const plain = (s: string | null): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const wanted = plain(text);
  const says = (el: Element): boolean => plain(el.textContent).includes(wanted);
  // The smallest elements that hold all of it.
  const places = wanted === '' ? [] : [...doc.body.querySelectorAll('*')].filter((el) => !el.closest('script, style, svg') && says(el) && ![...el.children].some(says));
  const draw = (): void => {
    for (const old of host.querySelectorAll('.dv-mark')) old.remove();
    for (const el of places.slice(0, 12)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      host.append(h('span', { class: 'dv-mark', attrs: { 'aria-hidden': 'true' }, style: { left: px(r.left), top: px(r.top), width: px(r.width), height: px(r.height) } }));
    }
  };
  draw();
  void doc.fonts?.ready.then(draw, () => undefined);
}

/** Buttons that say the same and lead to the same places, once. */
function sameOnce(leads: Lead[]): Lead[] {
  const seen = new Set<string>();
  return leads
    .filter((l) => {
      const key = `${l.label}\n${l.to.join(' ')}`;
      return !seen.has(key) && !!seen.add(key);
    })
    .map((l) => ({ ...l, label: l.label || 'A button without words' }));
}

/** The window a design is used in: its page at its real size, scaled to fit beside what is said about it. */
class DesignWindow {
  readonly el: HTMLElement;
  private readonly stage = h('div', { class: 'dv-use' });
  private readonly shot = h('div', { class: 'frame__shot dv-use__shot' });
  private readonly sizer: ResizeObserver | null;
  private page: ProjectPage | null = null;
  private frame: HTMLIFrameElement | null = null;
  private coming: HTMLIFrameElement | null = null;
  private loaded = false;
  /** The step whose button is ringed, and the ring. */
  private ringed: string | null = null;
  private readonly mark = h('span', { class: 'press-ring', attrs: { hidden: true, 'aria-hidden': 'true' } });
  private readonly go: (steps: string[]) => void;
  private readonly onKey: (e: KeyboardEvent) => void;

  constructor(go: (steps: string[]) => void, onKey: (e: KeyboardEvent) => void) {
    this.go = go;
    this.onKey = onKey;
    this.shot.append(this.mark);
    this.stage.append(h('figure', { class: 'frame' }, this.shot));
    this.el = h('main', { class: 'dv-design', attrs: { tabindex: -1 } }, this.stage);
    this.sizer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.fit());
    this.sizer?.observe(this.stage);
  }

  close(): void {
    this.stopReading();
    this.sizer?.disconnect();
    this.context?.loader.clear();
  }
  private stopReading: () => void = () => undefined;
  private readonly wired = new WeakSet<Document>();

  /** Shows a page; `ready` is called once it is there. */
  show(page: ProjectPage, name: string, ready: () => void): void {
    this.coming?.remove();
    this.coming = null;
    this.ring(null);
    if (this.page?.path === page.path && this.frame) {
      this.ready = ready;
      if (this.loaded) ready();
      return;
    }
    // A new frame each time: changing an address inside one would add to the browser's history.
    const frame = h('iframe', { class: 'dv-use__frame', attrs: { src: page.path, title: name, width: page.width, height: page.height } });
    const old = this.frame;
    const take = (): void => {
      const typing = old !== null && document.activeElement === old;
      old?.remove();
      frame.classList.remove('is-coming');
      this.page = page;
      this.frame = frame;
      this.ready = ready;
      this.loaded = false;
      this.coming = null;
      this.fit();
      if (typing) frame.focus();
    };
    // Its buttons work as soon as the page is read; pictures may take longer. No event tells the page around it.
    const reading = setInterval(() => {
      const doc = frame.contentDocument;
      // Opened straight from a disk, a page can't be read at all.
      if (doc && (!this.wire(frame) || doc.readyState === 'loading')) return;
      clearInterval(reading);
      if (!doc) return;
      setTimeout(() => this.coming === frame && take(), 300);
    }, 40);
    this.stopReading();
    this.stopReading = () => clearInterval(reading);
    frame.addEventListener('load', () => {
      clearInterval(reading);
      this.wire(frame);
      if (this.coming === frame) take();
      if (this.frame !== frame) return;
      this.loaded = true;
      this.ready();
    });
    if (old) {
      // The design on screen stays until the next one is ready.
      frame.classList.add('is-coming');
      this.coming = frame;
    } else take();
    this.shot.insertBefore(frame, this.mark);
  }

  private ready: () => void = () => undefined;
  private context: { el: HTMLElement; loader: FrameLoader; width: number; height: number } | null = null;

  /** Shows an image in the outline of the site it is for, instead of on its own. */
  showOn(page: ProjectPage, name: string, on: Width | undefined): void {
    this.context?.loader.clear();
    this.context?.el.remove();
    this.context = null;
    const template = on && mediaTemplate(page.frame);
    this.stage.classList.toggle('is-on-site', !!template);
    if (!template) return;
    const loader = new FrameLoader(null, '300px');
    const outline = outlineWith({ src: page.path, title: name }, template, on, page, loader);
    const el = h('div', { class: 'frame__shot dv-shot dv-use__site' }, outline.el);
    this.stage.append(h('figure', { class: 'frame dv-use__context' }, el));
    this.context = { el: el.parentElement as HTMLElement, loader, width: outline.width, height: outline.height };
    this.fit();
  }

  /** Rings the button that leads to a step, bringing it into view first; null takes the ring away. */
  ring(step: string | null): void {
    this.ringed = step;
    if (step) {
      const doc = this.frame?.contentDocument ?? null;
      const r = button(doc, step);
      const seen = r && this.page && r.top >= 0 && r.bottom <= this.page.height;
      if (r && !seen) [...(doc?.querySelectorAll('[data-goes]') ?? [])].find((el) => goesTo(el).includes(step))?.scrollIntoView({ block: 'center' });
    }
    this.placeRing();
  }

  private placeRing(): void {
    const r = this.ringed ? button(this.frame?.contentDocument ?? null, this.ringed) : null;
    this.mark.hidden = r === null;
    if (!r || !this.page) return;
    const scale = this.shot.clientWidth / this.page.width;
    const around = 5;
    Object.assign(this.mark.style, { left: px(r.left * scale - around), top: px(r.top * scale - around), width: px(r.width * scale + around * 2), height: px(r.height * scale + around * 2) });
  }

  private fit(): void {
    if (!this.page || !this.frame) return;
    const { width, height } = this.page;
    const style = getComputedStyle(this.stage);
    const room = (a: string, b: string): number => parseFloat(style.getPropertyValue(a)) + parseFloat(style.getPropertyValue(b)) || 0;
    const w = this.stage.clientWidth - room('padding-left', 'padding-right');
    // On phones the page scrolls, so only the width counts.
    const tall = media(PHONE).matches ? Infinity : this.stage.clientHeight - room('padding-top', 'padding-bottom');
    if (w <= 0) return;
    if (this.context) {
      const fit = fitScale(this.context.width, this.context.height, w, tall);
      const shot = this.context.el.firstElementChild as HTMLElement;
      shot.style.width = px(this.context.width * fit);
      shot.style.height = px(this.context.height * fit);
    }
    const scale = fitScale(width, height, w, tall);
    this.shot.style.width = px(width * scale);
    this.shot.style.height = px(height * scale);
    this.frame.style.transform = `scale(${scale})`;
    this.placeRing();
  }

  /** Makes the design's buttons work; false while its page isn't there yet. A design opened straight from a disk can't be reached, and only shows. */
  private wire(frame: HTMLIFrameElement): boolean {
    const doc = frame.contentDocument;
    // A new frame first holds an empty page of its own.
    if (!doc?.documentElement || doc.URL === 'about:blank') return false;
    if (this.wired.has(doc)) return true;
    this.wired.add(doc);
    doc.addEventListener('keydown', this.onKey);
    doc.addEventListener('submit', (e) => e.preventDefault(), true);
    doc.addEventListener('scroll', () => this.placeRing(), { capture: true, passive: true });
    const press = (e: Event): void => {
      const on = e.target as Element | null;
      const leads = on?.closest?.('[data-goes]:not([data-goes=""])');
      const link = on?.closest?.('a, area');
      // A link in a drawing may still be written the old way.
      const address = link?.getAttribute('href') ?? link?.getAttribute('xlink:href');
      if (leads || typeof address === 'string') e.preventDefault();
      if (e.type !== 'click') return;
      if (leads) this.go(goesTo(leads));
      else if (address && address.length > 1 && address.startsWith('#')) doc.getElementById(address.slice(1))?.scrollIntoView();
    };
    doc.addEventListener('click', press, true);
    doc.addEventListener('auxclick', press, true);
    doc.head?.append(Object.assign(doc.createElement('style'), { textContent: '[data-goes]:not([data-goes=""]) { cursor: pointer; }' }));
    return true;
  }
}
