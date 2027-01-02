/**
 * The tasks of a team (docs/slices/P3-05.md; TSK-01, TSK-02). Every function runs in its caller's transaction
 * and sends raw SQL with bound values only. Under a context made for `tasks.manage`, the tasks of the teams
 * that context reaches are read and written; in a person's own context, the tasks of their published teams
 * are read, and an assignee moves the state of their task and ticks its items (0045_tasks.sql). What the
 * context does not reach is `not_found`.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import type { MediaContentType } from '@platform/media/kinds';

import { refusing, TaskError } from './errors.ts';
import type { TaskState, TaskValues } from './input.ts';

/** A team whose tasks the context reads, with its season. */
export interface TaskTeam {
  id: string;
  name: string;
  /** Whether the reader is given its people: nobody stands beside a team that is still a secret. */
  namesPeople: boolean;
  season: {
    id: string;
    slug: string;
    name: Record<string, string>;
    state: string;
  };
}

/** A member of a team, as the task pages name them. */
export interface TaskPerson {
  person: string;
  givenName: string;
  familyName: string;
  function: string;
}

/** A task as a board draws it. */
export interface TaskCard {
  id: string;
  team: string;
  teamName: string;
  season: string;
  title: string;
  /** `YYYY-MM-DD`, or null. */
  dueOn: string | null;
  state: TaskState;
  version: number;
  /** Not done and due before today, in the season's time zone. */
  overdue: boolean;
  /** Not done and due today. */
  dueToday: boolean;
  assignees: TaskPerson[];
  /** Whether `assignees` says who has it; without it nobody is named, and nothing is said about it. */
  namesPeople: boolean;
  checks: { done: number; all: number };
  /** Whether the reader is one of its assignees. */
  mine: boolean;
  attachment: boolean;
}

/** The groups a list of tasks parts them into: TSK-03. What is done is folded. */
export const TASK_GROUPS = ['late', 'week', 'later'] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

/** A task as the lists draw it, with where it stands among them. */
export interface ListedTask extends TaskCard {
  /**
   * By the season's day: past its day, due from today to the end of this week (Sunday), or later, as one without a
   * day is. A done one is in none of them.
   */
  group: TaskGroup | 'done';
  /** The days left until its day, below nought once it is past; null without a day. */
  days: number | null;
  /**
   * The task given to several teams that this one is part of (0092_shared_tasks.sql): how many of those teams the
   * context reads, and how many of them have done theirs. Null for a task of one team, and wherever one alone is read.
   */
  shared: { id: string; done: number; all: number } | null;
}

/** A task's file: the asset, its download name and its type as the media store decided it. */
export interface TaskFile {
  id: string;
  name: string | null;
  contentType: MediaContentType;
}

/** One item of a task's checklist. */
export interface CheckItem {
  id: string;
  label: string;
  done: boolean;
}

/** A task with all a task's page draws. */
export interface TaskDetail extends ListedTask {
  description: string | null;
  attachmentFile: TaskFile | null;
  items: CheckItem[];
  /** The members of its team, whom it can be given to. */
  people: TaskPerson[];
  /** The season's name in each language, which the control panel's trail names. */
  seasonName: Record<string, string>;
  seasonState: string;
  doneAt: Date | null;
  /** The same task in each of its teams, this one among them, by their names; empty for a task of one team. */
  teams: ListedTask[];
  /** How many of `teams` still have the words and the day of this one, itself among them: whom `saveTask` changes. */
  alike: number;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The teams whose tasks the context reads: of one season, or of every season with `null`. */
export async function listTaskTeams(client: Queryable, season: string | null): Promise<TaskTeam[]> {
  const rows = rowsOf<{
    team: string;
    season: string;
    name: string;
    season_slug: string;
    season_name: Record<string, string>;
    season_state: string;
    names_people: boolean;
  }>(
    await client.query(
      `select team::text as team, season::text as season, name, season_slug, season_name, season_state,
              names_people
         from task_teams($1::uuid)`,
      [season],
    ),
  );
  return rows.map((row) => ({
    id: row.team,
    name: row.name,
    namesPeople: row.names_people,
    season: {
      id: row.season,
      slug: row.season_slug,
      name: row.season_name,
      state: row.season_state,
    },
  }));
}

/** The season of a task page: its name in each language, its state, and its days a task is given by. */
export interface TaskSeason {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: string;
  /** `YYYY-MM-DD`, or null. */
  trainingDay: string | null;
  startsOn: string | null;
  /** The day it is in the season's time zone, by which a task is late. */
  today: string;
}

/** The season of a task page, or `not_found`. */
export async function taskSeason(client: Queryable, season: string): Promise<TaskSeason> {
  const [row] = rowsOf<TaskSeason>(
    await client.query(
      `select id::text as id, slug, name, state, training_day::text as "trainingDay",
              starts_on::text as "startsOn", (now() at time zone time_zone)::date::text as today
         from season where id = $1`,
      [season],
    ),
  );
  if (row === undefined) throw new TaskError('not_found');
  return row;
}

/** The members of a team the context reads the tasks of, by name; the caller records the read. */
async function teamPeople(client: Queryable, team: string): Promise<TaskPerson[]> {
  const rows = rowsOf<{
    person: string;
    given_name: string;
    family_name: string;
    function: string;
  }>(
    await client.query(
      `select person::text as person, given_name, family_name, function from task_people($1)`,
      [team],
    ),
  );
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    function: row.function,
  }));
}

