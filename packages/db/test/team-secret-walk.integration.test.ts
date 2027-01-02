/**
 * The walk over the catalogue of the database (docs/slices/P1-24.md, "One function decides"). Every function and every
 * policy that a context of a person can reach, by itself, through another function or by a trigger, and that reads a
 * team, a place in one or a location, asks `team_open_to` or `own_team_open`, or stands on a list below with its
 * reason. Something new that reads them without asking fails here by its name.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

/** The service roles that carry the context of a person, and of nobody. */
const REACHING = ['app_rw', 'web_ro'];
/** The two locks for one person. */
const ASKS = /\b(?:team_open_to|own_team_open)\b/;
/** The first lock, for what the office reads: out for everybody, or read by whoever holds `teams.read`. */
const FIRST_LOCK = /\b(?:team_is_out|season_is_out|team_secret_read|task_staff_reads)\b/;
/** A read of the tables that say who is in which team, and where it goes. */
const READS =
  /(?:\b(?:from|join|update|into|using|only)\s+(?:public\.)?|\bpublic\.)(?:team|team_member|task_assignee|location)\b/i;
/** The tables themselves, whatever a policy on them says. */
const TABLES = new Set([
  'team',
  'team_member',
  'location',
  'team_opening',
  'team_move',
  'team_act',
  'team_act_person',
]);

/** Asked by the office for something else than the teams: a team is beside a person once it is out (rule 5 of 2.3). */
const FIRST_LOCK_ALONE = [
  'announcement_recipients',
  'announcement_teams',
  'announcement_teams_guard',
  'campaign_audience',
  'campaign_groups',
  'campaign_teams',
  'everyone_of',
  'money_names',
  'own_arrival_fetchers',
  'secret_names',
  'survey_audience',
  'survey_respondents',
  'survey_teams',
  'task_people',
  'task_teams',
];

/** What may read a team without asking, by its reason. A new line here is a decision: it says why nobody learns a team. */
const LISTED: Readonly<Record<string, readonly string[]>> = {
  'the locks themselves, and the office that opens the teams': [
    'own_team_doors',
    'team_evening_lasts',
    'team_known',
    'team_leaders_stay',
    'team_lock_since',
    'team_move_undo',
    'team_open',
    'team_open_mine',
    'team_open_next',
    'team_opening_close',
    'team_opening_read',
    'team_opening_settle',
    'team_openings',
    'team_secret_read',
    'team_state',
  ],
  'the office that moves people, under teams.manage of the season (0093)': [
    'team_act_move',
    'team_act_read',
    'team_act_undo',
  ],
  'the office that reminds: it names a team that is open and not opened to teams.manage alone, never which (0096)':
    ['reminder_state'],
  'the roles of a team, which follow its opening': ['team_role_wanted', 'team_roles_sync'],
  'counts the teams made before one that own_teams gave, for its colour (0095)': [
    'own_team_places',
  ],
  'says whether a typed word is a village of the list, to whoever edits the public pages': [
    'names_a_village',
  ],
  'says whether typed words name a place or a team, never which, to whoever moderates the testimonials (0108)':
    ['testimonial_names_place'],
  'tells a person something, after team_tells': ['task_assignee_notify', 'team_waiting_tell'],
  'asks through task_member, which asks both locks': ['task_assigned'],
  'the names of the teams alone, to aim an event or a budget: nobody stands beside them': [
    'event_choices_teams',
    'money_teams',
  ],
  'gives the office who may drive, by name: that somebody is of a team, never which, nor that they lead one (0091)':
    ['arrival_drivers'],
  'its answer holds no team and does not differ by one': [
    'chat_season_people',
    'chat_serves',
    'season_member',
    'season_money_pending',
    'survey_season_members',
    'team_season',
  ],
  'keeps a write right, and its refusal says nobody’s team': [
    'application_team_leave',
    'email_outbox_team_named',
    'expense_guard',
    'money_team_guard',
    'receipt_join_check',
    'receipt_place',
    'survey_assignment_team',
    'task_assignee_guard',
    'team_day_note_guard',
    'team_reconciliation_guard',
  ],
  'rows put away, put back or deleted whole; lifecycle_export gives a person theirs, and asks': [
    'application_undo_keep',
    'application_undo_take',
    'lifecycle_rows',
    'season_rows',
    'team_member_task_leave',
  ],
  'takes a team that is deleted out of the events that were for several, and answers nobody (0101)':
    ['event_team_gone'],
  'a leader’s own team, whose role comes with the opening, once it is out: programme_teams asks the first lock (0101)':
    ['programme_choices', 'programme_teams'],
  'the file of a season, which is made from the day it may be deleted': ['season_export_rows'],
};

/** The policies that open a team without asking, by their reason. */
const POLICIES: Readonly<Record<string, readonly string[]>> = {
  'the office that arranges the teams': [
    'location.location_teams_add',
    'location.location_teams_change',
    'team.team_manage',
    'team_member.team_member_manage',
    'team_opening.team_opening_read',
  ],
  'teams.read of the office, or of a leader, whose role comes with the opening': [
    'location.location_teams_read',
    'team.team_read',
    'team_member.team_member_read',
  ],
  'a season copied into a new one, its teams without their people': [
    'team.team_clone_read',
    'team.team_clone_shell',
  ],
};

