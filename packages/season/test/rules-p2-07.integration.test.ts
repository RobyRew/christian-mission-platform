/**
 * Rules of P2-07 that live in the season package (docs/hardening.md, "P2-07 — events, calendar views,
 * feeds"): what `readEvent` reads of a form, how the database makes the instants of an event, the version
 * and the reach of `saveEvent`, `setCancelled` and `removeEvent`, the calendar links' issue and stop,
 * `feedTokenHash`, `eventDays` and `monthGrid`. Rows are written as the superuser; each call is made as the
 * service makes it, as `app_rw` in a person's context. Names and addresses are invented.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, type Queryable, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { eventDays, monthGrid } from '../src/events/calendar.ts';
import {
  addEvent,
  readEvent as readRecord,
  removeEvent,
  saveEvent,
  setCancelled,
} from '../src/events/events.ts';
import {
  FEED_LINKS_MOST,
  feedTokenHash,
  issueFeedLink,
  newFeedToken,
  readFeedLinks,
  stopFeedLink,
} from '../src/events/feed.ts';
import { type EventValues, readEvent } from '../src/events/input.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

function asApp<T>(context: Context, work: (client: Queryable) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

function manager(person: string, held: { org?: boolean; seasons?: string[] }): Context {
  return {
    actor: {
      person,
      purpose: 'events.manage',
      permissions: held.org === true ? ['events.manage'] : [],
      regions: [],
      seasons: held.seasons ?? [],
      teams: [],
    },
  };
}

function own(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

async function newPerson(name: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [name],
  );
}

async function newSeason(): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, '{"en":"Example Season"}', 'mission', 'Europe/Bucharest', 'preparation',
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [`p207-${randomBytes(4).toString('hex')}`],
  );
}

// ---------------------------------------------------------------------------------------------------------
// readEvent (input.ts)
// ---------------------------------------------------------------------------------------------------------

describe('readEvent', () => {
  const TEAM = '5eed0007-0000-4000-8000-0000000000a1';
  const TEAM_SEASON = '5eed0007-0000-4000-8000-0000000000b1';
  const OTHER_SEASON = '5eed0007-0000-4000-8000-0000000000b2';
  const REGION = '5eed0007-0000-4000-8000-0000000000c1';

  const base: Record<string, string> = {
    kind: 'meeting',
    visibility: 'public',
    'title.en': 'Example meeting',
    startsOn: '2027-07-10',
    startTime: '18:00',
    timeZone: 'Europe/Bucharest',
  };
  const read = (fields: Record<string, string>) =>
    readEvent(
      (name) => ({ ...base, ...fields })[name],
      (team) => (team === TEAM ? TEAM_SEASON : undefined),
    );
  const faultsOf = (fields: Record<string, string>): string[] | undefined => {
    try {
      read(fields);
      return undefined;
    } catch (error) {
      return (error as { fields?: string[] }).fields;
    }
  };

  test('a translation without English is refused, and with English is kept', () => {
    expect(faultsOf({ 'title.en': '', 'title.ro': 'Întâlnire de probă' })).toEqual(['title']);
    expect(faultsOf({ 'description.ro': 'Descriere de probă' })).toEqual(['description']);
    expect(read({ 'description.en': 'Words', 'description.ro': 'Cuvinte' }).description).toEqual({
      en: 'Words',
      ro: 'Cuvinte',
    });
  });

  test('a region, a team and a role are kept only for their audience', () => {
    const extras = { region: REGION, team: TEAM, role: 'missionary', season: OTHER_SEASON };
    const keeps = (visibility: string) => {
      const values = read({ ...extras, visibility });
      return { region: values.region, team: values.team, role: values.role };
    };
    expect(keeps('public')).toEqual({ region: REGION, team: null, role: null });
    expect(keeps('season')).toEqual({ region: null, team: null, role: null });
    expect(keeps('region')).toEqual({ region: REGION, team: null, role: null });
    expect(keeps('team')).toEqual({ region: null, team: TEAM, role: null });
    expect(keeps('role')).toEqual({ region: null, team: null, role: 'missionary' });
  });

  test('a team event takes the team’s season, not the one typed', () => {
    expect(read({ visibility: 'team', team: TEAM, season: OTHER_SEASON }).season).toBe(TEAM_SEASON);
    expect(read({ visibility: 'team', team: TEAM }).season).toBe(TEAM_SEASON);
    // A team the reader may not aim at is refused.
    expect(faultsOf({ visibility: 'team', team: '5eed0007-0000-4000-8000-0000000000a2' })).toEqual([
      'team',
    ]);
  });

  test('endsOn earlier than startsOn is refused, the same day or later is read', () => {
    expect(faultsOf({ endsOn: '2027-07-09' })).toEqual(['endsOn']);
    expect(read({ endsOn: '2027-07-10' }).endsOn).toBe('2027-07-10');
    expect(read({ endsOn: '2027-07-12' }).endsOn).toBe('2027-07-12');
  });

  test('a timed event needs startTime, an all-day event needs none', () => {
    expect(faultsOf({ startTime: '' })).toEqual(['startTime']);
    const allDay = read({ allDay: 'yes', startTime: '', endsOn: '2027-07-12' });
    expect(allDay.startTime).toBeNull();
    expect(allDay.endTime).toBeNull();
  });

  test('a timed event with no end hour ends at its start hour, with one at its own', () => {
    expect(read({}).endTime).toBe('18:00');
    expect(read({ endTime: '20:15' }).endTime).toBe('20:15');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The instants, the version and the reach (events.ts)
// ---------------------------------------------------------------------------------------------------------

function values(overrides: Partial<EventValues> = {}): EventValues {
  return {
    kind: 'meeting',
    visibility: 'public',
    season: null,
    region: null,
    team: null,
    teams: [],
    role: null,
    title: { en: 'Example event' },
    description: null,
    place: null,
    allDay: false,
    startsOn: '2027-07-10',
    endsOn: '2027-07-10',
    startTime: '18:00',
    endTime: '20:00',
    timeZone: 'Europe/Bucharest',
    ...overrides,
  };
}

describe('the instants of an event', () => {
  let staff: string;
  beforeAll(async () => {
    staff = await newPerson('Staff');
  }, LONG_TIMEOUT);

  async function made(change: Partial<EventValues>) {
    return asApp(manager(staff, { org: true }), async (client) => {
      const id = await addEvent(client, values(change));
      return readRecord(client, id);
    });
  }

  test('an all-day event runs from midnight of its first day in the zone to midnight after its last day', async () => {
    const summer = await made({
      allDay: true,
      startTime: null,
      endTime: null,
      startsOn: '2027-07-10',
      endsOn: '2027-07-12',
    });
    // Bucharest is at UTC+3 in July.
    expect(summer.startsAt.toISOString()).toBe('2027-07-09T21:00:00.000Z');
    expect(summer.endsAt.toISOString()).toBe('2027-07-12T21:00:00.000Z');
    expect(summer.endsOn).toBe('2027-07-12');
    const winter = await made({
      allDay: true,
      startTime: null,
      endTime: null,
      startsOn: '2027-01-10',
      endsOn: '2027-01-10',
    });
    expect(winter.startsAt.toISOString()).toBe('2027-01-09T22:00:00.000Z');
    expect(winter.endsAt.toISOString()).toBe('2027-01-10T22:00:00.000Z');
  });

  test('a timed event runs from its start hour on its first day to its end hour on its last, in the zone', async () => {
    const timed = await made({
      startsOn: '2027-07-10',
      startTime: '18:00',
      endsOn: '2027-07-11',
      endTime: '09:30',
    });
    expect(timed.startsAt.toISOString()).toBe('2027-07-10T15:00:00.000Z');
    expect(timed.endsAt.toISOString()).toBe('2027-07-11T06:30:00.000Z');
    const elsewhere = await made({ timeZone: 'America/New_York' });
    expect(elsewhere.startsAt.toISOString()).toBe('2027-07-10T22:00:00.000Z');
  });
});

describe('saveEvent, setCancelled and removeEvent', () => {
  let staff: string;
  let seasonOne: string;
  let seasonTwo: string;

  beforeAll(async () => {
    staff = await newPerson('Staff');
    seasonOne = await newSeason();
    seasonTwo = await newSeason();
  }, LONG_TIMEOUT);

  const org = (): Context => manager(staff, { org: true });
  const newEvent = (season: string) =>
    asApp(org(), (client) => addEvent(client, values({ visibility: 'season', season })));
  const versionOf = (id: string) =>
    adminValue<number>(`select version as value from event where id = $1`, [id]);

  test('each refuses with stale when the version read differs, and takes the version read', async () => {
    const id = await newEvent(seasonOne);
    const change = {
      id,
      expected: 1,
      values: values({ visibility: 'season', season: seasonOne, place: 'Example hall' }),
    };
    await asApp(org(), (client) => saveEvent(client, change));
    expect(await versionOf(id)).toBe(2);
    await expect(asApp(org(), (client) => saveEvent(client, change))).rejects.toMatchObject({
      code: 'stale',
    });
    await expect(
      asApp(org(), (client) => setCancelled(client, { id, expected: 1, cancelled: true })),
    ).rejects.toMatchObject({ code: 'stale' });
    await expect(
      asApp(org(), (client) => removeEvent(client, { id, expected: 1 })),
    ).rejects.toMatchObject({
      code: 'stale',
    });
    expect(await versionOf(id)).toBe(2);

    await asApp(org(), (client) => setCancelled(client, { id, expected: 2, cancelled: true }));
    expect(
      await adminValue<boolean>(`select cancelled as value from event where id = $1`, [id]),
    ).toBe(true);
    await asApp(org(), (client) => removeEvent(client, { id, expected: 3 }));
    expect(await adminRows(`select 1 from event where id = $1`, [id])).toEqual([]);
  });

  test('each refuses with not_found for an event out of the context’s reach', async () => {
    const id = await newEvent(seasonOne);
    const elsewhere = manager(staff, { seasons: [seasonTwo] });
    const change = { id, expected: 1, values: values({ visibility: 'season', season: seasonOne }) };
    await expect(asApp(elsewhere, (client) => saveEvent(client, change))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      asApp(elsewhere, (client) => setCancelled(client, { id, expected: 1, cancelled: true })),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      asApp(elsewhere, (client) => removeEvent(client, { id, expected: 1 })),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(await versionOf(id)).toBe(1);
    // The control: a context that reaches the season does each of them.
    const home = manager(staff, { seasons: [seasonOne] });
    await asApp(home, (client) => saveEvent(client, change));
    await asApp(home, (client) => setCancelled(client, { id, expected: 2, cancelled: true }));
    await asApp(home, (client) => removeEvent(client, { id, expected: 3 }));
    expect(await adminRows(`select 1 from event where id = $1`, [id])).toEqual([]);
    await expect(
      asApp(org(), (client) => removeEvent(client, { id: randomUUID(), expected: 1 })),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The feed link (feed.ts)
// ---------------------------------------------------------------------------------------------------------

describe('issueFeedLink and stopFeedLink', () => {
  const linksOf = (person: string) => asApp(own(person), (client) => readFeedLinks(client));

  test('a link is made beside those the person has, with the kind of calendar it is for, and only its digest is kept', async () => {
    const person = await newPerson('Subscriber');
    const first = await asApp(own(person), (client) => issueFeedLink(client, 'apple'));
    const second = await asApp(own(person), (client) => issueFeedLink(client, 'google'));
    expect(second).not.toBe(first);
    const links = await linksOf(person);
    expect(links.map(({ madeFor, lastReadOn }) => ({ madeFor, lastReadOn }))).toEqual([
      { madeFor: 'apple', lastReadOn: null },
      { madeFor: 'google', lastReadOn: null },
    ]);
    // The list says nothing of the address.
    expect(Object.keys(links[0] ?? {}).sort()).toEqual([
      'createdAt',
      'id',
      'lastReadOn',
      'madeFor',
    ]);
    for (const token of [first, second]) {
      expect(
        await adminValue<boolean>(
          `select exists (select from calendar_feed_token where person_id = $1 and revoked_at is null and token_hash = $2)
             as value`,
          [person, Buffer.from(feedTokenHash(token) ?? [])],
        ),
      ).toBe(true);
    }
  });

  test('the sixth is refused by its own name, and is made once one of the five is stopped', async () => {
    const person = await newPerson('Collector');
    for (let made = 0; made < FEED_LINKS_MOST; made += 1) {
      await asApp(own(person), (client) => issueFeedLink(client, 'other'));
    }
    const sixth = () => asApp(own(person), (client) => issueFeedLink(client, 'apple'));
    await expect(sixth()).rejects.toMatchObject({ code: 'too_many' });
    const [oldest] = await linksOf(person);
    await asApp(own(person), (client) => stopFeedLink(client, oldest?.id ?? ''));
    await sixth();
    expect(await linksOf(person)).toHaveLength(FEED_LINKS_MOST);
  });

  test('a stop ends one link and leaves the others; a stopped one, another person’s and no id are not_found', async () => {
    const person = await newPerson('Leaver');
    const other = await newPerson('Bystander');
    await asApp(own(person), (client) => issueFeedLink(client, 'apple'));
    await asApp(own(person), (client) => issueFeedLink(client, 'google'));
    const [apple, google] = await linksOf(person);
    const stop = (who: string, id: string) => asApp(own(who), (client) => stopFeedLink(client, id));
    await expect(stop(other, apple?.id ?? '')).rejects.toMatchObject({ code: 'not_found' });
    expect(await linksOf(person)).toHaveLength(2);
    await stop(person, apple?.id ?? '');
    expect((await linksOf(person)).map(({ id }) => id)).toEqual([google?.id]);
    for (const id of [apple?.id ?? '', randomUUID(), 'not-an-id']) {
      await expect(stop(person, id)).rejects.toMatchObject({ code: 'not_found' });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// feedTokenHash, eventDays, monthGrid (pure)
// ---------------------------------------------------------------------------------------------------------

describe('feedTokenHash', () => {
  test('accepts 43 canonical base64url letters of 32 bytes, as the digest the database keeps', () => {
    const { token, hash } = newFeedToken();
    expect(token).toHaveLength(43);
    expect(feedTokenHash(token)).toEqual(hash);
    const bytes = Buffer.from(token, 'base64url');
    expect(feedTokenHash(token)).toEqual(
      new Uint8Array(createHash('sha256').update(bytes).digest()),
    );
  });

  test('refuses anything else: another length, another alphabet, a spelling that is not the canonical one', () => {
    const letters = 'A'.repeat(43);
    expect(feedTokenHash(letters)).toBeDefined();
    expect(feedTokenHash(letters.slice(1))).toBeUndefined();
    expect(feedTokenHash(`${letters}A`)).toBeUndefined();
    expect(feedTokenHash('')).toBeUndefined();
    expect(feedTokenHash(`${'A'.repeat(42)}+`)).toBeUndefined();
    expect(feedTokenHash(`${'A'.repeat(42)}=`)).toBeUndefined();
    expect(feedTokenHash(`${'A'.repeat(41)} A`)).toBeUndefined();
    // The last letter carries two bits that are no part of the 32 bytes: only its canonical form decodes back.
    expect(feedTokenHash(`${'A'.repeat(42)}B`)).toBeUndefined();
    expect(feedTokenHash(`${'A'.repeat(42)}E`)).toBeDefined();
  });
});

describe('eventDays', () => {
  const at = (text: string) => new Date(text);

  test('an all-day event does not fall on its exclusive end day', () => {
    expect(
      eventDays({
        startsAt: at('2027-07-09T21:00:00Z'),
        endsAt: at('2027-07-12T21:00:00Z'),
        allDay: true,
        timeZone: 'Europe/Bucharest',
      }),
    ).toEqual(['2027-07-10', '2027-07-11', '2027-07-12']);
    // The control: a timed event ending at the same instant is on the day it ends.
    expect(
      eventDays({
        startsAt: at('2027-07-09T21:00:00Z'),
        endsAt: at('2027-07-12T21:00:00Z'),
        allDay: false,
        timeZone: 'Europe/Bucharest',
      }),
    ).toEqual(['2027-07-10', '2027-07-11', '2027-07-12', '2027-07-13']);
  });

  test('lists at most 62 days', () => {
    const days = eventDays({
      startsAt: at('2027-01-01T00:00:00Z'),
      endsAt: at('2027-12-31T00:00:00Z'),
      allDay: false,
      timeZone: 'UTC',
    });
    expect(days).toHaveLength(62);
    expect(days[0]).toBe('2027-01-01');
    expect(days[61]).toBe('2027-03-03');
    expect(
      eventDays({
        startsAt: at('2027-01-01T00:00:00Z'),
        endsAt: at('2027-03-03T10:00:00Z'),
        allDay: false,
        timeZone: 'UTC',
      }),
    ).toHaveLength(62);
    expect(
      eventDays({
        startsAt: at('2027-01-01T00:00:00Z'),
        endsAt: at('2027-03-02T10:00:00Z'),
        allDay: false,
        timeZone: 'UTC',
      }),
    ).toHaveLength(61);
  });
});

describe('monthGrid', () => {
  const days = (weeks: ReturnType<typeof monthGrid<string>>) =>
    weeks.map((week) => week.map((day) => day.day));

  test('weeks start on Monday, each has 7 days, and the months around fill the first and the last week', () => {
    // 1 July 2027 is a Thursday and 31 July a Saturday.
    const july = monthGrid({ year: 2027, month: 7 }, [], () => [], null);
    expect(july).toHaveLength(5);
    expect(july.every((week) => week.length === 7)).toBe(true);
    expect(days(july)[0]?.[0]).toBe('2027-06-28');
    expect(days(july)[4]?.[6]).toBe('2027-08-01');
    expect(july.flat().map((day) => day.inMonth)).toEqual(
      july.flat().map((day) => day.day.startsWith('2027-07')),
    );
    // A month that begins on a Monday and ends on a Sunday has no day of another month.
    const february = monthGrid({ year: 2027, month: 2 }, [], () => [], null);
    expect(days(february)).toHaveLength(4);
    expect(days(february)[0]?.[0]).toBe('2027-02-01');
    expect(days(february)[3]?.[6]).toBe('2027-02-28');
    // A month that begins on a Sunday: six days of the month before.
    const august = monthGrid({ year: 2027, month: 8 }, [], () => [], null);
    expect(days(august)[0]?.[0]).toBe('2027-07-26');
    expect(days(august)[0]?.[6]).toBe('2027-08-01');
  });

  test('one that is asked for more weeks goes on after the month, and is never cut', () => {
    const february = monthGrid({ year: 2027, month: 2 }, [], () => [], null, 6);
    expect(february).toHaveLength(6);
    expect(days(february)[0]?.[0]).toBe('2027-02-01');
    expect(days(february)[5]?.[6]).toBe('2027-03-14');
    expect(february.flat().filter((day) => day.inMonth)).toHaveLength(28);
    expect(monthGrid({ year: 2027, month: 8 }, [], () => [], null, 2)).toHaveLength(6);
  });

  test('puts each item on the days it names, and marks today', () => {
    const weeks = monthGrid(
      { year: 2027, month: 7 },
      ['camp'],
      () => ['2027-07-10', '2027-07-11'],
      '2027-07-11',
    );
    const flat = weeks.flat();
    expect(flat.filter((day) => day.items.length > 0).map((day) => day.day)).toEqual([
      '2027-07-10',
      '2027-07-11',
    ]);
    expect(flat.filter((day) => day.today).map((day) => day.day)).toEqual(['2027-07-11']);
  });
});
