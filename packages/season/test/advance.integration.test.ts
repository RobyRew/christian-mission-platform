import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createLogger } from '@platform/core/log';
import type { SeasonState } from '@platform/core/season/states';
import { type Client, withClient } from '@platform/db/client';
import { type Queryable, withContext } from '@platform/db/context';
import { openDraft, publishDraft } from '@platform/forms/store';

import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { advanceSeasons } from '../src/advance.ts';
import { organisationManager, SEASON_ADVANCE } from './support/contexts.ts';

// docs/slices/P1-01.md, acceptance tests 14 to 16 of part 1: the auto-advance of decision 8, the rule the
// database holds under `season-advance`, and the instants of decision 15. Dates are placed relative to the
// real day in each season's zone (the lead's ruling L1), computed by the database as calendar days (L2).

const LONG_TIMEOUT = 120_000;
const CHECK_VIOLATION = '23514';
const ZONE = 'Europe/Bucharest';

let database: MigratedDatabase;
let person: string;

beforeAll(async () => {
  database = await migratedDatabase();
  person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Ana', 'Example', 'staff') returning id`,
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
  // A published revision of the page `privacy`: without one, `privacy_unpublished` (docs/slices/P1-12.md,
  // decision 29) holds every move into registration_open, and these tests are about the dates.
  await withClient(database.urls.admin, async (client) => {
    await client.query(`insert into page (key) values ('privacy') on conflict (key) do nothing`);
    await client.query(
      `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
       select id, 1, 'published', '[]'::jsonb, $1::uuid, now(), $1::uuid from page where key = 'privacy'`,
      [person],
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** Days from today in the season's zone, null for a date left empty. */
interface Offsets {
  opens: number | null;
  closes: number | null;
  starts: number | null;
  ends: number | null;
}

/**
 * A season written as the superuser, its dates `offsets` days from today in its zone; returns its id. The
 * name is a text the log must never carry.
 */
async function seasonAt(options: {
  state: SeasonState;
  offsets: Offsets;
  autoAdvance?: boolean;
  name: string;
}): Promise<string> {
  const { state, offsets, autoAdvance = true, name } = options;
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `with today as (select (now() at time zone $3)::date as day)
       insert into season (slug, name, time_zone, state, auto_advance, registration_opens_on,
                           registration_closes_on, starts_on, ends_on)
       select $1, $2::jsonb, $3, $4, $5,
              today.day + $6::int, today.day + $7::int, today.day + $8::int, today.day + $9::int
         from today
       returning id`,
      [
        `example-${randomBytes(6).toString('hex')}`,
        JSON.stringify({ en: name }),
        ZONE,
        state,
        autoAdvance,
        offsets.opens,
        offsets.closes,
        offsets.starts,
        offsets.ends,
      ],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no season');
    return row.id;
  });
}

/** Publishes an empty application definition for the season (P-89). */
async function publishForm(season: string): Promise<void> {
  await withClient(database.urls.app, async (client) => {
    await client.query('begin');
    try {
      const draft = await openDraft(client, {
        seasonId: season,
        kind: 'application',
        personId: person,
      });
      await publishDraft(client, { id: draft.id, personId: person });
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

async function stateOf(id: string): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ state: string }>(`select state from season where id = $1`, [
      id,
    ]);
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such season');
    return row.state;
  });
}

interface TransitionRow {
  from_state: string;
  to_state: string;
  actor_person: string | null;
  actor_system: string | null;
  automatic: boolean;
}

async function transitionsOf(id: string): Promise<TransitionRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<TransitionRow>(
      `select from_state, to_state, actor_person, actor_system, automatic
         from season_transition where season_id = $1 order by id`,
      [id],
    );
    return result.rows;
  });
}

interface AuditRow {
  actor_person: string | null;
  actor_system: string | null;
  action: string;
  fields: string[];
}

async function auditOf(id: string): Promise<AuditRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AuditRow>(
      `select actor_person, actor_system, action, fields from audit_event where entity_id = $1 order by id`,
      [id],
    );
    return result.rows;
  });
}

