/**
 * Rules of P2-08 (docs/hardening.md, "The rules their builders named", "P2-08 — campaigns, announcements, the
 * newsletter notice") that live in the code of `src/campaigns`: scheduling and unscheduling, the refusals of
 * a schedule, the test message, the delivery job, the notice's recipients, the announcement's email, the
 * records of detail reads. The seed gives the featured season, its people, its campaigns and its
 * subscribers. Each question runs on one connection: the superuser first writes what it needs outside any
 * context, then becomes `app_rw` (or `worker_rw`) with a context written by hand as `withContext` writes it;
 * what the question leaves in other tables is read as the superuser before the transaction is rolled back.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

import { announcementReach, writeAnnouncement } from '../src/campaigns/announcements.ts';
import {
  checkSchedule,
  readAudienceMembers,
  readPickable,
  scheduleCampaign,
  testCampaign,
  unscheduleCampaign,
} from '../src/campaigns/campaigns.ts';
import { DELIVERY_BATCH, deliverCampaigns } from '../src/campaigns/delivery.ts';
import { CampaignError } from '../src/campaigns/errors.ts';
import { countSubscribers, listSubscribers } from '../src/campaigns/newsletter.ts';
import { tokenHash } from '../src/campaigns/unsubscribe.ts';

const LONG_TIMEOUT = 120_000;

const SUMMER = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_2025 = '5eed0002-0000-4000-8000-000000000002';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const IOAN = '5eed0001-0000-4000-8000-00000000000e';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const CLAIRE = '5eed0001-0000-4000-8000-00000000000c';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const SARA = '5eed0203-0001-4000-8000-000000000007';

const WELCOME = '5eed0208-0002-4000-8000-000000000001';
const LOGISTICS = '5eed0208-0002-4000-8000-000000000002';
const WEST_DRAFT = '5eed0208-0002-4000-8000-000000000003';
const SCRATCH = '5eed0208-00a0-4000-8000-000000000001';
const FUTURE = '5eed0208-00a0-4000-8000-000000000002';

const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  regions?: string[];
  seasons?: string[];
}

const ORG_SENDER: Hand = {
  person: SAM,
  purpose: 'campaigns.send',
  permissions: ['campaigns.send'],
};
const JOB: Hand = { system: 'campaign-delivery' };

async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', $5, true), set_config('platform.seasons', $6, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.regions ?? []).join(','),
      (hand.seasons ?? []).join(','),
    ],
  );
}

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` in the context `hand`, in one
 * transaction that is rolled back. `work` may `reset role` to read a table `role` cannot, and `set local role`
 * again.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  options: { role?: string; setup?: (client: pg.Client) => Promise<void> } = {},
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await options.setup?.(client);
      await client.query(`set local role ${options.role ?? 'app_rw'}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** Reads `text` as the superuser and gives the role back. */
async function asSuperuser<T extends object>(
  client: pg.Client,
  role: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  await client.query('reset role');
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.query(`set local role ${role}`);
  }
}

/** The code of the `CampaignError` `work` ends in, or null when it went through. */
async function codeOf(work: () => Promise<unknown>): Promise<string | null> {
  try {
    await work();
    return null;
  } catch (error) {
    if (error instanceof CampaignError) return error.code;
    throw error;
  }
}

