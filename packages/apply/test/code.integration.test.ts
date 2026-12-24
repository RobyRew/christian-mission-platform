/**
 * The proof of an address with no account first, and the application posted whole (docs/slices/P1-19.md, rules 3
 * to 8, 10 and 11; migrations/0081_one_page_application.sql), on a migrated database, through the functions of
 * code.ts, pass.ts and one.ts as `app_rw`. The codes are read from the messages of the outbox, as a person reads
 * them; what the functions did is read through the superuser.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type pg from 'pg';

import { createPool } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { applyRetention } from '../../db/src/lifecycle/retention.ts';
import { consentRefs } from '../src/application.ts';
import {
  askCode,
  codeAsked,
  codeKey,
  type CodeUse,
  mailboxOf,
  takeCode,
  type Taken,
} from '../src/code.ts';
import { editOne, type OneInput, sendOne } from '../src/one.ts';
import { leavePass, passPerson, tieAccount } from '../src/pass.ts';
import { mergePerson } from '../src/people/merge.ts';
import { setSuspension } from '../src/people/suspend.ts';
import { claimPerson } from '../src/person.ts';
import { SHORT } from './support-one.ts';
import {
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asAdmin,
  asApp,
  asAppWithoutContext,
  captureOutput,
  databaseRefusalOf,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  madeFor,
  makeWorld,
  newAddress,
  openSeason,
  plainValuesInDatabase,
  publishPage,
  seedPerson,
  seedSeason,
  sendSettings,
  Q_CHOICE,
  Q_SENSITIVE,
  Q_SHORT,
  type World,
} from './support.ts';
import { optionKey } from '../../forms/test/support/store.ts';

const KEY = codeKey('a session secret of the tests, of thirty-two characters and more');
const ENTER: CodeUse = { purpose: 'enter' };

let world: World;
let pool: pg.Pool;
let season: { id: string; startsOn: string; definition: string };

beforeAll(async () => {
  world = await makeWorld();
  pool = createPool(world.database.urls.app, 4);
  await publishPage(world, 'privacy');
  await publishPage(world, 'rules');
  season = await openSeason(world);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await world.database.drop();
}, LONG_TIMEOUT);

/** The staff member's context for `permission`, held for the whole organisation. */
function everywhere(permission: string): Context {
  return {
    actor: {
      person: world.staff,
      purpose: permission,
      permissions: [permission],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A browser of the tests: the random value of its cookie. */
function browserOf(): string {
  return randomBytes(32).toString('base64url');
}

function sending(): CodeUse {
  return { purpose: 'send', season: season.id };
}

/** Asks for a code; gives what the asking answered. */
function ask(
  address: string,
  browser: string,
  use: CodeUse = sending(),
): ReturnType<typeof askCode> {
  return askCode(pool, { key: KEY, use, address, browser, locale: 'en', settings: sendSettings() });
}

/** The code of the last message to `address`, read as its reader reads it. */
async function codeTo(address: string): Promise<string> {
  const rows = await adminRows<{ body: string; subject: string }>(
    world,
    `select body_text as body, subject from email_outbox
      where recipient = $1 and kind = 'applicant.code' order by created_at desc, id desc limit 1`,
    [address],
  );
  const code = /\b(\d{6})\b/.exec(rows[0]?.body ?? '')?.[1];
  if (code === undefined) throw new Error('no code in the message');
  expect(rows[0]?.subject).not.toContain(code);
  return code;
}

/** Another six digits than the right ones. */
function not(code: string): string {
  return code === '000000' ? '111111' : '000000';
}

function take(
  address: string,
  browser: string,
  code: string,
  more: { use?: CodeUse; names?: false; own?: string } = {},
): Promise<Taken> {
  return takeCode(pool, {
    key: KEY,
    use: more.use ?? sending(),
    address,
    browser,
    code,
    ...(more.names === false ? {} : { givenName: 'Ana', familyName: 'Example' }),
    locale: 'ro',
    own: more.own,
  });
}

/** An address proven in a new browser: its person and its pass. */
async function proven(
  address: string,
  use: CodeUse = sending(),
): Promise<{ person: string; pass: string }> {
  const browser = browserOf();
  expect(await ask(address, browser, use)).toEqual({ state: 'sent' });
  const taken = await take(address, browser, await codeTo(address), { use });
  if (taken.outcome !== 'right' || taken.pass === undefined) throw new Error(taken.outcome);
  return { person: taken.person, pass: taken.pass };
}

function people(address: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from person p join person_contact c on c.person_id = p.id where c.email = $1`,
    [address],
  );
}

/** How many rows of a person, an application or an answer the database holds. */
async function holdings(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of [
    'person',
    'person_contact',
    'application',
    'application_medical',
    'application_pastor',
    'consent',
    'applicant_pass',
  ]) {
    counts[table] = await adminCount(world, `select count(*) as n from ${table}`);
  }
  return counts;
}

/** Moves every code of `address` back in time, as if it had been asked for then. */
async function age(address: string, browser: string, minutes: number): Promise<void> {
  // The marks are not known here: the codes of the last message's transaction are the ones to move.
  await adminRows(
    world,
    `update applicant_code c
        set created_at = c.created_at - make_interval(mins => $2),
            expires_at = c.expires_at - make_interval(mins => $2)
      where c.created_at in (
        select o.created_at from email_outbox o where o.recipient = $1 and o.kind = 'applicant.code'
      )
      returning c.id`,
    [address, minutes],
  );
  await adminRows(
    world,
    `update email_outbox set created_at = created_at - make_interval(mins => $2)
      where recipient = $1 and kind = 'applicant.code' returning id`,
    [address, minutes],
  );
  expect(browser).not.toBe('');
}

describe('the mailbox an address reaches', () => {
  test('what follows a + is left out, and the dots of the provider that ignores them', () => {
    expect(mailboxOf('ana+one@example.org')).toBe('ana@example.org');
    expect(mailboxOf('a.na@example.org')).toBe('a.na@example.org');
    expect(mailboxOf('a.n.a+x@gmail.com')).toBe('ana@gmail.com');
    expect(mailboxOf('ana@googlemail.com')).toBe('ana@gmail.com');
    expect(mailboxOf('+ana@example.org')).toBe('+ana@example.org');
  });
});

describe('rules 3 and 4: the code', () => {
  test('asking keeps the marks of a code and nothing of a person, and no address or code outside the message', async () => {
    const address = newAddress('first.asking');
    const before = await holdings();
    const output = captureOutput();
    await ask(address, browserOf());
    const code = await codeTo(address);
    const written = output.stop();
    expect(await holdings()).toEqual(before);
    expect(written).not.toContain(address);
    expect(written).not.toContain(code);
    // Its first letters too: a mark that is no keyed one would hold a part of it.
    const start = address.slice(0, 14);
    expect(await plainValuesInDatabase(world, [address, start])).toEqual([
      `email_outbox: ${address}`,
      `email_outbox: ${start}`,
    ]);
    // The code is in the message alone: no other table holds it, as text or as bytes.
    expect(await plainValuesInDatabase(world, [code])).toEqual([`email_outbox: ${code}`]);
  });

  test('a right one makes the person, once; the same digits again are ended', async () => {
    const address = newAddress('used.once');
    const browser = browserOf();
    await ask(address, browser);
    const code = await codeTo(address);
    expect(await people(address)).toBe(0);
    expect(await take(address, browser, code)).toMatchObject({ outcome: 'right' });
    expect(await people(address)).toBe(1);
    expect(await take(address, browser, code)).toEqual({ outcome: 'ended' });
    expect(await people(address)).toBe(1);
  });

  test('five wrong tries end it, and the right digits are then too late', async () => {
    const address = newAddress('five.tries');
    const browser = browserOf();
    await ask(address, browser);
    const code = await codeTo(address);
    for (let tries = 1; tries <= 4; tries += 1) {
      expect(await take(address, browser, not(code)), String(tries)).toEqual({ outcome: 'wrong' });
    }
    expect(await take(address, browser, not(code))).toEqual({ outcome: 'ended' });
    expect(await take(address, browser, code)).toEqual({ outcome: 'ended' });
    expect(await people(address)).toBe(0);
  });

  test('it ends after 15 minutes, and a new one ends the one before', async () => {
    const address = newAddress('fifteen.minutes');
    const browser = browserOf();
    await ask(address, browser);
    const old = await codeTo(address);
    await age(address, browser, 14);
    await ask(address, browser);
    const next = await codeTo(address);
    if (old !== next) expect(await take(address, browser, old)).toEqual({ outcome: 'wrong' });
    await age(address, browser, 16);
    expect(await take(address, browser, next)).toEqual({ outcome: 'ended' });
  });

  test('one asked for in another browser ends none of the first: nobody ends the code its owner types', async () => {
    const address = newAddress('two.browsers');
    const [first, second] = [browserOf(), browserOf()];
    await ask(address, first);
    const code = await codeTo(address);
    await ask(address, second);
    const theirs = await codeTo(address);
    // Nor does a wrong try in the second spend one of the first.
    for (let tries = 0; tries < 5; tries += 1) await take(address, second, not(theirs));
    expect(await take(address, second, theirs)).toEqual({ outcome: 'ended' });
    expect(await take(address, first, code)).toMatchObject({ outcome: 'right' });
  });

  test('the spellings of one mailbox share its codes, and each code is its own address’s', async () => {
    const name = `ana.${randomBytes(4).toString('hex')}`;
    const spelled = [`${name}+one@example.org`, `${name}+two@example.org`, `${name}@example.org`];
    const [first = ''] = spelled;
    const browser = browserOf();
    for (const address of spelled) expect(await ask(address, browser)).toEqual({ state: 'sent' });
    expect(await ask(`${name}+three@example.org`, browserOf())).toMatchObject({ state: 'limited' });
    expect(await ask(`${name}x@example.org`, browserOf())).toEqual({ state: 'sent' });
    const code = await codeTo(first);
    expect(await take(spelled[1] ?? '', browser, code)).toEqual({ outcome: 'wrong' });
    expect(await take(first, browser, code)).toMatchObject({ outcome: 'right' });
    expect(await people(first)).toBe(1);
    expect(await people(`${name}@example.org`)).toBe(0);
  });

  test('whether a browser asked for a code is told of that browser, address and use alone', async () => {
    const address = newAddress('asked');
    const browser = browserOf();
    const asked = (more: Partial<{ address: string; browser: string; use: CodeUse }> = {}) =>
      codeAsked(pool, { key: KEY, use: sending(), address, browser, ...more });
    expect(await asked()).toBe(false);
    await ask(address, browser);
    expect(await asked()).toBe(true);
    expect(await asked({ browser: browserOf() })).toBe(false);
    expect(await asked({ address: newAddress('asked.not') })).toBe(false);
    expect(await asked({ use: ENTER })).toBe(false);
  });

  test('it is bound to its address, its season, its purpose and its browser, and another spends no try of it', async () => {
    const address = newAddress('bound');
    const other = newAddress('bound.other');
    const browser = browserOf();
    const elsewhere = await openSeason(world);
    await ask(address, browser);
    const code = await codeTo(address);
    const wrong = { outcome: 'wrong' };
    expect(await take(other, browser, code)).toEqual(wrong);
    expect(await take(address, browserOf(), code)).toEqual(wrong);
    expect(await take(address, browser, code, { use: ENTER })).toEqual(wrong);
    const use: CodeUse = { purpose: 'send', season: elsewhere.id };
    expect(await take(address, browser, code, { use })).toEqual(wrong);
    for (let tries = 0; tries < 6; tries += 1) {
      expect(await take(address, browserOf(), not(code))).toEqual(wrong);
    }
    expect(await take(address, browser, code)).toMatchObject({ outcome: 'right' });
  });

  test('3 an hour and 8 a day to one address, whatever the browser and the purpose', async () => {
    const address = newAddress('limits');
    for (const use of [sending(), ENTER, sending()]) {
      expect(await ask(address, browserOf(), use)).toEqual({ state: 'sent' });
    }
    const fourth = await ask(address, browserOf());
    expect(fourth).toMatchObject({ state: 'limited' });
    if (fourth.state === 'limited') {
      expect(fourth.seconds).toBeGreaterThan(3500);
      expect(fourth.seconds).toBeLessThanOrEqual(3600);
    }
    const sent = `select count(*) as n from email_outbox where recipient = $1`;
    expect(await adminCount(world, sent, [address])).toBe(3);
    for (let hours = 0; hours < 2; hours += 1) {
      await age(address, 'any', 61);
      for (let each = 0; each < (hours === 0 ? 3 : 2); each += 1) {
        expect(await ask(address, browserOf()), String(hours)).toEqual({ state: 'sent' });
      }
    }
    await age(address, 'any', 61);
    const ninth = await ask(address, browserOf());
    expect(ninth).toMatchObject({ state: 'limited' });
    if (ninth.state === 'limited') expect(ninth.seconds).toBeGreaterThan(3600 * 20);
    // Another address is not held by this one's.
    expect(await ask(newAddress('limits.other'), browserOf())).toEqual({ state: 'sent' });
  });

  test('two askings at once for one address are counted one after the other', async () => {
    const address = newAddress('at.once');
    const asked = await Promise.all(Array.from({ length: 5 }, () => ask(address, browserOf())));
    expect(asked.filter(({ state }) => state === 'sent')).toHaveLength(3);
  });
});

describe('rule 5: an address that has applied is answered as one that has not', () => {
  test('the asking gives the same, writes the same rows and runs the same statements', async () => {
    const known = newAddress('has.applied');
    await proven(known);
    const unknown = newAddress('has.not');
    const statements = async (address: string): Promise<unknown> => {
      const client = await pool.connect();
      const texts: string[] = [];
      try {
        const spied = {
          connect: () =>
            Promise.resolve({
              query: (text: string, values?: unknown[]) => {
                texts.push(text);
                return client.query(text, values);
              },
              release: () => undefined,
            }),
          totalCount: 1,
        };
        const answer = await askCode(spied, {
          key: KEY,
          use: sending(),
          address,
          browser: browserOf(),
          locale: 'en',
          settings: sendSettings(),
        });
        return { answer, texts };
      } finally {
        client.release();
      }
    };
    expect(await statements(known)).toEqual(await statements(unknown));
  });

  test('a wrong code says the same for either', async () => {
    const known = newAddress('has.applied');
    await proven(known);
    for (const address of [known, newAddress('has.not')]) {
      const browser = browserOf();
      await ask(address, browser, ENTER);
      const code = not(await codeTo(address));
      expect(await take(address, browser, code, { use: ENTER })).toEqual({ outcome: 'wrong' });
    }
  });
});

describe('rule 6: the proven address and its person', () => {
  async function contactOf(person: string): Promise<unknown> {
    return adminRow(
      world,
      `select c.email, c.verified_at is not null as verified, c.verified_by as by, p.account_sub as sub,
              p.source
         from person p left join person_contact c on c.person_id = p.id where p.id = $1`,
      [person],
    );
  }

  test('a new person has no account, their address verified by a code, their language the page’s', async () => {
    const address = newAddress('new.person');
    const { person } = await proven(address);
    expect(await contactOf(person)).toEqual({
      email: address,
      verified: true,
      by: 'code',
      sub: null,
      source: 'self',
    });
    expect(
      await adminRow(world, 'select given_name, family_name, locale from person where id = $1', [
        person,
      ]),
    ).toEqual({ given_name: 'Ana', family_name: 'Example', locale: 'ro' });
    // The next code of the address finds the same one, and coming back makes nobody.
    expect((await proven(address)).person).toBe(person);
    expect((await proven(address, ENTER)).person).toBe(person);
  });

  test('coming back with an address nobody has is right and finds nobody', async () => {
    const address = newAddress('nobody');
    const browser = browserOf();
    const before = await holdings();
    await ask(address, browser, ENTER);
    const code = await codeTo(address);
    expect(await take(address, browser, code, { use: ENTER })).toEqual({ outcome: 'none' });
    expect(await holdings()).toEqual(before);
  });

  test('who holds it verified by the provider is found, and it stays the provider’s', async () => {
    const address = newAddress('provider');
    const person = await seedPerson(world, { accountSub: `sub-${randomUUID()}`, email: address });
    expect((await proven(address)).person).toBe(person);
    expect(await contactOf(person)).toMatchObject({ by: 'provider', verified: true });
  });

  test('the one imported person it belongs to is found; of two, neither is', async () => {
    const address = newAddress('imported');
    const imported = await seedPerson(world, {
      source: 'imported',
      email: address,
      verified: false,
    });
    expect((await proven(address, ENTER)).person).toBe(imported);
    expect(await contactOf(imported)).toMatchObject({ by: 'code', verified: true, sub: null });

    const shared = newAddress('imported.twice');
    const two = [
      await seedPerson(world, { source: 'imported', email: shared, verified: false }),
      await seedPerson(world, { source: 'imported', email: shared, verified: false }),
    ];
    expect(two).not.toContain((await proven(shared)).person);
  });

  test('an address verified by a link gives way, with an audit entry that names no address', async () => {
    const address = newAddress('by.link');
    const sub = `sub-${randomUUID()}`;
    const byLink = await claimPerson(pool, {
      sub,
      email: address,
      givenName: 'Vlad',
      familyName: 'Example',
      locale: 'en',
      byLink: true,
    });
    const { person } = await proven(address);
    expect(person).not.toBe(byLink);
    expect(await contactOf(byLink ?? '')).toMatchObject({ verified: false });
    expect(
      await adminRows(
        world,
        `select actor_system, fields from audit_event
          where action = 'person_contact.unverify' and entity_id = $1`,
        [byLink],
      ),
    ).toEqual([{ actor_system: 'applicant-code', fields: ['verified_at', 'verified_by'] }]);
  });

  test('a suspended person is refused after the code, with no pass', async () => {
    const address = newAddress('suspended');
    const person = await seedPerson(world, { accountSub: `sub-${randomUUID()}`, email: address });
    await adminRows(
      world,
      'update person set suspended_at = now(), suspended_by = $2 where id = $1 returning id',
      [person, world.staff],
    );
    const browser = browserOf();
    await ask(address, browser);
    const code = await codeTo(address);
    expect(await take(address, browser, not(code))).toEqual({ outcome: 'wrong' });
    expect(await take(address, browser, code)).toEqual({ outcome: 'suspended' });
    expect(
      await adminCount(world, 'select count(*) as n from applicant_pass where person_id = $1', [
        person,
      ]),
    ).toBe(0);
  });

  test('staff suspend someone without an account: their pass ends, their code is refused, and it is lifted', async () => {
    const address = newAddress('suspended.code');
    const { person, pass } = await proven(address);
    await send(person);
    const admin = everywhere('system.manage');
    const set = (suspended: boolean): Promise<{ sub: string | null }> =>
      asApp(world, admin, (client) =>
        setSuspension(client, { person, actor: world.staff, suspended }),
      );
    expect(await set(true)).toEqual({ sub: null });
    expect(await passPerson(pool, pass)).toBeUndefined();
    const browser = browserOf();
    await ask(address, browser, ENTER);
    const code = await codeTo(address);
    expect(await take(address, browser, code, { use: ENTER })).toEqual({ outcome: 'suspended' });
    expect(await set(false)).toEqual({ sub: null });
    expect((await proven(address, ENTER)).person).toBe(person);
  });

  test('the address of a suspended record without an account makes no person and gives no pass; someone with an account keeps theirs', async () => {
    const address = newAddress('suspended.record');
    const record = await seedPerson(world, { source: 'imported', email: address, verified: false });
    const suspend = (person: string): Promise<unknown> =>
      adminRows(
        world,
        'update person set suspended_at = now(), suspended_by = $2 where id = $1 returning id',
        [person, world.staff],
      );
    await suspend(record);
    const browser = browserOf();
    await ask(address, browser);
    expect(await take(address, browser, await codeTo(address))).toEqual({ outcome: 'suspended' });
    expect(
      await adminCount(world, 'select count(*) as n from person_contact where email = $1', [
        address,
      ]),
    ).toBe(1);

    // Beside someone who has an account and holds the address verified, the record blocks nobody.
    const shared = newAddress('suspended.beside');
    const holder = await seedPerson(world, { accountSub: `sub-${randomUUID()}`, email: shared });
    await suspend(await seedPerson(world, { source: 'imported', email: shared, verified: false }));
    expect((await proven(shared, ENTER)).person).toBe(holder);
  });

  test('an account finds no suspended person of a code, and is told what a suspended account is told', async () => {
    const address = newAddress('suspended.claim');
    const { person } = await proven(address);
    await adminRows(
      world,
      'update person set suspended_at = now(), suspended_by = $2 where id = $1 returning id',
      [person, world.staff],
    );
    const sub = `sub-${randomUUID()}`;
    for (const byLink of [false, true]) {
      await expect(
        claimPerson(pool, { sub, email: address, locale: 'en', byLink }),
      ).rejects.toMatchObject({ name: 'SuspendedPersonError', code: 'email-held' });
    }
    expect(
      await adminCount(world, 'select count(*) as n from person where account_sub = $1', [sub]),
    ).toBe(0);
  });

  test('a record merged after its code leads its address to the one who stands, by a code and by an account', async () => {
    for (const by of ['account', 'code'] as const) {
      const address = newAddress(`merged.${by}`);
      const pair = {
        merged: await seedPerson(world, { source: 'imported', email: address, verified: false }),
        kept: await seedPerson(world, {
          source: 'imported',
          email: newAddress('merged.other'),
          verified: false,
        }),
      };
      expect((await proven(address, ENTER)).person).toBe(pair.merged);
      await asApp(world, everywhere('applications.decide'), (client) =>
        mergePerson(client, { person: pair.merged, into: pair.kept }),
      );
      if (by === 'code') {
        expect((await proven(address, ENTER)).person).toBe(pair.kept);
        expect(await contactOf(pair.kept)).toMatchObject({ email: address, by: 'code' });
      }
      const sub = `sub-${randomUUID()}`;
      const claim = (): Promise<string | null> =>
        claimPerson(pool, { sub, email: address, locale: 'en' });
      expect(await claim(), by).toBe(pair.kept);
      // The next sign-in finds them by the account and writes the same address.
      expect(await claim(), by).toBe(pair.kept);
      expect(await contactOf(pair.kept)).toMatchObject({ email: address, sub, by: 'provider' });
      expect(await contactOf(pair.merged)).toMatchObject({ verified: false, sub: null });
    }
  });

  test('someone signed in proves an address for themselves, and not one of another person', async () => {
    const own = await seedPerson(world, { accountSub: `sub-${randomUUID()}` });
    const address = newAddress('own');
    const browser = browserOf();
    await ask(address, browser);
    expect(await take(address, browser, await codeTo(address), { own })).toEqual({
      outcome: 'right',
      person: own,
      pass: undefined,
    });
    expect(await contactOf(own)).toMatchObject({ email: address, by: 'code' });
    const theirs = newAddress('theirs');
    await proven(theirs);
    await ask(theirs, browser);
    expect(await take(theirs, browser, await codeTo(theirs), { own })).toEqual({ outcome: 'held' });
  });

  test('an account whose provider holds the address finds the person of the code by itself', async () => {
    const address = newAddress('later.account');
    const { person } = await proven(address);
    const sub = `sub-${randomUUID()}`;
    const claim = (more: { email?: string; byLink?: boolean } = {}): Promise<string | null> =>
      claimPerson(pool, { sub, email: address, locale: 'en', ...more });
    // Not by a link, which proves nothing of an account's address.
    expect(await claim({ byLink: true })).toBeNull();
    expect(await claim({ email: newAddress('another') })).toBeNull();
    expect(await claim()).toBe(person);
    expect(await contactOf(person)).toMatchObject({ sub, by: 'provider' });
  });

  test('an imported person found by a code and then by an account gets their Alumni roles then', async () => {
    const address = newAddress('alumna');
    const person = await seedPerson(world, { source: 'imported', email: address, verified: false });
    const past = await seedSeason(world);
    await asAdmin(world, (client) =>
      withContext(client, madeFor(world.staff, 'seasons.manage', []), async (inner) => {
        await inner.query('alter table season disable trigger season_guard');
        await inner.query(`update season set state = 'archived' where id = $1`, [past.id]);
        await inner.query('alter table season enable always trigger season_guard');
      }),
    );
    await adminRows(
      world,
      'insert into participation (person_id, season_id) values ($1, $2) returning id',
      [person, past.id],
    );
    const roles = (): Promise<number> =>
      adminCount(
        world,
        `select count(*) as n from role_assignment where person_id = $1 and role = 'alumni'`,
        [person],
      );
    await proven(address);
    expect(await roles()).toBe(0);
    await claimPerson(pool, { sub: `sub-${randomUUID()}`, email: address, locale: 'en' });
    expect(await roles()).toBe(1);
  });
});

describe('rules 7 and 8: the pass and the account', () => {
  test('a pass names its person for a day, by its hash alone, until it is left', async () => {
    const { person, pass } = await proven(newAddress('pass'));
    expect(await passPerson(pool, pass)).toBe(person);
    expect(await passPerson(pool, randomBytes(32).toString('base64url'))).toBeUndefined();
    expect(await passPerson(pool, 'no token')).toBeUndefined();
    expect(await plainValuesInDatabase(world, [pass])).toEqual([]);

    const other = await proven(newAddress('pass.old'));
    await adminRows(
      world,
      `update applicant_pass set created_at = created_at - interval '25 hours',
              ends_at = ends_at - interval '25 hours' where person_id = $1 returning id`,
      [other.person],
    );
    expect(await passPerson(pool, other.pass)).toBeUndefined();

    await leavePass(pool, pass);
    expect(await passPerson(pool, pass)).toBeUndefined();
  });

  test('a suspension and a withdrawal by staff end it; the person’s own withdrawal does not', async () => {
    const one = await proven(newAddress('ends.suspended'));
    await adminRows(
      world,
      'update person set suspended_at = now(), suspended_by = $2 where id = $1 returning id',
      [one.person, world.staff],
    );
    expect(await passPerson(pool, one.pass)).toBeUndefined();

    const withdraw = `update application set status = 'withdrawn', withdrawn_at = now(),
                             version = version + 1 where id = $1`;
    const two = await proven(newAddress('ends.staff'));
    const byStaff = await send(two.person);
    await asApp(world, madeFor(world.staff, 'applications.decide', [season.id]), (client) =>
      client.query(withdraw, [byStaff.application]),
    );
    expect(await passPerson(pool, two.pass)).toBeUndefined();

    const three = await proven(newAddress('ends.self'));
    const bySelf = await send(three.person);
    await asApp(
      world,
      { actor: { person: three.person, permissions: [], regions: [], seasons: [], teams: [] } },
      (client) => client.query(withdraw, [bySelf.application]),
    );
    expect(await passPerson(pool, three.pass)).toBe(three.person);
  });

  test('no function answers outside the context, and app_rw reads neither table', async () => {
    const { pass } = await proven(newAddress('context'));
    const hash = randomBytes(32);
    for (const call of [
      () =>
        asAppWithoutContext(world, (client) =>
          client.query(`select applicant_code_ask('enter', null, $1, $1, $1, $1)`, [hash]),
        ),
      () =>
        asAppWithoutContext(world, (client) =>
          client.query(`select * from applicant_pass_tie($1, 'someone')`, [hash]),
        ),
      () => asAppWithoutContext(world, (client) => client.query('select * from applicant_code')),
      () => asAppWithoutContext(world, (client) => client.query('select * from applicant_pass')),
      () =>
        asAppWithoutContext(world, (client) =>
          client.query('select person_alumni_roles($1)', [randomUUID()]),
        ),
    ]) {
      expect((await databaseRefusalOf(call())).code).toBe(INSUFFICIENT_PRIVILEGE);
    }
    const found = await asAppWithoutContext(world, (client) =>
      client.query<{ person: string | null }>(
        `select applicant_pass_person(sha256(convert_to($1, 'UTF8'))) as person`,
        [pass],
      ),
    );
    expect(found.rows).toEqual([{ person: null }]);
  });

  test('tying gives the person the account, once, ends their passes and gives no role', async () => {
    const { person, pass } = await proven(newAddress('tie'));
    const again = await proven(newAddress('tie.other'));
    const sub = `sub-${randomUUID()}`;
    expect(await tieAccount(pool, { pass, sub })).toBe('tied');
    expect(await adminRow(world, 'select account_sub from person where id = $1', [person])).toEqual(
      { account_sub: sub },
    );
    expect(await passPerson(pool, pass)).toBeUndefined();
    expect(await tieAccount(pool, { pass, sub })).toBe('closed');
    expect(
      await adminCount(world, 'select count(*) as n from role_assignment where person_id = $1', [
        person,
      ]),
    ).toBe(0);
    expect(
      await adminRows(
        world,
        `select actor_system, fields from audit_event
          where action = 'person.tie_account' and entity_id = $1`,
        [person],
      ),
    ).toEqual([{ actor_system: 'applicant-code', fields: ['account_sub'] }]);

    // The person has an account now: another one is refused, by a pass of a later code.
    const later = await adminRow<{ email: string }>(
      world,
      'select email from person_contact where person_id = $1',
      [person],
    );
    const { pass: second } = await proven(later.email);
    expect(await tieAccount(pool, { pass: second, sub: `sub-${randomUUID()}` })).toBe(
      'has-account',
    );

    // The account is another person's with nothing of their own: it is taken from them.
    expect(await tieAccount(pool, { pass: again.pass, sub })).toBe('tied');
    expect(await adminRow(world, 'select account_sub from person where id = $1', [person])).toEqual(
      { account_sub: null },
    );
  });

  test('the account of another person with records is refused', async () => {
    const theirs = `sub-${randomUUID()}`;
    const { person } = await proven(newAddress('records'));
    await send(person);
    await adminRows(world, 'update person set account_sub = $2 where id = $1 returning id', [
      person,
      theirs,
    ]);
    const { pass } = await proven(newAddress('records.other'));
    expect(await tieAccount(pool, { pass, sub: theirs })).toBe('other-person');
    expect(await passPerson(pool, pass)).toBeDefined();
  });

  /** One row of each table that makes someone a person with records; `$1` is the person, `$2` the season. */
  const RECORDS: Readonly<Record<string, string>> = {
    calendar_feed_token: `insert into calendar_feed_token (person_id, token_hash)
      values ($1::uuid, sha256(convert_to($1::uuid::text, 'UTF8')))`,
    chat_reset_request: `insert into chat_reset_request (person_id, requested_by) values ($1, $1)`,
    chat_ticket: `insert into chat_ticket (person_id, digest)
      values ($1::uuid, sha256(convert_to($1::uuid::text, 'UTF8')))`,
    chat_unread: `insert into chat_unread (person_id, unread) values ($1, 1)`,
    consent: `insert into consent (person_id, kind, text_ref, locale, given, given_by)
      values ($1, 'newsletter', 'text:consent.newsletter@0123456789abcdef', 'en', true, 'self')`,
    data_export: `insert into data_export (person_id, made_by, expires_at, file, entries)
      values ($1, $2, now() + interval '7 days', decode(repeat('50', 22), 'hex'), 1)`,
    data_request: `insert into data_request (person_id, kind) values ($1, 'erasure')`,
    erasure: `insert into erasure (person_id, decided_by) values ($1, $2)`,
    newsletter_subscription: `insert into newsletter_subscription (email, source, person_id)
      values ($1::uuid::text || '@example.org', 'box', $1::uuid)`,
    participation: `insert into participation (person_id, season_id) values ($1, $2)`,
    push_subscription: `insert into push_subscription (person_id, endpoint, p256dh, auth, locale)
      values ($1::uuid, 'https://fcm.googleapis.com/fcm/send/' || $1::uuid::text, 'B' || repeat('A', 86),
        repeat('A', 22), 'en')`,
    role_assignment: `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, revoked_at)
      values ($1, 'alumni', 'season', $2, now() - interval '2 days', now())`,
    role_invitation: `insert into role_invitation (token_hash, address_hash, masked, role, scope_type, season_id,
        invited_by, expires_at)
      values (sha256(convert_to($1::uuid::text, 'UTF8')), sha256('address'), 's…@example.org', 'coordinator',
        'season', $2, $1::uuid, now() + interval '7 days')`,
    testimonial: `insert into testimonial (author_id, season_id, name, quote, original_locale)
      values ($1, $2, 'Ada', '{"en":"An invented testimonial."}', 'en')`,
  };

  test.each(Object.entries(RECORDS))(
    'an account whose person has a row in %s is not taken from them',
    async (table, insert) => {
      const sub = `sub-${randomUUID()}`;
      const theirs = await seedPerson(world, { accountSub: sub });
      const { pass } = await proven(newAddress('holds'));
      await asAdmin(world, (client) =>
        client.query(
          insert,
          insert.includes('$2')
            ? [theirs, ['erasure', 'data_export'].includes(table) ? world.staff : season.id]
            : [theirs],
        ),
      );
      expect(await tieAccount(pool, { pass, sub })).toBe('other-person');
      expect(
        await adminRow(world, 'select account_sub as sub from person where id = $1', [theirs]),
      ).toEqual({ sub });
    },
  );

  test('an account whose person uploaded a file of an application is not taken from them', async () => {
    const sub = `sub-${randomUUID()}`;
    const theirs = await seedPerson(world, { accountSub: sub });
    const applicant = await proven(newAddress('file.of'));
    await send(applicant.person);
    await adminRows(
      world,
      `with stored as (
         insert into media_asset (kind, content_type, hash, byte_size, state)
         values ('pdf', 'application/pdf', repeat('a', 64), 5, 'ready') returning id
       )
       insert into document (application_id, asset_id, uploaded_by, name)
       select a.id, stored.id, $2, 'an-invented-file.pdf'
         from application a, stored where a.person_id = $1 returning id`,
      [applicant.person, theirs],
    );
    const { pass } = await proven(newAddress('file.holds'));
    expect(await tieAccount(pool, { pass, sub })).toBe('other-person');
  });

  test('an account whose person had a duplicate folded into them is not taken from them', async () => {
    // Only the participations of a duplicate move: what it holds beside them hangs on it, and is theirs.
    const sub = `sub-${randomUUID()}`;
    const theirs = await seedPerson(world, { source: 'imported', accountSub: sub });
    const duplicate = await seedPerson(world, { source: 'imported' });
    await asApp(world, everywhere('applications.decide'), (client) =>
      mergePerson(client, { person: duplicate, into: theirs }),
    );
    const { pass } = await proven(newAddress('folded'));
    expect(await tieAccount(pool, { pass, sub })).toBe('other-person');
  });
});

/** The answers to the standard questions, as the page posts them. */
const ANSWERS = {
  [Q_SHORT]: 'An invented short answer',
  [Q_CHOICE]: optionKey(1),
  [Q_SENSITIVE]: 'An invented sensitive answer',
};

function input(changes: Record<string, unknown> = {}): OneInput {
  return { fields: { ...SHORT, ...changes }, answers: ANSWERS, files: new Set() };
}

async function send(
  person: string,
  more: { changes?: Record<string, unknown>; submission?: string; definition?: string } = {},
): ReturnType<typeof sendOne> {
  const texts = await consentRefs(pool, 'en');
  return sendOne(pool, world.ring, {
    person,
    season: season.id,
    input: input(more.changes),
    files: [],
    shown: 'en',
    texts,
    settings: sendSettings(),
    submission: more.submission ?? randomUUID(),
    definition: more.definition ?? season.definition,
  });
}

describe('the application made and sent in one go', () => {
  test('one row, sent, with its sealed answers, its four consents, its events and its message', async () => {
    const address = newAddress('one.go');
    const { person } = await proven(address);
    const sent = await send(person, {
      changes: {
        'medical.hasNeeds': 'yes',
        'medical.needs': 'An invented allergy',
        experienceKinds: ['camps'],
        tripsBefore: 'one',
      },
    });
    expect(sent.state).toBe('sent');
    const row = await adminRow<Record<string, unknown>>(
      world,
      `select status, minor, core, person_id::text as person,
              (select count(*)::int from consent c where c.application_id = a.id) as consents,
              (select array_agg(kind order by created_at, id) from application_event e
                where e.application_id = a.id) as events
         from application a where id = $1`,
      [sent.application],
    );
    expect(row).toMatchObject({ status: 'submitted', minor: false, person, consents: 4 });
    expect(row['core']).toMatchObject({
      givenName: 'Ana',
      birthDate: '1996-03-05',
      phone: '+40722123456',
      experienceKinds: ['camps'],
      tripsBefore: 'one',
      emergency: { relationship: 'parent' },
    });
    expect(await plainValuesInDatabase(world, ['An invented allergy', 'Andrei Example'])).toEqual(
      [],
    );
    expect(
      await adminCount(
        world,
        `select count(*) as n from email_outbox where recipient = $1 and kind = 'application.received'`,
        [address],
      ),
    ).toBe(1);
  });

  test('a second sending opens the one that exists; the same submission is the same sending', async () => {
    const { person } = await proven(newAddress('twice'));
    const submission = randomUUID();
    const first = await send(person, { submission });
    expect(await send(person, { submission })).toMatchObject({
      state: 'sent',
      application: first.application,
    });
    expect(await send(person)).toMatchObject({ state: 'exists', application: first.application });
    expect(
      await adminCount(world, 'select count(*) as n from application where person_id = $1', [
        person,
      ]),
    ).toBe(1);
  });

  test('a refusal leaves nothing: no row, no answer, no consent, no message', async () => {
    const { person } = await proven(newAddress('refused'));
    const before = await holdings();
    const refused = await applyErrorOf(send(person, { changes: { church: '' } }));
    expect(refused.code).toBe('invalid');
    expect(refused.fields).toEqual([{ field: 'church', code: 'required' }]);
    expect((await applyErrorOf(send(person, { definition: randomUUID() }))).code).toBe(
      'form-changed',
    );
    expect(await holdings()).toEqual(before);
  });

  test("a minor's guardian is asked, by the email typed in the one field", async () => {
    const { person } = await proven(newAddress('minor'));
    const guardian = newAddress('guardian');
    const sent = await send(person, {
      changes: {
        'birthDate.year': '2012',
        'guardian.name': 'Elena Example',
        'guardian.relationship': 'mother',
        'guardian.reach': guardian,
        'guardian.locale': 'ro',
      },
    });
    expect(
      await adminCount(
        world,
        'select count(*) as n from guardian_consent_request where application_id = $1',
        [sent.application],
      ),
    ).toBe(1);
    expect(
      await adminRow(world, 'select minor from application where id = $1', [sent.application]),
    ).toEqual({ minor: true });
  });

  test('an edit is one write with one event of what changed, and keeps a sealed group left empty', async () => {
    const { person } = await proven(newAddress('edit'));
    const { application } = await send(person);
    const texts = await consentRefs(pool, 'en');
    const version = async (): Promise<number> =>
      (
        await adminRow<{ version: number }>(
          world,
          'select version from application where id = $1',
          [application],
        )
      ).version;
    const edit = async (at: number, changes: Record<string, unknown>): Promise<unknown> =>
      editOne(pool, world.ring, {
        person,
        season: season.id,
        application,
        version: at,
        input: { ...input(changes), answers: { [Q_SHORT]: ANSWERS[Q_SHORT] } },
        files: [],
        shown: 'en',
        texts,
        settings: sendSettings(),
        secret: world.secret,
      });
    const drawn = await version();
    await edit(drawn, { city: 'Orasul Exemplu', 'pastor.name': '', 'pastor.reach': '' });
    expect(await version()).toBe(drawn + 1);
    const events = await adminRows(
      world,
      `select fields from application_event where application_id = $1 and kind = 'edited'`,
      [application],
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.['fields']).toContain('city');
    expect(events[0]?.['fields']).not.toContain('pastor');
    expect((await applyErrorOf(edit(drawn, {}))).code).toBe('stale');

    await adminRows(
      world,
      `update application set status = 'in_review', version = version + 1 where id = $1 returning id`,
      [application],
    );
    expect((await applyErrorOf(edit(drawn + 2, {}))).code).toBe('not-editable');
  });
});

describe('what the lifecycle does with a code and a pass', () => {
  test('the daily run removes the codes of a day ago and the passes that ended, and keeps the others', async () => {
    const address = newAddress('retention');
    await ask(address, browserOf());
    await age(address, 'any', 25 * 60);
    const live = await proven(newAddress('retention.live'));
    const left = await proven(newAddress('retention.left'));
    await leavePass(pool, left.pass);
    const worker = createPool(world.database.urls.worker, 1);
    try {
      const runs = await withContext(worker, { system: 'retention' }, applyRetention);
      expect(runs.find(({ rule }) => rule === 'applicant_code')?.removed).toBeGreaterThanOrEqual(2);
    } finally {
      await worker.end();
    }
    const old = `select count(*) as n from applicant_code where created_at < now() - interval '1 day'`;
    expect(await adminCount(world, old)).toBe(0);
    expect(await passPerson(pool, live.pass)).toBe(live.person);
    expect(
      await adminCount(world, 'select count(*) as n from applicant_pass where person_id = $1', [
        left.person,
      ]),
    ).toBe(0);
    expect(await adminCount(world, 'select count(*) as n from applicant_code')).toBeGreaterThan(0);
  });

  async function retention(): Promise<void> {
    const worker = createPool(world.database.urls.worker, 1);
    try {
      await withContext(worker, { system: 'retention' }, applyRetention);
    } finally {
      await worker.end();
    }
  }

  test('the message of a code goes a day after it ended, with the address nobody proved; others stay', async () => {
    const old = newAddress('never.proven');
    const queued = newAddress('still.queued');
    const recent = newAddress('sent.today');
    for (const address of [old, queued, recent]) await ask(address, browserOf());
    const sent = `update email_outbox set state = 'sent', sent_at = now(), provider_id = id::text
                   where recipient = any ($1) returning id`;
    await adminRows(world, sent, [[old, recent]]);
    await adminRows(
      world,
      `update email_outbox set created_at = now() - interval '25 hours' where recipient = any ($1)
       returning id`,
      [[old, queued]],
    );
    await retention();
    expect(
      await adminRows(
        world,
        'select recipient from email_outbox where recipient = any ($1) order by recipient',
        [[old, queued, recent]],
      ),
    ).toEqual([{ recipient: recent }, { recipient: queued }]);
  });

  test('a person of a code for whom nothing followed goes after a day; one who applied, one with an account or suspended, and one of today stay', async () => {
    const made = {
      left: await proven(newAddress('orphan')),
      applied: await proven(newAddress('orphan.applied')),
      account: await proven(newAddress('orphan.account')),
      suspended: await proven(newAddress('orphan.suspended')),
      today: await proven(newAddress('orphan.today')),
      // A row that names them without being theirs: the foreign key keeps them, and the run goes on.
      named: await proven(newAddress('orphan.named')),
    };
    await send(made.applied.person);
    const change = (text: string, values: unknown[]): Promise<unknown> =>
      adminRows(world, `${text} returning id`, values);
    await change('update person set account_sub = $2 where id = $1', [
      made.account.person,
      `sub-${randomUUID()}`,
    ]);
    await change('update person set suspended_at = now(), suspended_by = $2 where id = $1', [
      made.suspended.person,
      world.staff,
    ]);
    const duplicate = await seedPerson(world, { source: 'imported' });
    await change('update person set merged_into = $2, merged_at = now() where id = $1', [
      duplicate,
      made.named.person,
    ]);
    const old = Object.entries(made)
      .filter(([name]) => name !== 'today')
      .map(([, { person }]) => person);
    await change(`update person set created_at = now() - interval '25 hours' where id = any ($1)`, [
      old,
    ]);
    const standing = async (): Promise<string[]> => {
      const rows = await adminRows<{ id: string }>(world, 'select id::text as id from person');
      return Object.entries(made)
        .filter(([, { person }]) => rows.some(({ id }) => id === person))
        .map(([name]) => name);
    };
    // The pass of a day still opens what there is to finish.
    await retention();
    expect(await standing()).toEqual(Object.keys(made));
    await change(
      `update applicant_pass set created_at = created_at - interval '25 hours',
              ends_at = ends_at - interval '25 hours' where person_id = any ($1)`,
      [old],
    );
    await retention();
    expect(await standing()).toEqual(['applied', 'account', 'suspended', 'today', 'named']);
    expect(
      await adminCount(
        world,
        `select count(*) as n from audit_event where action = 'person.retention' and entity_id = $1`,
        [made.left.person],
      ),
    ).toBe(1);
  });
});