/** One run of the worker's handler on a connection of `worker_rw`; the lines it logs are kept. */
async function runAdvance(): Promise<{
  result: Awaited<ReturnType<typeof advanceSeasons>>;
  lines: string[];
}> {
  const lines: string[] = [];
  const log = createLogger({
    service: 'worker',
    level: 'debug',
    write: (line) => {
      lines.push(line);
    },
  });
  const result = await withClient(database.urls.worker, (client) =>
    advanceSeasons({ client, log }),
  );
  return { result, lines };
}

function stepsOf(
  result: Awaited<ReturnType<typeof advanceSeasons>>,
  season: string,
): [SeasonState, SeasonState][] {
  return result.advanced
    .filter((step) => step.season === season)
    .map((step): [SeasonState, SeasonState] => [step.from, step.to]);
}

async function refusalOf(work: Promise<unknown>): Promise<{ code?: string; constraint?: string }> {
  try {
    await work;
  } catch (error) {
    return error as { code?: string; constraint?: string };
  }
  throw new Error('nothing was refused');
}

/** Runs `sql` under the worker's context on a connection of `url`, in a transaction that commits. */
function asAdvance(url: string, sql: string, values: unknown[]): Promise<unknown> {
  return withClient(url, (client: Client) =>
    withContext(client, SEASON_ADVANCE, (inner) => inner.query(sql, values)),
  );
}

