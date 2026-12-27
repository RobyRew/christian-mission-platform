/**
 * An announcement for some teams, and what became of the emails of a message (0099_messages_sent.sql;
 * docs/slices/P1-22.md, "What the database has to learn", items 10 and 11). Each rule beside the same call that goes
 * through: who reads one for a team, who is told of it and when, which teams it may name, and to whom the addresses
 * that sent an email back are said.
 *
 * A question runs in one transaction that is rolled back, as in rules-p1-24-everywhere.integration.test.ts: the
 * superuser writes what it needs, then the transaction is a service role in a context written by hand. Names are
 * invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
/** The seed's people by their number: 1 leads North, 2 assists there, 4 is of it, 7 is of Riverside, 9 has no team. */
const someone = (number: number): string =>
  `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
const ASSISTANT = someone(2);
const HELPER = someone(4);
const ELSEWHERE = someone(7);
const TEAMLESS = someone(9);

let database: MigratedDatabase;
let office: string;
let elsewhere: string;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
}
const own = (person: string): Hand => ({ person });
const writer = (): Hand => ({ person: office, purpose: 'announcements.write', seasons: [SEASON] });
const everywhere = (purpose: string): Hand => ({
  person: office,
  purpose,
  permissions: [purpose],
});

async function rowsIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

async function valueIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T> {
  const [row] = await rowsIn<{ value: T }>(client, text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

async function become(client: pg.Client, hand: Hand, role = 'app_rw'): Promise<void> {
  await client.query('reset role');
  await client.query(`set local role ${role}`);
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

/** A role made in the role editor with these permissions alone, held by the office for the organisation or a season. */
async function holds(
  client: pg.Client,
  permissions: string[],
  season: string | null = null,
): Promise<void> {
  await leave(client);
  await client.query(
    'update role_assignment set revoked_at = now() where person_id = $1 and revoked_at is null',
    [office],
  );
  const role = await valueIn<string>(
    client,
    `insert into role (key, name)
     select 'example_' || count(*), 'Example role ' || count(*) from role returning key as value`,
  );
  await client.query(
    `insert into role_scope (role, scope_type) values ($1, 'org'), ($1, 'season')`,
    [role],
  );
  await client.query(
    `insert into role_permission (role, permission) select $1, unnest($2::text[])`,
    [role, permissions],
  );
  await client.query(
    `insert into role_assignment (person_id, role, scope_type, season_id)
     values ($1, $2, case when $3::uuid is null then 'org' else 'season' end, $3)`,
    [office, role, season],
  );
}

async function leave(client: pg.Client): Promise<void> {
  await client.query('reset role');
  await client.query(`select set_config('platform.at', '', true)`);
}

async function rolledBack<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The constraint a refused statement names, `refused` for a refusal without one, or null for one that passed. */
async function refusalOf(
  client: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<string | null> {
  await client.query('savepoint refused');
  try {
    await client.query(text, values);
    await client.query('release savepoint refused');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint refused');
    return (error as { constraint?: string }).constraint ?? 'refused';
  }
}

/** The season's opening: still a secret, out for everybody, or being opened on the big screen; nobody has pressed. */
async function opening(client: pg.Client, how: 'secret' | 'out' | 'evening'): Promise<void> {
  await leave(client);
  await client.query(
    `update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1`,
    [SEASON],
  );
  await client.query('update team set opened_at = null, opened_by = null where season_id = $1', [
    SEASON,
  ]);
  await client.query('delete from team_opening where season_id = $1', [SEASON]);
  await client.query(
    `insert into team_opening (season_id, way, opens_at, version)
     values ($1, $2, case $2 when 'hour' then now() + interval '1 day' when 'now' then now() - interval '1 hour' end, 1)`,
    [SEASON, { secret: 'hour', out: 'now', evening: 'room' }[how]],
  );
  if (how === 'evening') {
    await client.query(
      `update team set opened_at = now() - interval '1 minute', opened_by = $2 where season_id = $1`,
      [SEASON, office],
    );
  }
}

async function press(client: pg.Client, person: string): Promise<void> {
  await become(client, own(person));
  expect(await valueIn<boolean>(client, 'select team_open_mine($1) as value', [SEASON])).toBe(true);
}

const WRITE = `insert into announcement (season_id, title, body, teams)
               values ($1, '{"en":"Example"}', '{"en":"Example text"}', $2::uuid[])`;

async function announce(client: pg.Client, teams: string[]): Promise<string> {
  await become(client, writer());
  return valueIn<string>(client, `${WRITE} returning id::text as value`, [SEASON, teams]);
}

/** How often a person was told of an announcement. */
async function toldOf(client: pg.Client, person: string, announcement: string): Promise<number> {
  await leave(client);
  return valueIn<number>(
    client,
    `select count(*)::integer as value from notification
      where person_id = $1 and kind = 'announcement' and subject_id = $2`,
    [person, announcement],
  );
}

async function reads(client: pg.Client, person: string, announcement: string): Promise<boolean> {
  await become(client, own(person));
  return valueIn<boolean>(
    client,
    'select exists (select from announcement where id = $1) as value',
    [announcement],
  );
}

const waitingTold = async (client: pg.Client): Promise<number> => {
  await become(client, { system: 'campaign-delivery' }, 'worker_rw');
  return valueIn<number>(client, 'select announcement_waiting_notices() as value');
};

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await withClient(database.urls.admin, async (client) => {
    office = await valueIn<string>(
      client,
      `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
       returning id::text as value`,
    );
    elsewhere = await valueIn<string>(
      client,
      `insert into season (slug, name, time_zone) values ('example-other', '{"en":"Other"}', 'Europe/Bucharest')
       returning id::text as value`,
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('an announcement for some teams', () => {
  test('is read by the people of those teams alone, each once their own team is open to them', () =>
    rolledBack(async (client) => {
      await opening(client, 'out');
      const forAll = await announce(client, []);
      const id = await announce(client, [NORTH]);
      expect(await reads(client, HELPER, id)).toBe(false);
      await press(client, HELPER);
      await press(client, ELSEWHERE);
      expect(await reads(client, HELPER, id)).toBe(true);
      expect(await reads(client, ASSISTANT, id)).toBe(false);
      expect(await reads(client, ELSEWHERE, id)).toBe(false);
      expect(await reads(client, TEAMLESS, id)).toBe(false);
      for (const person of [HELPER, ASSISTANT, ELSEWHERE, TEAMLESS]) {
        expect(await reads(client, person, forAll)).toBe(true);
      }
    }));

  test('is taken from its people while the office has closed the teams again', () =>
    rolledBack(async (client) => {
      await opening(client, 'out');
      const id = await announce(client, [NORTH]);
      await press(client, HELPER);
      expect(await reads(client, HELPER, id)).toBe(true);
      await opening(client, 'secret');
      expect(await reads(client, HELPER, id)).toBe(false);
    }));

  test('is refused for a team that is a secret and for a team of another season', () =>
    rolledBack(async (client) => {
      await opening(client, 'secret');
      await become(client, writer());
      expect(await refusalOf(client, WRITE, [SEASON, [NORTH]])).toBe('team_audience_secret');
      expect(await refusalOf(client, WRITE, [SEASON, []])).toBeNull();
      await opening(client, 'out');
      await become(client, {
        person: office,
        purpose: 'announcements.write',
        seasons: [elsewhere],
      });
      expect(await refusalOf(client, WRITE, [elsewhere, [NORTH]])).toBe(
        'announcement_teams_season',
      );
      // Out of reach the answer is the policy's, whatever the team is.
      expect(await refusalOf(client, WRITE, [SEASON, [NORTH]])).toBe('refused');
      await become(client, writer());
      expect(await refusalOf(client, WRITE, [SEASON, [NORTH, RIVERSIDE, NORTH]])).toBeNull();
    }));

  test('tells whoever has opened their team, and the others when they do, once', () =>
    rolledBack(async (client) => {
      await opening(client, 'out');
      await press(client, HELPER);
      const id = await announce(client, [NORTH]);
      expect(await toldOf(client, HELPER, id)).toBe(1);
      expect(await toldOf(client, ASSISTANT, id)).toBe(0);
      expect(await toldOf(client, ELSEWHERE, id)).toBe(0);
      await press(client, ASSISTANT);
      await press(client, ELSEWHERE);
      expect(await toldOf(client, ASSISTANT, id)).toBe(1);
      expect(await toldOf(client, ELSEWHERE, id)).toBe(0);
      expect(await waitingTold(client)).toBe(0);
      expect(await toldOf(client, ASSISTANT, id)).toBe(1);
    }));

  test('tells nobody during an evening on the big screen, and those who have opened once it is over', () =>
    rolledBack(async (client) => {
      await opening(client, 'evening');
      const id = await announce(client, [NORTH]);
      await press(client, HELPER);
      expect(await toldOf(client, HELPER, id)).toBe(0);
      expect(await waitingTold(client)).toBe(0);
      await leave(client);
      await client.query('update team_opening set ended_at = now() where season_id = $1', [SEASON]);
      expect(await waitingTold(client)).toBe(1);
      expect(await toldOf(client, HELPER, id)).toBe(1);
      expect(await toldOf(client, ASSISTANT, id)).toBe(0);
      await press(client, ASSISTANT);
      expect(await toldOf(client, ASSISTANT, id)).toBe(1);
      expect(await waitingTold(client)).toBe(0);
    }));

  test('is told once to somebody who opens their team after the evening and before the job', () =>
    rolledBack(async (client) => {
      await opening(client, 'evening');
      const id = await announce(client, [NORTH]);
      await leave(client);
      await client.query('update team_opening set ended_at = now() where season_id = $1', [SEASON]);
      await press(client, HELPER);
      expect(await toldOf(client, HELPER, id)).toBe(1);
      expect(await waitingTold(client)).toBe(1);
      expect(await toldOf(client, HELPER, id)).toBe(1);
    }));

  test('written before an evening on the big screen, is told once it is over to whoever opened their team in it', () =>
    rolledBack(async (client) => {
      await opening(client, 'out');
      await press(client, ELSEWHERE);
      const id = await announce(client, [NORTH, RIVERSIDE]);
      expect(await toldOf(client, ELSEWHERE, id)).toBe(1);
      await leave(client);
      await client.query(
        `update team_opening set way = 'room', opens_at = null, ended_at = null where season_id = $1`,
        [SEASON],
      );
      await client.query(
        `update team set opened_at = now() - interval '1 minute', opened_by = $2 where season_id = $1`,
        [SEASON, office],
      );
      await press(client, HELPER);
      expect(await toldOf(client, HELPER, id)).toBe(0);
      expect(await waitingTold(client)).toBe(0);
      await leave(client);
      await client.query('update team_opening set ended_at = now() where season_id = $1', [SEASON]);
      expect(await waitingTold(client)).toBe(1);
      expect(await toldOf(client, HELPER, id)).toBe(1);
      expect(await toldOf(client, ELSEWHERE, id)).toBe(1);
      expect(await toldOf(client, ASSISTANT, id)).toBe(0);
      expect(await waitingTold(client)).toBe(0);
    }));

  test('is not told to its author, nor to anybody by another job', () =>
    rolledBack(async (client) => {
      await opening(client, 'out');
      await press(client, HELPER);
      await become(client, { person: HELPER, purpose: 'announcements.write', seasons: [SEASON] });
      const id = await valueIn<string>(client, `${WRITE} returning id::text as value`, [
        SEASON,
        [NORTH],
      ]);
      expect(await toldOf(client, HELPER, id)).toBe(0);
      await become(client, { system: 'digest' }, 'worker_rw');
      expect(await refusalOf(client, 'select announcement_waiting_notices()')).toBe('refused');
    }));

  test('the teams to choose from say how many people one has once it is out, and to whom they are said', () =>
    rolledBack(async (client) => {
      const TEAMS = `select is_out, people from announcement_teams($1) where team = $2`;
      await opening(client, 'secret');
      await become(client, writer());
      expect(await rowsIn(client, TEAMS, [SEASON, NORTH])).toEqual([
        { is_out: false, people: null },
      ]);
      await opening(client, 'out');
      const people = await valueIn<number>(
        client,
        'select count(*)::integer as value from team_member where team_id = $1',
        [NORTH],
      );
      expect(people).toBeGreaterThan(1);
      await become(client, writer());
      expect(await rowsIn(client, TEAMS, [SEASON, NORTH])).toEqual([{ is_out: true, people }]);
      for (const hand of [own(HELPER), everywhere('campaigns.send')]) {
        await become(client, hand);
        expect(await rowsIn(client, TEAMS, [SEASON, NORTH])).toEqual([]);
      }
    }));

  test('its email goes to those who may be told now, and the question counts all of them', () =>
    rolledBack(async (client) => {
      await opening(client, 'out');
      await press(client, HELPER);
      await become(client, writer());
      const readers = await rowsIn<{ person: string; tells: boolean }>(
        client,
        'select person::text as person, tells from announcement_recipients($1, $2)',
        [SEASON, [NORTH]],
      );
      expect(readers.filter((each) => each.tells).map((each) => each.person)).toEqual([HELPER]);
      expect(readers.map((each) => each.person)).toContain(ASSISTANT);
      expect(readers.map((each) => each.person)).not.toContain(ELSEWHERE);
      const everybody = await rowsIn<{ person: string; tells: boolean }>(
        client,
        'select person::text as person, tells from announcement_recipients($1)',
        [SEASON],
      );
      expect(everybody.every((each) => each.tells)).toBe(true);
      expect(everybody.map((each) => each.person)).toContain(TEAMLESS);
    }));
});

describe('what became of the emails of a message', () => {
  const RESULTS = `select email, outcome, reason from campaign_results($1) order by email`;

  /** A message of the season sent to one reader for each state of the outbox, and to one who was passed over. */
  async function sent(
    client: pg.Client,
    kind: 'campaign' | 'newsletter' = 'campaign',
    audience: Record<string, string[]> = {},
  ): Promise<string> {
    await leave(client);
    const id = await valueIn<string>(
      client,
      kind === 'campaign'
        ? `insert into campaign (name, season_id, audience, subject, body, state, scheduled_at, started_at, sent_at)
           values ('Example', $1, $2, '{"en":"Example"}', '{"en":"Example"}', 'sent', now(), now(), now())
           returning id::text as value`
        : `insert into campaign (name, season_id, kind, notice, state, scheduled_at, started_at, sent_at)
           values ('Example', $1, 'newsletter', 'registration_open', 'sent', now(), now(), now())
           returning id::text as value`,
      kind === 'campaign' ? [SEASON, JSON.stringify(audience)] : [SEASON],
    );
    const people = [
      someone(1),
      someone(2),
      someone(3),
      someone(4),
      someone(5),
      someone(6),
      someone(7),
      someone(8),
    ];
    const states = ['queued', 'sent', 'bounced', 'failed', 'suppressed', 'limited', 'complained'];
    for (const [index, state] of states.entries()) {
      const address = `${state}@example.org`;
      const outbox = await valueIn<string>(
        client,
        `insert into email_outbox (id, priority, kind, state, recipient, locale, subject, body_text, body_html, list_unsubscribe, sent_at, provider_id)
         values (gen_random_uuid(), 2, $1, $2, $3, 'en', 'Example', 'Example', 'Example', 'https://example.org/stop',
                 case when $2 in ('sent', 'complained') then now() end,
                 case when $2 in ('sent', 'complained') then gen_random_uuid()::text end) returning id::text as value`,
        [kind, state, address],
      );
      await client.query(
        `insert into campaign_recipient (campaign_id, person_id, email, locale, state, outbox_id, queued_at)
         values ($1, $2, $3, 'en', 'queued', $4, now())`,
        [id, people[index], address, outbox],
      );
    }
    await client.query(
      `insert into campaign_recipient (campaign_id, person_id, email, locale, state, skipped)
       values ($1, $2, null, 'en', 'skipped', 'opted_out')`,
      [id, people[7]],
    );
    return id;
  }

  test('says of each reader whether it was sent, came back, never left or was passed over', () =>
    rolledBack(async (client) => {
      const id = await sent(client);
      await holds(client, ['campaigns.send', 'applications.read']);
      await become(client, everywhere('campaigns.send'));
      expect(await rowsIn(client, RESULTS, [id])).toEqual([
        { email: 'bounced@example.org', outcome: 'returned', reason: null },
        // Whoever marked one as unwanted received it, and nobody is told that they did.
        { email: 'complained@example.org', outcome: 'sent', reason: null },
        { email: 'failed@example.org', outcome: 'failed', reason: null },
        { email: 'limited@example.org', outcome: 'failed', reason: null },
        { email: 'queued@example.org', outcome: 'waiting', reason: null },
        { email: 'sent@example.org', outcome: 'sent', reason: null },
        { email: 'suppressed@example.org', outcome: 'failed', reason: null },
        { email: null, outcome: 'skipped', reason: 'opted_out' },
      ]);
    }));

  test('says it to whoever sends messages there, and to nobody else', () =>
    rolledBack(async (client) => {
      const id = await sent(client);
      const count = async (hand: Hand): Promise<number> => {
        await become(client, hand);
        return (await rowsIn(client, RESULTS, [id])).length;
      };
      expect(await count({ person: office, purpose: 'campaigns.send', seasons: [SEASON] })).toBe(8);
      expect(await count({ person: office, purpose: 'campaigns.send', seasons: [elsewhere] })).toBe(
        0,
      );
      expect(await count(writer())).toBe(0);
      expect(await count(everywhere('newsletter.manage'))).toBe(0);
      expect(await count(own(someone(2)))).toBe(0);
    }));

  test('says of a notice to the subscribers what it says of a message, to whoever keeps them', () =>
    rolledBack(async (client) => {
      const id = await sent(client, 'newsletter');
      for (const purpose of ['newsletter.manage', 'campaigns.send']) {
        await become(client, everywhere(purpose));
        expect(await rowsIn(client, RESULTS, [id])).toHaveLength(8);
      }
      await become(client, { person: office, purpose: 'campaigns.send', seasons: [SEASON] });
      expect(await rowsIn(client, RESULTS, [id])).toEqual([]);
    }));

  /** The names and the addresses that one reading of a message carries. */
  const said = async (
    client: pg.Client,
    id: string,
  ): Promise<{ names: number; emails: number }> => {
    const [row] = await rowsIn<{ names: number; emails: number }>(
      client,
      `select count(person)::integer as names, count(email)::integer as emails from campaign_results($1)`,
      [id],
    );
    return row ?? { names: -1, emails: -1 };
  };

  test('says an address to whoever reads the applications of that season alone', () =>
    rolledBack(async (client) => {
      const id = await sent(client);
      const sends = everywhere('campaigns.send');
      const addresses = async (permissions: string[], season?: string): Promise<number> => {
        await holds(client, permissions, season);
        await become(client, sends);
        const { names, emails } = await said(client, id);
        expect(names).toBe(8);
        return emails;
      };
      expect(await addresses(['campaigns.send'])).toBe(0);
      expect(await addresses(['campaigns.send', 'newsletter.manage'])).toBe(0);
      expect(await addresses(['campaigns.send', 'applications.read'], elsewhere)).toBe(0);
      expect(await addresses(['campaigns.send', 'applications.read'], SEASON)).toBe(7);
      expect(await addresses(['campaigns.send', 'applications.read'])).toBe(7);
      await leave(client);
      await client.query(
        'update role_assignment set revoked_at = now() where person_id = $1 and revoked_at is null',
        [office],
      );
      await become(client, sends);
      expect((await said(client, id)).emails).toBe(0);
    }));

  test('says the address of a subscriber to whoever keeps the subscribers alone', () =>
    rolledBack(async (client) => {
      const id = await sent(client, 'newsletter');
      for (const [permissions, emails] of [
        [['campaigns.send', 'applications.read'], 0],
        [['campaigns.send', 'newsletter.manage'], 7],
      ] as const) {
        await holds(client, [...permissions]);
        await become(client, everywhere('campaigns.send'));
        expect((await said(client, id)).emails).toBe(emails);
      }
    }));

  test('names nobody who has or waits for a message to teams, but to whoever reads the teams there', () =>
    rolledBack(async (client) => {
      const id = await sent(client, 'campaign', { teams: [NORTH] });
      const named = async (permissions: string[], season?: string): Promise<unknown[]> => {
        await holds(client, permissions, season);
        await become(client, everywhere('campaigns.send'));
        return rowsIn(
          client,
          `select outcome, count(*)::integer as people, count(person)::integer as names,
                  count(given_name)::integer as given, count(email)::integer as emails
             from campaign_results($1) group by outcome order by outcome`,
          [id],
        );
      };
      const others = [
        { outcome: 'failed', people: 3, names: 3, given: 3, emails: 3 },
        { outcome: 'returned', people: 1, names: 1, given: 1, emails: 1 },
      ];
      const skipped = { outcome: 'skipped', people: 1, names: 1, given: 1, emails: 0 };
      const hidden = [
        ...others,
        { outcome: 'sent', people: 2, names: 0, given: 0, emails: 0 },
        skipped,
        { outcome: 'waiting', people: 1, names: 0, given: 0, emails: 0 },
      ].sort((one, other) => (one.outcome < other.outcome ? -1 : 1));
      expect(await named(['campaigns.send', 'applications.read'])).toEqual(hidden);
      const reads = ['campaigns.send', 'applications.read', 'teams.read'];
      expect(await named(reads, elsewhere)).toEqual(hidden.map((row) => ({ ...row, emails: 0 })));
      expect(await named(reads, SEASON)).toEqual(
        [
          ...others,
          { outcome: 'sent', people: 2, names: 2, given: 2, emails: 2 },
          skipped,
          { outcome: 'waiting', people: 1, names: 1, given: 1, emails: 1 },
        ].sort((one, other) => (one.outcome < other.outcome ? -1 : 1)),
      );
    }));

  test('names who sent it to whoever sends messages there, and to nobody else', () =>
    rolledBack(async (client) => {
      const id = await sent(client);
      await client.query('update campaign set scheduled_by = $2 where id = $1', [id, office]);
      const note = await announce(client, []);
      const sender = async (hand: Hand, message: string): Promise<string | null> => {
        await become(client, hand);
        return valueIn<string | null>(client, 'select message_sender($1) as value', [message]);
      };
      const sends: Hand = { person: office, purpose: 'campaigns.send', seasons: [SEASON] };
      expect([await sender(sends, id), await sender(writer(), note)]).toEqual([
        'Ilie Example',
        'Ilie Example',
      ]);
      expect([
        await sender({ ...sends, seasons: [elsewhere] }, id),
        await sender(sends, note),
        await sender(own(someone(2)), note),
      ]).toEqual([null, null, null]);
    }));

  test('leaves the outbox itself closed', () =>
    rolledBack(async (client) => {
      await sent(client);
      await become(client, everywhere('campaigns.send'));
      expect(await refusalOf(client, 'select recipient from email_outbox')).toBe('refused');
    }));
});

describe('the groups a message may be sent to', () => {
  const GROUP = `select people as value from campaign_groups($1, $2) where kind = $3 and value = $4`;
  const all = `select count(*)::integer as value from campaign_groups($1, null)`;

  test('count the people the message would reach, and none through a team that is a secret', () =>
    rolledBack(async (client) => {
      const accepted = await valueIn<number>(
        client,
        `select count(*)::integer as value from application a join person p on p.id = a.person_id
          where a.season_id = $1 and a.status = 'accepted' and p.suspended_at is null`,
        [SEASON],
      );
      const inNorth = await valueIn<number>(
        client,
        `select count(*)::integer as value from team_member where team_id = $1`,
        [NORTH],
      );
      await opening(client, 'secret');
      await become(client, everywhere('campaigns.send'));
      expect(await valueIn<number>(client, GROUP, [SEASON, null, 'status', 'accepted'])).toBe(
        accepted,
      );
      expect(
        await rowsIn(client, `select value from campaign_groups($1, null) where kind = 'team'`, [
          SEASON,
        ]),
      ).toEqual([]);
      await opening(client, 'out');
      await become(client, everywhere('campaigns.send'));
      expect(await valueIn<number>(client, GROUP, [SEASON, null, 'team', NORTH])).toBe(inNorth);
    }));

  test('name one by one whom a message may be for, to whoever sends messages there alone', () =>
    rolledBack(async (client) => {
      const applied = await valueIn<number>(
        client,
        `select count(distinct person_id)::integer as value from application
          where season_id = $1 and status <> 'draft'`,
        [SEASON],
      );
      const named = async (hand: Hand): Promise<number> => {
        await become(client, hand);
        return valueIn<number>(
          client,
          `select count(*)::integer as value from campaign_choices($1, null)`,
          [SEASON],
        );
      };
      const sends = { person: office, purpose: 'campaigns.send' as const };
      expect(await named({ ...sends, seasons: [SEASON] })).toBe(applied);
      expect(await named({ ...sends, seasons: [elsewhere] })).toBe(0);
      expect(await named(writer())).toBe(0);
      expect(await named(own(someone(2)))).toBe(0);
    }));

  test('are counted for whoever sends messages there, and of a region for whoever has that region alone', () =>
    rolledBack(async (client) => {
      const count = async (hand: Hand): Promise<number> => {
        await become(client, hand);
        return valueIn<number>(client, all, [SEASON]);
      };
      expect(
        await count({ person: office, purpose: 'campaigns.send', seasons: [SEASON] }),
      ).toBeGreaterThan(0);
      expect(await count({ person: office, purpose: 'campaigns.send', seasons: [elsewhere] })).toBe(
        0,
      );
      expect(await count(writer())).toBe(0);
      expect(await count(own(someone(2)))).toBe(0);
    }));
});
