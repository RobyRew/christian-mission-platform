/**
 * Two rules of P4-06 that live in the season package (docs/hardening.md, "The rules their builders named",
 * P4-06): the reminder job of surveys (`remindDueSurveys`, packages/season/src/surveys/reminders.ts) and the
 * count of a person's refused writes (`countRefusedWrites`, packages/season/src/sync/writes.ts). Each runs on
 * a seeded database of its own, with rows written as the superuser, and the question asked as the service
 * asks it: the job as `worker_rw` in the system context `reminders`, the count as `app_rw` in the person's
 * own context. Names and addresses are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { remindDueSurveys } from '../src/surveys/reminders.ts';
import { countRefusedWrites } from '../src/sync/writes.ts';

const LONG_TIMEOUT = 60_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const LEADER_FORM = '5eed0307-0001-4000-8000-000000000002';

const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

let database: MigratedDatabase;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function admin(text: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, (client) => client.query(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the reminder job queues survey.reminder to verified addresses only, with a /surveys/[id] link on APP_ORIGIN', () => {
  let survey = '';
  let reminded: { surveys: number; emailed: number };
  let queued: { recipient: string; body_text: string | null; body_html: string | null }[];

  beforeAll(async () => {
    const person = async (name: string, verified: boolean): Promise<string> => {
      const id = await adminValue<string>(
        `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
         returning id::text as value`,
        [name],
      );
      await admin(
        `insert into person_contact (person_id, email, verified_at)
         values ($1, $2, case when $3 then now() else null end)`,
        [id, `${name.toLowerCase()}@example.org`, verified],
      );
      return id;
    };
    const verified = await person('Vera', true);
    const unverified = await person('Una', false);
    survey = await adminValue<string>(
      `insert into survey (season_id, title, closes_on, state, form_definition_id, opened_at)
       values ($1, '{"en": "Example survey"}', current_date + 30, 'open', $2, now() - interval '8 days')
       returning id::text as value`,
      [SUMMER_CAMPS, LEADER_FORM],
    );
    for (const id of [verified, unverified]) {
      await admin(
        `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3)`,
        [survey, SUMMER_CAMPS, id],
      );
    }
    reminded = await withClient(database.urls.worker, (client) =>
      withContext(client, { system: 'reminders' }, (inner) => remindDueSurveys(inner, SETTINGS)),
    );
    queued = await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{
        recipient: string;
        body_text: string | null;
        body_html: string | null;
      }>(
        `select recipient, body_text, body_html from email_outbox
          where kind = 'survey.reminder' and recipient in ('vera@example.org', 'una@example.org')`,
      );
      return rows;
    });
  }, LONG_TIMEOUT);

  test('the person with a verified address is queued one reminder and the person with an unverified one none', () => {
    expect(reminded.emailed).toBeGreaterThanOrEqual(1);
    expect(queued.map((row) => row.recipient)).toEqual(['vera@example.org']);
  });

  test("the reminder carries the survey's page on the application's origin", () => {
    const link = `https://app.example.org/surveys/${survey}`;
    const [row] = queued;
    expect(`${row?.body_text ?? ''}${row?.body_html ?? ''}`).toContain(link);
  });
});

describe('countRefusedWrites counts only the person’s own queued refused writes from the last 7 days', () => {
  const ana = seeded('Ana');
  const sam = seeded('Sam');

  function ownContext(person: string): Context {
    return {
      actor: {
        person,
        purpose: 'expenses.enter',
        permissions: ['expenses.enter'],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
  }

  function count(person: string, days?: number): Promise<number> {
    return withClient(database.urls.app, (client: Client) =>
      withContext(client, ownContext(person), (inner) => countRefusedWrites(inner, days)),
    );
  }

  const write = (
    person: string,
    made: { age: string; queued: boolean; outcome: 'done' | 'refused' },
  ) =>
    admin(
      `insert into sync_write (person_id, key, kind, label, made_at, sent_at, queued, outcome, reason)
       values ($1, gen_random_uuid(), 'task', 'An invented offline line', now() - $2::interval,
               now() - $2::interval, $3, $4, case when $4 = 'refused' then 'tasks.invalid' end)`,
      [person, made.age, made.queued, made.outcome],
    );

  beforeAll(async () => {
    await write(ana, { age: '3 days', queued: true, outcome: 'refused' });
    await write(ana, { age: '2 days', queued: true, outcome: 'refused' });
    await write(ana, { age: '8 days', queued: true, outcome: 'refused' });
    await write(ana, { age: '1 day', queued: false, outcome: 'refused' });
    await write(ana, { age: '1 day', queued: true, outcome: 'done' });
    await write(sam, { age: '1 day', queued: true, outcome: 'refused' });
  }, LONG_TIMEOUT);

  test('the two queued refused writes of the last 7 days are counted, and not the older one', async () => {
    expect(await count(ana)).toBe(2);
  });

  test('a write sent at once, a write that was done, and another person’s write are not counted', async () => {
    expect(await count(ana)).toBe(2);
    expect(await count(sam)).toBe(1);
  });

  test('a longer window counts the older write too', async () => {
    expect(await count(ana, 9)).toBe(3);
  });
});
