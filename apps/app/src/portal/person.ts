/**
 * Who the person is to the portal's frame (docs/slices/P1-22.md, section 2; docs/portal.md, §3): their name for the
 * picture, the roles that choose their places, whether their team is published, and the teams they lead. The layout
 * asks here on every page, whatever the page gave it, so that the places are the same from one page to the next.
 *
 * The roles are read with the second factor counted as present and with the ones that wait for it: what the person
 * would hold after the step. They choose what is drawn and decide no access: every page asks its own guard, and the
 * Receipt button asks the actor of the session (./nav.ts, `portalReceipt`).
 *
 * One transaction in the person's own context, once per request. It reads the person's own name, roles and teams and
 * records no access, as the reads of the bell and of the actor do not.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { readActor } from '@platform/db/actor';
import type pg from 'pg';

import { asOwn } from '../applicant.ts';
import { failure } from '../components/staff/refusal.ts';

export interface PortalPerson {
  /** The person's name, or none for an account without a person. */
  name: { given: string; family: string } | undefined;
  /** What the person holds once every role of theirs is active; none for an account without a person. */
  roles: Actor | undefined;
  /** Whether they are in a published team of a season that is not archived. */
  team: boolean;
  /** The teams they lead, of seasons that are not archived: those whose money their role opens. */
  leads: string[];
}

/** An account that no person is linked to, or whose person is gone. */
const NOBODY: PortalPerson = { name: undefined, roles: undefined, team: false, leads: [] };

/** The teams among `teams` whose money `roles` open: a leader's own, and not those a role of the season reaches. */
export function ledTeams(roles: Actor, teams: readonly string[]): string[] {
  const own = new Set(
    roles.assignments.flatMap((each) => (each.scope.type === 'team' ? [each.scope.id] : [])),
  );
  return teams.filter((team) => own.has(team) && isPlain(authorize(roles, 'money.view', { team })));
}

export async function readPortalPerson(
  client: pg.PoolClient,
  person: string,
): Promise<PortalPerson> {
  const { rows } = await client.query<{
    given_name: string;
    family_name: string;
    team: boolean;
    teams: string[];
  }>(
    `select p.given_name, p.family_name,
            exists (select from own_teams() o where o.season_state <> 'archived') as team,
            array(
              select distinct a.team_id::text
                from role_assignment a join season s on s.id = public.team_season(a.team_id)
               where a.person_id = p.id and s.state <> 'archived'
            ) as teams
       from person p where p.id = $1`,
    [person],
  );
  const [row] = rows;
  const roles = await readActor(client, person, { secondFactor: true, waiting: true });
  if (row === undefined || roles === undefined) return NOBODY;
  return {
    name: { given: row.given_name, family: row.family_name },
    roles,
    team: row.team,
    leads: ledTeams(roles, row.teams),
  };
}

const asked = new WeakMap<App.Locals, Promise<PortalPerson | undefined>>();

/** Who the person of the request is, read once; nothing when it could not be read. */
export function portalPerson(locals: App.Locals): Promise<PortalPerson | undefined> {
  const known = asked.get(locals);
  if (known !== undefined) return known;
  const read = readOnce(locals);
  asked.set(locals, read);
  return read;
}

async function readOnce(locals: App.Locals): Promise<PortalPerson | undefined> {
  const { person } = locals.access;
  if (person === undefined) return NOBODY;
  try {
    const { pool } = locals.services();
    return await asOwn(pool, person, (client) => readPortalPerson(client, person));
  } catch (error) {
    failure(error, 'portal person failed', {
      requestId: locals.requestId,
      page: 'portal.person',
    });
    return undefined;
  }
}

const LETTERS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The one or two letters of the picture. */
export function initialsOf(name: PortalPerson['name']): string {
  if (name === undefined) return '';
  const first = (word: string): string => {
    const [letter] = LETTERS.segment(word.trim());
    return letter?.segment ?? '';
  };
  return `${first(name.given)}${first(name.family)}`.toLocaleUpperCase();
}