/** The members of each of `teams`, whom a new task can be given to: one read of `task_people`, recorded with their number. */
export async function listTaskPeople(
  client: Queryable,
  teams: readonly string[],
): Promise<Map<string, TaskPerson[]>> {
  const people = new Map<string, TaskPerson[]>();
  for (const team of teams) people.set(team, await teamPeople(client, team));
  const rowCount = [...people.values()].reduce((sum, each) => sum + each.length, 0);
  if (rowCount > 0) await recordAccess(client, { kind: 'read', subject: 'task_people', rowCount });
  return people;
}

/** What `listTasks` filters by; each left out is not a filter. */
export interface TaskFilter {
  season?: string | undefined;
  team?: string | undefined;
  /** Only the tasks given to this person. */
  assignee?: string | undefined;
  state?: TaskState | undefined;
}

interface CardRow {
  id: string;
  team: string;
  season: string;
  title: string;
  due_on: string | null;
  state: TaskState;
  version: number;
  overdue: boolean;
  due_today: boolean;
  assignees: string[];
  checks_done: number;
  checks_all: number;
  attachment: boolean;
  group: TaskGroup | 'done';
  days: number | null;
  shared: string | null;
  shared_done: number;
  shared_all: number;
}

/**
 * The day it is for the season of the task `t`. The database counts in UTC, where a task due today is still due tomorrow
 * for the first hours after midnight, and one of yesterday not yet late.
 */
export const TASK_TODAY = `(select (now() at time zone z.time_zone)::date from season z where z.id = t.season_id)`;

const CARD_COLUMNS = `t.id::text as id, t.team_id::text as team, t.season_id::text as season, t.title,
       t.due_on::text as due_on, t.state, t.version,
       (t.state <> 'done' and t.due_on < ${TASK_TODAY}) as overdue,
       (t.state <> 'done' and t.due_on = ${TASK_TODAY}) as due_today,
       array(select a.person_id::text from task_assignee a where a.task_id = t.id
              order by a.created_at, a.person_id) as assignees,
       (select count(*) from task_check_item c where c.task_id = t.id and c.done)::integer as checks_done,
       (select count(*) from task_check_item c where c.task_id = t.id)::integer as checks_all,
       t.attachment_id is not null as attachment,
       case when t.state = 'done' then 'done'
            when t.due_on < ${TASK_TODAY} then 'late'
            when t.due_on < date_trunc('week', ${TASK_TODAY})::date + 7 then 'week'
            else 'later' end as "group",
       t.due_on - ${TASK_TODAY} as days,
       t.shared_id::text as shared,
       (select count(*) from task o where o.shared_id = t.shared_id and o.state = 'done')::integer as shared_done,
       (select count(*) from task o where o.shared_id = t.shared_id)::integer as shared_all`;

/**
 * Names the cards' teams and assignees: the teams through `task_teams`, the people through `task_people`,
 * read once a team. Records one read of `task_people` with the number of people named.
 */
