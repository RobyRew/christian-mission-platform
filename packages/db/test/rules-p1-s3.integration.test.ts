/**
 * The rules of the newsletter box and the saved views that the database and the job hold (docs/hardening.md,
 * "P1-S3 and P1-S4"): the answer of submit_newsletter_request, the cap and the gap of the confirmations, the
 * lock of the job's rows, confirm_newsletter, and the owner's right over a saved view. Rows are written as the
 * superuser, each statement under test as the role that would send it; names and addresses are invented.
 */
import { randomBytes } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  CONFIRMS_PER_DAY,
  confirmRequests,
  planConfirmation,
  utcDay,
} from '../../email/src/campaigns/confirm.ts';
import type { TemplateSettings } from '../../email/src/settings.ts';
import { tokenHash } from '../../email/src/campaigns/unsubscribe.ts';
import { createPool, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const JOB: Context = { system: 'newsletter-confirm' };
const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org'],
  appOrigin: 'https://app.example.org',
};

// A value the test relies on, or a failed test.
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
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

/** An actor's context made for `purpose`, with the organisation permissions given. */
function actor(person: string, purpose: string, permissions: string[] = []): Context {
  const hand: ActorContext = {
    person,
    purpose,
    permissions,
    regions: [],
    seasons: [],
    teams: [],
  };
  return { actor: hand };
}

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;
let worker2: pg.Pool;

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

// Requests left by an earlier test are taken away, so a run counts only the test's own.
const clear = () =>
  adminValue<number>(
    'with gone as (delete from newsletter_request returning 1) select count(*)::integer as value from gone',
  );

