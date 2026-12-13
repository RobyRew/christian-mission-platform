/**
 * The rows the tests of the staff table, of the moves and of the export need (docs/slices/P1-13.md,
 * acceptance tests 3, 15, 19, 23, 24 and 26), over `support.ts` and `staff-support.ts`: seasons with a first
 * day, a name and questions of the test's own, sent applications written in one statement with every column
 * the list compares, and hundreds of them at once for paging and for the limits of an export.
 *
 * All of it goes through the superuser with no context, whom the guards let set a scene: a row is then
 * exactly what the test says, its status, its moments and its stored answers included.
 */
import { randomBytes } from 'node:crypto';

import type { Question } from '../../forms/src/definition.ts';
import { type View, viewOf } from '../src/staff/view.ts';
import type { Status } from './staff-support.ts';
import { coreAnswers } from './staff-support.ts';
import {
  type World,
  ZONE,
  adminRow,
  adminRows,
  asAdmin,
  insertDefinition,
  newAddress,
  seedPerson,
  standardQuestions,
} from './support.ts';

/** The view an address gives: the tests write views as the addresses that name them. */
export function viewAt(query: string): View {
  return viewOf(new URLSearchParams(query));
}

/** An id of no row. */
export const NOBODY = '00000000-0000-4000-8000-00000000dead';

// ---------------------------------------------------------------------------------------------------------
// Seasons
// ---------------------------------------------------------------------------------------------------------

export interface RowsSeason {
  id: string;
  slug: string;
  name: string;
  /** `YYYY-MM-DD`, or null for a season whose days are not set yet. */
  startsOn: string | null;
  /** The published version 1 of its questions. */
  definition: string;
}

export interface SeasonSpec {
  name?: string;
  startsOn?: string | null;
  state?: 'draft' | 'registration_open' | 'preparation' | 'archived';
  questions?: Question[];
}

