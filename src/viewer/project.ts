// A project written as pieces: its own page with a door to each section, the
// sections, and every design in a window of its own that can be used. A click
// on a button in a design goes where the design says it leads.

import type { Lead, ProjectData, ProjectPage, ProjectPiece } from '../model.ts';
import { debounce, h, icon, lockup, media, px, usingKeyboard } from './dom.ts';
import { count, day, prNumber } from './format.ts';
import { fitScale, minColumn } from './layout.ts';
import { FrameLoader } from './loader.ts';
import { doorSizes, offered, pageFor, placeHash, readPlace, readStep, search, stepName, stepOf, type DoorSize, type Place, type Versions } from './places.ts';
import { MAX_SIZE_BUTTONS, optionMenu } from './sizemenu.ts';
import { searchField } from './topbar.ts';

const PHONE = '(max-width: 767px)';

export function mountProject(data: ProjectData, app: HTMLElement): void {
  new ProjectViewer(data, app).start();
}

class ProjectViewer {
  private place: Place = { view: 'project' };
  private versions: Versions = {};
  private loader: FrameLoader | null = null;
  private window: DesignWindow | null = null;
  private readonly scrolled = new Map<string, number>();
  private hash = '';
  private query = '';
  private readonly data: ProjectData;
  private readonly app: HTMLElement;

  constructor(data: ProjectData, app: HTMLElement) {
    this.data = data;
    this.app = app;
  }