let database: MigratedDatabase;

interface Definition {
  name: string;
  body: string;
  reached: boolean;
}

/** The functions by name with their text (those of one name together), and whether a statement or a trigger runs them. */
async function functionsOf(client: pg.Client): Promise<Map<string, Definition>> {
  const { rows } = await client.query<Definition>(
    `select p.proname as name, string_agg(pg_get_functiondef(p.oid), e'\\n') as body,
            bool_or(
              exists (select from unnest($1::text[]) r (name) where has_function_privilege(r.name, p.oid, 'execute'))
              or exists (
                select from pg_trigger t
                 where t.tgfoid = p.oid
                   and exists (
                     select from unnest($1::text[]) r (name)
                      where has_any_column_privilege(r.name, t.tgrelid, 'insert, update')
                         or has_table_privilege(r.name, t.tgrelid, 'delete')))
            ) as reached
       from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      group by p.proname`,
    [REACHING],
  );
  return new Map(rows.map((row) => [row.name, row]));
}

interface Policy {
  table: string;
  name: string;
  text: string;
}

async function policiesOf(client: pg.Client): Promise<Policy[]> {
  const { rows } = await client.query<Policy>(
    `select tablename as "table", policyname as name, concat_ws(' ', qual, with_check) as text
       from pg_policies
      where schemaname = 'public' and roles && ($1::text[] || 'public'::text)::name[]
      order by 1, 2`,
    [REACHING],
  );
  return rows;
}

/** What a context can run: what it may call, what a policy calls, and whatever those call. */
function reachable(functions: Map<string, Definition>, policies: readonly Policy[]): Definition[] {
  const calls = (text: string): string[] =>
    [...text.matchAll(/\b([a-z_][a-z0-9_]*)\s*\(/g)].flatMap((match) =>
      match[1] !== undefined && functions.has(match[1]) ? [match[1]] : [],
    );
  const found = new Set<string>();
  const next = [
    ...[...functions.values()].filter((each) => each.reached).map((each) => each.name),
    ...policies.flatMap((policy) => calls(policy.text)),
  ];
  for (let name = next.pop(); name !== undefined; name = next.pop()) {
    if (found.has(name)) continue;
    found.add(name);
    next.push(...calls(functions.get(name)?.body ?? ''));
  }
  return [...found].sort().flatMap((name) => functions.get(name) ?? []);
}

interface Walk {
  functions: string[];
  policies: string[];
}

/** What reads the teams and asks neither lock for a person. */
async function walk(client: pg.Client): Promise<Walk> {
  const functions = await functionsOf(client);
  const policies = await policiesOf(client);
  return {
    functions: reachable(functions, policies)
      .filter((each) => READS.test(each.body) && !ASKS.test(each.body))
      .map((each) => each.name),
    policies: policies
      .filter((each) => (TABLES.has(each.table) || READS.test(each.text)) && !ASKS.test(each.text))
      .map((each) => `${each.table}.${each.name}`),
  };
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('what reads a team asks whether it is open', () => {
  test('or stands on a list, with its reason', () =>
    withClient(database.urls.admin, async (client) => {
      const found = await walk(client);
      expect(found.functions).toEqual(
        [...FIRST_LOCK_ALONE, ...Object.values(LISTED).flat()].sort(),
      );
      expect(found.policies).toEqual(Object.values(POLICIES).flat().sort());
    }));

  test('what the office reads for something else asks the first lock', () =>
    withClient(database.urls.admin, async (client) => {
      const functions = await functionsOf(client);
      expect(
        FIRST_LOCK_ALONE.filter((name) => !FIRST_LOCK.test(functions.get(name)?.body ?? '')),
      ).toEqual([]);
    }));

  test('something new that does not ask is found: called, called by another, run by a trigger, or in a policy', () =>
    withClient(database.urls.admin, async (client) => {
      const before = await walk(client);
      await client.query('begin');
      try {
        await client.query(`
          create function example_mates(person uuid) returns setof uuid language sql stable security definer
          as 'select o.person_id from team_member m join team_member o using (team_id) where m.person_id = person';
          create function example_inner() returns bigint language sql stable security definer
          as 'select count(*) from public.location';
          revoke execute on function example_inner() from public;
          create function example_outer() returns bigint language sql stable security definer
          as 'select example_inner()';
          create function example_trigger() returns trigger language plpgsql security definer
          as 'begin perform from public.team; return new; end';
          revoke execute on function example_trigger() from public;
          create trigger example_trigger before insert on task for each row execute function example_trigger();
          create function example_asks() returns bigint language sql stable security definer
          as 'select count(*) from public.team t where public.own_team_open(t.id)';
          create policy example_read on event for select to app_rw
          using (exists (select from team t where t.id = event.team_id));
          create policy example_member on team_member for select to app_rw using (true);
        `);
        const after = await walk(client);
        expect(after.functions.filter((name) => !before.functions.includes(name))).toEqual([
          'example_inner',
          'example_mates',
          'example_trigger',
        ]);
        expect(after.policies.filter((name) => !before.policies.includes(name))).toEqual([
          'event.example_read',
          'team_member.example_member',
        ]);
      } finally {
        await client.query('rollback');
      }
    }));
});
