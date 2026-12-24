// Where someone is in a project: its page, one of its sections, or a design
// in a state and versions. Each place has its own address, so it can be
// linked, reloaded and gone back to. Pure; the viewer draws them (project.ts).
//
//   #/                                  the project
//   #/group/pages?device=phone          a section
//   #/sign-in:wrong?device=phone        a design, in a state
//   #/maps/                             the project's stories
//   #/map/start?device=phone            one of them
//   #/sign-in?device=phone&play=start.0.1   the second page of its first walk
//   #/post?site=linkedin&on=phone       an image as the site it is for shows it on a phone
//   #/update/2                          the second change of an update (in a preview)
//
// In a preview, now=1 is the project as it is without the update.

import type { ProjectData, ProjectMap, ProjectPage, ProjectPiece } from '../model.ts';

const NORMAL = 'normal';

export type Versions = Record<string, string>;
/** A step of a walk through a map: the map, which of its walks, and how far. */
export interface Walk {
  map: string;
  play: number;
  step: number;
}
/** Where a project page with too many doors puts its sections. */
export type Shelf = 'pages' | 'system';
export type Place =
  | { view: 'project' }
  | { view: 'group'; group: string }
  | { view: 'maps' }
  | { view: 'shelf'; shelf: Shelf }
  | { view: 'update'; change: number }
  | { view: 'map'; map: string }
  | { view: 'design'; piece: string; state: string; walk?: Walk; on?: 'desktop' | 'phone' };

/** The first option of every version, with the wanted ones that exist in place of them. */
export function versionsOf(data: ProjectData, wanted: Versions = {}): Versions {
  return Object.fromEntries(
    data.versions.map((v) => {
      const option = wanted[v.id];
      return [v.id, v.options.some((o) => o.id === option) && option ? option : (v.options[0]?.id ?? '')];
    }),
  );
}

export function placeHash(place: Place, versions: Versions, now = false): string {
  if (place.view === 'project') return now ? '#/?now=1' : '#/';
  const walk = place.view === 'design' ? place.walk : undefined;
  const params = new URLSearchParams({ ...versions, ...(walk ? { play: `${walk.map}.${walk.play}.${walk.step}` } : {}), ...(place.view === 'design' && place.on ? { on: place.on } : {}), ...(now && place.view !== 'update' ? { now: '1' } : {}) }).toString();
  const at = place.view === 'update' ? `update/${place.change + 1}` : place.view === 'group' ? `group/${place.group}` : place.view === 'map' ? `map/${place.map}` : place.view === 'maps' ? 'maps/' : place.view === 'shelf' ? `${place.shelf}/` : stepOf(place);
  return `#/${at}${params ? `?${params}` : ''}`;
}

/** Reads an address. Anything it doesn't know is the project's page. */
export function readPlace(data: ProjectData, hash: string): { place: Place; versions: Versions } {
  const m = /^#\/([^?]*)(?:\?(.*))?$/.exec(hash);
  const params = new URLSearchParams(m?.[2] ?? '');
  const versions = versionsOf(data, Object.fromEntries(params));
  const at = m?.[1] ?? '';
  const change = /^update\/(\d+)$/.exec(at)?.[1];
  if (data.update && (change !== undefined || (at === 'update' && !readStep(data, at)) || hash === '' || hash === '#')) {
    return { place: { view: 'update', change: Math.min(Math.max(1, Number(change ?? 1)), Math.max(1, data.update.changes.length)) - 1 }, versions };
  }
  // A design may be called maps; its address has no slash.
  if ((at === 'maps/' || (at === 'maps' && !readStep(data, at))) && data.maps.length > 0) return { place: { view: 'maps' }, versions };
  const shelf = /^(pages|system)\/?$/.exec(at)?.[1] as Shelf | undefined;
  if (shelf && shelves(data)[shelf] && (at.endsWith('/') || !readStep(data, at))) return { place: { view: 'shelf', shelf }, versions };
  const map = /^map\/(.+)$/.exec(at)?.[1];
  if (map !== undefined && data.maps.some((x) => x.id === map)) return { place: { view: 'map', map }, versions };
  const group = /^group\/(.+)$/.exec(at)?.[1];
  if (group !== undefined && data.groups.some((g) => g.id === group)) return { place: { view: 'group', group }, versions };
  const step = readStep(data, at);
  if (!step) return { place: { view: 'project' }, versions };
  const w = /^(.+)\.(\d+)\.(\d+)$/.exec(params.get('play') ?? '');
  const walk = w ? { map: w[1] as string, play: Number(w[2]), step: Number(w[3]) } : null;
  // A walk counts only while its address names the page it is at.
  const walking = walk !== null && walkSteps(data, walk)[walk.step] === stepOf(step);
  const on = params.get('on');
  const framed = (on === 'desktop' || on === 'phone') && !!pageFor(data, step.piece, step.state, versions)?.frame;
  return { place: { view: 'design', ...step, ...(walking ? { walk } : {}), ...(framed ? { on } : {}) }, versions };
}

/** "home" or "home:empty", as data-goes, connections and addresses write it. */
export function stepOf(at: { piece: string; state: string }): string {
  return at.state === NORMAL ? at.piece : `${at.piece}:${at.state}`;
}

