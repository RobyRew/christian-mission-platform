/**
 * All people (docs/slices/P1-23.md, sections 4 and 7; 0102_everyone.sql; src/people/everyone.ts, src/people/invite.ts),
 * against a migrated database, as staff's own contexts make the calls:
 *
 * 1. who is in the list, under which chip, and where they stand now; who is told of a role;
 * 2. whoever only left an email: masked, and given to a reader who keeps the newsletter's list alone;
 * 3. the search, the filters and the pages; what is recorded of a read;
 * 4. the reach: the organisation's readers, nobody else, and no table read past the function;
 * 5. the last team, and that somebody leads one, are said once the team is out;
 * 6. an invitation: one a person and a season, who is left out and why, the parent of somebody under 18;
 * 7. the export: the ticked people under its own permission, without the addresses of the news;
 * 8. an invitation goes with the address it was written to, and is in the person's export.
 *
 * Every name is invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { RoleKey } from '../../core/src/access/catalogue.ts';
import { type LastTeam, lastTeams } from '../../season/src/teams/last.ts';
import {
  DEFAULT_EVERYONE_VIEW,
  type EveryoneEntry,
  type EveryonePage,
  type EveryoneView,
  exportEveryone,
  type PersonEntry,
  readEveryone,
} from '../src/people/everyone.ts';
import {
  askInvitations,
  askMessage,
  type Entry,
  inviteGuardian,
  sendInvitation,
  type SentInvitation,
} from '../src/people/invite.ts';
import {
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  databaseRefusalOf,
  dayIn,
  INSUFFICIENT_PRIVILEGE,
  insertDefinition,
  insertSealed,
  LONG_TIMEOUT,
  makeWorld,
  newAddress,
  SEALED_TABLES,
  seedPerson,
  sendSettings,
  standardQuestions,
  type World,
  ZONE,
} from './support.ts';
import {
  accessDuring,
  asStaff,
  auditDuring,
  grantRole,
  handMade,
  type Places,
  seasonIn,
  seedApplication,
  type Seeded,
  type SeedOptions,
  seedRegions,
  seedStaff,
  type StaffSeason,
} from './staff-support.ts';

let world: World;
let places: Places;
/** The season that stands, open for applications, and the one of the year before. */
let now: StaffSeason;
let last: StaffSeason;
let director: string;
let regional: string;
/** Holds a role that reads everybody and writes, and keeps no subscribers. */
let reader: string;

const settings = sendSettings();

