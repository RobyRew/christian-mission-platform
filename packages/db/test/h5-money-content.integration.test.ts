/**
 * The hardening review H5 (docs/hardening.md, "Hardening review H5"), findings P3-02.2, P3-03.1, P3-03.2,
 * P4-09.1, P1-S3.1, P1-S3.2, P2-10.1 and P2-10.2, each as a test of 0073_money_content_rules.sql: the file of
 * a receipt's photograph, the re-rating of provisional expenses and the source of the bank's rates, the packs
 * of a season's receipts, the submission ids of the newsletter box, the policies of saved views, and the
 * worker's rights on the pages. Rows are written as the superuser, each statement under test as the role
 * that would send it; names and addresses are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { publishDueSchedules } from '../../content/src/schedule.ts';
import { confirmRequests } from '../../email/src/campaigns/confirm.ts';
import type { TemplateSettings } from '../../email/src/settings.ts';
import { createPool, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const FOOD = 'ca7e0000-0000-4000-8000-000000000001';

// A value the test relies on, or a failed test.
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
}

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
}

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
async function writeContext(client: pg.ClientBase, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', '', true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [hand.person ?? '', hand.system ?? '', hand.purpose ?? '', (hand.permissions ?? []).join(',')],
  );
}

/** The refusal a promise ends in, as the driver gives it, or null when it went through. */
async function refusalOf(
  work: Promise<unknown>,
): Promise<{ code: string | undefined; constraint: string | undefined } | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** An actor's context made for `purpose`, with the places and organisation permissions given. */
function actor(
  person: string,
  purpose: string,
  places: Partial<Pick<ActorContext, 'permissions' | 'seasons' | 'regions' | 'teams'>> = {},
): Context {
  return {
    actor: {
      person,
      purpose,
      permissions: places.permissions ?? [],
      regions: places.regions ?? [],
      seasons: places.seasons ?? [],
      teams: places.teams ?? [],
    },
  };
}

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    return must(rows[0]).value;
  });
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source, locale)
     values ($1, 'Example', 'staff', 'en') returning id::text as value`,
    [givenName],
  );
}

async function addSeason(slug: string): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'preparation',
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [slug],
  );
}

/** An image uploaded by `person`. */
async function addAsset(person: string): Promise<string> {
  return adminValue<string>(
    `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
     values ('image', 'image/png', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1, 'pending', $1)
     returning id::text as value`,
    [person],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('P3-02.2: a receipt’s photograph is a file no other row names', () => {
  test(
    'a file the person gave to another row is refused, in a context and outside one; a file of their own alone is taken',
    async () => {
      const season = await addSeason('example-h5-receipts');
      const leader = await addPerson('Lia');
      const named = await addAsset(leader);
      // Another row names the file: a picture of a synced post.
      await adminValue<string>(
        `insert into social_post (provider, external_id, posted_at, image_asset_id)
         values ('instagram', 'example-h5', now(), $1) returning id::text as value`,
        [named],
      );
      const free = await addAsset(leader);
      const enter = actor(leader, 'expenses.enter', { permissions: ['expenses.enter'] });
      const add = (asset: string) =>
        withContext(app, enter, (client) =>
          client.query(
            `insert into receipt_file (season_id, team_id, expense_id, asset_id) values ($1, null, null, $2)`,
            [season, asset],
          ),
        );

      expect(await refusalOf(add(named))).toEqual({
        code: '23514',
        constraint: 'receipt_file_asset',
      });
      // Outside every context, whoever writes it.
      expect(
        await refusalOf(
          withClient(database.urls.admin, (client) =>
            client.query(
              `insert into receipt_file (season_id, asset_id, added_by) values ($1, $2, $3)`,
              [season, named, leader],
            ),
          ),
        ),
      ).toEqual({ code: '23514', constraint: 'receipt_file_asset' });

      // The question leaves a file no row names where it was, and says it is free.
      expect(await adminValue<boolean>('select media_asset_named($1) as value', [free])).toBe(
        false,
      );
      expect(await adminValue<boolean>('select media_asset_named($1) as value', [named])).toBe(
        true,
      );
      expect(
        await adminValue<number>(
          'select count(*)::integer as value from media_asset where id = $1',
          [free],
        ),
      ).toBe(1);

      // The control: a file the person uploaded and no row names is taken.
      expect(await refusalOf(add(free))).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('P3-03: the daily rates', () => {
  test(
    'P3-03.1: the rate of a later day re-rates an undecided provisional expense of an earlier day, and leaves a decided one',
    async () => {
      const season = await addSeason('example-h5-rates');
      const author = await addPerson('Radu');
      const reviewer = await addPerson('Vera');
      const addExpense = async (): Promise<string> => {
        const expense = await adminValue<string>(
          `insert into expense (season_id, author_id) values ($1, $2) returning id::text as value`,
          [season, author],
        );
        await adminValue<string>(
          `insert into expense_revision (expense_id, number, amount_minor, currency, spent_on, category_id,
                                         document, paid_from, written_by)
           values ($1, 1, 100000, 'RON', '2026-12-12', $2, 'fiscal_receipt', 'own', $3)
           returning expense_id::text as value`,
          [expense, FOOD, author],
        );
        return expense;
      };
      const rate = (day: string, currency: string, value: number) =>
        adminValue<string>(
          `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ($1, $2, $3, 'bnm')
           returning id::text as value`,
          [day, currency, value],
        );
      const stored = (expense: string) =>
        withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ provisional: boolean; rate_on: string }>(
            `select provisional, rate_on::text from expense_rate where expense_id = $1 and number = 1`,
            [expense],
          );
          return must(rows[0]);
        });

      // Friday's rates; the expenses were spent on Saturday, a day with no rate of its own.
      await rate('2026-12-11', 'RON', 3.71);
      await rate('2026-12-11', 'USD', 17.2);
      const open = await addExpense();
      const decided = await addExpense();
      await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        await writeContext(client, { person: author });
        await client.query(
          `insert into expense_event (expense_id, kind, person_id) values ($1, 'submitted', $2)`,
          [decided, author],
        );
        await writeContext(client, { person: reviewer });
        await client.query(
          `insert into expense_event (expense_id, kind, person_id) values ($1, 'accepted', $2)`,
          [decided, reviewer],
        );
        await client.query('commit');
      });
      expect(await stored(open)).toEqual({ provisional: true, rate_on: '2026-12-11' });
      expect(await stored(decided)).toEqual({ provisional: true, rate_on: '2026-12-11' });

      // Monday's rates arrive.
      await rate('2026-12-14', 'RON', 3.72);
      await rate('2026-12-14', 'USD', 17.3);
      const converted = await adminValue<boolean>(
        `select provisional as value from fx_convert(100000, 'RON', 'USD', '2026-12-12')`,
      );
      expect(converted).toBe(false);
      // The stored mark follows fx_convert for the undecided expense; the decided one keeps its figure.
      expect(await stored(open)).toEqual({ provisional: false, rate_on: '2026-12-11' });
      expect(await stored(decided)).toEqual({ provisional: true, rate_on: '2026-12-11' });
    },
    LONG_TIMEOUT,
  );

  test(
    'P3-03.2: the bank’s source needs the system value fx-rates in a session of the worker, the owner or a superuser',
    async () => {
      const insert = (day: string, note: string | null = null) => ({
        text: `insert into fx_rate (rate_on, currency, mdl_per_unit, note) values ($1, 'EUR', 19.5, $2)
               returning source, note`,
        values: [day, note],
      });
      // app_rw with no person, under fx-rates: refused.
      expect(
        await refusalOf(
          withContext(app, { system: 'fx-rates' }, (client) => {
            const statement = insert('2020-04-01');
            return client.query(statement.text, statement.values);
          }),
        ),
      ).toEqual({ code: '42501', constraint: undefined });

      // The worker under fx-rates: the bank's.
      const job = await withContext(worker, { system: 'fx-rates' }, async (client) => {
        const { rows } = await client.query<{ source: string; note: string | null }>(
          `insert into fx_rate (rate_on, currency, mdl_per_unit) values ('2020-04-02', 'EUR', 19.5)
           returning source, note`,
        );
        return rows[0];
      });
      expect(job).toEqual({ source: 'bnm', note: null });

      // A person who enters rates, with fx-rates set as well: entered, with the note.
      const treasurer = await addPerson('Tudor');
      const entered = await withClient(database.urls.app, async (client) => {
        await client.query('begin');
        try {
          await writeContext(client, {
            person: treasurer,
            system: 'fx-rates',
            purpose: 'expenses.review',
            permissions: ['expenses.review'],
          });
          const statement = insert('2020-04-03', 'Example correction');
          const { rows } = await client.query<{ source: string; note: string | null }>(
            statement.text,
            statement.values,
          );
          return rows[0];
        } finally {
          await client.query('rollback');
        }
      });
      expect(entered).toEqual({ source: 'entered', note: 'Example correction' });

      // A superuser under fx-rates: the bank's.
      const owner = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          await writeContext(client, { system: 'fx-rates' });
          const statement = insert('2020-04-04', 'Ignored');
          const { rows } = await client.query<{ source: string; note: string | null }>(
            statement.text,
            statement.values,
          );
          return rows[0];
        } finally {
          await client.query('rollback');
        }
      });
      expect(owner).toEqual({ source: 'bnm', note: null });
    },
    LONG_TIMEOUT,
  );
});

describe('P4-09.1: the packs of a season ask to view its money too', () => {
  test(
    'a delegate given exports.money alone reads no pack of the season and no asker; the Treasurer reads both',
    async () => {
      const season = await addSeason('example-h5-packs');
      const granter = await addPerson('Greta');
      const treasurer = await addPerson('Toma');
      const delegate = await addPerson('Dana');
      const role = await adminValue<string>(
        `insert into role_assignment (person_id, role, scope_type, season_id, granted_by)
         values ($1, 'treasurer', 'season', $2, $3) returning id::text as value`,
        [treasurer, season, granter],
      );
      await adminValue<string>(
        `insert into role_assignment (person_id, role, scope_type, season_id, delegated_from, permission,
                                      granted_by)
         values ($1, 'treasurer', 'season', $2, $3, 'exports.money', $4) returning id::text as value`,
        [delegate, season, role, treasurer],
      );
      const pack = await adminValue<string>(
        `insert into money_export_pack (season_id, asked_by, expires_at, name, manifest, photos)
         values ($1, $2, now() + interval '7 days', 'money-example.zip', '{}', 0) returning id::text as value`,
        [season, treasurer],
      );
      const read = (person: string) =>
        withContext(app, actor(person, 'exports.money', { seasons: [season] }), async (client) => {
          const packs = await client.query<{ id: string }>(
            'select id::text as id from money_export_pack where season_id = $1',
            [season],
          );
          const askers = await client.query<{ id: string }>(
            'select person_id::text as id from money_export_pack_askers($1)',
            [season],
          );
          return {
            packs: packs.rows.map((row) => row.id),
            askers: askers.rows.map((row) => row.id),
          };
        });

      expect(await read(delegate)).toEqual({ packs: [], askers: [] });
      // The control: the Treasurer, whose role holds money.view for the season, in the same shape of context.
      expect(await read(treasurer)).toEqual({ packs: [pack], askers: [treasurer] });
    },
    LONG_TIMEOUT,
  );
});

describe('P1-S3: the newsletter box and the saved views', () => {
  const submit = (submission: string, email: string) =>
    withClient(database.urls.web, async (client) => {
      const { rows } = await client.query<{ outcome: string }>(
        `select submit_newsletter_request($1, $2, 'en', '1') as outcome`,
        [submission, email],
      );
      return must(rows[0]).outcome;
    });

  test(
    'P1-S3.1: a submission id stays a duplicate after the job removed its request, for another address too',
    async () => {
      const submission = await adminValue<string>('select gen_random_uuid()::text as value');
      expect(await submit(submission, 'first@example.org')).toBe('stored');
      expect(await submit(submission, 'second@example.org')).toBe('duplicate');
      // The job takes the request and removes it, as confirmRequests does.
      await withContext(worker, { system: 'newsletter-confirm' }, (client) =>
        client.query('delete from newsletter_request where submission_id = $1', [submission]),
      );
      expect(
        await adminValue<number>(
          'select count(*)::integer as value from newsletter_request where submission_id = $1',
          [submission],
        ),
      ).toBe(0);
      expect(await submit(submission, 'third@example.org')).toBe('duplicate');
      expect(await submit(submission, 'first@example.org')).toBe('duplicate');
      // The ids are kept without an address, and web_ro reaches them only through the function.
      expect(
        await refusalOf(
          withClient(database.urls.web, (client) =>
            client.query('select * from newsletter_submission_seen'),
          ),
        ),
      ).toMatchObject({ code: '42501' });
    },
    LONG_TIMEOUT,
  );

  test(
    'P1-S3.1: the job forgets the ids older than two days, and no other session forgets any',
    async () => {
      const [old, young] = await withClient(database.urls.admin, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `insert into newsletter_submission_seen (submission_id, seen_at)
           values (gen_random_uuid(), now() - interval '3 days'),
                  (gen_random_uuid(), now() - interval '1 day')
           returning submission_id::text as id`,
        );
        return rows.map((row) => row.id);
      });
      const kept = () =>
        withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `select submission_id::text as id from newsletter_submission_seen
              where submission_id = any($1::uuid[]) order by seen_at`,
            [[old, young]],
          );
          return rows.map((row) => row.id);
        });
      expect(
        await refusalOf(
          withClient(database.urls.worker, (client) =>
            client.query('select newsletter_submissions_forget()'),
          ),
        ),
      ).toMatchObject({ code: '42501' });
      expect(
        await refusalOf(
          withContext(app, { system: 'newsletter-confirm' }, (client) =>
            client.query('select newsletter_submissions_forget()'),
          ),
        ),
      ).toMatchObject({ code: '42501' });
      expect(await kept()).toEqual([old, young]);

      // A run of the job with nothing waiting.
      const settings: TemplateSettings = {
        orgName: 'Example Mission',
        allowedOrigins: ['https://app.example.org'],
        appOrigin: 'https://app.example.org',
      };
      const run = await withContext(worker, { system: 'newsletter-confirm' }, (client) =>
        confirmRequests(client, settings),
      );
      expect(run.taken).toBe(0);
      expect(await kept()).toEqual([young]);
      // The id still known is still a duplicate.
      expect(await submit(must(young), 'fourth@example.org')).toBe('duplicate');
    },
    LONG_TIMEOUT,
  );

  test(
    'P1-S3.2: a context made for applications.read that holds it nowhere reads no shared view and makes none',
    async () => {
      const season = await addSeason('example-h5-views');
      const maker = await addPerson('Sara');
      const reader = await addPerson('Ion');
      const shared = await adminValue<string>(
        `insert into saved_view (owner_id, screen, query, name, shared)
         values ($1, 'applications', 'status=submitted', 'Example shared view', true)
         returning id::text as value`,
        [maker],
      );
      const views = (context: Context) =>
        withContext(app, context, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `select id::text as id from saved_view where id = $1`,
            [shared],
          );
          return rows.map((row) => row.id);
        });
      const make = (context: Context, name: string) =>
        refusalOf(
          withContext(app, context, (client) =>
            client.query(
              `insert into saved_view (owner_id, screen, query, name) values ($1, 'applications', 'q=a', $2)`,
              [reader, name],
            ),
          ),
        );

      const nowhere = actor(reader, 'applications.read');
      expect(await views(nowhere)).toEqual([]);
      expect(await make(nowhere, 'Example own view')).toMatchObject({ code: '42501' });

      // The controls: held for a season, and for the organisation.
      const inSeason = actor(reader, 'applications.read', { seasons: [season] });
      expect(await views(inSeason)).toEqual([shared]);
      expect(await make(inSeason, 'Example season view')).toBeNull();
      const everywhere = actor(reader, 'applications.read', {
        permissions: ['applications.read'],
      });
      expect(await views(everywhere)).toEqual([shared]);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-10: the worker on the pages', () => {
  /** A page `key` with a draft written by `author`; its id and the draft's. */
  async function draftPage(
    key: string,
    author: string,
  ): Promise<{ page: string; revision: string }> {
    const page = await adminValue<string>(
      `insert into page (key) values ($1) returning id::text as value`,
      [key],
    );
    const revision = await adminValue<string>(
      `insert into page_revision (page_id, number, blocks, created_by) values ($1, 1, '[]', $2)
       returning id::text as value`,
      [page, author],
    );
    return { page, revision };
  }

  /** A schedule of the draft, due an hour ago or due in a day. */
  async function schedule(
    draft: { page: string; revision: string },
    by: string,
    due: boolean,
  ): Promise<void> {
    await adminValue<string>(
      `insert into page_schedule (page_id, revision_id, version, publish_at, scheduled_by, created_at)
       values ($1, $2, 1, now() + case when $4 then interval '-1 hour' else interval '1 day' end, $3,
               now() - interval '2 hours')
       returning page_id::text as value`,
      [draft.page, draft.revision, by, due],
    );
  }

  /** The marking the job sends (packages/content/src/schedule.ts, publishOne), naming `publisher`. */
  const MARK = `update page_revision
                   set status = 'published', published_at = now(), published_by = $3,
                       version = version + 1, updated_at = now()
                 where id = $1 and version = $2 and status = 'draft'`;
  /** The job's taking of the page's schedule, as publishDueSchedules takes the next due one: a lock. */
  const TAKE = `select s.page_id from page_schedule s
                 where s.page_id = $1 and s.publish_at <= now()
                 for update of s skip locked`;
  const refused = { code: '23514', constraint: 'page_revision_schedule' };

  /** `work` on a connection of the worker in a transaction under `context` (none when null), rolled back. */
  async function asWorker(
    context: Hand | null,
    work: (client: pg.ClientBase) => Promise<unknown>,
  ): Promise<{ code: string | undefined; constraint: string | undefined } | null> {
    return refusalOf(
      withClient(database.urls.worker, async (client) => {
        await client.query('begin');
        try {
          if (context !== null) await writeContext(client, context);
          return await work(client);
        } finally {
          await client.query('rollback');
        }
      }),
    );
  }

  async function schedulesOf(page: string): Promise<number> {
    return adminValue<number>(
      'select count(*)::integer as value from page_schedule where page_id = $1',
      [page],
    );
  }

  test(
    'P2-10.1: the worker marks a draft published only under page-schedule, while a due schedule of it names the publisher',
    async () => {
      const editor = await addPerson('Elena');
      const other = await addPerson('Oscar');
      const draft = await draftPage('example-h5-a', editor);
      await schedule(draft, editor, true);
      const job = { system: 'page-schedule' };
      const mark = (context: Hand | null, publisher: string, take = true) =>
        asWorker(context, async (client) => {
          if (take) await client.query(TAKE, [draft.page]);
          return client.query(MARK, [draft.revision, 1, publisher]);
        });

      // Under another system context, or with none.
      expect(await mark({ system: 'season-advance' }, editor, false)).toEqual(refused);
      expect(await mark(null, editor, false)).toEqual(refused);
      // Under page-schedule, the due schedule taken, and another person named as the publisher.
      expect(await mark(job, other)).toEqual(refused);
      // A worker's write that keeps the draft a draft.
      expect(
        await asWorker(job, async (client) => {
          await client.query(TAKE, [draft.page]);
          return client.query(
            `update page_revision set version = version + 1, updated_at = now() where id = $1`,
            [draft.revision],
          );
        }),
      ).toEqual(refused);
      // A draft with no schedule, and a draft whose schedule is not yet due.
      const unscheduled = await draftPage('example-h5-b', editor);
      expect(
        await asWorker(job, (client) => client.query(MARK, [unscheduled.revision, 1, editor])),
      ).toEqual(refused);
      const later = await draftPage('example-h5-e', editor);
      await schedule(later, editor, false);
      expect(
        await asWorker(job, (client) => client.query(MARK, [later.revision, 1, editor])),
      ).toEqual(refused);

      // The lock of a schedule changes nothing: the policy's check refuses every write of the worker.
      expect(
        await asWorker(job, (client) =>
          client.query(
            `update page_schedule set created_at = created_at - interval '1 day' where page_id = $1`,
            [draft.page],
          ),
        ),
      ).toMatchObject({ code: '42501' });
      // Under another system context the job's lock reaches no schedule.
      const locked = await withContext(worker, { system: 'season-advance' }, (client) =>
        client.query(TAKE, [draft.page]),
      );
      expect(locked.rowCount).toBe(0);
      expect(
        await adminValue<string>('select status as value from page_revision where id = $1', [
          draft.revision,
        ]),
      ).toBe('draft');

      // The job's own statements: the due schedule locked, the draft marked as the person who made it, the
      // schedule removed in the same transaction.
      const marked = await withContext(worker, job, async (client) => {
        const taken = await client.query(TAKE, [draft.page]);
        expect(taken.rowCount).toBe(1);
        const result = await client.query(MARK, [draft.revision, 1, editor]);
        await client.query('delete from page_schedule where page_id = $1', [draft.page]);
        return result.rowCount;
      });
      expect(marked).toBe(1);
      expect(
        await withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ status: string; by: string }>(
            `select r.status, r.published_by::text as by from page_revision r where r.id = $1`,
            [draft.revision],
          );
          return rows[0];
        }),
      ).toEqual({ status: 'published', by: editor });
      expect(await schedulesOf(draft.page)).toBe(0);

      // No table keeps what the job took: every table that names who scheduled something does it by a
      // foreign key to the person, which the person's erasure reaches.
      expect(
        await withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ table_name: string }>(
            `select c.relname::text as table_name
               from pg_catalog.pg_attribute a
               join pg_catalog.pg_class c on c.oid = a.attrelid
               join pg_catalog.pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind = 'r' and a.attname = 'scheduled_by'
                and not a.attisdropped
                and not exists (
                  select from pg_catalog.pg_constraint k
                   where k.conrelid = c.oid and k.contype = 'f' and k.conkey = array[a.attnum]
                     and k.confrelid = 'public.person'::regclass
                )
              order by 1`,
          );
          return rows.map((row) => row.table_name);
        }),
      ).toEqual([]);
      await withClient(database.urls.admin, (client) =>
        client.query('delete from page_schedule where page_id = $1', [later.page]),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'P2-10.1: the job publishes a due schedule and drops another, removing both, and the app still publishes a draft itself',
    async () => {
      const editor = await addPerson('Emil');
      const draft = await draftPage('about', editor);
      await schedule(draft, editor, true);
      // A page key the content package does not know: the job drops its schedule as invalid.
      const unknown = await draftPage('example-h5-d', editor);
      await schedule(unknown, editor, true);
      const outcomes = await publishDueSchedules({
        run: (work) => withContext(worker, { system: 'page-schedule' }, work),
        record: () => Promise.resolve(),
      });
      expect([...outcomes].sort((one, two) => one.key.localeCompare(two.key))).toEqual([
        { pageId: draft.page, key: 'about', revisionId: draft.revision, result: 'published' },
        {
          pageId: unknown.page,
          key: 'example-h5-d',
          revisionId: unknown.revision,
          result: 'dropped',
          why: 'invalid',
        },
      ]);
      expect(await schedulesOf(draft.page)).toBe(0);
      expect(await schedulesOf(unknown.page)).toBe(0);

      // The app's publishing, as packages/content/src/publish.ts marks a draft: untouched by the guard.
      const own = await draftPage('example-h5-c', editor);
      const published = await withClient(database.urls.app, (client) =>
        client.query(MARK, [own.revision, 1, editor]),
      );
      expect(published.rowCount).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'P2-10.1: a run that starts while another holds a schedule passes it over and publishes nothing twice',
    async () => {
      const editor = await addPerson('Ilinca');
      const draft = await draftPage('mission', editor);
      await schedule(draft, editor, true);
      const run = <T>(work: (client: pg.PoolClient) => Promise<T>) =>
        withContext(worker, { system: 'page-schedule' }, work);

      // The second run starts inside the first one's transaction, after its mark and before its commit; it
      // is given five seconds to end on its own.
      let second: Promise<unknown> | undefined;
      let seen: unknown;
      const first = await publishDueSchedules({
        run,
        record: async () => {
          second = publishDueSchedules({ run, record: () => Promise.resolve() });
          seen = await Promise.race([
            second,
            new Promise((resolve) => {
              setTimeout(() => {
                resolve('blocked');
              }, 5_000);
            }),
          ]);
        },
      });
      await second;

      expect(first).toEqual([
        { pageId: draft.page, key: 'mission', revisionId: draft.revision, result: 'published' },
      ]);
      expect(seen).toEqual([]);
      expect(await schedulesOf(draft.page)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'P2-10.2: the worker reads no picture list of a revision',
    async () => {
      expect(
        await refusalOf(
          withClient(database.urls.worker, (client) =>
            client.query('select count(*) from page_revision_media'),
          ),
        ),
      ).toMatchObject({ code: '42501' });
      // The control: the worker still reads the revisions.
      expect(
        await refusalOf(
          withClient(database.urls.worker, (client) =>
            client.query('select count(*) from page_revision'),
          ),
        ),
      ).toBeNull();
    },
    LONG_TIMEOUT,
  );
});
