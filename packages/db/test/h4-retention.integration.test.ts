/**
 * The second round of the hardening review H4 (docs/hardening.md, "Hardening review H4"): the one rule of
 * the exemptions of `retention` (`retention_runs`, P3-05.3), whose age `testimonial_minor` tells (P2-09.2),
 * each as a test of 0071_retention_runs.sql; the portal's survey of an archived season (P3-07.1) and the name
 * of the refusal `testimonial_minor_consent` (P2-09.2), as tests of packages/season and packages/showcase.
 *
 * The seed gives the featured season, Dan (the Director, who moderates testimonials), the tasks of the team
 * North (Nadia assigned to the printing), the leader evaluation open for Nadia, and rows of the guarded
 * tables. A question runs on one connection: the superuser first writes what it needs outside any context
 * (and archives the season, past `season_guard`, when the question asks), then becomes the role the question
 * names with a context written by hand as `withContext` writes it; everything is rolled back. The questions
 * of the rule itself connect as each role. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { ownSurvey } from '../../season/src/surveys/own.ts';
import { showcaseRefusalOf } from '../../showcase/src/errors.ts';
import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const PRINT = '5eed0305-0001-4000-8000-000000000001';
const LEADER_SURVEY = '5eed0307-0002-4000-8000-000000000002';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
    ],
  );
}

/** Archives the featured season as the superuser, past `season_guard`, inside the open transaction. */
async function archive(client: pg.Client): Promise<void> {
  await writeContext(client, {
    person: SAM,
    purpose: 'seasons.manage',
    permissions: ['seasons.manage'],
  });
  await client.query('alter table season disable trigger season_guard');
  await client.query(`update season set state = 'archived', featured = false where id = $1`, [
    SUMMER_CAMPS,
  ]);
  await client.query('alter table season enable always trigger season_guard');
}

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` (the superuser itself when
 * null) in the context `hand`, in one transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  options: { role?: string | null; setup?: (client: pg.Client) => Promise<void> } = {},
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await options.setup?.(client);
      const role = options.role === undefined ? 'app_rw' : options.role;
      if (role !== null) await client.query(`set local role ${role}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function changed(client: pg.Client, text: string, values: unknown[] = []): Promise<number> {
  return (await client.query(text, values)).rowCount ?? 0;
}

/** Adds an invented person born `years` years ago, outside every context, and gives their id. */
async function addPerson(client: pg.Client, name: string, years: number): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, birth_date, source)
     values ($1, 'Example', (current_date - make_interval(years => $2))::date, 'staff')
     returning id::text as id`,
    [name, years],
  );
  return rows[0]?.id ?? '';
}

/** Adds a pending testimonial of `author` for the featured season, their own consent, outside any context. */
async function addTestimonial(client: pg.Client, author: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into testimonial (author_id, season_id, name, quote, original_locale, status,
                              consent_given_by, consent_means, consent_recorded_by, consent_recorded_at)
     values ($1, $2, 'Ivo', '{"en": "Thank you"}', 'en', 'pending', 'self', 'online', $1, now())
     returning id::text as id`,
    [author, SUMMER_CAMPS],
  );
  return rows[0]?.id ?? '';
}

const RETENTION: Hand = { system: 'retention' };