async function cardsOf(
  client: Queryable,
  rows: readonly CardRow[],
  reader: string | undefined,
): Promise<{ cards: ListedTask[]; people: Map<string, TaskPerson[]> }> {
  const teams = new Map<string, TaskTeam>();
  const people = new Map<string, TaskPerson[]>();
  if (rows.length > 0) {
    for (const team of await listTaskTeams(client, null)) teams.set(team.id, team);
    let named = 0;
    for (const team of new Set(rows.map((row) => row.team))) {
      const found = await teamPeople(client, team);
      named += found.length;
      people.set(team, found);
    }
    await recordAccess(client, { kind: 'read', subject: 'task_people', rowCount: named });
  }
  const cards = rows.map((row): ListedTask => {
    const members = people.get(row.team) ?? [];
    return {
      id: row.id,
      team: row.team,
      teamName: teams.get(row.team)?.name ?? '',
      season: row.season,
      title: row.title,
      dueOn: row.due_on,
      state: row.state,
      version: row.version,
      overdue: row.overdue,
      dueToday: row.due_today,
      assignees: row.assignees.flatMap((person) => {
        const found = members.find((member) => member.person === person);
        return found === undefined ? [] : [found];
      }),
      namesPeople: teams.get(row.team)?.namesPeople ?? false,
      checks: { done: row.checks_done, all: row.checks_all },
      mine: reader !== undefined && row.assignees.includes(reader),
      attachment: row.attachment,
      group: row.group,
      days: row.days,
      shared:
        row.shared === null || row.shared_all < 2
          ? null
          : { id: row.shared, done: row.shared_done, all: row.shared_all },
    };
  });
  return { cards, people };
}

/**
 * The tasks the context reads, by `filter`: those still to do before the done ones, the overdue first, then by due date
 * (those without one last), then by title. `reader` is the person whose own tasks are marked `mine`. A list is cut at 500:
 * a task given to several teams is a row for each, and with the done ones among the others it was next month's work that
 * was cut.
 */
export async function listTasks(
  client: Queryable,
  filter: TaskFilter,
  reader: string | undefined,
): Promise<ListedTask[]> {
  const rows = rowsOf<CardRow>(
    await client.query(
      `select ${CARD_COLUMNS}
         from task t
        where ($1::uuid is null or t.season_id = $1::uuid)
          and ($2::uuid is null or t.team_id = $2::uuid)
          and ($3::uuid is null or exists (
                select from task_assignee a where a.task_id = t.id and a.person_id = $3::uuid))
          and ($4::text is null or t.state = $4::text)
        order by (t.state = 'done'), t.due_on nulls last, t.title, t.id
        limit 500`,
      [filter.season ?? null, filter.team ?? null, filter.assignee ?? null, filter.state ?? null],
    ),
  );
  return (await cardsOf(client, rows, reader)).cards;
}

/** One task with its checklist, its file and the people of its team; `not_found` for none in reach. */
export async function readTask(
  client: Queryable,
  id: string,
  reader: string | undefined,
): Promise<TaskDetail> {
  const [row] = rowsOf<
    CardRow & {
      description: string | null;
      attachment_id: string | null;
      attachment_name: string | null;
      content_type: MediaContentType | null;
      season_name: Record<string, string>;
      season_state: string;
      done_at: Date | null;
    }
  >(
    await client.query(
      `select ${CARD_COLUMNS}, t.description, t.attachment_id::text as attachment_id, t.attachment_name,
              m.content_type, s.name as season_name, s.state as season_state, t.done_at
         from task t
         join season s on s.id = t.season_id
         left join media_asset m on m.id = t.attachment_id
        where t.id = $1`,
      [id],
    ),
  );
  if (row === undefined) throw new TaskError('not_found');
  const items = rowsOf<{ id: string; label: string; done: boolean }>(
    await client.query(
      `select id::text as id, label, done from task_check_item
        where task_id = $1 order by created_at, id`,
      [id],
    ),
  );
  // The other teams' part of a task given to several, as far as the context reaches.
  const others =
    row.shared === null || row.shared_all < 2
      ? []
      : rowsOf<CardRow & { description: string | null }>(
          await client.query(
            `select ${CARD_COLUMNS}, t.description from task t where t.shared_id = $1::uuid and t.id <> $2::uuid`,
            [row.shared, id],
          ),
        );
  const { cards, people } = await cardsOf(client, [row, ...others], reader);
  const [card] = cards;
  if (card === undefined) throw new TaskError('not_found');
  return {
    ...card,
    description: row.description,
    attachmentFile:
      row.attachment_id === null || row.content_type === null
        ? null
        : { id: row.attachment_id, name: row.attachment_name, contentType: row.content_type },
    items,
    people: people.get(row.team) ?? [],
    seasonName: row.season_name,
    seasonState: row.season_state,
    doneAt: row.done_at,
    teams:
      others.length === 0
        ? []
        : [...cards].sort((one, other) => one.teamName.localeCompare(other.teamName)),
    alike: [row, ...others].filter(
      (each) =>
        each.title === row.title &&
        each.description === row.description &&
        each.due_on === row.due_on,
    ).length,
  };
}

