/**
 * Acceptance test 11 of docs/slices/P1-12.md (decision 2): `claim_person`, through `claimPerson` and as the
 * database's function. It links the person of an account by its `sub` and brings their verified address up
 * to date; links the one imported person who holds the address; with two such people links neither and
 * makes a new person; makes a person when names are given and answers null without them; and refuses an
 * address another person holds verified with 23505 and the constraint's name, never the address.
 *
 * The function is called by `app_rw` with no context: the person is not known yet (P-134).
 */
import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { claimPerson } from '../src/person.ts';
import {
  LONG_TIMEOUT,
  UNIQUE_VIOLATION,
  type World,
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asAppWithoutContext,
  databaseRefusalOf,
  everythingIn,
  makeWorld,
  newAddress,
  rejectionOf,
  seedPerson,
} from './support.ts';

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

function newSub(): string {
  return `example-sub-${randomBytes(6).toString('hex')}`;
}

interface Claim {
  sub: string;
  email: string;
  givenName?: string;
  familyName?: string;
  locale?: 'en' | 'ro' | 'es';
}

function claim(input: Claim): Promise<string | null> {
  return asAppWithoutContext(world, (client) =>
    claimPerson(client, {
      sub: input.sub,
      email: input.email,
      ...(input.givenName === undefined ? {} : { givenName: input.givenName }),
      ...(input.familyName === undefined ? {} : { familyName: input.familyName }),
      locale: input.locale ?? 'en',
    }),
  );
}

interface ContactRow extends Record<string, unknown> {
  email: string;
  verified: boolean;
  fresh: boolean;
}

/** The contact row of a person: its address, whether it is verified, and whether that was in the last minute. */
function contactOf(person: string): Promise<ContactRow> {
  return adminRow<ContactRow>(
    world,
    `select email, verified_at is not null as verified,
            coalesce(verified_at > now() - interval '1 minute', false) as fresh
       from person_contact where person_id = $1`,
    [person],
  );
}

function peopleWithSub(sub: string): Promise<number> {
  return adminCount(world, `select count(*) as n from person where account_sub = $1`, [sub]);
}

describe('test 11: claim_person links the person of an account by its sub', () => {
  test('gives the person whose account_sub is the sub, and makes no other', async () => {
    const sub = newSub();
    const email = newAddress('linked');
    const person = await seedPerson(world, { accountSub: sub, email, verified: true });
    const before = await adminCount(world, `select count(*) as n from person`);

    await expect(claim({ sub, email, givenName: 'Other', familyName: 'Example' })).resolves.toBe(
      person,
    );

    expect(await adminCount(world, `select count(*) as n from person`)).toBe(before);
    expect(await peopleWithSub(sub)).toBe(1);
    // Names given at a later sign-in do not rename the person.
    const row = await adminRow<{ given_name: string }>(
      world,
      `select given_name from person where id = $1`,
      [person],
    );
    expect(row.given_name).toBe('Ana');
  });

  test('brings the verified address up to date when the account now has another', async () => {
    const sub = newSub();
    const old = newAddress('old');
    const person = await seedPerson(world, { accountSub: sub, email: old, verified: true });
    await adminRows(
      world,
      `update person_contact set verified_at = now() - interval '30 days' where person_id = $1`,
      [person],
    );
    const now = newAddress('new');

    await expect(claim({ sub, email: now })).resolves.toBe(person);

    const contact = await contactOf(person);
    expect(contact.email).toBe(now);
    expect(contact.verified).toBe(true);
    expect(contact.fresh).toBe(true);
  });

  test('verifies the address of a linked person whose address was not verified', async () => {
    const sub = newSub();
    const email = newAddress('unverified');
    const person = await seedPerson(world, { accountSub: sub, email, verified: false });

    await expect(claim({ sub, email })).resolves.toBe(person);

    const contact = await contactOf(person);
    expect(contact.email).toBe(email);
    expect(contact.verified).toBe(true);
    expect(contact.fresh).toBe(true);
  });

  test('gives a contact row to a linked person who had none', async () => {
    const sub = newSub();
    const person = await seedPerson(world, { accountSub: sub });
    const email = newAddress('first');

    await expect(claim({ sub, email })).resolves.toBe(person);

    const contact = await contactOf(person);
    expect(contact.email).toBe(email);
    expect(contact.verified).toBe(true);
  });
});

