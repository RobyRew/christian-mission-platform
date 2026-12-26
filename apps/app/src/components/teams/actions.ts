/**
 * The posts of the teams' pages (docs/slices/P2-03.md), each a form with `action`, run inside the page's
 * transaction under `teams.manage` through `@platform/season/teams/*`, which refuses with a `TeamError`. Each
 * gives the word of the line `?done=` shows after it. A post that names no action of its page is
 * `UnknownAction` (400).
 */
import type { Queryable } from '@platform/db/context';
import { setLevel } from '@platform/season/teams/board';
import {
  readId,
  readLevel,
  readLocation,
  readTeam,
  readVersion,
} from '@platform/season/teams/input';
import { TeamError } from '@platform/season/teams/errors';
import { addLocation, listLocations, saveLocation } from '@platform/season/teams/locations';
import { planOpening } from '@platform/season/teams/opening';
import { makeTeam } from '@platform/season/teams/make';
import type { TeamMove } from '@platform/season/teams/move';
import { removeTeam, saveTeam } from '@platform/season/teams/teams';

import { UnknownAction } from '../staff/form.ts';

import { askedOf, carriedForm, performMove } from './moving.ts';
import { planOf, takeBack } from './opening-plan.ts';

/** The fields of a location's form. */
function locationFields(form: URLSearchParams): { name: unknown; place: unknown; note: unknown } {
  return { name: form.get('name'), place: form.get('place'), note: form.get('note') };
}

/** A post of the locations' page: add one, or save one the reader read at a version. */
export async function performLocationAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<string> {
  switch (form.get('action')) {
    case 'location.add':
      await addLocation(client, readLocation(locationFields(form)));
      return 'location.add';
    case 'location.save':
      await saveLocation(client, {
        id: readId(form.get('id'), 'location'),
        expected: readVersion(form.get('expected')),
        values: readLocation(locationFields(form)),
        archived: form.get('archived') === 'yes',
      });
      return 'location.save';
    default:
      throw new UnknownAction();
  }
}

/** A team's form read against the locations, whose name a team takes when its own is left empty. */
async function teamValues(client: Queryable, form: URLSearchParams) {
  const locations = await listLocations(client);
  return readTeam(
    {
      location: form.get('location'),
      name: form.get('name'),
      expectedChildren: form.get('expectedChildren'),
      ageGroups: form.get('ageGroups'),
      albumUrl: form.get('albumUrl'),
      places: form.get('places'),
    },
    (id) => locations.find((location) => location.id === id)?.name,
  );
}

/** What a post of the teams did: the word of its line, the team it is about, and who was moved on the way. */
export interface TeamsDone {
  done: 'team.add' | 'team.there' | 'open' | 'plan' | 'close';
  team?: string;
  move?: TeamMove;
}

/**
 * A new team for a place of the catalogue (`location`) or for one that is typed (`new-place`), and into it whoever the
 * sheet carried (`item` and `with`, docs/slices/P1-23.md, section 8). A place that has a team gives that one.
 */
async function addTeamFor(
  client: Queryable,
  season: string,
  form: URLSearchParams,
): Promise<TeamsDone> {
  const typed = (form.get('new-place') ?? '').trim();
  const { team, made } = await makeTeam(
    client,
    season,
    typed === '' ? { location: form.get('location') ?? '' } : { name: typed },
  );
  const done = made ? 'team.add' : 'team.there';
  const carried = carriedForm(form);
  if (carried.size === 0) return { done, team };
  carried.set('team', team);
  const move = await performMove(client, { season, asked: { ...askedOf(carried), team } });
  return { done, team, move };
}

/**
 * A post of a season's teams page: make a team, open the teams at an hour or now, or take their opening back while
 * nobody has opened theirs (docs/slices/P1-24.md, section 4). Both name the version of the plan their page was drawn
 * from. Nobody is written to here: the worker does it after the opening.
 */
export async function performTeamsAction(
  client: Queryable,
  options: { season: string; form: URLSearchParams },
): Promise<TeamsDone> {
  const { season, form } = options;
  switch (form.get('action')) {
    case 'team.add':
      return addTeamFor(client, season, form);
    case 'open': {
      const plan = await planOf(client, season, form);
      await planOpening(client, plan);
      return { done: plan.way === 'now' ? 'open' : 'plan' };
    }
    case 'close':
      await takeBack(client, season, readVersion(form.get('version')));
      return { done: 'close' };
    default:
      throw new UnknownAction();
  }
}

/** Writes the level a person's form carries when it differs from the one it was drawn with; whether it did. */
async function writeLevel(
  client: Queryable,
  person: string,
  form: URLSearchParams,
): Promise<boolean> {
  if (!form.has('level')) return false;
  const level = readLevel(form.get('level'));
  if (String(level ?? '') === (form.get('levelWas') ?? '')) return false;
  await setLevel(client, { person, level });
  return true;
}

/**
 * A post for one person among the teams: the `level` of their experience, written only when it differs from the one the
 * form was drawn with (`levelWas`). Who is in which team is changed by the move alone (`performMove`), which asks for
 * a parent's agreement and is taken back by one Undo.
 */
export async function performBoardAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<string> {
  if (form.get('action') !== 'level') throw new UnknownAction();
  const person = readId(form.get('person'), 'person');
  if (!(await writeLevel(client, person, form))) throw new TeamError('invalid', ['level']);
  return 'save';
}

/** A post of a team's page: save its details, remove it, or the experience of one of its people. */
export async function performTeamAction(
  client: Queryable,
  options: { season: string; team: string; form: URLSearchParams },
): Promise<string> {
  const { season, team, form } = options;
  switch (form.get('action')) {
    case 'team.save':
      await saveTeam(client, {
        season,
        team,
        expected: readVersion(form.get('expected')),
        values: await teamValues(client, form),
      });
      return 'team.save';
    case 'team.remove':
      await removeTeam(client, season, team);
      return 'team.remove';
    default:
      return performBoardAction(client, form);
  }
}