/** The version of a task the context reads, or `not_found`. */
async function versionOf(
  client: Queryable,
  id: string,
): Promise<{ version: number; team: string }> {
  const [row] = rowsOf<{ version: number; team: string }>(
    await client.query(`select version, team_id::text as team from task where id = $1`, [id]),
  );
  if (row === undefined) throw new TaskError('not_found');
  return row;
}

/** `stale` when the task is there at another version, `not_found` when it is not there. */
async function refuseUnchanged(client: Queryable, id: string): Promise<never> {
  await versionOf(client, id);
  throw new TaskError('stale');
}

/** The team of each of `people` among `teams`, by the members the context reads. Nobody is named, so none is recorded. */
async function teamsOfPeople(
  client: Queryable,
  teams: readonly TaskTeam[],
  people: readonly string[],
): Promise<Map<string, TaskTeam[]>> {
  const rows = rowsOf<{ team: string; person: string }>(
    await client.query(
      `select t.team::text as team, p.person::text as person
         from unnest($1::uuid[]) as t (team), lateral task_people(t.team) as p
        where p.person = any ($2::uuid[])`,
      [teams.map((team) => team.id), [...people]],
    ),
  );
  const found = new Map<string, TaskTeam[]>();
  for (const { team, person } of rows) {
    const theirs = teams.find((each) => each.id === team);
    if (theirs !== undefined) found.set(person, [...(found.get(person) ?? []), theirs]);
  }
  return found;
}

/**
 * A new task, given to `teams` and to `people`, and its id (the first one's, by the names of the teams). The task of a
 * person is of their team: a team named by a person alone gets it too. Given to several teams it is a task in each,
 * with its own state and its own people, and they are one task given to several (0092_shared_tasks.sql).
 *
 * A team is looked up among those the context reaches, of `season` when one is named: one that is not among them is
 * `not_found`, and so is nobody's team. Without a team and without a person the task is given to nobody: `invalid`.
 */
export async function createTask(
  client: Queryable,
  input: {
    teams: readonly string[];
    people: readonly string[];
    values: TaskValues;
    season?: string | undefined;
  },
): Promise<string> {
  const { values, people } = input;
  const within = await listTaskTeams(client, input.season ?? null);
  const chosen = new Map<string, TaskTeam>();
  for (const id of input.teams) {
    const team = within.find((each) => each.id === id);
    if (team === undefined) throw new TaskError('not_found', ['team']);
    chosen.set(team.id, team);
  }
  if (chosen.size === 0 && people.length === 0) throw new TaskError('invalid', ['team']);
  const theirs =
    people.length === 0
      ? new Map<string, TaskTeam[]>()
      : await teamsOfPeople(client, within, people);
  const given = new Map<string, string[]>();
  for (const person of people) {
    const teams = theirs.get(person) ?? [];
    if (teams.length === 0) throw new TaskError('not_member', ['person']);
    // In several teams, of one season or of more, the person has it in the chosen ones, else in the latest.
    const [first] = teams;
    const among = teams.filter((team) => chosen.has(team.id));
    for (const team of among.length > 0 || first === undefined ? among : [first]) {
      chosen.set(team.id, team);
      given.set(team.id, [...(given.get(team.id) ?? []), person]);
    }
  }
  const teams = within.filter((team) => chosen.has(team.id));
  if (new Set(teams.map((team) => team.season.id)).size > 1) {
    throw new TaskError('invalid', ['team']);
  }
  return refusing(async () => {
    const [shared] =
      teams.length < 2
        ? []
        : rowsOf<{ id: string }>(await client.query(`select gen_random_uuid()::text as id`));
    const made: string[] = [];
    for (const team of teams) {
      const [row] = rowsOf<{ id: string }>(
        await client.query(
          `insert into task (team_id, season_id, title, description, due_on, shared_id)
           values ($1, $2, $3, $4, $5::date, $6::uuid)
           returning id::text as id`,
          [
            team.id,
            team.season.id,
            values.title,
            values.description,
            values.dueOn,
            shared?.id ?? null,
          ],
        ),
      );
      if (row === undefined) throw new TaskError('not_found');
      const assignees = given.get(team.id) ?? [];
      for (const person of assignees) {
        await client.query(
          `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)
           on conflict do nothing`,
          [row.id, team.id, person],
        );
      }
      await recordChange(client, {
        action: 'task.add',
        entity: 'task',
        entityId: row.id,
        fields: [
          'title',
          'description',
          'due_on',
          ...(shared === undefined ? [] : ['shared_id']),
          ...(assignees.length > 0 ? ['assignees'] : []),
        ],
      });
      made.push(row.id);
    }
    const [first] = made;
    if (first === undefined) throw new TaskError('not_found', ['team']);
    return first;
  });
}

