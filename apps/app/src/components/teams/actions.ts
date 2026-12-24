/**
 * The posts of the teams' pages (docs/slices/P2-03.md), each a form with `action`, run inside the page's
 * transaction under `teams.manage` through `@platform/season/teams/*`, which refuses with a `TeamError`. Each
 * gives the word of the line `?done=` shows after it. A post that names no action of its page is
 * `UnknownAction` (400).
 */
import type { Queryable } from '@platform/db/context';
import type { SendSettings } from '@platform/email/templates/render';
import { place, setLevel, unplace } from '@platform/season/teams/board';
import {
  readFunction,
  readId,
  readLevel,
  readLocation,
  readTeam,
  readVersion,
} from '@platform/season/teams/input';
import { TeamError } from '@platform/season/teams/errors';
import { addLocation, listLocations, saveLocation } from '@platform/season/teams/locations';
import { publishAssignments } from '@platform/season/teams/publish';
import { addTeam, removeTeam, saveTeam } from '@platform/season/teams/teams';

import { UnknownAction } from '../staff/form.ts';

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
    },
    (id) => locations.find((location) => location.id === id)?.name,
  );
}

/**
 * A post of a season's teams page: add a team, or publish the assignments (`publish` the first time,
 * `announce` after), once the question was answered (docs/slices/P2-03.md, choice 3). `href` is the members' team
 * page, the emails' button.
 */
export async function performTeamsAction(
  client: Queryable,
  options: { season: string; form: URLSearchParams; href: string; settings: SendSettings },
): Promise<string> {
  const { season, form } = options;
  switch (form.get('action')) {
    case 'team.add':
      await addTeam(client, season, await teamValues(client, form));
      return 'team.add';
    case 'publish': {
      const result = await publishAssignments(client, {
        season,
        href: options.href,
        settings: options.settings,
        asked: form.get('asked') ?? '',
      });
      return result.first ? 'publish' : 'announce';
    }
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
 * Refuses, on the team, a `save` of the board that names no team for someone who is in none and changes no
 * level. It would change nothing, and the board told it as saved.
 */
export function refuseEmptyPlacing(form: URLSearchParams): void {
  if (form.get('action') !== 'save') return;
  if ((form.get('team') ?? '') !== '' || (form.get('member') ?? '') !== '') return;
  if (
    form.has('level') &&
    String(readLevel(form.get('level')) ?? '') !== (form.get('levelWas') ?? '')
  )
    return;
  throw new TeamError('invalid', ['team']);
}

/**
 * A post of the board, or of a team's roster: `save` one person's team, function and level (a team left
 * empty takes a member out), the `level` alone of someone not placed yet, or `remove` a member. A level is
 * written only when it differs from the one the form was drawn with (`levelWas`).
 */
export async function performBoardAction(
  client: Queryable,
  options: { season: string; form: URLSearchParams },
): Promise<string> {
  const { season, form } = options;
  switch (form.get('action')) {
    case 'level': {
      const person = readId(form.get('person'), 'person');
      if (!(await writeLevel(client, person, form))) throw new TeamError('invalid', ['level']);
      return 'save';
    }
    case 'save': {
      const person = readId(form.get('person'), 'person');
      await writeLevel(client, person, form);
      const team = form.get('team') ?? '';
      const member = form.get('member') ?? '';
      if (team === '') {
        if (member !== '') await unplace(client, { season, member: readId(member, 'person') });
        return 'save';
      }
      await place(client, {
        season,
        person,
        team: readId(team, 'team'),
        function: readFunction(form.get('function')),
      });
      return 'save';
    }
    case 'remove':
      await unplace(client, { season, member: readId(form.get('member'), 'person') });
      return 'remove';
    default:
      throw new UnknownAction();
  }
}

/** A post of a team's page: save its details, remove it, or one of the board's posts for its people. */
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
      return performBoardAction(client, { season, form });
  }
}