/** A season with a first day of the test's own; with `startsOn: null` a draft with no day at all. */
export async function seedRowsSeason(world: World, spec: SeasonSpec = {}): Promise<RowsSeason> {
  const startsOn = spec.startsOn === undefined ? '2030-03-15' : spec.startsOn;
  const name = spec.name ?? 'Example Season';
  const slug = `example-${randomBytes(6).toString('hex')}`;
  const state = spec.state ?? (startsOn === null ? 'draft' : 'registration_open');
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', $2::text), 'mission', $3, $4,
             case when $5::date is not null then $5::date - 200 end,
             case when $5::date is not null then $5::date - 30 end, $5::date, $5::date + 10)
     returning id::text as id`,
    [slug, name, ZONE, state, startsOn],
  );
  const definition = await insertDefinition(
    world,
    id,
    1,
    spec.questions ?? standardQuestions(),
    'published',
  );
  return { id, slug, name, startsOn, definition };
}

// ---------------------------------------------------------------------------------------------------------
// One application
// ---------------------------------------------------------------------------------------------------------

export interface RowSpec {
  season: RowsSeason;
  /** The person; left out, one of the helper's own with a verified address. */
  person?: string;
  status?: Status;
  birthDate?: string | null;
  givenName?: string;
  familyName?: string;
  country?: string;
  city?: string | null;
  church?: string | null;
  /** Any other core answer, over the whole set of `coreAnswers`. */
  core?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  submittedAt?: string;
  updatedAt?: string;
  /** Ages of the dependents, each a row of `dependent` with a size of its own. */
  dependents?: { name: string; age: number; size: string }[];
  /** The guardian's answers to the two required questions, in the order they were given. */
  consents?: { processing?: boolean; rules?: boolean }[];
  locale?: 'en' | 'ro' | 'es';
  email?: string;
  /** False leaves the address of a person the helper makes without its moment of verification. */
  verified?: boolean;
}

export interface Row {
  id: string;
  person: string;
  email: string;
  version: number;
}

/** An application in a status, written in one statement as the test says it. */
export async function insertRow(world: World, spec: RowSpec): Promise<Row> {
  const email = spec.email ?? newAddress('applicant');
  // The person's own row says another name: what the table shows is the name as it was sent.
  const person =
    spec.person ??
    (await seedPerson(world, {
      givenName: 'Stored',
      email,
      verified: spec.verified ?? true,
      locale: spec.locale ?? 'en',
    }));
  const core: Record<string, unknown> = {
    ...coreAnswers(spec.birthDate ?? '2000-01-01', {
      ...(spec.givenName === undefined ? {} : { givenName: spec.givenName }),
      ...(spec.familyName === undefined ? {} : { familyName: spec.familyName }),
      ...(spec.country === undefined ? {} : { country: spec.country }),
      ...(typeof spec.city === 'string' ? { city: spec.city } : {}),
      ...(typeof spec.church === 'string' ? { church: spec.church } : {}),
    }),
    ...spec.core,
  };
  if (spec.birthDate === null) delete core['birthDate'];
  if (spec.city === null) delete core['city'];
  if (spec.church === null) delete core['church'];
  if (spec.dependents !== undefined) core['hasDependents'] = spec.dependents.length > 0;

  const status = spec.status ?? 'submitted';
  const submittedAt = spec.submittedAt ?? '2029-12-01T10:00:00Z';
  const { id, version } = await adminRow<{ id: string; version: number }>(
    world,
    `insert into application (season_id, person_id, form_definition_id, core, extra, status, submitted_at,
                              idempotency_key, withdrawn_at, created_at, updated_at)
     values ($1, $2, $3, $4::jsonb, $5::jsonb, $6,
             case when $6 <> 'draft' then $7::timestamptz end,
             case when $6 <> 'draft' then gen_random_uuid() end,
             case when $6 = 'withdrawn' then $8::timestamptz end, $7::timestamptz, $8::timestamptz)
     returning id::text as id, version`,
    [
      spec.season.id,
      person,
      spec.season.definition,
      JSON.stringify(core),
      JSON.stringify(spec.extra ?? {}),
      status,
      submittedAt,
      spec.updatedAt ?? submittedAt,
    ],
  );
  for (const [position, dependent] of (spec.dependents ?? []).entries()) {
    await adminRows(
      world,
      `insert into dependent (application_id, position, name, age, tshirt_size) values ($1, $2, $3, $4, $5)`,
      [id, position, dependent.name, dependent.age, dependent.size],
    );
  }
  for (const [index, given] of (spec.consents ?? []).entries()) {
    for (const [kind, answer] of [
      ['guardian_processing', given.processing],
      ['guardian_rules', given.rules],
    ] as const) {
      if (answer === undefined) continue;
      await adminRows(
        world,
        `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, created_at)
         values ($1, $2, $3, 'text:consent.' || $3 || '@0123456789abcdef', 'en', $4, 'guardian',
                 now() + make_interval(secs => $5))`,
        [person, id, kind, answer, index],
      );
    }
  }
  return { id, person, email, version };
}

/** The applicant's own answer to one of the consents, as the sending stores it. */
export async function putOwnConsent(
  world: World,
  row: Row,
  kind: 'privacy' | 'conduct' | 'photo' | 'newsletter',
  given: boolean,
): Promise<void> {
  await adminRows(
    world,
    `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
     values ($1, $2, $3, 'text:consent.' || $3 || '@0123456789abcdef', 'en', $4, 'self')`,
    [row.person, row.id, kind, given],
  );
}

// ---------------------------------------------------------------------------------------------------------
// Many at once
// ---------------------------------------------------------------------------------------------------------

/**
 * `count` sent applications of invented people, every column the list sorts by equal in all of them, in two
 * statements; returns their ids. `core` is laid over the whole set of answers.
 */
export async function insertMany(
  world: World,
  season: RowsSeason,
  count: number,
  options: { status?: Status; core?: Record<string, unknown> } = {},
): Promise<string[]> {
  return asAdmin(world, async (client) => {
    const people = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source)
       select 'Ana', 'Example', 'self' from generate_series(1, $1::int) returning id::text as id`,
      [count],
    );
    const rows = await client.query<{ id: string }>(
      `insert into application (season_id, person_id, form_definition_id, core, status, submitted_at,
                                idempotency_key, created_at, updated_at)
       select $1, p.id, $2, $3::jsonb, $4, '2029-12-01T10:00:00Z', gen_random_uuid(),
              '2029-12-01T10:00:00Z', '2029-12-01T10:00:00Z'
         from unnest($5::uuid[]) as p (id)
       returning id::text as id`,
      [
        season.id,
        season.definition,
        JSON.stringify({ ...coreAnswers('2000-01-01'), ...options.core }),
        options.status ?? 'submitted',
        people.rows.map((row) => row.id),
      ],
    );
    return rows.rows.map((row) => row.id);
  });
}

// ---------------------------------------------------------------------------------------------------------
// A refusal of the database, on demand
// ---------------------------------------------------------------------------------------------------------

/**
 * Runs `work` while every insert into `table` that meets `when` is refused by a trigger of the test's own,
 * which is taken away again whatever `work` does.
 */
export async function whileRefused<T>(
  world: World,
  table: 'email_outbox' | 'data_access_event' | 'audit_event',
  when: string,
  work: () => Promise<T>,
): Promise<T> {
  const name = `test_refuse_${randomBytes(4).toString('hex')}`;
  await asAdmin(world, async (client) => {
    await client.query(
      `create function ${name}() returns trigger language plpgsql as $$
       begin
         raise exception 'refused by the test' using errcode = '23514', constraint = 'refused_by_the_test';
       end $$`,
    );
    await client.query(
      `create trigger ${name} before insert on ${table} for each row when (${when}) execute function ${name}()`,
    );
  });
  try {
    return await work();
  } finally {
    await asAdmin(world, async (client) => {
      await client.query(`drop trigger ${name} on ${table}`);
      await client.query(`drop function ${name}()`);
    });
  }
}