beforeAll(async () => {
  world = await makeWorld();
  places = await seedRegions(world);
  now = await seasonIn(world, 'registration_open', 'Example Season');
  last = await seasonBefore();
  director = await seedStaff(world, [{ role: 'director' }], { givenName: 'Zoe' });
  regional = await seedStaff(world, [{ role: 'regional_coordinator', region: places.regionA }], {
    givenName: 'Zina',
  });
  await adminRows(
    world,
    `insert into role (key, name, system, automatic, staff) values ('list_reader', 'List reader', false, false, true)`,
    [],
  );
  await adminRows(
    world,
    `insert into role_scope (role, scope_type) values ('list_reader', 'org')`,
    [],
  );
  await adminRows(
    world,
    `insert into role_permission (role, permission)
     values ('list_reader', 'applications.read'), ('list_reader', 'campaigns.send')`,
    [],
  );
  reader = await seedStaff(world, [{ role: 'list_reader' as RoleKey }], { givenName: 'Zara' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** A season that is over, in `state`. */
async function seasonBefore(slug = 'example-before', state = 'archived'): Promise<StaffSeason> {
  const startsOn = await dayIn(world, ZONE, state === 'archived' ? -300 : -30);
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, starts_on, ends_on,
                         registration_opens_on, registration_closes_on)
     values ($3, '{"en": "Example Before"}', 'mission', $1, $4, $2::date, $2::date + 10, $2::date - 90, $2::date - 9)
     returning id::text as id`,
    [ZONE, startsOn, slug, state],
  );
  return { id, startsOn, definition: await insertDefinition(world, id, 1, standardQuestions()) };
}

function read(
  view: Partial<EveryoneView> = {},
  { search = '', by = director }: { search?: string; by?: string } = {},
): Promise<EveryonePage> {
  return asStaff(world, by, 'applications.read', (client) =>
    readEveryone(client, {
      season: now.id,
      view: { ...DEFAULT_EVERYONE_VIEW, ...view },
      search,
    }),
  );
}

const nameOf = (entry: EveryoneEntry): string =>
  entry.kind === 'person' ? entry.givenName : entry.address;

/** The one row of a name nobody else has. */
async function rowOf(name: string, by = director): Promise<PersonEntry> {
  const { rows } = await read({}, { search: name, by });
  const [row] = rows;
  if (rows.length !== 1 || row?.kind !== 'person') throw new Error(`no single row of ${name}`);
  return row;
}

function applied(
  givenName: string,
  season: StaffSeason,
  status: NonNullable<SeedOptions['status']>,
  more: Partial<SeedOptions> = {},
): Promise<Seeded> {
  return seedApplication(world, { season, status, givenName, ...more });
}

async function subscribe(
  email: string,
  state: 'confirmed' | 'waiting' | 'left' = 'confirmed',
): Promise<string> {
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into newsletter_subscription (email, locale, source, confirmed_at, unsubscribed_at)
     values ($1, 'ro', 'box', case when $2 <> 'waiting' then now() end, case when $2 = 'left' then now() end)
     returning id::text as id`,
    [email, state],
  );
  return id;
}

async function imported(givenName: string, season: StaffSeason, church: string): Promise<string> {
  const person = await seedPerson(world, { givenName, source: 'imported' });
  await adminRows(
    world,
    `insert into participation (person_id, season_id, church) values ($1, $2, $3)`,
    [person, season.id, church],
  );
  return person;
}

describe('who is in the list', () => {
  test('each stands under the chips that are theirs, and says where they stand', async () => {
    await imported('Bevora', last, 'Biserica din Vale');
    const back = await applied('Bogdana', last, 'accepted');
    await applied('Bogdana', now, 'accepted', { person: back.person });
    await applied('Bistra', now, 'submitted');
    await applied('Bavila', last, 'declined');
    await applied('Birute', now, 'declined');
    await grantRole(world, await seedPerson(world, { givenName: 'Benita', source: 'staff' }), {
      role: 'treasurer',
    });
    // Never sent, never imported: nobody of the directory.
    await applied('Bruna', now, 'draft');

    const rows = await Promise.all(
      ['Bevora', 'Bogdana', 'Bistra', 'Bavila', 'Birute', 'Benita'].map((name) => rowOf(name)),
    );
    expect(rows.map(({ givenName, groups }) => [givenName, [...groups]])).toEqual([
      ['Bevora', ['before']],
      ['Bogdana', ['coming', 'before']],
      ['Bistra', ['new']],
      ['Bavila', ['interested']],
      ['Birute', []],
      ['Benita', ['role']],
    ]);
    expect(rows.map(({ came }) => came.length)).toEqual([1, 2, 0, 0, 0, 0]);
    expect(rows[1]?.status).toBe('accepted');
    expect(rows[5]?.roles).toEqual(['treasurer']);
    expect((await read({}, { search: 'Bruna' })).rows).toEqual([]);

    const page = await read();
    expect(page.rows.map(nameOf)).toEqual([...page.rows.map(nameOf)].sort());
    for (const [group, name] of [
      ['interested', 'Bavila'],
      ['new', 'Bistra'],
      ['coming', 'Bogdana'],
      ['before', 'Bevora'],
      ['role', 'Benita'],
    ] as const) {
      const under = await read({ group });
      expect(under.rows.map(nameOf)).toContain(name);
      expect(under.rows).toHaveLength(page.counts[group]);
      expect(under.total).toBe(page.counts[group]);
    }
  });

  test('a role that ended, that is of another season or that was lent for a time is none', async () => {
    const person = await seedPerson(world, { givenName: 'Beniamina', source: 'staff' });
    await grantRole(world, person, { role: 'coordinator', season: last.id });
    expect((await rowOf('Beniamina')).roles).toEqual([]);
    const own = await grantRole(world, person, { role: 'coordinator', season: now.id });
    expect((await rowOf('Beniamina')).roles).toEqual(['coordinator']);
    await adminRows(
      world,
      `update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1`,
      [own, world.staff],
    );
    expect((await rowOf('Beniamina')).roles).toEqual([]);
  });
});

test('a role of a season that is over counts while the season is not archived', async () => {
  const over = await seasonBefore('example-closing', 'thanks');
  const person = await seedPerson(world, { givenName: 'Beatrix', source: 'staff' });
  await grantRole(world, person, { role: 'coordinator', season: over.id });
  expect((await rowOf('Beatrix')).roles).toEqual(['coordinator']);
});

test('that somebody holds a role is said to whoever gives roles, and to no other reader', async () => {
  const person = await seedPerson(world, { givenName: 'Berenice', source: 'staff' });
  await grantRole(world, person, { role: 'treasurer' });
  expect((await rowOf('Berenice')).roles).toEqual(['treasurer']);
  const theirs = await rowOf('Berenice', reader);
  expect([theirs.roles, theirs.groups]).toEqual([[], []]);
  const page = await read({ group: 'role' }, { by: reader });
  expect([page.rows, page.counts.role]).toEqual([[], 0]);
});

test('whoever was erased is in no list', async () => {
  const person = await imported('Bernarda', last, 'Biserica Exemplu');
  expect((await rowOf('Bernarda')).id).toBe(person);
  await adminRows(
    world,
    `insert into erasure (person_id, decided_by, state, done_at) values ($1, $2, 'done', now())`,
    [person, world.staff],
  );
  expect((await read({}, { search: 'Bernarda' })).total).toBe(0);
});

describe('whoever only left an email', () => {
  test('is a row with the address masked, once they confirmed and until they leave', async () => {
    await subscribe('cecilia.news@example.org');
    await subscribe('celina.news@example.org', 'waiting');
    await subscribe('cezara.news@example.org', 'left');
    const { rows } = await read({}, { search: 'news@example.org' });
    expect(rows).toEqual([
      expect.objectContaining({ kind: 'address', address: 'c…@example.org', languages: ['ro'] }),
    ]);
    expect(JSON.stringify(await read({ group: 'interested' }))).not.toContain('cecilia.news');
  });

  test('is no row beside the person whose address it is', async () => {
    const address = newAddress('corina');
    await subscribe(address);
    const person = await seedPerson(world, { givenName: 'Corina', email: address });
    // With an account alone they are nobody of the directory yet: the address is the row.
    expect((await read({}, { search: address })).rows.map(({ kind }) => kind)).toEqual(['address']);
    await applied('Corina', now, 'submitted', { person });
    expect((await read({}, { search: address })).rows.map(nameOf)).toEqual(['Corina']);
  });

  test('is given to nobody who does not keep the list of the news', async () => {
    await subscribe('carmina.closed@example.org');
    expect((await read({}, { search: 'carmina.closed' })).total).toBe(1);
    const theirs = await read({}, { search: 'carmina.closed', by: reader });
    expect([theirs.total, theirs.counts.interested]).toEqual([0, 0]);
  });
});

describe('the search, the filters and the pages', () => {
  test('every word is looked for in the name, the place, the church and the address, without accents', async () => {
    const one = await applied('Dalia', last, 'accepted', {
      familyName: 'Example',
      city: 'Brădet',
      church: 'Biserica Izvorul',
    });
    const { email } = await adminRow<{ email: string }>(
      world,
      `select email from person_contact where person_id = $1`,
      [one.person],
    );
    for (const search of ['dalia', 'example dalia', 'bradet dalia', 'IZVORUL dalia', email]) {
      expect((await read({}, { search })).rows.map(nameOf)).toEqual(['Dalia']);
    }
    expect((await read({}, { search: 'dalia nowhere' })).rows).toEqual([]);
    // A pattern stands for itself.
    expect((await read({}, { search: 'dali%' })).rows).toEqual([]);
  });

  test('a season somebody came in, a language, how they became known and the state narrow the numbers too', async () => {
    const came = await imported('Dorotea', last, 'Biserica Dorotea');
    const suspended = await imported('Dumitra', last, 'Biserica Dorotea');
    await asAdmin(world, (client) =>
      client.query(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
        suspended,
        world.staff,
      ]),
    );
    const search = 'biserica dorotea';
    const ids = async (view: Partial<EveryoneView>): Promise<string[]> =>
      (await read(view, { search })).rows.map(({ id }) => id).sort();
    const both = [came, suspended].sort();
    expect(await ids({})).toEqual(both);
    expect(await ids({ came: last.id })).toEqual(both);
    expect(await ids({ came: now.id })).toEqual([]);
    expect(await ids({ language: 'en' })).toEqual(both);
    expect(await ids({ language: 'hu' })).toEqual([]);
    expect(await ids({ source: 'imported' })).toEqual(both);
    expect(await ids({ source: 'self' })).toEqual([]);
    expect(await ids({ state: 'suspended' })).toEqual([suspended]);
    const narrowed = await read({ state: 'suspended' }, { search });
    expect(narrowed.counts).toMatchObject({ everyone: 1, before: 1, coming: 0 });
  });

  test('a page holds fifty, and one past the last is the last', async () => {
    await asAdmin(world, (client) =>
      client.query(
        `insert into person (given_name, family_name, source)
         select 'Emilia' || lpad(n::text, 3, '0'), 'Many', 'imported' from generate_series(1, 120) n`,
      ),
    );
    const first = await read({}, { search: 'emilia' });
    expect([first.rows.length, first.total, first.pages]).toEqual([50, 120, 3]);
    const third = await read({ page: 3 }, { search: 'emilia' });
    expect(third.rows.map(nameOf)).toHaveLength(20);
    expect(third.rows.map(nameOf)[0]).toBe('Emilia101');
    expect((await read({ page: 9 }, { search: 'emilia' })).rows.map(nameOf)).toEqual(
      third.rows.map(nameOf),
    );
  });

  test('a read is recorded with its filters as keys, never the words, and the addresses on their own', async () => {
    await subscribe('emanuela.record@example.org');
    const records = await accessDuring(world, () =>
      read({ group: 'interested', came: null }, { search: 'emanuela.record' }),
    );
    expect(records).toEqual([
      expect.objectContaining({ kind: 'read', subject: 'person', row_count: 0, actor: director }),
      expect.objectContaining({
        kind: 'read',
        subject: 'newsletter_subscription',
        row_count: 1,
        filter: { state: 'standing', group: 'interested', search: true, page: 1 },
      }),
    ]);
    expect(JSON.stringify(records)).not.toContain('emanuela');
  });
});

describe('the last team', () => {
  /** A team of `season` with `people` in it. */
  async function teamOf(
    season: StaffSeason,
    name: string,
    people: readonly string[],
  ): Promise<string> {
    const { id } = await adminRow<{ id: string }>(
      world,
      `with place as (insert into location (name) values ($2) returning id)
       insert into team (season_id, location_id, name) select $1, id, $2 from place returning id::text as id`,
      [season.id, name],
    );
    await adminRows(
      world,
      `insert into team_member (team_id, season_id, person_id, function, placed_by)
       select $1, $2, p, 'helper', $4 from unnest($3::uuid[]) p`,
      [id, season.id, people, director],
    );
    return id;
  }

  test('is that of the last season somebody came in, and of the one that stands only once it is out', async () => {
    // Over by its last day, and not archived yet.
    const over = await seasonBefore('example-thanks', 'thanks');
    const both = await applied('Eleonora', over, 'accepted');
    await applied('Eleonora', now, 'accepted', { person: both.person });
    const first = await applied('Elisabeta', now, 'accepted');
    const never = await applied('Elvira', now, 'accepted');
    await teamOf(over, 'Example Past', [both.person]);
    const team = await teamOf(now, 'Example Secret', [both.person, first.person]);
    const read = (): Promise<LastTeam[]> =>
      asStaff(world, director, 'teams.read', (client) =>
        lastTeams(client, [both.person, first.person, never.person]),
      );
    const before = await read();
    expect(new Map(before.map((each) => [each.person, each.in]))).toEqual(
      new Map([
        [both.person, { season: over.id, name: 'Example Past', order: 0 }],
        // Placed, and nothing more.
        [first.person, undefined],
      ]),
    );
    expect(JSON.stringify(before)).not.toContain('Example Secret');
    await adminRows(world, `update team set opened_at = now() where id = $1`, [team]);
    const out = { season: now.id, name: 'Example Secret', order: 0 };
    expect(new Map((await read()).map((each) => [each.person, each.in]))).toEqual(
      new Map([
        [both.person, out],
        [first.person, out],
      ]),
    );
    const records = await accessDuring(world, read);
    expect(records).toEqual([
      expect.objectContaining({ subject: 'team_member', filter: { last: true }, row_count: 3 }),
    ]);
  });
});

describe('the reach', () => {
  test('is that of the directory: the organisation, under one of its two permissions', async () => {
    const ask = (context: Parameters<typeof asApp>[1]): Promise<unknown> =>
      databaseRefusalOf(
        asApp(world, context, (client) =>
          readEveryone(client, { season: now.id, view: DEFAULT_EVERYONE_VIEW, search: '' }),
        ),
      );
    for (const context of [
      handMade(regional, 'applications.read', { regions: [places.regionA] }),
      handMade(regional, 'applications.read', { seasons: [now.id] }),
      handMade(director, 'teams.read', { org: true }),
      { system: 'guardian-consent' },
    ]) {
      expect(await ask(context)).toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      });
    }
  });

  test('the parts behind the list, and the invitations, are nobody else’s to read', async () => {
    for (const statement of [
      `select * from everyone_of(null, 'standing')`,
      `select * from invitation_state(null, '{}', '{}')`,
      `select may_invite()`,
      `select * from season_invitation`,
    ]) {
      expect(
        await databaseRefusalOf(
          asStaff(world, director, 'applications.read', (client) => client.query(statement)),
        ),
      ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    }
  });

  test('that somebody leads a team is said once the team is out, also to whoever reads the teams', async () => {
    const leader = await applied('Felicia', now, 'accepted');
    const location = await adminRow<{ id: string }>(
      world,
      `insert into location (name) values ('Example Village') returning id::text as id`,
      [],
    );
    const team = await adminRow<{ id: string }>(
      world,
      `insert into team (season_id, location_id, name) values ($1, $2, 'Example Village') returning id::text as id`,
      [now.id, location.id],
    );
    await adminRows(
      world,
      `insert into role_assignment (person_id, role, scope_type, team_id, active)
       values ($1, 'team_leader', 'team', $2, true)`,
      [leader.person, team.id],
    );
    const before = await rowOf('Felicia');
    expect([before.roles, before.groups]).toEqual([[], ['new', 'coming']]);
    await asAdmin(world, (client) =>
      client.query(
        `insert into team_opening (season_id, way, opens_at, set_by, version)
         values ($1, 'now', now() - interval '1 minute', $2, 1)
         on conflict (season_id) do update set way = 'now', opens_at = now() - interval '1 minute'`,
        [now.id, world.staff],
      ),
    );
    const after = await rowOf('Felicia');
    expect([after.roles, after.groups]).toEqual([['team_leader'], ['new', 'coming', 'role']]);
  });
});

