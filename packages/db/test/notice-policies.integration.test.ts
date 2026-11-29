import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-14.md, decision 23 and the review's ruling 9: what the policies of 0015_notifications.sql let
// the worker's role read, under each context. The functions that choose recipients also look at the context
// before they read, so their tests do not reach these policies; here the tables are read directly.

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
const staff = randomUUID();
const bystander = randomUUID();

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into person (id, given_name, family_name, source)
       values ($1, 'Staff', 'Example', 'staff'), ($2, 'Bystander', 'Example', 'self')`,
      [staff, bystander],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'director', 'org', true)`,
      [staff],
    );
    await client.query(
      `insert into person_contact (person_id, email, verified_at)
       values ($1, 'staff@example.org', now()), ($2, 'bystander@example.org', now())`,
      [staff, bystander],
    );
    await client.query(
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'contact_alert', false)`,
      [staff],
    );
    await client.query(
      `insert into notification_state (person_id, kind, sent_on_day) values ($1, 'contact_alert', 1)`,
      [staff],
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

interface Seen {
  assignments: number;
  people: string[];
  contacts: number;
  prefs: number;
  state: number;
}

/** What the worker's role reads of the five tables, inside `context`, or with no context at all. */
async function readAs(system: string | undefined): Promise<Seen> {
  const read = async (client: { query: (text: string) => Promise<{ rows: unknown[] }> }) => {
    const count = async (text: string): Promise<number> => (await client.query(text)).rows.length;
    const people = (await client.query('select given_name from person order by given_name'))
      .rows as { given_name: string }[];
    return {
      assignments: await count('select id from role_assignment'),
      people: people.map((row) => row.given_name),
      contacts: await count('select person_id from person_contact'),
      prefs: await count('select person_id from notification_pref'),
      state: await count('select person_id from notification_state'),
    };
  };
  if (system === undefined) return withClient(database.urls.worker, read);
  return withClient(database.urls.worker, (client) => withContext(client, { system }, read));
}

describe('what the worker reads for the notices', () => {
  test(
    'under digest: every assignment, the people who hold one, every address and choice, no alert state',
    async () => {
      expect(await readAs('digest')).toEqual({
        assignments: 1,
        people: ['Staff'],
        contacts: 2,
        prefs: 1,
        state: 0,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'under contact-alert: the same, and the state of the alerts',
    async () => {
      expect(await readAs('contact-alert')).toEqual({
        assignments: 1,
        people: ['Staff'],
        contacts: 2,
        prefs: 1,
        state: 1,
      });
    },
    LONG_TIMEOUT,
  );

  test.each(['reminders', 'retention', 'mail-delivery', 'season-advance'])(
    'under %s: nothing of the five tables',
    async (system) => {
      expect(await readAs(system)).toEqual({
        assignments: 0,
        people: [],
        contacts: 0,
        prefs: 0,
        state: 0,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'with no context: nothing of the five tables',
    async () => {
      expect(await readAs(undefined)).toEqual({
        assignments: 0,
        people: [],
        contacts: 0,
        prefs: 0,
        state: 0,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'under digest: no write to an assignment, a choice or the state of the alerts',
    async () => {
      for (const statement of [
        `update role_assignment set reason = 'changed'`,
        `insert into notification_pref (person_id, kind, enabled) values ('${bystander}', 'contact_alert', false)`,
        `insert into notification_state (person_id, kind) values ('${bystander}', 'contact_alert')`,
      ]) {
        const refused = await withClient(database.urls.worker, (client) =>
          withContext(client, { system: 'digest' }, (inside) => inside.query(statement)),
        ).then(
          () => undefined,
          (error: unknown) => (error as { code?: string }).code,
        );
        expect(refused, statement).toBe('42501');
      }
    },
    LONG_TIMEOUT,
  );
});

// Added by the lead after the mutation checks of part 1: the checks of the tables, and a person's write of
// another's choice in a plain statement (the upsert of setNotification meets the read policy first).
describe('the checks and the write rule of the tables', () => {
  async function refusal(url: string, text: string, values: unknown[] = []): Promise<string> {
    return withClient(url, (client) => client.query(text, values)).then(
      () => 'accepted',
      (error: unknown) => (error as { code?: string }).code ?? 'no code',
    );
  }

  test(
    'an address in capitals is refused',
    async () => {
      expect(
        await refusal(
          database.urls.admin,
          `update person_contact set email = 'Bystander@Example.org' where person_id = $1`,
          [bystander],
        ),
      ).toBe('23514');
    },
    LONG_TIMEOUT,
  );

  test(
    'an eleventh alert of a day is refused, and a tenth taken',
    async () => {
      expect(
        await refusal(
          database.urls.admin,
          `update notification_state set sent_on_day = 11 where person_id = $1`,
          [staff],
        ),
      ).toBe('23514');
      expect(
        await refusal(
          database.urls.admin,
          `update notification_state set sent_on_day = 10 where person_id = $1`,
          [staff],
        ),
      ).toBe('accepted');
    },
    LONG_TIMEOUT,
  );

  test(
    "a person's plain insert of another's choice is refused, and of their own taken",
    async () => {
      const as = (person: string, text: string, values: unknown[]): Promise<string> =>
        withClient(database.urls.app, (client) =>
          withContext(
            client,
            { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } },
            (inside) => inside.query(text, values),
          ),
        ).then(
          () => 'accepted',
          (error: unknown) => (error as { code?: string }).code ?? 'no code',
        );
      const insert = `insert into notification_pref (person_id, kind, enabled) values ($1, 'application_digest', false)`;
      expect(await as(staff, insert, [bystander])).toBe('42501');
      expect(await as(staff, insert, [staff])).toBe('accepted');
    },
    LONG_TIMEOUT,
  );
});