  start(): void {
    this.app.classList.add('dv-project');
    window.addEventListener('hashchange', () => this.render());
    window.addEventListener('popstate', () => this.render());
    document.addEventListener('keydown', this.onKey);
    this.render();
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const typing = (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
    if (typing) return;
    if (e.key === 'Escape' && this.place.view !== 'project') {
      e.preventDefault();
      window.location.hash = this.up();
    } else if (e.key === '/' && this.place.view === 'project') {
      e.preventDefault();
      this.focusSearch();
    }
  };
  private focusSearch: () => void = () => undefined;

  /** One level up: from a design to its section, from there to the project. */
  private up(): string {
    const group = this.place.view === 'design' ? this.piece(this.place.piece)?.group : undefined;
    return group ? this.link({ view: 'group', group }) : this.link({ view: 'project' });
  }

  private piece(id: string): ProjectPiece | undefined {
    return this.data.pieces.find((p) => p.id === id);
  }

  private link(place: Place): string {
    return placeHash(place, this.versions);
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
    const hash = window.location.hash || '#/';
    const main = this.app.querySelector('main');
    if (main && this.hash) this.scrolled.set(this.hash, main.scrollTop);
    const read = readPlace(this.data, hash);
    // The project's page has no versions in its address; the ones picked last stay.
    if (read.place.view !== 'project' || Object.keys(this.versions).length === 0) this.versions = read.versions;
    const sameView = this.hash !== '' && this.place.view === read.place.view;
    this.place = read.place;
    this.hash = hash;

    const active = document.activeElement as HTMLElement | null;
    const key = active?.dataset?.key;
    if (this.place.view === 'design') this.design(this.place);
    else {
      this.window?.close();
      this.window = null;
      if (this.place.view === 'group') this.group(this.place.group);
      else this.project();
    }
    const next = this.app.querySelector('main');
    if (next && next !== main) next.scrollTop = this.scrolled.get(hash) ?? 0;
    // Keeps the keyboard where it was; on another page it starts at the page.
    const again = key ? [...this.app.querySelectorAll<HTMLElement>('[data-key]')].find((el) => el.dataset.key === key) : undefined;
    if (again) again.focus({ focusVisible: usingKeyboard() } as FocusOptions);
    else if (!sameView && main) next?.focus({ preventScroll: true });
  }

  /** Puts a view's bars and main part on the page, dropping what the last one was loading. */
  private put(title: string, ...parts: HTMLElement[]): void {
    document.title = title === this.data.product.name ? title : `${title} · ${this.data.product.name}`;
    this.app.replaceChildren(...parts);
  }

  private newLoader(): FrameLoader {
    this.loader?.clear();
    this.loader = new FrameLoader(null, '300px');
    return this.loader;
  }

  // ------------------------------------------------------------- the bars

  private bar(start: HTMLElement, main: HTMLElement | null, ...end: (HTMLElement | null)[]): HTMLElement {
    const framed = this.data.framed === true;
    return h(
      'header',
      { class: `top-bar${main ? ' top-bar--centered top-bar--board' : ''}${framed ? ' top-bar--in-app' : ''}` },
      h('div', { class: 'top-bar__start' }, framed ? null : h('a', { class: 'dv-home', attrs: { href: '#/', 'aria-label': this.data.product.name } }, lockup(true)), start),
      main ? h('div', { class: 'top-bar__center' }, main) : h('span', { class: 'top-bar__spacer' }),
      h('div', { class: 'top-bar__end' }, ...end),
    );
  }

  private crumbs(steps: { text: string; href: string }[], here: string): HTMLElement {
    const nav = h('nav', { class: 'crumb dv-crumb', attrs: { 'aria-label': 'In this project' } });
    steps.forEach((s, i) => {
      // On phones only the way back to the project fits beside the name.
      const extra = i > 0 ? ' desktop-only' : '';
      nav.append(h('a', { class: extra.trim(), text: s.text, attrs: { href: s.href } }), h('span', { class: `crumb__sep${extra}`, text: '/', attrs: { 'aria-hidden': 'true' } }));
    });
    nav.append(h('b', { text: here }));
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
    this.data.versions.forEach((v, i) => {
      if (v.options.length < 2) return;
      const current = shown[v.id] ?? '';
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

  /** The open pull requests, first on the page. */
  private waiting(): HTMLElement | null {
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
    const doors: { href: string; title: string; meta: string; picture: (room: number) => HTMLElement }[] = [];
    for (const g of this.data.groups) {
      const pieces = this.data.pieces.filter((p) => p.group === g.id);
      const [first] = pieces;
      if (!first) continue;
      doors.push({
        href: pieces.length === 1 ? this.designLink(first.id) : this.link({ view: 'group', group: g.id }),
        title: g.title,
        meta: pieces.every((p) => p.part) ? count(pieces.length, 'part') : count(pieces.length, ...this.data.word),
        picture: (room) => this.doorPicture(pieces, room, loader),
      });
    }
    const { overview, files } = this.data;
    if (overview) {
      const meta = [overview.colours > 0 ? count(overview.colours, 'colour') : '', overview.fontStacks.length > 0 ? count(overview.fontStacks.length, 'font') : ''].filter(Boolean).join(' · ');
      doors.push({
        href: overview.href,
        title: 'Colours and type',
        meta,
        picture: () => h('div', { class: 'door__picture door__picture--flush' }, h('span', { class: 'dv-palette' }, ...overview.palette.map((c) => h('i', { style: { background: c } })))),
      });
    }
    if (files) {
      doors.push({
        href: files.href,
        title: 'Files',
        meta: count(files.count, 'image'),
        picture: () => h('div', { class: 'door__picture dv-door-files' }, ...files.pictures.map((src) => h('img', { attrs: { src: src.split('/').map(encodeURIComponent).join('/'), alt: '', loading: 'lazy' } }))),
      });
    }
    const sizes = doorSizes(doors.length);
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
  private doorPicture(pieces: ProjectPiece[], room: number, loader: FrameLoader): HTMLElement {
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

  // ------------------------------------------------------------- a section

  private group(id: string): void {
    const pieces = this.data.pieces.filter((p) => p.group === id);
    const title = this.data.groups.find((g) => g.id === id)?.title ?? id;
    const only = new Map(this.data.versions.map((v) => [v.id, new Set(pieces.flatMap((p) => [...(offered(this.data, p.id).get(v.id) ?? [])]))]));
    const { main, menus } = pieces.every((p) => p.part) ? { main: null, menus: [] } : this.versionControls(only);
    const wall = h('main', { class: 'dv-wall', attrs: { tabindex: -1 } }, this.grid(pieces, this.newLoader(), title));
    this.put(title, this.bar(this.crumbs([{ text: this.data.product.name, href: '#/' }], title), main, ...menus), wall);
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
    const other = this.data.versions.filter((v) => page.versions[v.id] !== this.versions[v.id]);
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

  // -------------------------------------------------------------- a design

  private design(at: { piece: string; state: string }): void {
    const piece = this.piece(at.piece);
    const page = pageFor(this.data, at.piece, at.state, this.versions);
    if (!piece || !page) return;
    const group = this.data.groups.find((g) => g.id === piece.group);
    const { main, menus } = piece.part ? { main: null, menus: [] } : this.versionControls(offered(this.data, piece.id), page.versions);
    const crumbs = this.crumbs([{ text: this.data.product.name, href: '#/' }, ...(group ? [{ text: group.title, href: this.link({ view: 'group', group: group.id }) }] : [])], piece.name);
    const bar = this.bar(crumbs, main, ...menus);
    const info = this.info(piece, at.state, page);

    // From one design to the next the window stays, so the design changes without a flash.
    if (this.window) {
      this.app.querySelector('header')?.replaceWith(bar);
      this.window.el.querySelector('aside')?.replaceWith(info);
      document.title = `${piece.name} · ${this.data.product.name}`;
    } else {
      this.loader?.clear();
      this.window = new DesignWindow((step) => {
        const to = readStep(this.data, step);
        if (to) window.location.hash = this.designLink(to.piece, to.state);
      }, this.onKey);
      this.window.el.append(info);
      this.put(piece.name, bar, this.window.el);
    }
    this.window.show(page, piece.name);
  }

  private info(piece: ProjectPiece, state: string, page: ProjectPage): HTMLElement {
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

    const missing = piece.part ? [] : this.data.versions.filter((v) => page.versions[v.id] !== this.versions[v.id]);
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
      h('h1', { text: piece.name }),
      ...missing.map((v) => h('section', { class: 'info__part' }, h('p', { class: 'notice' }, h('span', { class: 'notice__text', text: `There is no ${name(v, this.versions[v.id])} version of this ${one}. This is ${name(v, page.versions[v.id])}.` })))),
      part('State', states),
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
  private readonly go: (step: string) => void;
  private readonly onKey: (e: KeyboardEvent) => void;

  constructor(go: (step: string) => void, onKey: (e: KeyboardEvent) => void) {
    this.go = go;
    this.onKey = onKey;
    this.stage.append(h('figure', { class: 'frame' }, this.shot));
    this.el = h('main', { class: 'dv-design', attrs: { tabindex: -1 } }, this.stage);
    this.sizer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.fit());
    this.sizer?.observe(this.stage);
  }

  close(): void {
    this.sizer?.disconnect();
  }

  show(page: ProjectPage, name: string): void {
    this.coming?.remove();
    this.coming = null;
    if (this.page?.path === page.path && this.frame) return;
    // A new frame each time: changing an address inside one would add to the browser's history.
    const frame = h('iframe', { class: 'dv-use__frame', attrs: { src: page.path, title: name, width: page.width, height: page.height } });
    const old = this.frame;
    const take = (): void => {
      const typing = old !== null && document.activeElement === old;
      old?.remove();
      frame.classList.remove('is-coming');
      this.page = page;
      this.frame = frame;
      this.coming = null;
      this.fit();
      if (typing) frame.focus();
    };
    frame.addEventListener('load', () => {
      this.wire(frame);
      if (this.coming === frame) take();
    });
    if (old) {
      // The design on screen stays until the next one is ready.
      frame.classList.add('is-coming');
      this.coming = frame;
    } else take();
    this.shot.append(frame);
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
    const scale = fitScale(width, height, w, tall);
    this.shot.style.width = px(width * scale);
    this.shot.style.height = px(height * scale);
    this.frame.style.transform = `scale(${scale})`;
  }

  /** Makes the design's buttons work. A design opened straight from a disk can't be reached, and only shows. */
  private wire(frame: HTMLIFrameElement): void {
    const doc = frame.contentDocument;
    if (!doc?.documentElement) return;
    doc.addEventListener('keydown', this.onKey);
    doc.addEventListener('submit', (e) => e.preventDefault(), true);
    doc.addEventListener(
      'click',
      (e) => {
        const on = e.target as Element | null;
        const step = on?.closest?.('[data-goes]:not([data-goes=""])')?.getAttribute('data-goes')?.trim().split(/\s+/)[0];
        const address = on?.closest?.('a[href]')?.getAttribute('href');
        if (step || address !== undefined) e.preventDefault();
        if (step) this.go(step);
        else if (address && address.length > 1 && address.startsWith('#')) doc.getElementById(address.slice(1))?.scrollIntoView();
      },
      true,
    );
    doc.head?.append(Object.assign(doc.createElement('style'), { textContent: '[data-goes]:not([data-goes=""]) { cursor: pointer; }' }));
  }
}