/** The emails of a kind that were queued to an address. */
function queued(kind: string, recipient: string): Promise<Record<string, unknown>[]> {
  return adminRows(
    world,
    `select locale, subject, body_text, list_unsubscribe, recipient_class from email_outbox
      where kind = $1 and recipient = $2`,
    [kind, recipient],
  );
}

const person = (id: string): Entry => ({ kind: 'person', id });
const address = (id: string): Entry => ({ kind: 'address', id });

function ask(entries: readonly Entry[], by = director) {
  return asStaff(world, by, 'campaigns.send', (client) =>
    askInvitations(client, { season: now.id, entries }),
  );
}

function send(entry: Entry, by = director, season = now.id): Promise<SentInvitation> {
  return asStaff(world, by, 'campaigns.send', (client) =>
    sendInvitation(client, { season, entry, settings }),
  );
}

async function emailOf(id: string): Promise<string> {
  const { email } = await adminRow<{ email: string }>(
    world,
    `select email from person_contact where person_id = $1`,
    [id],
  );
  return email;
}

describe('the invitation to a season', () => {
  test('is one email a person and a season, in their language, with the way to apply and the way out', async () => {
    const before = await applied('Gabriela', last, 'accepted', { locale: 'ro' });
    const email = await emailOf(before.person);
    expect(await ask([person(before.person)])).toEqual([
      {
        ...person(before.person),
        name: 'Gabriela Example',
        givenName: 'Gabriela',
        parent: false,
        left: null,
      },
    ]);
    const records = await auditDuring(world, () => send(person(before.person)));
    expect(records).toEqual([
      expect.objectContaining({
        action: 'season.invite',
        entity: 'person',
        entity_id: before.person,
        actor: director,
      }),
    ]);
    const [message, ...others] = await queued('season.invitation', email);
    expect(others).toEqual([]);
    const { slug } = await adminRow<{ slug: string }>(
      world,
      `select slug from season where id = $1`,
      [now.id],
    );
    expect(message).toMatchObject({ locale: 'ro', subject: 'Te invităm la Example Season' });
    expect(message?.['body_text']).toContain(`https://app.example.org/apply/${slug}`);
    const link = String(message?.['list_unsubscribe']);
    expect(message?.['body_text']).toContain(link);
    expect((await ask([person(before.person)]))[0]?.left).toBe('invited');
    expect(await send(person(before.person))).toEqual({ left: 'invited' });
    expect(await queued('season.invitation', email)).toHaveLength(1);

    // Its link stops the emails of the organisation, and the next question says so.
    const token = new URL(link).searchParams.get('t') ?? '';
    const other = await seasonIn(world, 'registration_open', 'Example After');
    await asApp(world, { system: 'mail-unsubscribe' }, (client) =>
      client.query(`select mail_unsubscribe_use(sha256(convert_to($1, 'UTF8')))`, [token]),
    );
    expect(await send(person(before.person), director, other.id)).toEqual({ left: 'unsubscribed' });
  });

  test('two presses at once send one', async () => {
    const one = await applied('Geta', last, 'accepted');
    const outcomes = await Promise.all([send(person(one.person)), send(person(one.person))]);
    expect(outcomes.map(({ left }) => left).sort()).toEqual(['invited', null].sort());
    expect(await queued('season.invitation', await emailOf(one.person))).toHaveLength(1);
  });

  test('says who is left out, and why', async () => {
    const already = await applied('Hana', now, 'declined');
    const none = await imported('Helga', last, 'Biserica Exemplu');
    const typed = await applied('Hermina', last, 'accepted', {
      person: await seedPerson(world, {
        givenName: 'Hermina',
        email: newAddress('typed'),
        verified: false,
      }),
    });
    const returned = await applied('Hilda', last, 'accepted');
    const complained = await applied('Holda', last, 'accepted');
    await adminRows(
      world,
      `insert into email_suppression (address, reason, source)
       values ($1, 'hard_bounce', 'webhook'), ($2, 'complaint', 'webhook')`,
      [await emailOf(returned.person), await emailOf(complained.person)],
    );
    const quiet = await applied('Horia', last, 'accepted');
    await adminRows(
      world,
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', false)`,
      [quiet.person],
    );
    const minor = await applied('Hristina', last, 'declined', { years: 16 });
    const suspended = await applied('Hulda', last, 'accepted');
    await asAdmin(world, (client) =>
      client.query(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
        suspended.person,
        world.staff,
      ]),
    );
    const written = await seedPerson(world, {
      givenName: 'Hypatia',
      source: 'imported',
      email: newAddress('written'),
      verified: false,
    });
    const left = await subscribe('hortensia.left@example.org', 'left');
    const entries = [
      person(already.person),
      person(none),
      person(typed.person),
      person(returned.person),
      person(complained.person),
      person(quiet.person),
      person(minor.person),
      person(suspended.person),
      person(written),
      address(left),
      person(await seedPerson(world, { givenName: 'Nobody of the list' })),
    ];
    const asked = await ask(entries);
    expect(asked.map((each) => each.left)).toEqual([
      'applied',
      'address',
      'address',
      'address',
      // Who marked an email as unwanted is told to nobody: it reads as any other way out.
      'unsubscribed',
      'unsubscribed',
      'parent',
      'suspended',
      null,
      'unsubscribed',
      'not_found',
    ]);
    // The sending reads it all again and says the same.
    for (const [index, entry] of entries.entries()) {
      const expected = asked[index]?.left;
      if (expected !== null) expect(await send(entry)).toEqual({ left: expected });
    }
  });

  test('goes to the parent of somebody under 18, whose address nobody is shown', async () => {
    const child = await applied('Iolanda', last, 'declined', { years: 16, locale: 'es' });
    await insertSealed(
      world,
      SEALED_TABLES.guardian,
      child.id,
      { name: 'Example Parent', email: 'parent.of.iolanda@example.org', locale: 'ro' },
      { part: 'details', complete: true },
    );
    expect(await ask([person(child.person)])).toEqual([
      expect.objectContaining({ parent: true, left: null }),
    ]);
    const outcome = await send(person(child.person));
    expect(JSON.stringify(outcome)).not.toContain('parent.of.iolanda');
    if (outcome.left !== null || outcome.parent === null) throw new Error('no claim');
    const claim = outcome.parent;
    // The child is not written to.
    expect(await queued('season.invitation', await emailOf(child.person))).toEqual([]);

    const guardian = await asApp(world, { system: 'guardian-consent' }, (client) =>
      inviteGuardian(client, world.ring, { claim, settings }),
    );
    expect(guardian).toBe('sent');
    const [message] = await queued('season.invitation_guardian', 'parent.of.iolanda@example.org');
    expect(message).toMatchObject({ locale: 'ro', recipient_class: 'C3' });
    expect(message?.['body_text']).toContain('Iolanda');
    expect((await ask([person(child.person)]))[0]?.left).toBe('invited');
  });

  test('is given back when a parent’s address turns out to be none, and under no other context', async () => {
    const child = await applied('Ileana', last, 'declined', { years: 16 });
    await insertSealed(
      world,
      SEALED_TABLES.guardian,
      child.id,
      { name: 'Example Parent', phone: '+40733555012' },
      { part: 'details', complete: true },
    );
    const outcome = await send(person(child.person));
    if (outcome.left !== null || outcome.parent === null) throw new Error('no claim');
    const { parent: claim } = outcome;
    expect(
      await databaseRefusalOf(
        asStaff(world, director, 'campaigns.send', (client) =>
          client.query(`select invitation_give_back($1)`, [claim.invitation]),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(
      await asStaff(
        world,
        director,
        'campaigns.send',
        async (client) =>
          (await client.query(`select * from invitation_guardian($1)`, [claim.invitation]))
            .rows as unknown[],
      ),
    ).toEqual([]);
    expect(
      await asApp(world, { system: 'guardian-consent' }, (client) =>
        inviteGuardian(client, world.ring, { claim, settings }),
      ),
    ).toBe('no-email');
    expect((await ask([person(child.person)]))[0]?.left).toBeNull();
  });

  test('goes to an address of the news, masked in the question and recorded by its id', async () => {
    const id = await subscribe('ivona.news@example.org');
    expect(await ask([address(id)])).toEqual([
      expect.objectContaining({ name: 'i…@example.org', left: null }),
    ]);
    // A reader who keeps no subscribers cannot name one by its id.
    expect((await ask([address(id)], reader))[0]?.left).toBe('not_found');
    expect(await send(address(id), reader)).toEqual({ left: 'not_found' });
    expect(await send(address(id))).toEqual({ left: null, parent: null });
    expect(await queued('season.invitation', 'ivona.news@example.org')).toHaveLength(1);
  });

  test('counts an address somebody left and the person whose it is as one', async () => {
    const email = newAddress('isadora');
    const news = await subscribe(email);
    expect(await send(address(news))).toEqual({ left: null, parent: null });
    const known = await seedPerson(world, { givenName: 'Isadora', source: 'staff', email });
    expect((await ask([person(known)]))[0]?.left).toBe('invited');
    expect(await send(person(known))).toEqual({ left: 'invited' });
    expect(await queued('season.invitation', email)).toHaveLength(1);
  });

  test('goes to the person and not to the address they left as well, two presses at once', async () => {
    const email = newAddress('isolda');
    const news = await subscribe(email);
    const known = await seedPerson(world, { givenName: 'Isolda', source: 'staff', email });
    expect((await ask([person(known), address(news)])).map(({ left }) => left)).toEqual([
      null,
      'not_found',
    ]);
    const outcomes = await Promise.all([send(person(known)), send(address(news))]);
    expect(outcomes.map(({ left }) => left)).toEqual([null, 'not_found']);
    expect(await queued('season.invitation', email)).toHaveLength(1);
  });

  test('is not sent to somebody suspended by the address they left', async () => {
    // With an account alone they are nobody of the directory, so their address is the row.
    const email = newAddress('ismena');
    const news = await subscribe(email);
    const account = await seedPerson(world, { givenName: 'Ismena', email });
    await asAdmin(world, (client) =>
      client.query(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
        account,
        world.staff,
      ]),
    );
    expect(await send(address(news))).toEqual({ left: 'suspended' });
  });

  test('takes the later of two birth dates, so that a young person is not written to', async () => {
    const child = await applied('Ivana', last, 'declined', { years: 16 });
    await adminRows(world, `update person set birth_date = '1990-01-01' where id = $1`, [
      child.person,
    ]);
    expect((await ask([person(child.person)]))[0]).toMatchObject({ parent: true, left: 'parent' });
  });

  test('is recorded with the people and the addresses each under their own subject', async () => {
    const one = await applied('Izabela', last, 'accepted');
    const news = await subscribe('izolda.news@example.org');
    const records = await accessDuring(world, () => ask([person(one.person), address(news)]));
    const filter = { asked: 'invitation', season_id: now.id };
    expect(records).toEqual([
      expect.objectContaining({ subject: 'person', row_count: 1, filter }),
      expect.objectContaining({ subject: 'newsletter_subscription', row_count: 1, filter }),
    ]);
  });

  test('is sent to no season that takes no applications', async () => {
    const one = await applied('Jana', last, 'accepted');
    expect(await send(person(one.person), director, last.id)).not.toEqual({
      left: null,
      parent: null,
    });
    const shut = await seasonIn(world, 'preparation', 'Example Shut');
    expect(await send(person(one.person), director, shut.id)).toEqual({ left: 'closed' });
  });

  test('is nobody’s who writes to one region, or who reads no applications', async () => {
    const one = await applied('Janeta', last, 'accepted');
    for (const work of [
      () => send(person(one.person), regional),
      () =>
        asApp(
          world,
          handMade(regional, 'campaigns.send', { regions: [places.regionA] }),
          (client) => askInvitations(client, { season: now.id, entries: [person(one.person)] }),
        ),
      () =>
        asApp(world, handMade(regional, 'campaigns.send', { org: true }), (client) =>
          askMessage(client, [one.person]),
        ),
    ]) {
      expect(await databaseRefusalOf(work())).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    }
  });
});

describe('a message to the ticked people', () => {
  test('names whoever it does not reach: those who never applied, and the suspended', async () => {
    const reached = await applied('Karina', last, 'declined');
    const never = await imported('Katia', last, 'Biserica Exemplu');
    expect(
      await asStaff(world, director, 'campaigns.send', (client) =>
        askMessage(client, [reached.person, never]),
      ),
    ).toEqual({ reached: [reached.person], left: [{ id: never, name: 'Katia Example' }] });
  });
});

describe('the export', () => {
  const file = (people: readonly string[], by = director) =>
    asStaff(world, by, 'exports.people', (client) =>
      exportEveryone(client, { season: now.id, people, format: 'csv' }),
    );

  test('holds the ticked people, and nobody who only left an email', async () => {
    const one = await applied('Larisa', last, 'accepted', { city: 'Brădet' });
    await applied('Lavinia', last, 'accepted');
    const news = await subscribe('lucia.news@example.org');
    let rows: Awaited<ReturnType<typeof file>> = [];
    const records = await accessDuring(world, async () => {
      rows = await file([one.person, news]);
    });
    expect(rows).toEqual([
      expect.objectContaining({
        id: one.person,
        givenName: 'Larisa',
        place: 'Brădet',
        country: 'RO',
        email: await emailOf(one.person),
      }),
    ]);
    expect(records).toEqual([
      expect.objectContaining({
        kind: 'export',
        subject: 'person',
        row_count: 1,
        filter: { format: 'csv', picked: true },
      }),
    ]);
    // The list shows no address of a person, so it is given none.
    const listed = await asStaff(
      world,
      director,
      'applications.read',
      async (client) =>
        (
          await client.query(
            `select rows from everyone_list($1, 'standing', null, null, null, '{}', null, 50, 0, $2)`,
            [now.id, [one.person]],
          )
        ).rows as unknown[],
    );
    expect(JSON.stringify(listed)).not.toContain(await emailOf(one.person));
  });

  test('is refused to whoever exports in a region alone', async () => {
    expect(await databaseRefusalOf(file([director], regional))).toMatchObject({
      code: INSUFFICIENT_PRIVILEGE,
    });
  });
});

describe('what an invitation leaves behind', () => {
  test('is in the person’s own export', async () => {
    const one = await applied('Madlena', last, 'accepted');
    await send(person(one.person));
    const entities = await asStaff(
      world,
      director,
      'exports.people',
      async (client) =>
        (
          await client.query(
            `select item ->> 'season_id' as season from lifecycle_export($1) where entity = 'season_invitation'`,
            [one.person],
          )
        ).rows as unknown[],
    );
    expect(entities).toEqual([{ season: now.id }]);
  });

  test('goes with the address it was written to', async () => {
    const one = await applied('Magda', last, 'accepted');
    const news = await subscribe('marta.news@example.org');
    await send(person(one.person));
    await send(address(news));
    const count = (): Promise<number> =>
      adminCount(
        world,
        `select count(*) as n from season_invitation where person_id = $1 or subscription_id = $2`,
        [one.person, news],
      );
    expect(await count()).toBe(2);
    await adminRows(world, `delete from mail_unsubscribe where person_id = $1`, [one.person]);
    await adminRows(world, `delete from person_contact where person_id = $1`, [one.person]);
    await adminRows(world, `delete from mail_unsubscribe where subscription_id = $1`, [news]);
    await adminRows(world, `delete from newsletter_subscription where id = $1`, [news]);
    expect(await count()).toBe(0);
  });
});