/** A draft of the season written by the superuser, ready to be scheduled unless the question changes it. */
function draft(
  fields: { subject?: object; body?: object; audience?: object; fallback?: string } = {},
): (client: pg.Client) => Promise<void> {
  return async (client) => {
    await client.query(
      `insert into campaign (id, name, season_id, audience, subject, body, fallback_locale)
       values ($1, 'Example draft', $2, $3::jsonb, $4::jsonb, $5::jsonb, $6)`,
      [
        SCRATCH,
        SUMMER,
        JSON.stringify(fields.audience ?? { statuses: ['accepted'] }),
        JSON.stringify(fields.subject ?? { en: 'Hello {name}' }),
        JSON.stringify(fields.body ?? { en: 'Hello {name}, see {link.portal}.' }),
        fields.fallback ?? 'en',
      ],
    );
  };
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('P2-08: scheduleCampaign and unscheduleCampaign fix and remove the recipients', () => {
  test(
    'scheduling fixes the audience as the recipients, going back to a draft removes them',
    async () => {
      const results = await inContext(ORG_SENDER, async (client) => {
        const before = await asSuperuser<{ n: number }>(
          client,
          'app_rw',
          `select count(*)::int as n from campaign_recipient where campaign_id = $1`,
          [WEST_DRAFT],
        );
        const stands = () =>
          asSuperuser<{ n: number; state: string }>(
            client,
            'app_rw',
            `select (select count(*)::int from campaign_recipient where campaign_id = $1) as n,
                    (select state from campaign where id = $1) as state`,
            [WEST_DRAFT],
          );
        const checked = await checkSchedule(client, { id: WEST_DRAFT, expected: 2, at: null });
        const untouched = await stands();
        const scheduled = await scheduleCampaign(client, { id: WEST_DRAFT, expected: 2, at: null });
        const after = await stands();
        await unscheduleCampaign(client, { id: WEST_DRAFT, expected: 3 });
        const back = await asSuperuser<{ n: number; state: string; scheduled_at: Date | null }>(
          client,
          'app_rw',
          `select (select count(*)::int from campaign_recipient where campaign_id = $1) as n,
                  (select state from campaign where id = $1) as state,
                  (select scheduled_at from campaign where id = $1) as scheduled_at`,
          [WEST_DRAFT],
        );
        return { before, checked, untouched, scheduled, after, back };
      });
      expect(results.before).toEqual([{ n: 0 }]);
      // The question before it (docs/slices/P1-22.md, 3.1) names the same numbers and writes nothing.
      expect(results.untouched).toEqual([{ n: 0, state: 'draft' }]);
      expect(results.checked).toEqual(results.scheduled);
      expect(results.scheduled.recipients).toBeGreaterThan(0);
      expect(results.after).toEqual([{ n: results.scheduled.recipients, state: 'scheduled' }]);
      expect(results.back).toEqual([{ n: 0, state: 'draft', scheduled_at: null }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a campaign that is not scheduled is not taken back to a draft',
    async () => {
      const code = await inContext(ORG_SENDER, (client) =>
        codeOf(() => unscheduleCampaign(client, { id: WEST_DRAFT, expected: 2 })),
      );
      expect(code).toBe('not_scheduled');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: scheduleCampaign refuses', () => {
  /** The code of a schedule, which the check before its question gives too. */
  const schedule = (
    setup: ((client: pg.Client) => Promise<void>) | undefined,
    input: { id: string; expected: number; at: string | null },
  ) =>
    inContext(
      ORG_SENDER,
      async (client) => {
        const checked = await codeOf(() => checkSchedule(client, input));
        const scheduled = await codeOf(() => scheduleCampaign(client, input));
        expect(checked).toBe(scheduled);
        return scheduled;
      },
      setup === undefined ? {} : { setup },
    );

  test(
    'a campaign without a subject or a text in the fallback language: incomplete',
    async () => {
      const input = { id: SCRATCH, expected: 1, at: null };
      expect(await schedule(draft({ subject: { es: 'Hola' } }), input)).toBe('incomplete');
      expect(await schedule(draft({ body: { es: 'Hola' } }), input)).toBe('incomplete');
      expect(await schedule(draft({ fallback: 'es' }), input)).toBe('incomplete');
      expect(await schedule(draft(), input)).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a variable the campaign cannot fill: unknown_variable',
    async () => {
      const input = { id: SCRATCH, expected: 1, at: null };
      expect(await schedule(draft({ body: { en: 'Hello {bogus}' } }), input)).toBe(
        'unknown_variable',
      );
      expect(await schedule(draft({ subject: { en: 'Hello {link.nowhere}' } }), input)).toBe(
        'unknown_variable',
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'nobody with an address who takes campaigns: no_audience',
    async () => {
      const input = { id: SCRATCH, expected: 1, at: null };
      const declined = { statuses: ['declined'] };
      // Claire is the one declined application; with campaigns switched off she is not reachable.
      const optedOut = async (client: pg.Client): Promise<void> => {
        await draft({ audience: declined })(client);
        await client.query(
          `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', false)`,
          [CLAIRE],
        );
      };
      const noAddress = async (client: pg.Client): Promise<void> => {
        await draft({ audience: declined })(client);
        await client.query(`update person_contact set verified_at = null where person_id = $1`, [
          CLAIRE,
        ]);
      };
      expect(await schedule(optedOut, input)).toBe('no_audience');
      expect(await schedule(noAddress, input)).toBe('no_audience');
      expect(await schedule(draft({ audience: { seasons: [SUMMER_2025] } }), input)).toBe(
        'no_audience',
      );
      expect(await schedule(draft({ audience: declined }), input)).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a campaign that is not a draft: not_draft, one read at another version: stale',
    async () => {
      expect(await schedule(undefined, { id: LOGISTICS, expected: 3, at: null })).toBe('not_draft');
      expect(await schedule(undefined, { id: WEST_DRAFT, expected: 1, at: null })).toBe('stale');
      expect(await schedule(undefined, { id: WEST_DRAFT, expected: 2, at: null })).toBeNull();
    },
    LONG_TIMEOUT,
  );

  /** A moment as the form writes it, counted from now in `zone`. */
  async function moment(client: pg.Client, zone: string, shift: string): Promise<string> {
    const { rows } = await client.query<{ at: string }>(
      `select to_char((now() + $2::interval) at time zone $1, 'YYYY-MM-DD"T"HH24:MI') as at`,
      [zone, shift],
    );
    return rows[0]?.at ?? '';
  }

  test(
    'a moment that is not a day and an hour, is past, or is more than a year ahead: invalid',
    async () => {
      const results = await inContext(
        ORG_SENDER,
        async (client) => {
          const zone = 'Europe/Bucharest';
          const attempt = async (at: string): Promise<string | null> => {
            await client.query('savepoint moment');
            const code = await codeOf(() =>
              scheduleCampaign(client, { id: SCRATCH, expected: 1, at }),
            );
            await client.query(
              code === null ? 'rollback to savepoint moment' : 'release savepoint moment',
            );
            return code;
          };
          return {
            text: await attempt('tomorrow'),
            past: await attempt(await moment(client, zone, '-1 day')),
            pastLongAgo: await attempt('2020-01-01T10:00'),
            far: await attempt(await moment(client, zone, '1 year 3 days')),
            soon: await attempt(await moment(client, zone, '10 minutes')),
            months: await attempt(await moment(client, zone, '11 months')),
          };
        },
        { setup: draft() },
      );
      expect(results).toEqual({
        text: 'invalid',
        past: 'invalid',
        pastLongAgo: 'invalid',
        far: 'invalid',
        soon: null,
        months: null,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a moment is read in the zone of the season',
    async () => {
      const results = await inContext(
        ORG_SENDER,
        async (client) => {
          // The same clock face in UTC reads two or three hours earlier in Bucharest: past there.
          const utc = (
            await client.query<{ at: string }>(
              `select to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI') as at`,
            )
          ).rows[0]?.at;
          const local = (
            await client.query<{ at: string }>(
              `select to_char((now() + interval '10 minutes') at time zone 'Europe/Bucharest', 'YYYY-MM-DD"T"HH24:MI') as at`,
            )
          ).rows[0]?.at;
          await client.query('savepoint zone');
          const asUtc = await codeOf(() =>
            scheduleCampaign(client, { id: SCRATCH, expected: 1, at: utc ?? '' }),
          );
          await client.query('release savepoint zone');
          const asLocal = await codeOf(() =>
            scheduleCampaign(client, { id: SCRATCH, expected: 1, at: local ?? '' }),
          );
          return { asUtc, asLocal };
        },
        { setup: draft() },
      );
      expect(results).toEqual({ asUtc: 'invalid', asLocal: null });
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: testCampaign', () => {
  const SETTINGS_OF_TEST = SETTINGS;
  const test20 = (client: pg.Client) =>
    testCampaign(client, {
      id: WEST_DRAFT,
      locale: 'en',
      region: 'west',
      settings: SETTINGS_OF_TEST,
    });

  test(
    'a test goes only to the verified address of the sender, transactional, with no unsubscribe link',
    async () => {
      const outbox = await inContext(ORG_SENDER, async (client) => {
        await test20(client);
        return asSuperuser<{
          recipient: string;
          priority: number;
          kind: string;
          list_unsubscribe: string | null;
          body_text: string;
          body_html: string;
        }>(
          client,
          'app_rw',
          `select recipient, priority, kind, list_unsubscribe, body_text, body_html from email_outbox
            where kind = 'campaign.test'`,
        );
      });
      expect(outbox).toHaveLength(1);
      const [message] = outbox;
      expect(message?.recipient).toBe('sam@example.org');
      expect(message?.priority).toBe(0);
      expect(message?.list_unsubscribe).toBeNull();
      expect(message?.body_text.toLowerCase()).not.toContain('/unsubscribe');
      expect(message?.body_html.toLowerCase()).not.toContain('/unsubscribe');
    },
    LONG_TIMEOUT,
  );

  test(
    'at most 20 a campaign',
    async () => {
      const results = await inContext(
        ORG_SENDER,
        async (client) => {
          await test20(client);
          const tests = await asSuperuser<{ tests: number }>(
            client,
            'app_rw',
            `select tests from campaign where id = $1`,
            [WEST_DRAFT],
          );
          return { tests: tests[0]?.tests, twentyFirst: await codeOf(() => test20(client)) };
        },
        {
          setup: async (client) => {
            await client.query(`update campaign set tests = 19 where id = $1`, [WEST_DRAFT]);
          },
        },
      );
      expect(results).toEqual({ tests: 20, twentyFirst: 'too_many_tests' });
    },
    LONG_TIMEOUT,
  );

  test(
    'a sender with no verified address has no test, and a sent campaign has none',
    async () => {
      const noAddress = await inContext({ ...ORG_SENDER, person: IOAN }, (client) =>
        codeOf(() => test20(client)),
      );
      expect(noAddress).toBe('no_address');
      const sent = await inContext(ORG_SENDER, (client) =>
        codeOf(() =>
          testCampaign(client, { id: WELCOME, locale: 'en', region: null, settings: SETTINGS }),
        ),
      );
      expect(sent).toBe('not_draft');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: deliverCampaigns', () => {
  /** A campaign of the season in `state` whose moment is `when` from now, with the readers waiting. */
  function scheduled(
    id: string,
    when: string,
    readers: readonly (readonly [
      person: string,
      email: string,
      locale: string,
      region: string,
      name: string,
    ])[],
    words: { subject?: string; body?: string } = {},
  ): (client: pg.Client) => Promise<void> {
    return async (client) => {
      await client.query(
        `insert into campaign (id, name, season_id, subject, body, state, scheduled_at, scheduled_by, recipients)
         values ($1, 'Example scheduled', $2, $3::jsonb, $4::jsonb, 'scheduled', now() + $5::interval, $6, $7)`,
        [
          id,
          SUMMER,
          JSON.stringify({ en: words.subject ?? 'Hello {name}' }),
          JSON.stringify({ en: words.body ?? 'Hello {name}.' }),
          when,
          SAM,
          readers.length,
        ],
      );
      for (const [person, email, locale, region, name] of readers) {
        await client.query(
          `insert into campaign_recipient (campaign_id, person_id, email, locale, region_key, given_name, state)
           values ($1, $2, $3, $4, $5, $6, 'waiting')`,
          [id, person, email, locale, region, name],
        );
      }
    };
  }

  const NADIA_ROW = [NADIA, 'nadia.example@example.org', 'ro', 'east', 'Nadia'] as const;
  const SARA_ROW = [SARA, 'sara.example@example.org', 'en', 'americas', 'Sara'] as const;

  test(
    'only the due scheduled campaigns start; a message is bulk and carries the address to leave',
    async () => {
      const results = await inContext(
        JOB,
        async (client) => {
          const run = await deliverCampaigns(client, SETTINGS);
          const campaigns = await asSuperuser<{ id: string; state: string }>(
            client,
            'worker_rw',
            `select id::text as id, state from campaign where id in ($1, $2) order by id`,
            [SCRATCH, FUTURE],
          );
          const recipients = await asSuperuser<{ state: string; skipped: string | null }>(
            client,
            'worker_rw',
            `select state, skipped from campaign_recipient where campaign_id = $1`,
            [SCRATCH],
          );
          const outbox = await asSuperuser<{
            kind: string;
            priority: number;
            list_unsubscribe: string | null;
          }>(
            client,
            'worker_rw',
            `select kind, priority, list_unsubscribe from email_outbox where kind = 'campaign'`,
          );
          const tokens = await asSuperuser<{ token_hash: Buffer }>(
            client,
            'worker_rw',
            `select token_hash from mail_unsubscribe where campaign_id = $1`,
            [SCRATCH],
          );
          return { run, campaigns, recipients, outbox, tokens };
        },
        {
          role: 'worker_rw',
          setup: async (client) => {
            await scheduled(SCRATCH, '-1 minute', [NADIA_ROW, SARA_ROW])(client);
            await scheduled(FUTURE, '1 day', [NADIA_ROW])(client);
          },
        },
      );
      expect(results.run).toMatchObject({ started: 1, queued: 2, skipped: 0, finished: 1 });
      expect(results.campaigns).toEqual([
        { id: SCRATCH, state: 'sent' },
        { id: FUTURE, state: 'scheduled' },
      ]);
      expect(results.recipients.map((row) => row.state)).toEqual(['queued', 'queued']);
      expect(results.outbox).toHaveLength(2);
      for (const message of results.outbox) {
        expect(message.kind).toBe('campaign');
        expect(message.priority).toBe(2);
        expect(message.list_unsubscribe).toMatch(
          /^https:\/\/app\.example\.org\/unsubscribe\?t=[A-Za-z0-9_-]{43}&/,
        );
      }
      // The table keeps the SHA-256 of each token and not the token.
      const hashes = results.tokens.map((row) => row.token_hash.toString('hex')).sort();
      const sent = results.outbox
        .map((message) => new URL(message.list_unsubscribe ?? '').searchParams.get('t') ?? '')
        .map((token) => tokenHash(token)?.toString('hex') ?? 'none')
        .sort();
      expect(hashes).toEqual(sent);
      expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
    },
    LONG_TIMEOUT,
  );

  test(
    'a reader whose text names a variable without a value is skipped as unresolved',
    async () => {
      const results = await inContext(
        JOB,
        async (client) => {
          const run = await deliverCampaigns(client, SETTINGS);
          const rows = await asSuperuser<{ person: string; state: string; skipped: string | null }>(
            client,
            'worker_rw',
            `select person_id::text as person, state, skipped from campaign_recipient where campaign_id = $1 order by person_id`,
            [SCRATCH],
          );
          return { run, rows };
        },
        {
          role: 'worker_rw',
          // The East has a regional contact, the Americas have none.
          setup: scheduled(SCRATCH, '-1 minute', [NADIA_ROW, SARA_ROW], {
            body: 'Hello {name}, write to {contact}.',
          }),
        },
      );
      expect(results.run).toMatchObject({ queued: 1, skipped: 1, finished: 1 });
      expect(results.rows).toEqual([
        { person: NADIA, state: 'queued', skipped: null },
        { person: SARA, state: 'skipped', skipped: 'unresolved' },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a message the outbox refuses skips its reader as refused',
    async () => {
      const results = await inContext(
        JOB,
        async (client) => {
          const run = await deliverCampaigns(client, {
            ...SETTINGS,
            appOrigin: 'http://app.example.org',
          });
          const rows = await asSuperuser<{ state: string; skipped: string | null }>(
            client,
            'worker_rw',
            `select state, skipped from campaign_recipient where campaign_id = $1`,
            [SCRATCH],
          );
          return { run, rows };
        },
        { role: 'worker_rw', setup: scheduled(SCRATCH, '-1 minute', [NADIA_ROW, SARA_ROW]) },
      );
      expect(results.run).toMatchObject({ queued: 0, skipped: 2, finished: 1 });
      expect(results.rows).toEqual([
        { state: 'skipped', skipped: 'refused' },
        { state: 'skipped', skipped: 'refused' },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'the notice fixes the live, confirmed subscribers, a run queues at most 100, and the campaign is sent once nobody waits',
    async () => {
      expect(DELIVERY_BATCH).toBe(100);
      const results = await inContext(
        JOB,
        async (client) => {
          const first = await deliverCampaigns(client, SETTINGS);
          const afterFirst = await asSuperuser<{
            state: string;
            waiting: number;
            queued: number;
            total: number;
          }>(
            client,
            'worker_rw',
            `select (select state from campaign where id = $1) as state,
                    count(*) filter (where state = 'waiting')::int as waiting,
                    count(*) filter (where state = 'queued')::int as queued,
                    count(*)::int as total
               from campaign_recipient where campaign_id = $1`,
            [SCRATCH],
          );
          const emails = await asSuperuser<{ email: string }>(
            client,
            'worker_rw',
            `select email from campaign_recipient where campaign_id = $1`,
            [SCRATCH],
          );
          const outboxFirst = await asSuperuser<{ n: number; bulk: number; kind: string }>(
            client,
            'worker_rw',
            `select count(*)::int as n, count(*) filter (where priority = 2 and list_unsubscribe is not null)::int as bulk,
                    min(kind) as kind from email_outbox where kind = 'newsletter'`,
          );
          // A waiting subscriber leaves before the second run reaches them.
          await asSuperuser(
            client,
            'worker_rw',
            `update newsletter_subscription set unsubscribed_at = now()
              where email = (select email from campaign_recipient where campaign_id = $1 and state = 'waiting'
                              order by created_at, id limit 1)`,
            [SCRATCH],
          );
          const second = await deliverCampaigns(client, SETTINGS);
          const afterSecond = await asSuperuser<{
            state: string;
            waiting: number;
            skipped: string | null;
          }>(
            client,
            'worker_rw',
            `select (select state from campaign where id = $1) as state,
                    count(*) filter (where state = 'waiting')::int as waiting,
                    min(skipped) as skipped
               from campaign_recipient where campaign_id = $1`,
            [SCRATCH],
          );
          return {
            first,
            afterFirst: afterFirst[0],
            emails: emails.map((row) => row.email),
            outboxFirst: outboxFirst[0],
            second,
            afterSecond: afterSecond[0],
          };
        },
        {
          role: 'worker_rw',
          setup: async (client) => {
            // 120 more confirmed subscribers, so that the notice has more than a run's room.
            await client.query(
              `insert into newsletter_subscription (email, locale, source, consent_ref, confirmed_at)
               select 'box.' || n || '@example.org', 'en', 'box', 'text:consent.newsletter.text@0000000000000001', now()
                 from generate_series(1, 120) n`,
            );
            await client.query(
              `insert into campaign (id, kind, name, season_id, notice, state, scheduled_at, scheduled_by)
               values ($1, 'newsletter', 'registration_open', $2, 'registration_open', 'scheduled',
                       now() - interval '1 minute', $3)`,
              [SCRATCH, SUMMER, SAM],
            );
          },
        },
      );
      // The four confirmed subscribers of the seed and the 120: not the one who left, not the one waiting for
      // their link.
      expect(results.emails).toHaveLength(124);
      expect(results.emails).not.toContain('former.example@example.org');
      expect(results.emails).not.toContain('waiting.example@example.org');
      expect(results.emails).toContain('friend.example@example.org');
      expect(results.first).toMatchObject({ started: 1, queued: 100, skipped: 0, finished: 0 });
      expect(results.afterFirst).toEqual({
        state: 'sending',
        waiting: 24,
        queued: 100,
        total: 124,
      });
      expect(results.outboxFirst).toEqual({ n: 100, bulk: 100, kind: 'newsletter' });
      expect(results.second).toMatchObject({ started: 0, queued: 23, skipped: 1, finished: 1 });
      expect(results.afterSecond).toEqual({ state: 'sent', waiting: 0, skipped: 'left' });
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: the email of an announcement goes to the members of the season with a verified address', () => {
  const WRITER: Hand = {
    person: SAM,
    purpose: 'announcements.write',
    permissions: ['announcements.write'],
  };
  const write = (client: pg.Client, email: boolean) =>
    writeAnnouncement(client, {
      season: SUMMER,
      title: { en: 'Example title' },
      body: { en: 'Example text.' },
      email,
      href: 'https://app.example.org/',
      settings: SETTINGS,
    });

  test(
    'the recipients are the members with a verified address, queued as season.announcement at digest priority',
    async () => {
      const results = await inContext(
        WRITER,
        async (client) => {
          const written = await write(client, true);
          const outbox = await asSuperuser<{ recipient: string; kind: string; priority: number }>(
            client,
            'app_rw',
            `select recipient, kind, priority from email_outbox where kind = 'season.announcement' order by recipient`,
          );
          return { written, outbox };
        },
        {
          setup: async (client) => {
            // Sofia is accepted and has no verified address.
            await client.query(
              `update person_contact set verified_at = null where person_id = $1`,
              ['5eed0001-0000-4000-8000-00000000000a'],
            );
            // Dan held the role of Coordinator in the season and no longer does.
            await client.query(
              `update role_assignment set revoked_at = now() where person_id = $1`,
              [DAN],
            );
          },
        },
      );
      const addresses = results.outbox.map((row) => row.recipient);
      expect(
        results.outbox.every((row) => row.kind === 'season.announcement' && row.priority === 1),
      ).toBe(true);
      // The twelve of the teams and Sam (a live role in the season).
      expect(addresses).toHaveLength(13);
      expect(addresses).toEqual(
        expect.arrayContaining(['nadia.example@example.org', 'sam@example.org']),
      );
      expect(results.written).toMatchObject({ emailed: 13, unreachable: 1 });
      // Not members: a submitted, a declined, a draft application, a role of no season, a revoked role, nobody without an address.
      for (const outsider of [
        'elena.example@example.org',
        'claire.example@example.org',
        'lucia.example@example.org',
        'ana@example.org',
        'dan.example@example.org',
        'sofia.example@example.org',
      ]) {
        expect(addresses).not.toContain(outsider);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'with the box not ticked nothing is queued, and a season out of reach is refused',
    async () => {
      const results = await inContext(WRITER, async (client) => {
        const written = await write(client, false);
        const outbox = await asSuperuser<{ n: number }>(
          client,
          'app_rw',
          `select count(*)::int as n from email_outbox where kind = 'season.announcement'`,
        );
        return { written, outbox };
      });
      expect(results.written).toMatchObject({ emailed: 0, unreachable: 0 });
      expect(results.outbox).toEqual([{ n: 0 }]);
      const refused = await inContext(
        { person: SAM, purpose: 'announcements.write', seasons: [SUMMER_2025] },
        (client) => codeOf(() => write(client, true)),
      );
      expect(refused).toBe('out_of_reach');
    },
    LONG_TIMEOUT,
  );

  test(
    'the question counts the people the email then goes to, and those without a verified address',
    async () => {
      const results = await inContext(
        WRITER,
        async (client) => {
          const reach = await announcementReach(client, SUMMER);
          const written = await write(client, true);
          return { reach, written };
        },
        {
          setup: async (client) => {
            await client.query(
              `update person_contact set verified_at = null where person_id = $1`,
              ['5eed0001-0000-4000-8000-00000000000a'],
            );
          },
        },
      );
      expect(results.reach.email).toBeGreaterThan(0);
      expect(results.reach).toMatchObject({
        email: results.written.emailed,
        unreachable: results.written.unreachable,
      });
      expect(results.written.unreachable).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'the same words sent twice from one question are written and emailed once, other words are stale',
    async () => {
      const results = await inContext(WRITER, async (client) => {
        const { after } = await announcementReach(client, SUMMER);
        const given = {
          season: SUMMER,
          title: { en: 'Example title', ro: 'Titlu exemplu' },
          body: { en: 'Example text.' },
          email: true,
          after,
          href: 'https://app.example.org/',
          settings: SETTINGS,
        };
        const counts = () =>
          asSuperuser<{ announcements: number; emails: number }>(
            client,
            'app_rw',
            `select (select count(*)::int from announcement where season_id = '${SUMMER}') as announcements,
                    (select count(*)::int from email_outbox where kind = 'season.announcement') as emails`,
          );
        const first = await writeAnnouncement(client, given);
        // Two presses are two transactions, the second a moment later.
        await asSuperuser(
          client,
          'app_rw',
          `update announcement set created_at = created_at + interval '1 second' where id = '${first.id}'`,
        );
        const once = await counts();
        const again = await writeAnnouncement(client, given);
        const other = await codeOf(() =>
          writeAnnouncement(client, { ...given, body: { en: 'Another text.' } }),
        );
        return { first, once, again, other, twice: await counts() };
      });
      expect(results.first.emailed).toBeGreaterThan(0);
      expect(results.again).toMatchObject({ id: results.first.id, emailed: 0 });
      expect(results.again.repeated?.id).toBe(results.first.id);
      expect(results.other).toBe('stale');
      expect(results.twice).toEqual(results.once);
    },
    LONG_TIMEOUT,
  );

  test(
    'words that went out without an email are not told as emailed when the box is ticked on the same question',
    async () => {
      const results = await inContext(WRITER, async (client) => {
        const { after } = await announcementReach(client, SUMMER);
        const given = {
          season: SUMMER,
          title: { en: 'Example title' },
          body: { en: 'Example text.' },
          after,
          href: 'https://app.example.org/',
          settings: SETTINGS,
        };
        const first = await writeAnnouncement(client, { ...given, email: false });
        await asSuperuser(
          client,
          'app_rw',
          `update announcement set created_at = created_at + interval '1 second' where id = '${first.id}'`,
        );
        return {
          again: await writeAnnouncement(client, { ...given, email: false }),
          first,
          ticked: await codeOf(() => writeAnnouncement(client, { ...given, email: true })),
        };
      });
      expect(results.again.repeated?.id).toBe(results.first.id);
      expect(results.ticked).toBe('stale');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: the detail reads are recorded', () => {
  const recorded = async (client: pg.Client, subject: string) =>
    asSuperuser<{ kind: string; filter: unknown; row_count: number; actor_person: string | null }>(
      client,
      'app_rw',
      `select kind, filter, row_count, actor_person::text as actor_person from data_access_event
        where subject = $1 order by occurred_at, id`,
      [subject],
    );

  test(
    'the audience of a campaign and its pickable people',
    async () => {
      const results = await inContext(ORG_SENDER, async (client) => {
        const members = await readAudienceMembers(client, WEST_DRAFT);
        const people = await readPickable(client, WEST_DRAFT);
        return {
          members: members.length,
          people: people.length,
          audience: await recorded(client, 'campaign_audience'),
          pickable: await recorded(client, 'campaign_people'),
        };
      });
      expect(results.members).toBeGreaterThan(0);
      expect(results.audience).toEqual([
        {
          kind: 'read',
          filter: { campaign_id: WEST_DRAFT },
          row_count: results.members,
          actor_person: SAM,
        },
      ]);
      expect(results.pickable).toEqual([
        {
          kind: 'read',
          filter: { campaign_id: WEST_DRAFT },
          row_count: results.people,
          actor_person: SAM,
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'the subscribers of the newsletter',
    async () => {
      const results = await inContext(
        { person: SAM, purpose: 'newsletter.manage', permissions: ['newsletter.manage'] },
        async (client) => {
          const subscribers = await listSubscribers(client);
          return {
            live: subscribers.live.length,
            confirmed: subscribers.live.filter((each) => each.confirmedAt !== null).length,
            // The number the question before a notice says: no address is read, so nothing is recorded.
            counted: await countSubscribers(client),
            recorded: await recorded(client, 'newsletter_subscription'),
          };
        },
      );
      expect(results.live).toBeGreaterThan(0);
      expect(results.counted).toBe(results.confirmed);
      expect(results.recorded).toEqual([
        { kind: 'read', filter: { live: true }, row_count: results.live, actor_person: SAM },
      ]);
    },
    LONG_TIMEOUT,
  );
});