/** A request of the box waiting for the job; its submission id. */
async function addRequest(email: string, age = '0 seconds'): Promise<string> {
  return adminValue<string>(
    `insert into newsletter_request (id, submission_id, email, locale, consent_version, created_at)
     values (gen_random_uuid(), gen_random_uuid(), $1, 'en', '1', now() - $2::interval)
     returning submission_id::text as value`,
    [email, age],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);
  worker2 = createPool(database.urls.worker, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await worker2.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('P1-S3: submit_newsletter_request reads nothing back', () => {
  const submit = (submission: string, email: string) =>
    withClient(database.urls.web, async (client) => {
      const { rows } = await client.query<{ outcome: string }>(
        `select submit_newsletter_request($1, $2, 'en', '1') as outcome`,
        [submission, email],
      );
      return must(rows[0]).outcome;
    });

  test(
    'an address with a confirmed subscription and an unknown address both get stored; a second id of one drawing is a duplicate',
    async () => {
      await adminValue<string>(
        `insert into newsletter_subscription (email, source, confirmed_at)
         values ('known@example.org', 'box', now()) returning id::text as value`,
      );
      const known = await adminValue<string>('select gen_random_uuid()::text as value');
      const unknown = await adminValue<string>('select gen_random_uuid()::text as value');
      expect(await submit(known, 'known@example.org')).toBe('stored');
      expect(await submit(unknown, 'unknown@example.org')).toBe('stored');
      expect(await submit(known, 'known@example.org')).toBe('duplicate');
      // The job took the request: the id is still a duplicate, whatever the address.
      await withContext(worker, JOB, (client) =>
        client.query('delete from newsletter_request where submission_id = $1', [known]),
      );
      expect(await submit(known, 'other@example.org')).toBe('duplicate');
    },
    LONG_TIMEOUT,
  );
});

describe('P1-S3: the cap and the gap of the confirmations', () => {
  test('planConfirmation sends under the cap and the gap, and names the gap and the cap otherwise', () => {
    const now = new Date('2026-01-10T12:00:00Z');
    const minutes = (n: number) => new Date(now.getTime() + n * 60_000);
    expect(planConfirmation({ sentAt: null, expiresAt: null, sentToday: 0 }, now)).toBe('send');
    expect(
      planConfirmation({ sentAt: minutes(-5), expiresAt: minutes(60), sentToday: 1 }, now),
    ).toBe('gap');
    expect(
      planConfirmation({ sentAt: minutes(-15), expiresAt: minutes(60), sentToday: 1 }, now),
    ).toBe('send');
    // A link of 5 minutes whose expiry has passed is no live link.
    expect(
      planConfirmation({ sentAt: minutes(-5), expiresAt: minutes(-1), sentToday: 1 }, now),
    ).toBe('send');
    expect(
      planConfirmation(
        { sentAt: minutes(-15), expiresAt: minutes(60), sentToday: CONFIRMS_PER_DAY },
        now,
      ),
    ).toBe('cap');
    expect(
      planConfirmation(
        { sentAt: minutes(-15), expiresAt: minutes(60), sentToday: CONFIRMS_PER_DAY - 1 },
        now,
      ),
    ).toBe('send');
  });

  const run = () =>
    withContext(worker, JOB, (client) => confirmRequests(client, SETTINGS, { now: new Date() }));
  const today = utcDay(new Date());

  test(
    'three sendings of the day counted over a subscription that left drop the next request; two do not',
    async () => {
      await clear();
      // Row that left: three confirmations today. The address has no live subscription.
      await adminValue<string>(
        `insert into newsletter_subscription (email, source, unsubscribed_at, confirm_day, confirm_count)
         values ('capped@example.org', 'box', now(), $1::date, 3) returning id::text as value`,
        [today],
      );
      await adminValue<string>(
        `insert into newsletter_subscription (email, source, unsubscribed_at, confirm_day, confirm_count)
         values ('twice@example.org', 'box', now(), $1::date, 2) returning id::text as value`,
        [today],
      );
      await addRequest('capped@example.org', '2 minutes');
      await addRequest('twice@example.org', '1 minute');
      const result = await run();
      expect(result).toMatchObject({ taken: 2, sent: 1, quiet: 1, failed: 0 });
      const mails = await adminValue<number>(
        `select count(*)::integer as value from email_outbox where recipient = 'capped@example.org'`,
      );
      expect(mails).toBe(0);
      const sent = await adminValue<number>(
        `select count(*)::integer as value from email_outbox where recipient = 'twice@example.org'`,
      );
      expect(sent).toBe(1);
      // The request over the cap is dropped, not kept for later.
      expect(
        await adminValue<number>(
          `select count(*)::integer as value from newsletter_request
            where email in ('capped@example.org', 'twice@example.org')`,
        ),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a link younger than ten minutes sends nothing; one older does',
    async () => {
      await clear();
      const hash = (): Buffer =>
        tokenHash(randomBytes(32).toString('base64url')) ?? Buffer.alloc(0);
      for (const [email, ageMinutes] of [
        ['young@example.org', 5],
        ['older@example.org', 20],
      ] as const) {
        await adminValue<string>(
          `insert into newsletter_subscription
             (email, source, confirm_hash, confirm_expires_at, confirm_sent_at, confirm_day, confirm_count)
           values ($1, 'box', $2, now() + interval '40 hours', now() - make_interval(mins => $3), null, 0)
           returning id::text as value`,
          [email, hash(), ageMinutes],
        );
        await addRequest(email);
      }
      const result = await run();
      expect(result).toMatchObject({ taken: 2, sent: 1, quiet: 1, failed: 0 });
      const count = (email: string) =>
        adminValue<number>(
          `select count(*)::integer as value from email_outbox where recipient = $1`,
          [email],
        );
      expect(await count('young@example.org')).toBe(0);
      expect(await count('older@example.org')).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('P1-S3: the job takes a request once, and only locks the rows', () => {
  test(
    'a second run meeting a row the first holds takes none of it; once the first ends the row is its to take',
    async () => {
      await clear();
      await addRequest('locked@example.org');
      const during = await withContext(worker, JOB, async (first) => {
        await first.query(
          `select id from newsletter_request order by created_at, id limit 50 for update skip locked`,
        );
        return withContext(worker2, JOB, async (second) => {
          await second.query(`set local lock_timeout = '2s'`);
          return confirmRequests(second, SETTINGS, { now: new Date() });
        });
      });
      expect(during.taken).toBe(0);
      expect(
        await adminValue<number>(
          `select count(*)::integer as value from newsletter_request where email = 'locked@example.org'`,
        ),
      ).toBe(1);
      const after = await withContext(worker2, JOB, (client) =>
        confirmRequests(client, SETTINGS, { now: new Date() }),
      );
      expect(after.taken).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'the worker locks a request row but any update of it is refused; the job deletes it',
    async () => {
      await addRequest('lockonly@example.org');
      const locked = await withContext(worker, JOB, async (client) => {
        const { rows } = await client.query(
          `select id from newsletter_request where email = 'lockonly@example.org' for update`,
        );
        return rows.length;
      });
      expect(locked).toBe(1);
      const refused = (sql: string) =>
        refusalOf(withContext(worker, JOB, (client) => client.query(sql)));
      expect(await refused(`update newsletter_request set created_at = now()`)).toMatchObject({
        code: '42501',
      });
      expect(await refused(`update newsletter_request set email = 'x@example.org'`)).toMatchObject({
        code: '42501',
      });
      expect(
        await adminValue<number>(
          `select count(*)::integer as value from newsletter_request where email = 'lockonly@example.org'`,
        ),
      ).toBe(1);
      expect(
        await refused(`delete from newsletter_request where email = 'lockonly@example.org'`),
      ).toBeNull();
      expect(
        await adminValue<number>(
          `select count(*)::integer as value from newsletter_request where email = 'lockonly@example.org'`,
        ),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('P1-S3: confirm_newsletter', () => {
  /** A subscription holding a link made now; its token. */
  async function pending(
    email: string,
    options: { expires?: string; left?: boolean } = {},
  ): Promise<{ token: string; id: string }> {
    const token = randomBytes(32).toString('base64url');
    const id = await adminValue<string>(
      `insert into newsletter_subscription
         (email, source, confirm_hash, confirm_expires_at, unsubscribed_at)
       values ($1, 'box', $2, now() + $3::interval, case when $4::boolean then now() end)
       returning id::text as value`,
      [email, tokenHash(token), options.expires ?? '1 hour', options.left === true],
    );
    return { token, id };
  }
  const confirm = (token: string) =>
    withContext(app, JOB, async (client) => {
      const { rows } = await client.query<{ outcome: string }>(
        `select outcome from confirm_newsletter($1)`,
        [tokenHash(token)],
      );
      return must(rows[0]).outcome;
    });
  const confirmedAt = (id: string) =>
    adminValue<string | null>(
      `select confirmed_at::text as value from newsletter_subscription where id = $1`,
      [id],
    );

  test(
    'confirmed once within its expiry; the same link is unknown after',
    async () => {
      const link = await pending('once@example.org');
      expect(await confirm(link.token)).toBe('confirmed');
      expect(await confirmedAt(link.id)).not.toBeNull();
      expect(await confirm(link.token)).toBe('unknown');
    },
    LONG_TIMEOUT,
  );

  test(
    'a link past its expiry is expired and changes nothing',
    async () => {
      const link = await pending('late@example.org', { expires: '-1 minute' });
      expect(await confirm(link.token)).toBe('expired');
      expect(await confirmedAt(link.id)).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a replaced link, a link of a subscription that left and a link never made are unknown',
    async () => {
      const replaced = await pending('replaced@example.org');
      await adminValue<string>(
        `update newsletter_subscription set confirm_hash = $2 where id = $1 returning id::text as value`,
        [replaced.id, tokenHash(randomBytes(32).toString('base64url'))],
      );
      expect(await confirm(replaced.token)).toBe('unknown');
      const left = await pending('left@example.org', { left: true });
      expect(await confirm(left.token)).toBe('unknown');
      expect(await confirmedAt(left.id)).toBeNull();
      expect(await confirm(randomBytes(32).toString('base64url'))).toBe('unknown');
    },
    LONG_TIMEOUT,
  );

  test(
    'any context other than newsletter-confirm is refused, and the link stays usable',
    async () => {
      const link = await pending('other@example.org');
      const person = await addPerson('Ana');
      const attempt = (context: Context) =>
        refusalOf(
          withContext(app, context, (client) =>
            client.query(`select outcome from confirm_newsletter($1)`, [tokenHash(link.token)]),
          ),
        );
      expect(
        await attempt(actor(person, 'applications.read', ['applications.read'])),
      ).toMatchObject({
        code: '42501',
      });
      expect(await attempt({ system: 'mail-unsubscribe' })).toMatchObject({ code: '42501' });
      expect(await confirmedAt(link.id)).toBeNull();
      expect(await confirm(link.token)).toBe('confirmed');
    },
    LONG_TIMEOUT,
  );
});

describe('P1-S4: a saved view is its owner’s', () => {
  const ORG = ['applications.read'];
  const idsOf = (person: string, ids: string[]) =>
    withContext(app, actor(person, 'applications.read', ORG), async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `select id::text as id from saved_view where id = any($1::uuid[]) order by name`,
        [ids],
      );
      return rows.map((row) => row.id);
    });

  test(
    'a reader sees their own views and the shared ones of others, never another’s private one, and cannot write another’s',
    async () => {
      const owner = await addPerson('Sara');
      const reader = await addPerson('Ion');
      const add = (name: string, shared: boolean) =>
        adminValue<string>(
          `insert into saved_view (owner_id, screen, query, name, shared)
           values ($1, 'applications', 'status=submitted', $2, $3) returning id::text as value`,
          [owner, name, shared],
        );
      const privateView = await add('A private view', false);
      const sharedView = await add('B shared view', true);
      const own = await adminValue<string>(
        `insert into saved_view (owner_id, screen, query, name) values ($1, 'applications', 'q=a', 'C own view')
         returning id::text as value`,
        [reader],
      );
      const all = [privateView, sharedView, own];
      expect(await idsOf(owner, all)).toEqual([privateView, sharedView]);
      expect(await idsOf(reader, all)).toEqual([sharedView, own]);

      const as = <T>(person: string, work: (client: pg.ClientBase) => Promise<T>) =>
        withContext(app, actor(person, 'applications.read', ORG), work);
      // Reader against the owner's shared view: nothing changes, nothing is removed.
      const changed = await as(reader, async (client) => {
        const result = await client.query(
          `update saved_view set name = 'Taken over' where id = $1`,
          [sharedView],
        );
        return result.rowCount;
      });
      expect(changed).toBe(0);
      const removed = await as(reader, async (client) => {
        const result = await client.query(`delete from saved_view where id = $1`, [sharedView]);
        return result.rowCount;
      });
      expect(removed).toBe(0);
      expect(
        await refusalOf(
          as(reader, (client) =>
            client.query(
              `insert into saved_view (owner_id, screen, query, name) values ($1, 'applications', 'q=b', 'Forged')`,
              [owner],
            ),
          ),
        ),
      ).toMatchObject({ code: '42501' });
      // Controls: the owner changes and removes their own.
      expect(
        await as(owner, async (client) => {
          const result = await client.query(
            `update saved_view set name = 'B renamed' where id = $1`,
            [sharedView],
          );
          return result.rowCount;
        }),
      ).toBe(1);
      expect(
        await as(reader, async (client) => {
          const result = await client.query(`delete from saved_view where id = $1`, [own]);
          return result.rowCount;
        }),
      ).toBe(1);
    },
    LONG_TIMEOUT,
  );
});