/**
 * Saves the words and the due date of a task read at `expected`. With `everywhere` they are saved in the other teams of
 * a task given to several too, within the context's reach: where they are still the ones this task had. A team whose
 * leader wrote its own words keeps them.
 */
export async function saveTask(
  client: Queryable,
  input: { id: string; expected: number; values: TaskValues; everywhere?: boolean },
): Promise<void> {
  const { id, expected, values } = input;
  const saved = await refusing(async () => {
    const [before] = rowsOf<{ shared: string | null }>(
      await client.query(
        `select shared_id::text as shared from task where id = $1 and version = $2`,
        [id, expected],
      ),
    );
    if (before === undefined) return refuseUnchanged(client, id);
    const others =
      input.everywhere !== true || before.shared === null
        ? []
        : rowsOf<{ id: string }>(
            await client.query(
              `update task t
                  set title = $3, description = $4, due_on = $5::date, version = t.version + 1
                 from task o
                where o.id = $1 and o.version = $2
                  and t.shared_id = o.shared_id and t.id <> o.id
                  and t.title = o.title
                  and t.description is not distinct from o.description
                  and t.due_on is not distinct from o.due_on
              returning t.id::text as id`,
              [id, expected, values.title, values.description, values.dueOn],
            ),
          );
    const own = rowsOf<{ id: string }>(
      await client.query(
        `update task set title = $2, description = $3, due_on = $4::date, version = version + 1
          where id = $1 and version = $5
          returning id::text as id`,
        [id, values.title, values.description, values.dueOn, expected],
      ),
    );
    if (own.length === 0) return refuseUnchanged(client, id);
    return [...own, ...others];
  });
  for (const row of saved) {
    await recordChange(client, {
      action: 'task.save',
      entity: 'task',
      entityId: row.id,
      fields: ['title', 'description', 'due_on'],
    });
  }
}

/** Moves a task read at `expected` to `state`: by an assignee in their own context, or by a manager. */
export async function moveTask(
  client: Queryable,
  input: { id: string; expected: number; state: TaskState },
): Promise<void> {
  await refusing(async () => {
    const result = rowsOf<{ id: string }>(
      await client.query(
        `update task set state = $2, version = version + 1
          where id = $1 and version = $3
          returning id::text as id`,
        [input.id, input.state, input.expected],
      ),
    );
    if (result.length === 0) await refuseUnchanged(client, input.id);
  });
  await recordChange(client, {
    action: 'task.state',
    entity: 'task',
    entityId: input.id,
    fields: ['state'],
  });
}

/** Gives a task to a member of its team; giving it twice changes nothing. */
export async function assignTask(
  client: Queryable,
  input: { id: string; person: string },
): Promise<void> {
  const { team } = await versionOf(client, input.id);
  await refusing(() =>
    client.query(
      `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)
       on conflict do nothing`,
      [input.id, team, input.person],
    ),
  );
  await recordChange(client, {
    action: 'task.assign',
    entity: 'task',
    entityId: input.id,
    fields: ['assignees'],
  });
}

/** Takes a task from a person; taking it from someone who does not have it changes nothing. */
export async function unassignTask(
  client: Queryable,
  input: { id: string; person: string },
): Promise<void> {
  await versionOf(client, input.id);
  await refusing(() =>
    client.query(`delete from task_assignee where task_id = $1 and person_id = $2`, [
      input.id,
      input.person,
    ]),
  );
  await recordChange(client, {
    action: 'task.unassign',
    entity: 'task',
    entityId: input.id,
    fields: ['assignees'],
  });
}

/** Adds an item to a task's checklist. */
export async function addItem(
  client: Queryable,
  input: { task: string; label: string },
): Promise<void> {
  const { team } = await versionOf(client, input.task);
  await refusing(() =>
    client.query(`insert into task_check_item (task_id, team_id, label) values ($1, $2, $3)`, [
      input.task,
      team,
      input.label,
    ]),
  );
  await recordChange(client, {
    action: 'task.item.add',
    entity: 'task',
    entityId: input.task,
    fields: ['items'],
  });
}

