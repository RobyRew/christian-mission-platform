/**
 * Who has not opened their team once the teams are open (docs/slices/P1-24.md, section 4), for whoever manages them:
 * with the number to call for whoever may read it, and whom the reminder of docs/slices/P1-22.md, 3.4 would reach.
 *
 * Each part is read under its own permission and in a transaction of its own; one that cannot be read is left out and
 * written down, and the teams are drawn without it. Nobody is offered a reminder of what they were told less than a day
 * ago, and of the others the reminder itself says whom it reaches (components/applications/remind.ts): it names what
 * else they still have to do, and leaves once a day.
 */
import { EXPORT_IDS } from '@platform/apply/staff/export';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { recordAccess } from '@platform/db/records';
import type { Board, Candidate } from '@platform/season/teams/board';
import { readOpenings, type TeamOpening } from '@platform/season/teams/opening';
import type pg from 'pg';

import type { AppSettings } from '../../settings.ts';
import { asStaff } from '../../staff.ts';
import { askRemind } from '../applications/remind.ts';
import { failure } from '../staff/refusal.ts';
import { callTo } from '../staff/reach.ts';

import { isOut } from './load.ts';

/** Somebody of a team who has not opened it. */
export interface Unopened {
  person: Candidate;
  team: string;
  /** Where a press calls them, for whoever may read their number. */
  call: string | undefined;
}

export interface After {
  unopened: Unopened[];
  /** How many of each team have opened it, by the id of the team. */
  opened: ReadonlyMap<string, number>;
  /** The applications of whom the reminder would reach. */
  remind: string[];
}

const DAY_MS = 86_400_000;

/** The numbers of the people of these applications, under `applications.read`. */
async function phonesOf(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  applications: readonly string[],
): Promise<Map<string, string>> {
  return asStaff(pool, actor, 'applications.read', async (client) => {
    const { rows } = await client.query<{ id: string; phone: string | null }>(
      `select id::text as id, core ->> 'phone' as phone from application
        where season_id = $1 and id = any ($2::uuid[])`,
      [season, applications],
    );
    await recordAccess(client, {
      kind: 'read',
      subject: 'application',
      filter: { season_id: season, asked: 'phone' },
      rowCount: rows.length,
    });
    return new Map(rows.flatMap(({ id, phone }) => (phone === null ? [] : [[id, phone] as const])));
  });
}

/** What Teams draws after the opening; nothing before it, in a season without a secret, and in an archived one. */
export async function loadAfter(
  { pool, settings }: { pool: pg.Pool; settings: AppSettings },
  actor: Actor,
  { board, opening }: { board: Board; opening: TeamOpening },
  requestId: string,
): Promise<After | undefined> {
  const season = board.season.id;
  if (
    opening.participants !== 'secret' ||
    !isOut(opening) ||
    board.season.state === 'archived' ||
    !isPlain(authorize(actor, 'teams.manage', { season }))
  ) {
    return undefined;
  }
  const orNothing = async <T>(what: string, read: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await read();
    } catch (error) {
      failure(error, `${what} not read`, { requestId, page: 'teams' });
      return undefined;
    }
  };
  const openings = await orNothing('openings of the teams', () =>
    asStaff(pool, actor, 'teams.manage', (client) => readOpenings(client, season)),
  );
  if (openings === undefined) return undefined;

  const opened = new Map(board.teams.map((team) => [team.id, 0]));
  for (const each of openings) {
    if (each.state === 'open') opened.set(each.team, (opened.get(each.team) ?? 0) + 1);
  }
  const people = new Map(
    board.teams.flatMap((team) => team.members.map((person) => [person.member?.id, person])),
  );
  const waiting = openings.flatMap((each) => {
    const person = people.get(each.member);
    return each.state !== 'ready' || person === undefined ? [] : [{ ...each, person }];
  });
  const applications = waiting.map(({ person }) => person.application);
  const phones =
    waiting.length > 0 && isPlain(authorize(actor, 'applications.read', { season }))
      ? await orNothing('numbers of the teams', () => phonesOf(pool, actor, season, applications))
      : undefined;
  const told = waiting
    .filter(({ toldAt }) => toldAt !== null && opening.now.getTime() - toldAt.getTime() >= DAY_MS)
    .map(({ person }) => person.application)
    .slice(0, EXPORT_IDS);
  const asked =
    told.length > 0 && isPlain(authorize(actor, 'campaigns.send', { season }))
      ? await orNothing('reminders of the teams', () => askRemind(pool, actor, settings, told))
      : undefined;
  return {
    unopened: waiting.map(({ person, team }) => ({
      person,
      team,
      call: callTo(phones?.get(person.application) ?? null),
    })),
    opened,
    remind: (asked?.people ?? [])
      .filter((each) => each.left === null && each.things.includes('team'))
      .map((each) => each.id),
  };
}
