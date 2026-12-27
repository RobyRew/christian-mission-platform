/**
 * The actions of the set lists (docs/slices/P2-05.md, choice 6; POR-03; docs/slices/P1-23.md, picture 34): `add`, `move`,
 * `place` and `remove`, each a form of its own that posts `action`, `season` and `resource`, a move its `direction` and a
 * place its `position`. A song let go over a place of the list presses the button of that place. `add` takes a `position`
 * as well, with which Undo puts a song back where it was taken out. `parseSetlistAction` refuses a field out of its form
 * before any connection is taken; the store then acts (`@platform/resources/setlist`) in one transaction of the person
 * under `content.manage`.
 *
 * A song that belongs to other seasons alone is given the season as well when it is put in: the people of a season read
 * no song of another one, so it would stand in the office's list and in nobody else's. `remove` with `tag=yes`, which is
 * the Undo of that, takes the season off again.
 */
import type { Actor } from '@platform/core/access/authorize';
import {
  addToSetlist,
  getSetlist,
  moveInSetlist,
  placeInSetlist,
  removeFromSetlist,
} from '@platform/resources/setlist';
import { getResource, setSeasons } from '@platform/resources/store';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { PERMISSION } from '../resource-editor/change.ts';
import { ofThatSeason } from '../resource-editor/office.ts';
import { FieldFaults, UnknownAction } from '../staff/form.ts';

const ACTION_FIELDS = {
  add: ['season', 'resource', 'position'],
  move: ['season', 'resource', 'direction'],
  place: ['season', 'resource', 'position'],
  remove: ['season', 'resource', 'tag'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type SetlistAction = keyof typeof ACTION_FIELDS;

function isSetlistAction(value: string | null): value is SetlistAction {
  return value !== null && Object.hasOwn(ACTION_FIELDS, value);
}

export type ParsedSetlistAction =
  | { action: 'add'; season: string; resource: string; position: number | undefined }
  | { action: 'place'; season: string; resource: string; position: number }
  | { action: 'remove'; season: string; resource: string; tag: boolean }
  | { action: 'move'; season: string; resource: string; direction: 'up' | 'down' };

/** The place a form names, from 1, or none; `format` for another value. */
function positionOf(form: URLSearchParams): number | undefined {
  const text = form.get('position') ?? '';
  if (text === '') return undefined;
  if (!/^[1-9]\d{0,2}$/.test(text)) throw new FieldFaults(new Map([['position', 'format']]));
  return Number(text);
}

/**
 * The action a form of the set lists posts. Throws `UnknownAction` for a post that names none, and
 * `FieldFaults` for a field its action does not take or a direction or a place out of its form; the ids are the
 * store's to check.
 */
export function parseSetlistAction(form: URLSearchParams): ParsedSetlistAction {
  const action = form.get('action');
  if (!isSetlistAction(action)) throw new UnknownAction();
  const allowed = new Set<string>(['action', ...ACTION_FIELDS[action]]);
  const others = [...form.keys()].filter((name) => !allowed.has(name));
  if (others.length > 0) throw new FieldFaults(new Map(others.map((name) => [name, 'format'])));
  const season = form.get('season') ?? '';
  const resource = form.get('resource') ?? '';
  if (action === 'remove') return { action, season, resource, tag: form.get('tag') === 'yes' };
  if (action === 'add') return { action, season, resource, position: positionOf(form) };
  if (action === 'place') {
    const position = positionOf(form);
    if (position === undefined) throw new FieldFaults(new Map([['position', 'format']]));
    return { action, season, resource, position };
  }
  const direction = form.get('direction');
  if (direction !== 'up' && direction !== 'down') {
    throw new FieldFaults(new Map([['direction', 'format']]));
  }
  return { action, season, resource, direction };
}

/** What was done, and the place the song had before, with which the page offers Undo. */
export interface SetlistDone {
  action: SetlistAction;
  was: number | undefined;
  /** The song was given the season too. */
  tagged: boolean;
}

/** Gives a song of other seasons this one too; whether it was given. A song that is not there is the list's to refuse. */
async function giveSeason(
  client: pg.PoolClient,
  { season, resource }: { season: string; resource: string },
): Promise<boolean> {
  const song = await getResource(client, resource);
  if (song === null || ofThatSeason(song, season.toLowerCase())) return false;
  await setSeasons(client, {
    id: song.id,
    seasons: [...song.seasons.map((tag) => tag.id), season],
    expected: song.version,
  });
  return true;
}

/** Takes the season off a song again. One that has no other is left, since a song of no season is read by all of them. */
async function takeSeason(
  client: pg.PoolClient,
  { season, resource }: { season: string; resource: string },
): Promise<void> {
  const song = await getResource(client, resource);
  const others = song?.seasons.filter((tag) => tag.id !== season.toLowerCase()) ?? [];
  if (song === null || others.length === 0 || others.length === song.seasons.length) return;
  await setSeasons(client, {
    id: song.id,
    seasons: others.map((tag) => tag.id),
    expected: song.version,
  });
}

/** Runs one action of the set lists. */
export async function performSetlistAction(
  pool: pg.Pool,
  options: { actor: Actor; action: ParsedSetlistAction },
): Promise<SetlistDone> {
  const { actor, action } = options;
  const { season, resource } = action;
  const { was, tagged } = await asStaff(pool, actor, PERMISSION, async (client) => {
    let tagged = false;
    const before = (await getSetlist(client, season)).find(
      (entry) => entry.resource === resource.toLowerCase(),
    );
    switch (action.action) {
      case 'add':
        await addToSetlist(client, { season, resource });
        tagged = await giveSeason(client, { season, resource });
        if (action.position !== undefined) {
          await placeInSetlist(client, { season, resource, position: action.position });
        }
        break;
      case 'move':
        await moveInSetlist(client, action);
        break;
      case 'place':
        await placeInSetlist(client, action);
        break;
      case 'remove':
        await removeFromSetlist(client, { season, resource });
        if (action.tag) await takeSeason(client, { season, resource });
        break;
    }
    return { was: before?.position, tagged };
  });
  return { action: action.action, was, tagged };
}
