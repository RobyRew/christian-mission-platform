/**
 * Rules of P2-08 (docs/hardening.md, "The rules their builders named", "P2-08 — campaigns, announcements, the
 * newsletter notice") that the database holds: the reach of a campaign, its guard, what `app_rw` may write,
 * the audience, the fixing of the recipients, the notice request, the unsubscribe functions, the
 * announcements, the newsletter subscriptions. Each question runs on one connection: the superuser first
 * writes what it needs outside any context, then becomes `app_rw` (or `worker_rw`) with a context written by
 * hand as `withContext` writes it; everything is rolled back. The seed gives the featured season, its
 * campaigns, announcements and subscribers. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { readDashboard } from '../../apply/src/portal/dashboard.ts';
import { readAnnouncement } from '../../email/src/campaigns/announcements.ts';
import { CampaignError } from '../../email/src/campaigns/errors.ts';
import { tokenHash } from '../../email/src/campaigns/unsubscribe.ts';
import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_2025 = '5eed0002-0000-4000-8000-000000000002';
const EAST = '5eed0006-0000-4000-8000-000000000001';
const WEST = '5eed0006-0000-4000-8000-000000000002';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const ANA = '5eed0001-0000-4000-8000-000000000001';
const ELENA = '5eed0001-0000-4000-8000-000000000008';
const MIHAI = '5eed0001-0000-4000-8000-000000000009';
const LUCIA = '5eed0001-0000-4000-8000-000000000005';
const IOAN = '5eed0001-0000-4000-8000-00000000000e';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const SARA = '5eed0203-0001-4000-8000-000000000007';

const WELCOME = '5eed0208-0002-4000-8000-000000000001';
const LOGISTICS = '5eed0208-0002-4000-8000-000000000002';
const WEST_DRAFT = '5eed0208-0002-4000-8000-000000000003';
const NOTICE = '5eed0208-0002-4000-8000-000000000004';
const EVENT_NOTICE = '5eed0208-0002-4000-8000-000000000005';
const FRIEND = '5eed0208-0001-4000-8000-000000000001';
const FORMER = '5eed0208-0001-4000-8000-000000000005';
/** A campaign written by a test as the superuser. */
const SCRATCH = '5eed0208-00a0-4000-8000-000000000001';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  regions?: string[];
  seasons?: string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
  message: string;
}

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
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
 * Runs `setup` as the superuser outside every context, then `work` as `role` (the superuser itself when null)
 * in the context `hand`, in one transaction that is rolled back.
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
      if (options.role !== null) await client.query(`set local role ${options.role ?? 'app_rw'}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through. */
async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint, message } = error as {
      code?: string;
      constraint?: string;
      message?: string;
    };
    return { code, constraint, message: message ?? '' };
  }
}

/** The refusal of `text` run in a savepoint, so that the transaction goes on; null when it went through. */
async function attempt(
  client: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<Refusal | null> {
  await client.query('savepoint attempt');
  const refusal = await refusalOf(client.query(text, values));
  await client.query(
    refusal === null ? 'release savepoint attempt' : 'rollback to savepoint attempt',
  );
  return refusal;
}

async function changed(client: pg.Client, text: string, values: unknown[] = []): Promise<number> {
  return (await client.query(text, values)).rowCount ?? 0;
}

async function column(client: pg.Client, text: string, values: unknown[] = []): Promise<string[]> {
  return (await client.query<{ v: string }>(text, values)).rows.map((row) => row.v);
}

const ORG_SENDER: Hand = {
  person: SAM,
  purpose: 'campaigns.send',
  permissions: ['campaigns.send'],
};
const SEASON_SENDER: Hand = { person: SAM, purpose: 'campaigns.send', seasons: [SUMMER] };

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('P2-08: a campaign is read and written only in a context that reaches it', () => {
  // A campaign whose audience names another season than its own.
  const otherSeason = async (client: pg.Client): Promise<void> => {
    await client.query(
      `insert into campaign (name, season_id, audience)
       values ('Example other season', $1, jsonb_build_object('seasons', jsonb_build_array($2::text)))`,
      [SUMMER, SUMMER_2025],
    );
  };
  const readable = (hand: Hand) =>
    inContext(
      hand,
      (client) =>
        column(client, `select name as v from campaign where kind = 'campaign' order by name`),
      { setup: otherSeason },
    );
  const insert = (
    client: pg.Client,
    season: string | null,
    region: string | null,
    audience: object,
  ) =>
    attempt(
      client,
      `insert into campaign (name, season_id, region_id, audience) values ('Example new', $1, $2, $3::jsonb)`,
      [season, region, JSON.stringify(audience)],
    );

  test(
    'the organisation reads every campaign',
    async () => {
      expect(await readable(ORG_SENDER)).toEqual([
        'Example other season',
        'Final logistics',
        'Welcome to the summer camps',
        'West: travelling together',
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a season reads the campaigns of its own whose audience names no other season',
    async () => {
      expect(await readable(SEASON_SENDER)).toEqual([
        'Final logistics',
        'Welcome to the summer camps',
        'West: travelling together',
      ]);
      expect(await readable({ ...SEASON_SENDER, seasons: [SUMMER_2025] })).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a region reads the campaigns limited to it and no other',
    async () => {
      expect(await readable({ ...ORG_SENDER, permissions: [], regions: [WEST] })).toEqual([
        'West: travelling together',
      ]);
      expect(await readable({ ...ORG_SENDER, permissions: [], regions: [EAST] })).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a context made for another purpose reads none',
    async () => {
      expect(
        await readable({ person: SAM, purpose: 'seasons.manage', permissions: ['seasons.manage'] }),
      ).toEqual([]);
      // The permission is held, the purpose of the context is another one.
      expect(
        await readable({
          person: SAM,
          purpose: 'seasons.manage',
          permissions: ['seasons.manage', 'campaigns.send'],
        }),
      ).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a season writes a campaign of its own, not one whose audience names another season',
    async () => {
      const results = await inContext(SEASON_SENDER, async (client) => ({
        own: await insert(client, SUMMER, null, { seasons: [SUMMER] }),
        other: await insert(client, SUMMER, null, { seasons: [SUMMER_2025] }),
        organisation: await insert(client, null, null, {}),
      }));
      expect(results.own).toBeNull();
      expect(results.other?.code).toBe('42501');
      expect(results.organisation?.code).toBe('42501');
      expect(await inContext(ORG_SENDER, (client) => insert(client, null, null, {}))).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a region writes a campaign limited to it, not one of another region',
    async () => {
      const hand: Hand = { ...ORG_SENDER, permissions: [], regions: [WEST] };
      const results = await inContext(hand, async (client) => ({
        own: await insert(client, SUMMER, WEST, {}),
        other: await insert(client, SUMMER, EAST, {}),
      }));
      expect(results.own).toBeNull();
      expect(results.other?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: a campaign changes only while it is a draft, by the states in order, and only a draft is removed', () => {
  const NON_DRAFT_COLUMNS: readonly (readonly [string, string, unknown])[] = [
    ['name', 'name = $2', 'Example renamed'],
    ['season_id', 'season_id = $2', SUMMER_2025],
    ['region_id', 'region_id = $2', WEST],
    ['audience', `audience = $2::jsonb`, '{"statuses":["accepted"]}'],
    ['subject', `subject = $2::jsonb`, '{"en":"Example changed"}'],
    ['body', `body = $2::jsonb`, '{"en":"Example changed"}'],
    ['fallback_locale', 'fallback_locale = $2', 'ro'],
  ];

  test.each(NON_DRAFT_COLUMNS)(
    'the %s of a scheduled campaign is refused, that of a draft is written',
    async (_name, assignment, value) => {
      const scheduled = await inContext(
        {},
        (client) =>
          refusalOf(
            client.query(`update campaign set ${assignment} where id = $1`, [LOGISTICS, value]),
          ),
        { role: null },
      );
      expect(scheduled?.constraint).toBe('campaign_draft');
      const draft = await inContext(
        {},
        (client) =>
          refusalOf(
            client.query(`update campaign set ${assignment} where id = $1`, [WEST_DRAFT, value]),
          ),
        { role: null },
      );
      expect(draft).toBeNull();
    },
    LONG_TIMEOUT,
  );

  type State = 'draft' | 'scheduled' | 'sending' | 'sent';
  const STATE_COLUMNS: Readonly<Record<State, string>> = {
    draft: `state = $2, scheduled_at = null, started_at = null, sent_at = null`,
    scheduled: `state = $2, scheduled_at = now(), started_at = null, sent_at = null`,
    sending: `state = $2, scheduled_at = now(), started_at = now(), sent_at = null`,
    sent: `state = $2, scheduled_at = now(), started_at = now(), sent_at = now()`,
  };
  // Each move starts from a row written in the first state.
  const FROM = async (from: State, to: State) =>
    inContext(
      {},
      (client) =>
        refusalOf(
          client.query(`update campaign set ${STATE_COLUMNS[to]} where id = $1`, [SCRATCH, to]),
        ),
      {
        role: null,
        setup: async (client) => {
          await client.query(
            `insert into campaign (id, name, season_id, subject, body, state, scheduled_at, started_at, sent_at)
             values ($1, 'Example moves', $2, '{"en":"Example"}', '{"en":"Example"}', $3,
                     case when $3::text = 'draft' then null else now() end,
                     case when $3::text in ('sending', 'sent') then now() end,
                     case when $3::text = 'sent' then now() end)`,
            [SCRATCH, SUMMER, from],
          );
        },
      },
    );

  const ALLOWED: readonly (readonly [State, State])[] = [
    ['draft', 'scheduled'],
    ['scheduled', 'draft'],
    ['scheduled', 'sending'],
    ['sending', 'sent'],
  ];
  const FORBIDDEN: readonly (readonly [State, State])[] = [
    ['draft', 'sending'],
    ['draft', 'sent'],
    ['scheduled', 'sent'],
    ['sending', 'draft'],
    ['sending', 'scheduled'],
    ['sent', 'draft'],
    ['sent', 'scheduled'],
    ['sent', 'sending'],
  ];

  test.each(ALLOWED)(
    'the move %s to %s goes through',
    async (from, to) => {
      expect(await FROM(from, to)).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test.each(FORBIDDEN)(
    'the move %s to %s is refused',
    async (from, to) => {
      const refusal = await FROM(from, to);
      expect(refusal?.constraint).toBe('campaign_state');
    },
    LONG_TIMEOUT,
  );

  test.each([
    ['scheduled', LOGISTICS],
    ['sent', WELCOME],
  ] as const)(
    'a %s campaign is not removed, a draft is',
    async (_state, id) => {
      const refusal = await inContext(
        {},
        (client) => refusalOf(client.query(`delete from campaign where id = $1`, [id])),
        { role: null },
      );
      expect(refusal?.constraint).toBe('campaign_guard');
      const removed = await inContext(
        {},
        (client) => changed(client, `delete from campaign where id = $1`, [WEST_DRAFT]),
        { role: null },
      );
      expect(removed).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: app_rw never writes a campaign as sending or sent, nor reads or writes a newsletter notice', () => {
  test(
    'a sender moves a scheduled campaign back to a draft, not on to sending',
    async () => {
      const results = await inContext(ORG_SENDER, async (client) => {
        await client.query('savepoint before_sending');
        const sending = await refusalOf(
          client.query(`update campaign set state = 'sending' where id = $1`, [LOGISTICS]),
        );
        await client.query('rollback to savepoint before_sending');
        const draft = await refusalOf(
          client.query(
            `update campaign set state = 'draft', scheduled_at = null, scheduled_by = null where id = $1`,
            [LOGISTICS],
          ),
        );
        return { sending, draft };
      });
      expect(results.draft).toBeNull();
      expect(results.sending?.code).toBe('42501');
      expect(results.sending?.message).toContain('row-level security');
    },
    LONG_TIMEOUT,
  );

  const notices = (hand: Hand) =>
    inContext(hand, (client) =>
      column(client, `select id::text as v from campaign where kind = 'newsletter' order by id`),
    );

  test(
    'a notice is read with the organisation level of campaigns.send or newsletter.manage and by nobody narrower',
    async () => {
      expect(await notices(ORG_SENDER)).toEqual([NOTICE, EVENT_NOTICE]);
      expect(
        await notices({
          person: SAM,
          purpose: 'newsletter.manage',
          permissions: ['newsletter.manage'],
        }),
      ).toEqual([NOTICE, EVENT_NOTICE]);
      expect(await notices(SEASON_SENDER)).toEqual([]);
      expect(await notices({ ...ORG_SENDER, permissions: [], regions: [WEST] })).toEqual([]);
      expect(
        await notices({ person: SAM, purpose: 'newsletter.manage', seasons: [SUMMER] }),
      ).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a notice is neither changed nor removed',
    async () => {
      const results = await inContext(ORG_SENDER, async (client) => ({
        renamed: await changed(client, `update campaign set name = 'Example' where id = $1`, [
          NOTICE,
        ]),
        removed: await changed(client, `delete from campaign where id = $1`, [NOTICE]),
        ownRenamed: await changed(client, `update campaign set name = 'Example' where id = $1`, [
          WEST_DRAFT,
        ]),
      }));
      expect(results).toEqual({ renamed: 0, removed: 0, ownRenamed: 1 });
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: campaign_audience', () => {
  /** The given names of who `audience` reaches, for a campaign of the season (and of `region`). */
  async function reached(
    audience: object,
    options: { region?: string; setup?: (client: pg.Client) => Promise<void> } = {},
  ): Promise<string[]> {
    return inContext(
      ORG_SENDER,
      async (client) =>
        column(client, `select given_name as v from campaign_audience($1) order by given_name`, [
          SCRATCH,
        ]),
      {
        setup: async (client) => {
          await client.query(
            `insert into campaign (id, name, season_id, region_id, audience)
             values ($1, 'Example audience', $2, $3, $4::jsonb)`,
            [SCRATCH, SUMMER, options.region ?? null, JSON.stringify(audience)],
          );
          await options.setup?.(client);
        },
      },
    );
  }

  const TEAM_TWELVE = [
    'Nadia',
    'Iris',
    'Tomas',
    'Vera',
    'Petru',
    'Radu',
    'Sara',
    'Tudor',
    'Ilinca',
    'Victor',
    'Carmen',
    'Lina',
  ];

  test(
    'with no filter it reaches everyone with a sent application, never a draft',
    async () => {
      const names = await reached({});
      expect(names).toHaveLength(19 - 1);
      expect(names).not.toContain('Lucía');
      expect(names).toEqual(expect.arrayContaining(['Elena', 'Claire', 'Noah', ...TEAM_TWELVE]));
    },
    LONG_TIMEOUT,
  );

  test(
    'values within one kind are alternatives',
    async () => {
      expect(await reached({ statuses: ['submitted', 'in_review'] })).toEqual(['Elena', 'Mihai']);
      expect(await reached({ roles: ['team_leader', 'assistant_leader'] })).toEqual([
        'Iris',
        'Radu',
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'different kinds all have to hold',
    async () => {
      expect(await reached({ statuses: ['accepted'], regions: [WEST] })).toEqual([
        'Carmen',
        'Sofía',
        'Tomas',
        'Vera',
      ]);
      expect(await reached({ statuses: ['submitted'], regions: [WEST] })).toEqual([]);
      expect(await reached({ roles: ['team_leader'], regions: [WEST] })).toEqual([]);
      expect(await reached({ roles: ['team_leader'], statuses: ['accepted'] })).toEqual(['Radu']);
    },
    LONG_TIMEOUT,
  );

  test(
    'people picked by hand are added to the filtered ones',
    async () => {
      expect(await reached({ statuses: ['declined'] })).toEqual(['Claire']);
      expect(await reached({ statuses: ['declined'], people: [ELENA] })).toEqual([
        'Claire',
        'Elena',
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'everyone is limited to the seasons of the audience',
    async () => {
      expect(await reached({ seasons: [SUMMER_2025] })).toEqual([]);
      expect(await reached({ seasons: [SUMMER_2025], people: [ELENA] })).toEqual([]);
      expect(await reached({ people: [ELENA], statuses: ['declined'] })).toContain('Elena');
    },
    LONG_TIMEOUT,
  );

  test(
    'everyone is limited to the region of the campaign, those picked by hand too',
    async () => {
      const names = await reached({ people: [ELENA] }, { region: WEST });
      expect(names).toEqual(['Carmen', 'Sofía', 'Tomas', 'Vera']);
      expect(names).not.toContain('Elena');
      const picked = await reached(
        { statuses: ['declined'], people: [ELENA, SARA] },
        { region: WEST },
      );
      expect(picked).not.toContain('Sara');
      expect(picked).not.toContain('Elena');
    },
    LONG_TIMEOUT,
  );

  test(
    'the address is given only when verified, the opt-out is read from the preference campaigns',
    async () => {
      const rows = await inContext(
        ORG_SENDER,
        async (client) =>
          (
            await client.query<{ given_name: string; email: string | null; opted_out: boolean }>(
              `select given_name, email, opted_out from campaign_audience($1)
                where given_name in ('Elena', 'Mihai', 'Claire') order by given_name`,
              [SCRATCH],
            )
          ).rows,
        {
          setup: async (client) => {
            await client.query(
              `insert into campaign (id, name, season_id, audience) values ($1, 'Example audience', $2, '{}')`,
              [SCRATCH, SUMMER],
            );
            await client.query(
              `update person_contact set verified_at = null where person_id = $1`,
              [ELENA],
            );
            await client.query(
              `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', false)`,
              [MIHAI],
            );
            // A person who switched campaigns on again, and one who switched another kind off.
            await client.query(
              `insert into notification_pref (person_id, kind, enabled) values
                 ('5eed0001-0000-4000-8000-00000000000c', 'campaigns', true),
                 ('5eed0001-0000-4000-8000-00000000000b', 'contact_alert', false)`,
            );
          },
        },
      );
      expect(rows).toEqual([
        { given_name: 'Claire', email: 'claire.example@example.org', opted_out: false },
        { given_name: 'Elena', email: null, opted_out: false },
        { given_name: 'Mihai', email: 'mihai.example@example.org', opted_out: true },
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: the recipients are inserted only while the campaign is a draft, and removed while it is a draft or scheduled', () => {
  const insertFor = (client: pg.Client, campaign: string) =>
    attempt(
      client,
      `insert into campaign_recipient (campaign_id, person_id, email, locale, region_key, given_name, state)
       values ($1, $2, 'nadia.example@example.org', 'ro', 'east', 'Nadia', 'waiting')`,
      [campaign, NADIA],
    );

  test(
    'a recipient of a scheduled campaign is refused by the policy, one of a draft reaches the audience check',
    async () => {
      const results = await inContext(ORG_SENDER, async (client) => ({
        scheduled: await insertFor(client, LOGISTICS),
        sent: await insertFor(client, WELCOME),
      }));
      expect(results.scheduled?.code).toBe('42501');
      expect(results.sent?.code).toBe('42501');
      // A draft passes the policy; the statement then meets the check of the audience (0069).
      const draft = await inContext(ORG_SENDER, (client) => insertFor(client, WEST_DRAFT));
      expect(draft?.constraint).toBe('campaign_recipient_scheduled');
    },
    LONG_TIMEOUT,
  );

  test(
    'the recipients of a scheduled campaign are removed, those of a sent one are not',
    async () => {
      const results = await inContext(ORG_SENDER, async (client) => ({
        scheduled: await changed(client, `delete from campaign_recipient where campaign_id = $1`, [
          LOGISTICS,
        ]),
        sent: await changed(client, `delete from campaign_recipient where campaign_id = $1`, [
          WELCOME,
        ]),
      }));
      expect(results).toEqual({ scheduled: 12, sent: 0 });
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: newsletter_notice_request', () => {
  const SEASONS_MANAGER: Hand = {
    person: SAM,
    purpose: 'seasons.manage',
    permissions: ['seasons.manage'],
  };
  const ask = (client: pg.Client, season: string, notice: string) =>
    client.query<{ made: string | null }>(
      `select newsletter_notice_request($1, $2)::text as made`,
      [season, notice],
    );

  test(
    'a seasons.manage context that reaches the season asks for the notice of the state the season is in',
    async () => {
      const made = await inContext(
        SEASONS_MANAGER,
        async (client) => (await ask(client, SUMMER, 'registration_open')).rows[0]?.made,
      );
      expect(made).toMatch(/^[0-9a-f-]{36}$/);
      const seasonOnly = await inContext(
        { ...SEASONS_MANAGER, permissions: [], seasons: [SUMMER] },
        async (client) => (await ask(client, SUMMER, 'registration_open')).rows[0]?.made,
      );
      expect(seasonOnly).toMatch(/^[0-9a-f-]{36}$/);
    },
    LONG_TIMEOUT,
  );

  test(
    'a context that does not reach the season, or is made for another purpose, is refused',
    async () => {
      const results = await inContext(SEASONS_MANAGER, async (client) => ({
        other: await refusalOf(
          (async () => {
            await writeContext(client, {
              ...SEASONS_MANAGER,
              permissions: [],
              seasons: [SUMMER_2025],
            });
            await ask(client, SUMMER, 'registration_open');
          })(),
        ),
      }));
      expect(results.other?.code).toBe('42501');
      const purpose = await inContext(ORG_SENDER, (client) =>
        refusalOf(ask(client, SUMMER, 'registration_open')),
      );
      expect(purpose?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );

  test(
    'the season has to be in the state of the notice',
    async () => {
      const refusal = await inContext(SEASONS_MANAGER, (client) =>
        refusalOf(ask(client, SUMMER, 'announced')),
      );
      expect(refusal?.constraint).toBe('newsletter_notice_state');
    },
    LONG_TIMEOUT,
  );

  test(
    'one notice is made for a season and a state, the second ask makes none',
    async () => {
      const results = await inContext(SEASONS_MANAGER, async (client) => {
        const first = (await ask(client, SUMMER, 'registration_open')).rows[0]?.made;
        const second = (await ask(client, SUMMER, 'registration_open')).rows[0]?.made;
        const count = await column(
          client,
          `select count(*)::text as v from campaign where kind = 'newsletter' and season_id = $1 and notice = 'registration_open'`,
          [SUMMER],
        );
        return { first, second, count };
      });
      expect(results.first).not.toBeNull();
      expect(results.second).toBeNull();
      expect(results.count).toEqual(['0']);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: the unsubscribe functions', () => {
  const PERSON_TOKEN = Buffer.alloc(32, 1);
  const SUBSCRIBER_TOKEN = Buffer.alloc(32, 2);
  // The link of Mihai, used at the first moment of 2026, whose campaigns are switched on.
  const USED_TOKEN = Buffer.alloc(32, 3);
  const tokens = async (client: pg.Client): Promise<void> => {
    await client.query(
      `delete from notification_pref where person_id = $1 and kind = 'campaigns'`,
      [NADIA],
    );
    await client.query(
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', true)`,
      [MIHAI],
    );
    await client.query(
      `insert into mail_unsubscribe (token_hash, person_id, campaign_id, used_at)
       values ($1, $2, $3, '2026-01-01T00:00:00Z')`,
      [USED_TOKEN, MIHAI, LOGISTICS],
    );
    await client.query(
      `insert into mail_unsubscribe (token_hash, person_id, campaign_id) values ($1, $2, $3)`,
      [PERSON_TOKEN, NADIA, LOGISTICS],
    );
    await client.query(
      `insert into mail_unsubscribe (token_hash, subscription_id, campaign_id) values ($1, $2, $3)`,
      [SUBSCRIBER_TOKEN, FRIEND, NOTICE],
    );
  };
  const LINK: Hand = { system: 'mail-unsubscribe' };

  test(
    'view and use answer under mail-unsubscribe alone',
    async () => {
      const view = (hand: Hand) =>
        inContext(
          hand,
          async (client) =>
            (
              await client.query<{ kind: string; used: boolean }>(
                `select kind, used from mail_unsubscribe_view($1)`,
                [PERSON_TOKEN],
              )
            ).rows,
          { setup: tokens },
        );
      expect(await view(LINK)).toEqual([{ kind: 'campaign', used: false }]);
      expect(await view({ system: 'campaign-delivery' })).toEqual([]);
      expect(await view({ person: SAM })).toEqual([]);
      const use = await inContext(
        { person: SAM },
        (client) => refusalOf(client.query(`select mail_unsubscribe_use($1)`, [PERSON_TOKEN])),
        { setup: tokens },
      );
      expect(use?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );

  test(
    'using a link switches the person campaigns off or ends the subscription, and a second use answers done',
    async () => {
      const results = await inContext(
        LINK,
        async (client) => {
          const use = async (token: Buffer): Promise<string | undefined> =>
            (await client.query<{ a: string }>(`select mail_unsubscribe_use($1) as a`, [token]))
              .rows[0]?.a;
          const person = await use(PERSON_TOKEN);
          // After the first use alone: the person had no choice before, and now has one switched off.
          await client.query('reset role');
          const afterFirst = await column(
            client,
            `select enabled::text as v from notification_pref where person_id = $1 and kind = 'campaigns'`,
            [NADIA],
          );
          await client.query('set local role app_rw');
          const again = await use(PERSON_TOKEN);
          const used = await use(USED_TOKEN);
          const subscriber = await use(SUBSCRIBER_TOKEN);
          const unknown = await use(Buffer.alloc(32, 9));
          await client.query('reset role');
          return {
            person,
            afterFirst,
            again,
            used,
            subscriber,
            unknown,
            // What the tables hold is read as the superuser; the context stays as it was written.
            keptMoment: await column(
              client,
              `select (used_at = '2026-01-01T00:00:00Z')::text as v from mail_unsubscribe where token_hash = $1`,
              [USED_TOKEN],
            ),
            switchedOn: await column(
              client,
              `select enabled::text as v from notification_pref where person_id = $1 and kind = 'campaigns'`,
              [MIHAI],
            ),
            pref: await column(
              client,
              `select enabled::text as v from notification_pref where person_id = $1 and kind = 'campaigns'`,
              [NADIA],
            ),
            left: await column(
              client,
              `select (unsubscribed_at is not null)::text as v from newsletter_subscription where id = $1`,
              [FRIEND],
            ),
          };
        },
        { setup: tokens },
      );
      expect(results).toEqual({
        person: 'done',
        afterFirst: ['false'],
        again: 'done',
        used: 'done',
        subscriber: 'done',
        unknown: 'unknown',
        keptMoment: ['true'],
        switchedOn: ['false'],
        pref: ['false'],
        left: ['true'],
      });
    },
    LONG_TIMEOUT,
  );

  test('a token is 43 base64url characters and the table keeps its SHA-256', () => {
    expect(tokenHash('A'.repeat(43))?.length).toBe(32);
    expect(tokenHash('A'.repeat(42))).toBeUndefined();
    expect(tokenHash('A'.repeat(44))).toBeUndefined();
    expect(tokenHash(`${'A'.repeat(42)}+`)).toBeUndefined();
  });
});

describe('P2-08: announcements are written by announcements.write and read by the members of the season', () => {
  const WRITER: Hand = { person: SAM, purpose: 'announcements.write', seasons: [SUMMER] };
  const write = (client: pg.Client) =>
    client.query(
      `insert into announcement (season_id, title, body) values ($1, '{"en":"Example"}', '{"en":"Example text"}')`,
      [SUMMER],
    );
  const archive = async (client: pg.Client): Promise<void> => {
    await writeContext(client, {
      person: SAM,
      purpose: 'seasons.manage',
      permissions: ['seasons.manage'],
    });
    await client.query('alter table season disable trigger season_guard');
    await client.query(`update season set state = 'archived', featured = false where id = $1`, [
      SUMMER,
    ]);
    await client.query('alter table season enable always trigger season_guard');
  };

  test(
    'a context made for announcements.write that reaches the season writes, another does not',
    async () => {
      const results = await inContext(WRITER, async (client) => ({
        own: await refusalOf(write(client)),
      }));
      expect(results.own).toBeNull();
      const organisation = await inContext(
        { ...WRITER, seasons: [], permissions: ['announcements.write'] },
        (client) => refusalOf(write(client)),
      );
      expect(organisation).toBeNull();
      const other = await inContext({ ...WRITER, seasons: [SUMMER_2025] }, (client) =>
        refusalOf(write(client)),
      );
      expect(other?.code).toBe('42501');
      const purpose = await inContext({ ...WRITER, purpose: 'campaigns.send' }, (client) =>
        refusalOf(write(client)),
      );
      expect(purpose?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );

  test(
    'nothing is written in an archived season',
    async () => {
      const refusal = await inContext(WRITER, (client) => refusalOf(write(client)), {
        setup: archive,
      });
      expect(refusal?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );

  test(
    'the author is the person of the context',
    async () => {
      const author = await inContext(WRITER, async (client) => {
        const { rows } = await client.query<{ author_id: string }>(
          `insert into announcement (season_id, title, body) values ($1, '{"en":"Example"}', '{"en":"Example text"}')
           returning author_id::text as author_id`,
          [SUMMER],
        );
        return rows[0]?.author_id;
      });
      expect(author).toBe(SAM);
    },
    LONG_TIMEOUT,
  );

  const readBy = (hand: Hand, setup?: (client: pg.Client) => Promise<void>) =>
    inContext(
      hand,
      async (client) =>
        (await client.query(`select id from announcement where season_id = $1`, [SUMMER])).rowCount,
      setup === undefined ? {} : { setup },
    );

  test(
    'the members read them in their own context, others do not',
    async () => {
      // Nadia is accepted, Sam holds a live role in the season.
      expect(await readBy({ person: NADIA })).toBe(2);
      expect(await readBy({ person: SAM })).toBe(2);
      // Elena sent an application that is not accepted; Ana's role holds no season.
      expect(await readBy({ person: ELENA })).toBe(0);
      expect(await readBy({ person: MIHAI })).toBe(0);
      expect(await readBy({ person: ANA })).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a context made for a purpose reads none, and a revoked role or a declined application is no membership',
    async () => {
      expect(
        await readBy({ person: NADIA, purpose: 'campaigns.send', permissions: ['campaigns.send'] }),
      ).toBe(0);
      expect(
        await readBy({ person: SAM }, async (client) => {
          await client.query(`update role_assignment set revoked_at = now() where person_id = $1`, [
            SAM,
          ]);
        }),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: an announcement body is 1 to 8 paragraphs of at most 1000 characters in every language, English required', () => {
  const paragraphs = (count: number, length: number): string =>
    Array.from({ length: count }, (_, index) =>
      String.fromCharCode(97 + index).repeat(length),
    ).join('\n\n');
  const CASES: readonly (readonly [string, Record<string, string>, boolean])[] = [
    ['one short paragraph', { en: 'Example text' }, true],
    ['eight paragraphs', { en: paragraphs(8, 100) }, true],
    ['a paragraph of 1000 characters', { en: 'a'.repeat(1000) }, true],
    ['nine paragraphs', { en: paragraphs(9, 10) }, false],
    ['a paragraph of 1001 characters', { en: 'a'.repeat(1001) }, false],
    ['nine paragraphs in Spanish only', { en: 'Example text', es: paragraphs(9, 10) }, false],
    [
      'a paragraph of 1001 characters in Romanian',
      { en: 'Example text', ro: 'a'.repeat(1001) },
      false,
    ],
    ['no English', { es: 'Texto de ejemplo' }, false],
  ];

  test.each(CASES)(
    '%s: the table and readAnnouncement answer alike',
    async (_name, body, accepted) => {
      const stored = await inContext(
        {},
        (client) =>
          refusalOf(
            client.query(
              `insert into announcement (season_id, title, body) values ($1, '{"en":"Example"}', $2::jsonb)`,
              [SUMMER, JSON.stringify(body)],
            ),
          ),
        { role: null },
      );
      let read: CampaignError | null = null;
      try {
        readAnnouncement({ title: { en: 'Example' }, body });
      } catch (error) {
        if (error instanceof CampaignError) read = error;
        else throw error;
      }
      expect(stored === null, 'the table').toBe(accepted);
      expect(read === null, 'readAnnouncement').toBe(accepted);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: the longest announcement body', () => {
  // Eight paragraphs of 1000 characters and the seven blank lines between them: the longest the form takes is
  // the longest the table takes (0079; before it the table counted 8000 characters, the breaks included).
  test(
    'eight paragraphs of 1000 characters: the table and readAnnouncement answer alike',
    async () => {
      const body = { en: Array.from({ length: 8 }, () => 'a'.repeat(1000)).join('\n\n') };
      const stored = await inContext(
        {},
        (client) =>
          refusalOf(
            client.query(
              `insert into announcement (season_id, title, body) values ($1, '{"en":"Example"}', $2::jsonb)`,
              [SUMMER, JSON.stringify(body)],
            ),
          ),
        { role: null },
      );
      let read: CampaignError | null = null;
      try {
        readAnnouncement({ title: { en: 'Example' }, body });
      } catch (error) {
        if (error instanceof CampaignError) read = error;
        else throw error;
      }
      expect(read).toBeNull();
      expect(stored).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: a newsletter consent makes or ends a subscription', () => {
  const REF = 'text:consent.newsletter.text@0000000000000001';
  const consent = (client: pg.Client, person: string, given: boolean) =>
    client.query(
      `insert into consent (person_id, kind, text_ref, locale, given, given_by) values ($1, 'newsletter', $2, 'ro', $3, 'self')`,
      [person, REF, given],
    );
  const subscriptions = (client: pg.Client, person: string) =>
    client.query<{ email: string; source: string; confirmed: boolean; left: boolean }>(
      `select s.email, s.source, s.confirmed_at is not null as confirmed, s.unsubscribed_at is not null as left
         from newsletter_subscription s
         join person_contact c on c.person_id = $1 and c.email = s.email
        order by s.created_at`,
      [person],
    );

  test(
    'a consent given makes a confirmed subscription of the verified address',
    async () => {
      const rows = await inContext(
        {},
        async (client) => {
          await consent(client, NADIA, true);
          return (await subscriptions(client, NADIA)).rows;
        },
        { role: null },
      );
      expect(rows).toEqual([
        { email: 'nadia.example@example.org', source: 'application', confirmed: true, left: false },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'an address without a verification makes none, and an address with a live subscription makes no second',
    async () => {
      const results = await inContext(
        {},
        async (client) => {
          await consent(client, IOAN, true);
          await consent(client, LUCIA, true);
          return {
            unverified: (await subscriptions(client, IOAN)).rows,
            live: await column(
              client,
              `select count(*)::text as v from newsletter_subscription where email = 'lucia.example@example.org' and unsubscribed_at is null`,
            ),
          };
        },
        { role: null },
      );
      expect(results.unverified).toEqual([]);
      expect(results.live).toEqual(['1']);
    },
    LONG_TIMEOUT,
  );

  test(
    'a consent withdrawn ends the application subscription of the person and no other',
    async () => {
      const results = await inContext(
        {},
        async (client) => {
          // Nadia subscribes through her application; Sara and Lucia withdraw.
          await consent(client, NADIA, true);
          await consent(client, SARA, false);
          await consent(client, LUCIA, false);
          return {
            sara: (await subscriptions(client, SARA)).rows.map((row) => row.left),
            lucia: (await subscriptions(client, LUCIA)).rows.map((row) => row.left),
            nadia: (await subscriptions(client, NADIA)).rows.map((row) => row.left),
          };
        },
        { role: null },
      );
      expect(results).toEqual({ sara: [true], lucia: [false], nadia: [false] });
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: a subscription that left never changes again', () => {
  test(
    'a subscription that left keeps its row as it is, a live one leaves once',
    async () => {
      const results = await inContext(
        {},
        async (client) => ({
          reopen: await attempt(
            client,
            `update newsletter_subscription set unsubscribed_at = null where id = $1`,
            [FORMER],
          ),
          retime: await attempt(
            client,
            `update newsletter_subscription set unsubscribed_at = now() where id = $1`,
            [FORMER],
          ),
          live: await attempt(
            client,
            `update newsletter_subscription set unsubscribed_at = now() where id = $1`,
            [FRIEND],
          ),
        }),
        { role: null },
      );
      expect(results.reopen?.constraint).toBe('newsletter_subscription_guard');
      expect(results.retime?.constraint).toBe('newsletter_subscription_guard');
      expect(results.live).toBeNull();
    },
    LONG_TIMEOUT,
  );

  const MANAGER: Hand = {
    person: SAM,
    purpose: 'newsletter.manage',
    permissions: ['newsletter.manage'],
  };
  const leave = (hand: Hand) =>
    inContext(hand, (client) =>
      changed(client, `update newsletter_subscription set unsubscribed_at = now() where id = $1`, [
        FRIEND,
      ]),
    );

  test(
    'staff remove one only with newsletter.manage held for the organisation',
    async () => {
      expect(await leave(MANAGER)).toBe(1);
      expect(await leave({ ...MANAGER, permissions: [], seasons: [SUMMER] })).toBe(0);
      expect(await leave(ORG_SENDER)).toBe(0);
      expect(await leave({ person: SAM })).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'staff do not take a left subscription back',
    async () => {
      const refusal = await inContext(MANAGER, async (client) => {
        const rows = await changed(
          client,
          `update newsletter_subscription set unsubscribed_at = now() where id = $1`,
          [FORMER],
        );
        const reopen = await refusalOf(
          client.query(`update newsletter_subscription set unsubscribed_at = null where id = $1`, [
            FRIEND,
          ]),
        );
        return { rows, reopen };
      });
      expect(refusal.rows).toBe(0);
      expect(refusal.reopen?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08: the dashboard shows only the announcements of the seasons the person is in', () => {
  // An announcement of the season of 2025, where Nadia holds a live role.
  const earlier = async (client: pg.Client): Promise<void> => {
    await client.query(
      `insert into announcement (season_id, title, body, created_at)
       values ($1, '{"en":"Example earlier"}', '{"en":"Example earlier text"}', '2026-12-05T10:00:00Z')`,
      [SUMMER_2025],
    );
  };
  const seasonsOf = (person: string) =>
    inContext(
      { person },
      async (client) =>
        (await readDashboard(client, person, new Date('2026-12-15T10:00:00Z'))).announcements.map(
          (announcement) => announcement.season,
        ),
      { setup: earlier },
    );

  test(
    'each announcement carries its season, only those of the seasons of the person',
    async () => {
      // Nadia is accepted in the summer and holds a role in 2025; Sara is accepted in the summer only.
      expect((await seasonsOf(NADIA)).sort()).toEqual([SUMMER, SUMMER, SUMMER_2025].sort());
      expect(await seasonsOf(SARA)).toEqual([SUMMER, SUMMER]);
      expect(await seasonsOf(ELENA)).toEqual([]);
      expect(await seasonsOf(ANA)).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