describe('test 11: claim_person and imported people', () => {
  test('links the one imported person without an account whose address is the email', async () => {
    const email = newAddress('imported');
    const imported = await seedPerson(world, {
      source: 'imported',
      email,
      verified: false,
      givenName: 'Maria',
    });
    const sub = newSub();

    await expect(claim({ sub, email, givenName: 'Ana', familyName: 'Example' })).resolves.toBe(
      imported,
    );

    const row = await adminRow<{ account_sub: string | null; source: string; given_name: string }>(
      world,
      `select account_sub, source, given_name from person where id = $1`,
      [imported],
    );
    expect(row.account_sub).toBe(sub);
    expect(row.source).toBe('imported');
    expect(row.given_name).toBe('Maria');
    expect(await peopleWithSub(sub)).toBe(1);
    const contact = await contactOf(imported);
    expect(contact.email).toBe(email);
    expect(contact.verified).toBe(true);
  });

  test('links an imported person also when no names are given', async () => {
    const email = newAddress('imported-no-names');
    const imported = await seedPerson(world, { source: 'imported', email, verified: false });
    const sub = newSub();

    await expect(claim({ sub, email })).resolves.toBe(imported);
    expect(await peopleWithSub(sub)).toBe(1);
  });

  test('does not link an imported person who already has an account', async () => {
    const email = newAddress('imported-taken');
    const taken = await seedPerson(world, {
      source: 'imported',
      accountSub: newSub(),
      email,
      verified: false,
    });
    const sub = newSub();

    const claimed = await claim({ sub, email, givenName: 'Elena', familyName: 'Example' });

    expect(claimed).not.toBeNull();
    expect(claimed).not.toBe(taken);
    const row = await adminRow<{ source: string }>(
      world,
      `select source from person where id = $1`,
      [claimed],
    );
    expect(row.source).toBe('self');
  });

  test('with two imported people holding the address, links neither and makes a new person', async () => {
    const email = newAddress('shared');
    const first = await seedPerson(world, {
      source: 'imported',
      email,
      verified: false,
      givenName: 'Maria',
    });
    const second = await seedPerson(world, {
      source: 'imported',
      email,
      verified: false,
      givenName: 'Elena',
    });
    const sub = newSub();

    const claimed = await claim({
      sub,
      email,
      givenName: 'Ioana',
      familyName: 'Example',
      locale: 'ro',
    });

    expect(claimed).not.toBeNull();
    expect([first, second]).not.toContain(claimed);
    const linked = await adminRows<{ id: string; account_sub: string | null }>(
      world,
      `select id, account_sub from person where id = any ($1::uuid[]) order by id`,
      [[first, second]],
    );
    expect(linked.map((row) => row.account_sub)).toEqual([null, null]);
    const made = await adminRow<{
      source: string;
      account_sub: string;
      given_name: string;
      family_name: string;
    }>(world, `select source, account_sub, given_name, family_name from person where id = $1`, [
      claimed,
    ]);
    expect(made).toEqual({
      source: 'self',
      account_sub: sub,
      given_name: 'Ioana',
      family_name: 'Example',
    });
    if (claimed === null) throw new Error('no person');
    const contact = await contactOf(claimed);
    expect(contact.email).toBe(email);
    expect(contact.verified).toBe(true);
  });

  test('with two imported people holding the address and no names, answers null and links neither', async () => {
    const email = newAddress('shared-no-names');
    const first = await seedPerson(world, { source: 'imported', email, verified: false });
    const second = await seedPerson(world, { source: 'imported', email, verified: false });
    const sub = newSub();

    await expect(claim({ sub, email })).resolves.toBeNull();

    expect(await peopleWithSub(sub)).toBe(0);
    expect(
      await adminCount(
        world,
        `select count(*) as n from person where id = any ($1::uuid[]) and account_sub is not null`,
        [[first, second]],
      ),
    ).toBe(0);
  });
});