export function readStep(data: ProjectData, step: string): { piece: string; state: string } | null {
  const [id = '', state = NORMAL] = step.split(':');
  const piece = data.pieces.find((p) => p.id === id);
  return piece?.states.some((s) => s.id === state) ? { piece: id, state } : null;
}

export function walkSteps(data: ProjectData, walk: Walk): string[] {
  return data.maps.find((m) => m.id === walk.map)?.plays[walk.play]?.steps ?? [];
}

/** What leads from one step to another: the button's words, or null when it is a connection without one. */
export function leadBetween(data: ProjectData, from: string, to: string, versions: Versions): { label: string } | null {
  const at = readStep(data, from);
  const leads = at ? (pageFor(data, at.piece, at.state, versions)?.leads ?? []) : [];
  // The button that usually goes there comes before one that only sometimes does.
  return leads.find((l) => l.to[0] === to) ?? leads.find((l) => l.to.includes(to)) ?? null;
}

/** The connections a map draws: the ones its walks follow, or without walks all between its steps. */
export function mapLinks(data: ProjectData, map: ProjectMap, versions: Versions): { from: string; to: string; label: string | null }[] {
  const pairs = map.plays.length > 0 ? map.plays.flatMap((p) => p.steps.slice(1).map((to, i) => [p.steps[i] as string, to] as const)) : map.at.flatMap(({ step }) => map.at.map((other) => [step, other.step] as const));
  const seen = new Set<string>();
  return pairs.flatMap(([from, to]) => {
    if (from === to || seen.has(`${from} ${to}`)) return [];
    seen.add(`${from} ${to}`);
    const lead = leadBetween(data, from, to, versions);
    const connection = data.connections.find((c) => c.from === from && c.to === to);
    return map.plays.length > 0 || lead || connection ? [{ from, to, label: lead ? lead.label : (connection?.note ?? null) }] : [];
  });
}

/** The most doors a project page shows side by side. */
const MOST_DOORS = 6;

type Group = ProjectData['groups'][number];

/** The project's sections that hold something, in its own order. */
export function sectionsOf(data: ProjectData): Group[] {
  return data.groups.filter((g) => data.pieces.some((p) => p.group === g.id));
}

/** What a project page with too many doors puts behind one: the pages behind the first, what they are made of behind the second. One section alone keeps its own door. */
export function shelves(data: ProjectData): Partial<Record<Shelf, Group[]>> {
  const groups = sectionsOf(data);
  if (groups.length + [data.maps.length > 0, data.overview, data.files].filter(Boolean).length <= MOST_DOORS) return {};
  const pages = groups.filter((g) => !g.system);
  const system = groups.filter((g) => g.system);
  return { ...(pages.length > 1 ? { pages } : {}), ...(system.length + (data.overview ? 1 : 0) > 1 ? { system } : {}) };
}

/** Whether an address asks for the project as it is, without the update. */
export function asItIs(hash: string): boolean {
  return new URLSearchParams(hash.split('?')[1] ?? '').get('now') === '1';
}

/** The options a piece comes in, per version. */
export function offered(data: ProjectData, piece: string): Map<string, Set<string>> {
  const out = new Map(data.versions.map((v) => [v.id, new Set<string>()]));
  for (const p of data.pages) if (p.piece === piece) for (const [v, o] of Object.entries(p.versions)) out.get(v)?.add(o);
  return out;
}

/**
 * The page that shows a design as wanted. A design doesn't have to come in
 * every version: then it is the closest one, the project's first version
 * counting most.
 */
export function pageFor(data: ProjectData, piece: string, state: string, wanted: Versions): ProjectPage | null {
  let best: ProjectPage | null = null;
  let most = -1;
  for (const p of data.pages) {
    if (p.piece !== piece || p.state !== state) continue;
    const score = data.versions.reduce((n, v) => n * 2 + (p.versions[v.id] === wanted[v.id] ? 1 : 0), 0);
    if (score > most) [best, most] = [p, score];
  }
  return best;
}

/** What to call a step: the design, and its state when it isn't the usual one. Seen from the same design, only the state. */
export function stepName(data: ProjectData, step: string, from?: string): string {
  const at = readStep(data, step);
  const piece = data.pieces.find((p) => p.id === at?.piece);
  if (!at || !piece) return step;
  const state = piece.states.find((s) => s.id === at.state)?.name ?? at.state;
  if (piece.id === from) return state;
  return at.state === NORMAL ? piece.name : `${piece.name}: ${state}`;
}

/** Pieces whose name, section or states have every word of the search. */
export function search(data: ProjectData, query: string): ProjectPiece[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return data.pieces.filter((p) => {
    const text = [p.name, data.groups.find((g) => g.id === p.group)?.title, ...p.states.map((s) => s.name)].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export type DoorSize = 'third' | 'half' | 'wide';

/**
 * The widths of a row of ways in, so that every row is full: thirds, with a
 * pair of halves where thirds don't come out. A story comes first and wide,
 * where that still leaves full rows.
 */
export function doorSizes(n: number, story = false): DoorSize[] {
  if (n === 1) return ['wide'];
  if (story && n === 2) return ['wide', 'third'];
  if (story && n > 3) return ['wide', 'third', ...doorSizes(n - 2)];
  const halves = n % 3 === 0 ? 0 : n % 3 === 2 ? 2 : 4;
  return Array.from({ length: n }, (_, i) => (i < n - halves ? 'third' : 'half'));
}
