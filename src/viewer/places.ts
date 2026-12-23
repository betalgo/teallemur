// Where someone is in a project: its page, one of its sections, or a design
// in a state and versions. Each place has its own address, so it can be
// linked, reloaded and gone back to. Pure; the viewer draws them (project.ts).
//
//   #/                                  the project
//   #/group/pages?device=phone          a section
//   #/sign-in:wrong?device=phone        a design, in a state

import type { ProjectData, ProjectPage, ProjectPiece } from '../model.ts';

const NORMAL = 'normal';

export type Versions = Record<string, string>;
export type Place = { view: 'project' } | { view: 'group'; group: string } | { view: 'design'; piece: string; state: string };

/** The first option of every version, with the wanted ones that exist in place of them. */
export function versionsOf(data: ProjectData, wanted: Versions = {}): Versions {
  return Object.fromEntries(
    data.versions.map((v) => {
      const option = wanted[v.id];
      return [v.id, v.options.some((o) => o.id === option) && option ? option : (v.options[0]?.id ?? '')];
    }),
  );
}

export function placeHash(place: Place, versions: Versions): string {
  if (place.view === 'project') return '#/';
  const params = new URLSearchParams(versions).toString();
  const at = place.view === 'group' ? `group/${place.group}` : stepOf(place);
  return `#/${at}${params ? `?${params}` : ''}`;
}

/** Reads an address. Anything it doesn't know is the project's page. */
export function readPlace(data: ProjectData, hash: string): { place: Place; versions: Versions } {
  const m = /^#\/([^?]*)(?:\?(.*))?$/.exec(hash);
  const versions = versionsOf(data, Object.fromEntries(new URLSearchParams(m?.[2] ?? '')));
  const at = m?.[1] ?? '';
  const group = /^group\/(.+)$/.exec(at)?.[1];
  if (group !== undefined && data.groups.some((g) => g.id === group)) return { place: { view: 'group', group }, versions };
  const step = readStep(data, at);
  return { place: step ? { view: 'design', ...step } : { view: 'project' }, versions };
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
 * pair of halves where thirds don't come out.
 */
export function doorSizes(n: number): DoorSize[] {
  if (n === 1) return ['wide'];
  const halves = n % 3 === 0 ? 0 : n % 3 === 2 ? 2 : 4;
  return Array.from({ length: n }, (_, i) => (i < n - halves ? 'third' : 'half'));
}