describe('test 11: claim_person makes a person only with names', () => {
  test('makes a person of source self, linked to the sub, with the address verified and the language given', async () => {
    const sub = newSub();
    const email = newAddress('new');

    const claimed = await claim({
      sub,
      email,
      givenName: 'Ana',
      familyName: 'Example',
      locale: 'es',
    });

    expect(claimed).not.toBeNull();
    const made = await adminRow<{
      source: string;
      account_sub: string;
      given_name: string;
      family_name: string;
      locale: string;
    }>(
      world,
      `select source, account_sub, given_name, family_name, locale from person where id = $1`,
      [claimed],
    );
    expect(made).toEqual({
      source: 'self',
      account_sub: sub,
      given_name: 'Ana',
      family_name: 'Example',
      locale: 'es',
    });
    if (claimed === null) throw new Error('no person');
    const contact = await contactOf(claimed);
    expect(contact).toEqual({ email, verified: true, fresh: true });
  });

  test('answers null without names, and writes no person and no contact', async () => {
    const sub = newSub();
    const email = newAddress('nameless');

    await expect(claim({ sub, email })).resolves.toBeNull();
    await expect(claim({ sub, email, givenName: 'Ana' })).resolves.toBeNull();
    await expect(claim({ sub, email, givenName: '', familyName: '' })).resolves.toBeNull();

    expect(await peopleWithSub(sub)).toBe(0);
    expect(
      await adminCount(world, `select count(*) as n from person_contact where email = $1`, [email]),
    ).toBe(0);
  });

  test('a second claim of the same account gives the person made by the first', async () => {
    const sub = newSub();
    const email = newAddress('twice');

    const first = await claim({ sub, email, givenName: 'Ana', familyName: 'Example' });
    const second = await claim({ sub, email, givenName: 'Ana', familyName: 'Example' });

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(await peopleWithSub(sub)).toBe(1);
  });
});

describe('test 11: claim_person refuses an address another person holds verified', () => {
  test('refuses it through claimPerson for a new account, makes no person, and names no address', async () => {
    const held = newAddress('held');
    await seedPerson(world, { accountSub: newSub(), email: held, verified: true });
    const sub = newSub();

    const error = await applyErrorOf(
      claim({ sub, email: held, givenName: 'Ana', familyName: 'Example' }),
    );

    // The database's refusal is replaced by the module's own: `email-held`, carrying none of the driver's
    // fields.
    expect(error.code).toBe('email-held');
    expect(everythingIn(error)).not.toContain(UNIQUE_VIOLATION);
    expect(everythingIn(error)).not.toContain('person_contact_verified_email');
    expect(everythingIn(error)).not.toContain(held);
    expect(everythingIn(error)).not.toContain(held.slice(0, held.indexOf('@')));
    expect(await peopleWithSub(sub)).toBe(0);
  });

  test('refuses it for a linked person moving to the held address, and leaves their own address as it was', async () => {
    const held = newAddress('held-linked');
    await seedPerson(world, { accountSub: newSub(), email: held, verified: true });
    const sub = newSub();
    const mine = newAddress('mine');
    const person = await seedPerson(world, { accountSub: sub, email: mine, verified: true });

    const error = await rejectionOf(claim({ sub, email: held }));

    expect(everythingIn(error)).not.toContain(held);
    const contact = await contactOf(person);
    expect(contact.email).toBe(mine);
  });

  test('the function itself answers 23505 with the constraint name, and neither the message nor the detail holds the address', async () => {
    const held = newAddress('held-sql');
    await seedPerson(world, { accountSub: newSub(), email: held, verified: true });
    const sub = newSub();

    const refusal = await databaseRefusalOf(
      asAppWithoutContext(world, (client) =>
        client.query(`select claim_person($1, $2, $3, $4, $5)`, [
          sub,
          held,
          'Ana',
          'Example',
          'en',
        ]),
      ),
    );

    expect(refusal.code).toBe(UNIQUE_VIOLATION);
    expect(refusal.constraint).toBe('person_contact_verified_email');
    expect(refusal.text).not.toContain(held);
    expect(refusal.text).not.toContain(held.slice(0, held.indexOf('@')));
    expect(await peopleWithSub(sub)).toBe(0);
  });

  test('an address held but not verified by another person is not refused', async () => {
    const typed = newAddress('typed');
    const other = await seedPerson(world, { email: typed, verified: false, source: 'staff' });
    const sub = newSub();

    const claimed = await claim({ sub, email: typed, givenName: 'Ana', familyName: 'Example' });

    expect(claimed).not.toBeNull();
    expect(claimed).not.toBe(other);
    if (claimed === null) throw new Error('no person');
    expect((await contactOf(claimed)).verified).toBe(true);
  });
});