const DIRECTOR: Hand = {
  person: DAN,
  purpose: 'testimonials.moderate',
  permissions: ['testimonials.moderate'],
};

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('P3-05.3: the exemptions of retention hold for the worker, the owner and a superuser', () => {
  /** What `retention_runs` and the owner's `lifecycle_removes` answer under `retention` on `url`. */
  async function rule(url: string, role?: string): Promise<{ runs: boolean; removes: boolean }> {
    return withClient(url, async (client) => {
      await client.query('begin');
      try {
        if (role !== undefined) await client.query(`set local role ${role}`);
        await writeContext(client, RETENTION);
        const { rows } = await client.query<{ runs: boolean; removes: boolean }>(
          'select retention_runs() as runs, lifecycle_removes() as removes',
        );
        const row = rows[0];
        if (row === undefined) throw new Error('No answer');
        return row;
      } finally {
        await client.query('rollback');
      }
    });
  }

  test(
    'a session of app_rw, also through a definer function of the owner, is not let through',
    async () => {
      expect(await rule(database.urls.app)).toEqual({ runs: false, removes: false });
      expect(await rule(database.urls.admin, 'app_rw')).toEqual({ runs: false, removes: false });
      expect(await rule(database.urls.web)).toEqual({ runs: false, removes: false });
      // The controls: the worker's role, the owner and a superuser.
      expect(await rule(database.urls.worker)).toEqual({ runs: true, removes: true });
      expect(await rule(database.urls.migrator)).toEqual({ runs: true, removes: true });
      expect(await rule(database.urls.admin)).toEqual({ runs: true, removes: true });
    },
    LONG_TIMEOUT,
  );

  test(
    'a person who sets the system value does not remove their ticks of an archived season',
    async () => {
      const own: Hand = {
        person: NADIA,
        purpose: 'checklists.use',
        permissions: ['checklists.use'],
        seasons: [SUMMER_CAMPS],
      };
      const tick = async (client: pg.Client): Promise<void> => {
        await client.query(
          `insert into checklist_state (person_id, season_id, item_key) values ($1, $2, 'iexampl0001')`,
          [NADIA, SUMMER_CAMPS],
        );
        await archive(client);
      };
      const clear = `delete from checklist_state where person_id = $1 and season_id = $2`;
      const refused = await inContext(
        { ...own, system: 'retention' },
        (client) => refusalOf(client.query(clear, [NADIA, SUMMER_CAMPS])),
        { setup: tick },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'checklist_state_archived' });
      // The control: the job's role under `retention`, given the same right for the question, removes it.
      const job = await inContext(
        RETENTION,
        (client) => changed(client, clear, [NADIA, SUMMER_CAMPS]),
        {
          setup: async (client) => {
            await tick(client);
            await client.query('grant select, delete on checklist_state to worker_rw');
            await client.query(
              'create policy h4_job_clear on checklist_state for all to worker_rw using (true)',
            );
          },
          role: 'worker_rw',
        },
      );
      expect(job).toBeGreaterThan(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a member removed by a manager who sets the system value keeps an archived season’s task',
    async () => {
      // An invented member of the team North assigned to the printing, whose application is not accepted:
      // the guard of the memberships lets them leave, and the owner's `team_member_task_leave` removes their
      // assignment as the owner.
      let person = '';
      const setup = async (client: pg.Client): Promise<void> => {
        person = await addPerson(client, 'Ivo', 30);
        await client.query('alter table team_member disable trigger team_member_guard');
        await client.query(
          `insert into team_member (team_id, season_id, person_id, function)
           select t.team_id, t.season_id, $2, 'helper' from task t where t.id = $1`,
          [PRINT, person],
        );
        await client.query('alter table team_member enable always trigger team_member_guard');
        await client.query(
          `insert into task_assignee (task_id, team_id, person_id)
           select t.id, t.team_id, $2 from task t where t.id = $1`,
          [PRINT, person],
        );
        await archive(client);
      };
      const refused = await inContext(
        {
          person: SAM,
          system: 'retention',
          purpose: 'teams.manage',
          permissions: ['teams.manage'],
          seasons: [SUMMER_CAMPS],
        },
        (client) =>
          refusalOf(client.query('delete from team_member where person_id = $1', [person])),
        { setup },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_archived' });
    },
    LONG_TIMEOUT,
  );

  // Each guard below, on a table app_rw may not remove from: the question gives app_rw the right and a policy
  // that opens every row, so that the guard alone answers. The control gives worker_rw the same.
  const GUARDED = [
    'contact_message',
    'application_event',
    'consent',
    'rules_ack',
    'expense_event',
    'expense_revision',
    'data_export',
    'money_export_pack',
    'sync_write',
    'contact_reply',
    'location_proposal',
    'survey_response',
  ];

  async function removeOne(table: string, role: string): Promise<Refusal | number> {
    return withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      try {
        const { rows } = await client.query<{ count: number }>(
          `select count(*)::int as count from ${table}`,
        );
        expect(rows[0]?.count ?? 0).toBeGreaterThan(0);
        await client.query(`grant select, delete on ${table} to ${role}`);
        await client.query(`create policy h4_open on ${table} for all to ${role} using (true)`);
        await client.query(`set local role ${role}`);
        await writeContext(client, RETENTION);
        // Each row in turn, until one has nothing else holding it (a reference from another table).
        const { rows: keys } = await client.query<{ key: string }>(
          `select ctid::text as key from ${table}`,
        );
        let last: Refusal | null = null;
        for (const { key } of keys) {
          await client.query('savepoint one');
          try {
            const removed = await changed(client, `delete from ${table} where ctid = $1::tid`, [
              key,
            ]);
            await client.query('release savepoint one');
            return removed;
          } catch (error) {
            await client.query('rollback to savepoint one');
            const { code, constraint } = error as { code?: string; constraint?: string };
            last = { code, constraint };
            if (code === '23514') return last;
          }
        }
        return last ?? 0;
      } finally {
        await client.query('rollback');
      }
    });
  }

  test.each(GUARDED)(
    'app_rw given the right to remove a row of %s does not remove it under retention',
    async (table) => {
      const refused = await removeOne(table, 'app_rw');
      expect(typeof refused === 'object' ? refused.code : refused).toBe('23514');
    },
    LONG_TIMEOUT,
  );

  test.each(GUARDED)(
    'worker_rw given the same right removes a row of %s under retention (the control)',
    async (table) => {
      expect(await removeOne(table, 'worker_rw')).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09.2: testimonial_minor tells no other person’s age', () => {
  test(
    'a moderator learns nothing of a person with no testimonial, and the age of an author with one',
    async () => {
      const answers = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const nobody = await addPerson(client, 'Pia', 15);
          const minor = await addPerson(client, 'Lea', 15);
          const adult = await addPerson(client, 'Ivo', 30);
          await addTestimonial(client, minor);
          const pending = await addTestimonial(client, adult);
          await client.query('set local role app_rw');
          await writeContext(client, DIRECTOR);
          const ask = async (person: string): Promise<boolean | null> => {
            const { rows } = await client.query<{ minor: boolean | null }>(
              'select testimonial_minor($1, $2, current_date) as minor',
              [person, SUMMER_CAMPS],
            );
            return rows[0]?.minor ?? null;
          };
          return {
            nobody: await ask(nobody),
            minor: await ask(minor),
            adult: await ask(adult),
            // The guard reads the adult's age through the owner's new policy: their own consent publishes.
            published: await changed(
              client,
              `update testimonial set status = 'published' where id = $1`,
              [pending],
            ),
          };
        } finally {
          await client.query('rollback');
        }
      });
      expect(answers).toEqual({ nobody: null, minor: true, adult: false, published: 1 });
    },
    LONG_TIMEOUT,
  );

  // The third round of H4: the owner's policy `testimonial_owner_reach` (0071) is evaluated for every read of
  // the owner's view `testimonial_public`, and its function is run by whoever reads. It named
  // `testimonial_in_reach`, which the public site's role may not run, and every read of the view as `web_ro`
  // was refused (42501); the site's testimonials page answered 500. These read the view as the site does.
  test(
    'the public site reads the published testimonials through testimonial_public',
    async () => {
      const published = await withClient(database.urls.admin, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `select id::text as id from testimonial where status = 'published' order by id`,
        );
        return rows.map((row) => row.id);
      });
      expect(published.length).toBeGreaterThan(0);
      const read = await withClient(database.urls.web, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          'select id::text as id from testimonial_public order by id',
        );
        return rows.map((row) => row.id);
      });
      expect(read).toEqual(published);
    },
    LONG_TIMEOUT,
  );

  test(
    'nothing of a pending testimonial shows through the view, to web_ro with a forged context or app_rw with none',
    async () => {
      const seen = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const author = await addPerson(client, 'Ivo', 30);
          const pending = await addTestimonial(client, author);
          // For the question alone: app_rw holds no read of the view.
          await client.query('grant select on testimonial_public to app_rw');
          const through = async (role: string, hand?: Hand): Promise<number> => {
            await client.query('savepoint one');
            try {
              await client.query(`set local role ${role}`);
              if (hand !== undefined) await writeContext(client, hand);
              const { rows } = await client.query<{ count: number }>(
                'select count(*)::int as count from testimonial_public where id = $1',
                [pending],
              );
              return rows[0]?.count ?? -1;
            } finally {
              await client.query('rollback to savepoint one');
            }
          };
          const minor = async (): Promise<boolean | null> => {
            await client.query('savepoint one');
            try {
              await client.query('set local role app_rw');
              const { rows } = await client.query<{ minor: boolean | null }>(
                'select testimonial_minor($1, $2, current_date) as minor',
                [author, SUMMER_CAMPS],
              );
              return rows[0]?.minor ?? null;
            } finally {
              await client.query('rollback to savepoint one');
            }
          };
          return {
            web: await through('web_ro'),
            forged: await through('web_ro', DIRECTOR),
            app: await through('app_rw'),
            moderator: await through('app_rw', DIRECTOR),
            minor: await minor(),
          };
        } finally {
          await client.query('rollback');
        }
      });
      expect(seen).toEqual({ web: 0, forged: 0, app: 0, moderator: 0, minor: null });
    },
    LONG_TIMEOUT,
  );

  test(
    'the refusal of a minor’s own consent is named on the consent’s giver',
    async () => {
      const error = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const pia = await addPerson(client, 'Pia', 15);
          await client.query('set local role app_rw');
          await writeContext(client, {
            person: pia,
            purpose: 'testimonials.submit',
            permissions: [],
            seasons: [SUMMER_CAMPS],
          });
          try {
            await client.query(
              `insert into testimonial (author_id, season_id, name, quote, original_locale,
                                        consent_given_by, consent_means, consent_recorded_at)
               values ($1, $2, 'Pia', '{"en": "Thank you"}', 'en', 'self', 'online', now())`,
              [pia, SUMMER_CAMPS],
            );
            return null;
          } catch (caught) {
            return caught;
          }
        } finally {
          await client.query('rollback');
        }
      });
      expect((error as { constraint?: string } | null)?.constraint).toBe(
        'testimonial_minor_consent',
      );
      const refusal = showcaseRefusalOf(error);
      expect({ code: refusal?.code, fields: refusal?.fields }).toEqual({
        code: 'invalid',
        fields: ['givenBy'],
      });
    },
    LONG_TIMEOUT,
  );
});

describe('P3-07.1: the portal shows a survey of an archived season as closed', () => {
  test(
    'the open leader evaluation takes answers while its season is live, and not once it is archived',
    async () => {
      const live = await inContext({ person: NADIA }, async (client) =>
        ownSurvey(client, NADIA, LEADER_SURVEY),
      );
      expect(live.open).toBe(true);
      const archived = await inContext(
        { person: NADIA },
        async (client) => ownSurvey(client, NADIA, LEADER_SURVEY),
        { setup: archive },
      );
      expect({ state: archived.survey.state, open: archived.open }).toEqual({
        state: 'open',
        open: false,
      });
    },
    LONG_TIMEOUT,
  );
});