/** Ticks an item of a task, or clears its tick: by an assignee in their own context, or by a manager. */
export async function tickItem(
  client: Queryable,
  input: { task: string; item: string; done: boolean },
): Promise<void> {
  await refusing(async () => {
    const result = rowsOf<{ id: string }>(
      await client.query(
        `update task_check_item set done = $3 where id = $2 and task_id = $1 returning id::text as id`,
        [input.task, input.item, input.done],
      ),
    );
    if (result.length === 0) throw new TaskError('not_found', ['item']);
  });
  await recordChange(client, {
    action: 'task.item.tick',
    entity: 'task',
    entityId: input.task,
    fields: ['items'],
  });
}

/** Removes an item of a task's checklist. */
export async function removeItem(
  client: Queryable,
  input: { task: string; item: string },
): Promise<void> {
  await refusing(async () => {
    const result = rowsOf<{ id: string }>(
      await client.query(
        `delete from task_check_item where id = $2 and task_id = $1 returning id::text as id`,
        [input.task, input.item],
      ),
    );
    if (result.length === 0) throw new TaskError('not_found', ['item']);
  });
  await recordChange(client, {
    action: 'task.item.remove',
    entity: 'task',
    entityId: input.task,
    fields: ['items'],
  });
}

/**
 * Removes a task read at `expected`, and gives the files it named, for the caller to delete afterwards. With
 * `everywhere` the task goes from the other teams it was given to as well, within the context's reach.
 */
export async function removeTask(
  client: Queryable,
  input: { id: string; expected: number; everywhere?: boolean },
): Promise<string[]> {
  const removed = await refusing(async () => {
    const [own] = rowsOf<{ id: string; attachment: string | null; shared: string | null }>(
      await client.query(
        `delete from task where id = $1 and version = $2
          returning id::text as id, attachment_id::text as attachment, shared_id::text as shared`,
        [input.id, input.expected],
      ),
    );
    if (own === undefined) return refuseUnchanged(client, input.id);
    if (input.everywhere !== true || own.shared === null) return [own];
    const others = rowsOf<{ id: string; attachment: string | null }>(
      await client.query(
        `delete from task where shared_id = $1::uuid
          returning id::text as id, attachment_id::text as attachment`,
        [own.shared],
      ),
    );
    return [own, ...others];
  });
  for (const row of removed) {
    await recordChange(client, { action: 'task.remove', entity: 'task', entityId: row.id });
  }
  return removed.flatMap(({ attachment }) => (attachment === null ? [] : [attachment]));
}

/**
 * Makes a stored file the task's attachment under `name` (or none to clear it), and gives the file it named
 * before, for the caller to delete afterwards (the slice's choice 8).
 */
export async function setAttachment(
  client: Queryable,
  input: { id: string; asset: string | null; name: string | null },
): Promise<string | null> {
  const [before] = rowsOf<{ attachment: string | null }>(
    await client.query(`select attachment_id::text as attachment from task where id = $1`, [
      input.id,
    ]),
  );
  if (before === undefined) throw new TaskError('not_found');
  await refusing(async () => {
    const result = rowsOf<{ id: string }>(
      await client.query(
        `update task set attachment_id = $2, attachment_name = $3, version = version + 1
          where id = $1 returning id::text as id`,
        [input.id, input.asset, input.asset === null ? null : input.name],
      ),
    );
    if (result.length === 0) throw new TaskError('not_found');
  });
  await recordChange(client, {
    action: input.asset === null ? 'task.detach' : 'task.attach',
    entity: 'task',
    entityId: input.id,
    fields: ['attachment_id', 'attachment_name'],
  });
  return before.attachment === input.asset ? null : before.attachment;
}

/** The file of a task the context reads, with its download name, or null. */
export async function attachmentOf(client: Queryable, id: string): Promise<TaskFile | null> {
  const [row] = rowsOf<{ id: string; name: string | null; content_type: MediaContentType }>(
    await client.query(
      `select m.id::text as id, t.attachment_name as name, m.content_type
         from task t join media_asset m on m.id = t.attachment_id
        where t.id = $1`,
      [id],
    ),
  );
  return row === undefined ? null : { id: row.id, name: row.name, contentType: row.content_type };
}
