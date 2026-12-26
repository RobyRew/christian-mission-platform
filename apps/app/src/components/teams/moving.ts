/**
 * The post that moves people between the teams of a season, its Undo, and what the page after it is told
 * (docs/slices/P1-23.md, section 8). One route takes one person or many, from the list of people and from the teams
 * (pages/admin/seasons/[season]/teams/move.astro); the database decides who goes (`@platform/season/teams/move`).
 *
 * Whom to move, repeated: `item=<application>:<version>`, as the list of people posts whoever is ticked, or
 * `person=<person>:<team they stand in, or ->`, as the teams do; the second says when somebody else has moved them since
 * the page was drawn. Where to: `team=<team>`, `team=<team>:<function>` for a place of its leaders, `team=out`, and
 * `team=new` for a team that is made for them first.
 */
import { type Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import type pg from 'pg';
import {
  FUNCTIONS,
  readFunction,
  readLevel,
  type TeamFunction,
} from '@platform/season/teams/input';
import { setLevel } from '@platform/season/teams/board';
import { TeamError } from '@platform/season/teams/errors';
import {
  type MoveItem,
  movePeople,
  readMove,
  type TeamMove,
  undoPeople,
  type UndoOutcome,
} from '@platform/season/teams/move';
import { readOpening } from '@platform/season/teams/opening';
import { readTeam } from '@platform/season/teams/teams';

import { asStaff } from '../../staff.ts';
import { PEOPLE_PATH } from '../applications/paths.ts';
import { failure } from '../staff/refusal.ts';
import { withQuery } from '../staff/paths.ts';

import { isOut } from './load.ts';
import { backOf, TEAMS_PATH } from './paths.ts';

/** What stands in `team` beside the id of one. */
export const OUT = 'out';
export const NEW = 'new';
/** What stands for no team beside a person. */
export const NOWHERE = '-';

export interface AskedMove {
  /** A team, null for out of the teams, or `NEW` for one that is still to be made. */
  team: string | null;
  function: TeamFunction | undefined;
  items: MoveItem[];
}

function idOf(text: string, field: string): string {
  const id = normalId(text);
  if (id === undefined) throw new TeamError('invalid', [field]);
  return id;
}

/** Whom a post names, in the order it names them. */
export function itemsOf(form: URLSearchParams): MoveItem[] {
  const listed = form.getAll('item').map((item) => ({
    application: idOf(item.split(':')[0] ?? '', 'person'),
  }));
  const placed = form.getAll('person').map((text) => {
    const [person = '', seen] = text.split(':');
    if (seen === undefined) return { person: idOf(person, 'person') };
    return {
      person: idOf(person, 'person'),
      seen: seen === NOWHERE ? null : idOf(seen, 'person'),
    };
  });
  return [...listed, ...placed];
}

/** What a post asks for; a `TeamError` on the field that is no answer. */
export function askedOf(form: URLSearchParams): AskedMove {
  const items = itemsOf(form);
  if (items.length === 0) throw new TeamError('invalid', ['person']);
  const [team = '', place] = (form.get('team') ?? '').split(':');
  const given = place ?? form.get('function') ?? '';
  const wanted = given === '' ? undefined : readFunction(given);
  if (team === OUT) return { team: null, function: undefined, items };
  if (team === NEW) return { team: NEW, function: wanted, items };
  return { team: idOf(team, 'team'), function: wanted, items };
}

/** The fields by which a new team is made for the same people: the sheet of the teams carries them on. */
export function carriedOf(form: URLSearchParams): [string, string][] {
  return (['item', 'person'] as const).flatMap((name) =>
    form.getAll(name).map((value): [string, string] => [name === 'person' ? 'with' : name, value]),
  );
}

/** Whom an address or a sheet for a new team carries, as `itemsOf` reads them. */
export function carriedForm(from: URLSearchParams): URLSearchParams {
  const form = new URLSearchParams();
  for (const value of from.getAll('item')) form.append('item', value);
  for (const value of from.getAll('with')) form.append('person', value);
  return form;
}

/** The page a post leads back to: named by its form, or by the address a button of another form sent it to. */
const backIn = (form: URLSearchParams, url: URL): URL =>
  backOf(form.get('back') ?? url.searchParams.get('back'), url);

/** Whoever stayed where they were and was to be moved. */
const stayed = (move: TeamMove): TeamMove['people'] =>
  move.people.filter((each) => each.outcome !== 'moved' && each.outcome !== 'same');

/**
 * Where a move leads: back to the page it was sent from, with the act to say, and with whoever could not go ticked
 * still. From somebody in hand it goes on to who comes next.
 */
export function movedAddress(form: URLSearchParams, url: URL, move: TeamMove): string {
  const back = backIn(form, url);
  back.searchParams.set('moved', move.act);
  const left = stayed(move);
  const next = normalId(form.get('next') ?? '');
  if (form.has('next') && left[0] !== undefined) {
    back.searchParams.set('person', left[0].person);
  } else if (next !== undefined) {
    back.searchParams.set('person', next);
  } else {
    for (const each of left) {
      const id = back.pathname === PEOPLE_PATH ? each.application : each.person;
      if (id !== null) back.searchParams.append('tick', id);
    }
  }
  return withLanguage(back, url);
}

/** Where an Undo leads: the page the move was said on, with what became of it. */
export function undoneAddress(form: URLSearchParams, url: URL, outcome: UndoOutcome): string {
  const back = backIn(form, url);
  back.searchParams.set('undo', outcome);
  return withLanguage(back, url);
}

/** Where a move into a team that is not made yet leads: the sheet of a new team, with whom it takes. */
export function newTeamAddress(
  form: URLSearchParams,
  url: URL,
  said: Readonly<Record<string, string>>,
): string {
  const [path = TEAMS_PATH, text = ''] = withQuery(TEAMS_PATH, url, {
    ...said,
    add: 'team',
  }).split('?');
  const query = new URLSearchParams(text);
  for (const [name, value] of carriedOf(form)) query.append(name, value);
  const back = backIn(form, url);
  if (back.pathname !== TEAMS_PATH) query.set('back', `${back.pathname}${back.search}`);
  return `${path}?${query.toString()}#team-new`;
}

function withLanguage(back: URL, url: URL): string {
  const [, text = ''] = withQuery(back.pathname, url).split('?');
  const language = new URLSearchParams(text).get('lang');
  if (language !== null) back.searchParams.set('lang', language);
  return `${back.pathname}${back.search}`;
}

/**
 * Moves whom the post names, and gives what became of each. The experience of one person goes with their placing when the
 * form carries another than it was drawn with.
 */
export async function performMove(
  client: Queryable,
  options: { season: string; asked: AskedMove; form?: URLSearchParams },
): Promise<TeamMove> {
  const { season, asked, form } = options;
  const act = await movePeople(client, {
    season,
    team: asked.team,
    function: asked.function,
    items: asked.items,
  });
  const move = await readMove(client, act);
  if (move === null) throw new TeamError('not_found');
  const [one] = move.people;
  if (form?.has('level') === true && move.people.length === 1 && one?.outcome === 'moved') {
    const level = readLevel(form.get('level'));
    if (String(level ?? '') !== (form.get('levelWas') ?? '')) {
      await setLevel(client, { person: one.person, level });
    }
  }
  return move;
}

/** Takes back a whole move, for whoever made it. */
export async function performUndo(client: Queryable, form: URLSearchParams): Promise<UndoOutcome> {
  return undoPeople(client, normalId(form.get('act') ?? '') ?? '');
}

/** A move as the page says it: the team as it is now, and whether the teams may be named beside a person. */
export interface MoveSaid {
  move: TeamMove;
  team:
    | {
        name: string;
        has: number;
        of: number | null;
        /** How many lead it or help to. */
        leaders: number;
      }
    | undefined;
  /** The teams are out: a page that is not theirs may name a team beside a person (docs/slices/P1-24.md, rule 5). */
  out: boolean;
}

/** The move an address names (`?moved=`), for whoever made it; nothing for any other, and for one no longer kept. */
export async function movedAt(
  locals: App.Locals,
  actor: Actor | undefined,
  url: URL,
): Promise<MoveSaid | undefined> {
  const act = normalId(url.searchParams.get('moved') ?? '');
  if (act === undefined || actor === undefined) return undefined;
  const read = async (client: pg.PoolClient): Promise<MoveSaid | undefined> => {
    const move = await readMove(client, act);
    if (move === null) return undefined;
    const team = move.team === null ? undefined : await readTeam(client, move.season, move.team);
    return {
      move,
      team:
        team === undefined
          ? undefined
          : {
              name: team.name,
              has: FUNCTIONS.reduce((sum, each) => sum + team.counts[each], 0),
              of: team.places,
              leaders: team.counts.leader + team.counts.assistant_leader,
            },
      out: isOut(await readOpening(client, move.season)),
    };
  };
  try {
    return await asStaff(locals.services().pool, actor, 'teams.manage', read);
  } catch (error) {
    // What was done stands; that it cannot be said again is written down, and the page is drawn without it.
    failure(error, 'team move not read', { requestId: locals.requestId, page: 'teams.move' });
    return undefined;
  }
}

/** What an Undo said, as an address carries it. */
export function undoneAt(url: URL): UndoOutcome | undefined {
  const outcome = url.searchParams.get('undo');
  return (['undone', 'late', 'changed', 'none'] as const).find((each) => each === outcome);
}