describe('advanceSeasons (14)', () => {
  let due: string;
  let manual: string;
  let draft: string;
  let early: string;
  let past: string;
  let held: string;
  let first: Awaited<ReturnType<typeof runAdvance>>;

  beforeAll(async () => {
    due = await seasonAt({
      state: 'announced',
      offsets: { opens: -1, closes: 30, starts: 60, ends: 70 },
      name: 'Example Season Due',
    });
    manual = await seasonAt({
      state: 'announced',
      offsets: { opens: -1, closes: 30, starts: 60, ends: 70 },
      autoAdvance: false,
      name: 'Example Season Manual',
    });
    draft = await seasonAt({
      state: 'draft',
      offsets: { opens: -60, closes: -40, starts: -30, ends: -10 },
      name: 'Example Season Draft',
    });
    early = await seasonAt({
      state: 'announced',
      offsets: { opens: 5, closes: 30, starts: 60, ends: 70 },
      name: 'Example Season Early',
    });
    past = await seasonAt({
      state: 'announced',
      offsets: { opens: -60, closes: -40, starts: -30, ends: -10 },
      name: 'Example Season Past',
    });
    held = await seasonAt({
      state: 'announced',
      offsets: { opens: -2, closes: 30, starts: 60, ends: 70 },
      name: 'Example Season Held',
    });
    for (const season of [due, manual, draft, early, past]) await publishForm(season);
    first = await runAdvance();
  }, LONG_TIMEOUT);

  test('14: moves an announced season with auto-advance whose registration day has come to registration_open', async () => {
    expect(await stateOf(due)).toBe('registration_open');
    expect(stepsOf(first.result, due)).toEqual([['announced', 'registration_open']]);
  });

  test('14: the step is an automatic transition with the system as its actor', async () => {
    expect(await transitionsOf(due)).toEqual([
      {
        from_state: 'announced',
        to_state: 'registration_open',
        actor_person: null,
        actor_system: 'season-advance',
        automatic: true,
      },
    ]);
  });

  test('14: the step writes one audit entry under the system context, naming the state', async () => {
    const entries = await auditOf(due);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry?.actor_system).toBe('season-advance');
    expect(entry?.actor_person).toBeNull();
    expect(entry?.action).toBe('season.change_state');
    expect(entry?.fields).toContain('state');
  });

  test('14: a season with auto_advance off, a draft and a season whose date has not arrived stay', async () => {
    expect(await stateOf(manual)).toBe('announced');
    expect(await stateOf(draft)).toBe('draft');
    expect(await stateOf(early)).toBe('announced');
    for (const season of [manual, draft, early]) {
      expect(stepsOf(first.result, season)).toEqual([]);
      expect(await transitionsOf(season)).toEqual([]);
      expect(await auditOf(season)).toEqual([]);
    }
  });

  test('14: a season whose dates have all passed steps through each state, one transition per step', async () => {
    expect(await stateOf(past)).toBe('thanks');
    const steps: [SeasonState, SeasonState][] = [
      ['announced', 'registration_open'],
      ['registration_open', 'preparation'],
      ['preparation', 'in_mission'],
      ['in_mission', 'thanks'],
    ];
    expect(stepsOf(first.result, past)).toEqual(steps);
    const transitions = await transitionsOf(past);
    expect(transitions.map((row) => [row.from_state, row.to_state])).toEqual(steps);
    expect(transitions.every((row) => row.automatic && row.actor_system === 'season-advance')).toBe(
      true,
    );
    expect(await auditOf(past)).toHaveLength(steps.length);
  });

  test(
    '14: a season without a published form is held, logged at warn with its codes and no text, and moves on the run after the form is published',
    async () => {
      expect(await stateOf(held)).toBe('announced');
      expect(stepsOf(first.result, held)).toEqual([]);
      expect(first.result.held).toContainEqual({
        season: held,
        to: 'registration_open',
        codes: ['form_unpublished'],
      });
      expect(await transitionsOf(held)).toEqual([]);

      const warnings = first.lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => line['level'] === 'warn' && Object.values(line).includes(held));
      expect(warnings).toHaveLength(1);
      const written = JSON.stringify(warnings[0]);
      expect(written).toContain('form_unpublished');
      // No line carries a season's name.
      for (const line of first.lines) expect(line).not.toContain('Example Season');

      await publishForm(held);
      const second = await runAdvance();
      expect(stepsOf(second.result, held)).toEqual([['announced', 'registration_open']]);
      expect(second.result.held.filter((entry) => entry.season === held)).toEqual([]);
      expect(await stateOf(held)).toBe('registration_open');
      expect(await transitionsOf(held)).toHaveLength(1);
      // What moved on the first run is not moved again.
      expect(stepsOf(second.result, due)).toEqual([]);
      expect(stepsOf(second.result, past)).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('a season a person moved past its dates (ruling 19)', () => {
  /**
   * One run in which a season is selected while it is announced, its dates giving registration_open, and a
   * person moves it on to preparation just before its step reads the row. With `dueAsDates`, the step's
   * read of the due state answers registration_open, what the dates alone give: a due state below the
   * season's own state, which `season_due_state` never answers since it starts from the state.
   */
  async function movedByHand(dueAsDates: boolean): Promise<{
    season: string;
    result: Awaited<ReturnType<typeof advanceSeasons>>;
    lines: string[];
  }> {
    const season = await seasonAt({
      state: 'announced',
      offsets: { opens: -1, closes: 30, starts: 60, ends: 70 },
      name: 'Example Season Moved By Hand',
    });
    await publishForm(season);

    const moveByHand = async (): Promise<void> => {
      for (const state of ['registration_open', 'preparation'] as const) {
        await withClient(database.urls.app, (client) =>
          withContext(client, organisationManager(person), (inner) =>
            inner.query(
              `update season set state = $2, version = version + 1, updated_at = now() where id = $1`,
              [season, state],
            ),
          ),
        );
      }
    };
    const lines: string[] = [];
    const log = createLogger({
      service: 'worker',
      level: 'debug',
      write: (line) => {
        lines.push(line);
      },
    });
    let moved = false;
    const result = await withClient(database.urls.worker, (client) => {
      const wrapped: Queryable = {
        async query(text, values) {
          const step = text.includes('for update') && values?.[0] === season;
          if (step && !moved) {
            moved = true;
            await moveByHand();
          }
          const answer = await client.query<Record<string, unknown>>(text, values);
          if (step && dueAsDates) {
            return {
              ...answer,
              rows: answer.rows.map((row) => ({ ...row, due: 'registration_open' })),
            };
          }
          return answer;
        },
      };
      return advanceSeasons({ client: wrapped, log });
    });
    expect(moved).toBe(true);
    return { season, result, lines };
  }

  async function expectLeftAlone(run: Awaited<ReturnType<typeof movedByHand>>): Promise<void> {
    const { season, result, lines } = run;
    expect(await stateOf(season)).toBe('preparation');
    expect(stepsOf(result, season)).toEqual([]);
    expect(result.held.filter((entry) => entry.season === season)).toEqual([]);
    const failures = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line['level'] === 'error' && Object.values(line).includes(season));
    expect(failures).toEqual([]);
    expect((await transitionsOf(season)).some((row) => row.automatic)).toBe(false);
  }

  test('is neither moved nor logged as failed', async () => {
    await expectLeftAlone(await movedByHand(false));
  });

  test('is neither moved nor logged as failed when its due state is read below its state', async () => {
    await expectLeftAlone(await movedByHand(true));
  });
});

describe('the rule of a change under season-advance (15)', () => {
  const STEP = `update season set state = $2, version = version + 1, updated_at = now() where id = $1`;

  test('15: refuses a change to a state the dates do not give', async () => {
    const early = await seasonAt({
      state: 'announced',
      offsets: { opens: 5, closes: 30, starts: 60, ends: 70 },
      name: 'Example Season Not Due',
    });
    const due = await seasonAt({
      state: 'announced',
      offsets: { opens: -1, closes: 30, starts: 60, ends: 70 },
      name: 'Example Season Due Once',
    });

    for (const [season, target] of [
      [early, 'registration_open'],
      // Its dates give registration_open: preparation is past what they give, and two states on.
      [due, 'preparation'],
    ] as const) {
      const error = await refusalOf(asAdvance(database.urls.worker, STEP, [season, target]));
      expect(error.code).toBe(CHECK_VIOLATION);
      expect(error.constraint).toBe('season_guard');
    }
    expect(await stateOf(early)).toBe('announced');
    expect(await stateOf(due)).toBe('announced');

    // The step the dates give is taken, as the worker takes it.
    await asAdvance(database.urls.worker, STEP, [due, 'registration_open']);
    expect(await stateOf(due)).toBe('registration_open');
  });

  test('15: refuses a change of featured and a change of any other column beside the step', async () => {
    const season = await seasonAt({
      state: 'announced',
      offsets: { opens: -1, closes: 30, starts: 60, ends: 70 },
      name: 'Example Season Columns',
    });
    // As the superuser, which holds every column right: what refuses is the table's trigger.
    for (const [sql, values] of [
      [
        `update season set state = 'registration_open', featured = true, version = version + 1,
                updated_at = now() where id = $1`,
        [season],
      ],
      [
        `update season set state = 'registration_open', name = $2::jsonb, version = version + 1,
                updated_at = now() where id = $1`,
        [season, JSON.stringify({ en: 'Example Season Renamed' })],
      ],
      [
        `update season set state = 'registration_open', auto_advance = false, version = version + 1,
                updated_at = now() where id = $1`,
        [season],
      ],
    ] as const) {
      const error = await refusalOf(asAdvance(database.urls.admin, sql, [...values]));
      expect(error.code).toBe(CHECK_VIOLATION);
      expect(error.constraint).toBe('season_guard');
    }
    expect(await stateOf(season)).toBe('announced');
    expect(await transitionsOf(season)).toEqual([]);

    // The bare step on the same season, as the same role, is taken.
    await asAdvance(database.urls.admin, STEP, [season, 'registration_open']);
    expect(await stateOf(season)).toBe('registration_open');
  });

  test('15: refuses archived', async () => {
    const season = await seasonAt({
      state: 'thanks',
      offsets: { opens: -60, closes: -40, starts: -30, ends: -10 },
      name: 'Example Season Thanks',
    });
    for (const url of [database.urls.worker, database.urls.admin]) {
      const error = await refusalOf(asAdvance(url, STEP, [season, 'archived']));
      expect(error.code).toBe(CHECK_VIOLATION);
      expect(error.constraint).toBe('season_guard');
    }
    expect(await stateOf(season)).toBe('thanks');
    expect(await transitionsOf(season)).toEqual([]);
  });
});

describe('when in_mission and preparation fall due (16)', () => {
  /** A season written as the superuser with the given fixed days; returns its id. */
  async function fixedSeason(options: {
    state: SeasonState;
    zone: string;
    startHour: string | null;
  }): Promise<string> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into season (slug, name, time_zone, state, registration_opens_on, registration_closes_on,
                             starts_on, ends_on, start_hour)
         values ($1, $2::jsonb, $3, $4, '2026-11-01', '2027-05-31', '2027-08-02', '2027-08-13', $5::time)
         returning id`,
        [
          `example-${randomBytes(6).toString('hex')}`,
          JSON.stringify({ en: 'Example Season Fixed' }),
          options.zone,
          options.state,
          options.startHour,
        ],
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error('no season');
      return row.id;
    });
  }

  /** `season_due_state` of the season at `instant`, an ISO instant with its offset. */
  async function dueAt(season: string, instant: string): Promise<string> {
    return withClient(database.urls.worker, async (client) => {
      const result = await client.query<{ due: string }>(
        `select season_due_state(s, $2::timestamptz) as due from season s where s.id = $1`,
        [season, instant],
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error('no such season');
      return row.due;
    });
  }

  /** `season_start_instant` written in UTC as `YYYY-MM-DDTHH:MI:SS`. */
  async function startInstant(day: string, hour: string | null, zone: string): Promise<string> {
    return withClient(database.urls.worker, async (client) => {
      const result = await client.query<{ at: string }>(
        `select to_char(season_start_instant($1::date, $2::time, $3) at time zone 'UTC',
                        'YYYY-MM-DD"T"HH24:MI:SS') as at`,
        [day, hour, zone],
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error('no instant');
      return row.at;
    });
  }

  test('16: the start instant is 10:00 in the season zone with no start hour, the given hour otherwise', async () => {
    // Bucharest is three hours ahead of UTC in August, Chicago five behind.
    expect(await startInstant('2027-08-02', null, 'Europe/Bucharest')).toBe('2027-08-02T07:00:00');
    expect(await startInstant('2027-08-02', null, 'America/Chicago')).toBe('2027-08-02T15:00:00');
    expect(await startInstant('2027-08-02', '18:30', 'Europe/Bucharest')).toBe(
      '2027-08-02T15:30:00',
    );
  });

  test('16: in_mission falls due at 10:00 in the season zone when start_hour is null', async () => {
    const bucharest = await fixedSeason({
      state: 'preparation',
      zone: 'Europe/Bucharest',
      startHour: null,
    });
    expect(await dueAt(bucharest, '2027-08-02T09:59:59+03:00')).toBe('preparation');
    expect(await dueAt(bucharest, '2027-08-02T10:00:00+03:00')).toBe('in_mission');

    const chicago = await fixedSeason({
      state: 'preparation',
      zone: 'America/Chicago',
      startHour: null,
    });
    // 10:00 in Bucharest is 02:00 in Chicago: not yet the start there.
    expect(await dueAt(chicago, '2027-08-02T10:00:00+03:00')).toBe('preparation');
    expect(await dueAt(chicago, '2027-08-02T09:59:59-05:00')).toBe('preparation');
    expect(await dueAt(chicago, '2027-08-02T10:00:00-05:00')).toBe('in_mission');
  });

  test('16: in_mission falls due at the given start hour', async () => {
    const season = await fixedSeason({
      state: 'preparation',
      zone: 'Europe/Bucharest',
      startHour: '18:30',
    });
    expect(await dueAt(season, '2027-08-02T10:00:00+03:00')).toBe('preparation');
    expect(await dueAt(season, '2027-08-02T18:29:59+03:00')).toBe('preparation');
    expect(await dueAt(season, '2027-08-02T18:30:00+03:00')).toBe('in_mission');
  });

  test('16: preparation falls due at 00:00 of the day after registration_closes_on', async () => {
    const season = await fixedSeason({
      state: 'registration_open',
      zone: 'Europe/Bucharest',
      startHour: null,
    });
    // registration_closes_on is 31 May 2027; Bucharest is three hours ahead of UTC then.
    expect(await dueAt(season, '2027-05-31T12:00:00+03:00')).toBe('registration_open');
    expect(await dueAt(season, '2027-05-31T23:59:59+03:00')).toBe('registration_open');
    expect(await dueAt(season, '2027-06-01T00:00:00+03:00')).toBe('preparation');
  });
});
