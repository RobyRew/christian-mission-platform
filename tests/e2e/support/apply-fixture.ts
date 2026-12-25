/**
 * What the browser test of the application needs around the page (docs/slices/P1-19.md): invented people, the
 * filling in of the form by its fields, and what the home database holds of an address: the code of the
 * queued message, the people and the applications.
 */
import { randomBytes } from 'node:crypto';

import type { Locator, Page } from '@playwright/test';

import { expect } from './fixtures.ts';
import { HOME_SEASON, withHomeAdmin } from './home-fixture.ts';
import { APP_ORIGIN } from './servers.ts';

/** The languages of the page. */
export type ApplyLocale = 'en' | 'ro' | 'es';

export const APPLY_PATH = `/apply/${HOME_SEASON.slug}`;
export const APPLICATIONS_PATH = '/applications';

/** One person who applies: a given name of their own, by which the database is searched, and an address. */
export interface Applicant {
  givenName: string;
  email: string;
  /** The year of birth: the seeded season starts in August 2027. */
  born: string;
}

/** The year of birth of an adult, and of someone of fifteen on the season's first day. */
export const BORN = { adult: '1994', minor: '2012' } as const;

/** Letters of its own for each name, so that a run never finds what an earlier one wrote. */
export function applicant(name: string, born: string = BORN.adult): Applicant {
  const letters = [...randomBytes(6)].map((byte) => String.fromCharCode(97 + (byte % 26))).join('');
  return {
    givenName: `${name}${letters}`,
    email: `${name.toLowerCase()}.${letters}@example.org`,
    born,
  };
}

/** The part of the page that holds one field, by the name it is posted under. */
export function field(page: Page, name: string): Locator {
  return page.locator(`[data-field="${name}"]`);
}

/** The control of a field, by its name. */
export function control(page: Page, name: string): Locator {
  return page.locator(`[name="${name}"]`);
}

/** Presses the chip, the segment or the tick of `value`: its label, which is what a person sees. */
export async function press(page: Page, name: string, value: string): Promise<void> {
  const input = page.locator(`input[name="${name}"][value="${value}"]`);
  await page.locator('label', { has: input }).click();
  await expect(input).toBeChecked();
}

/** Fills in "You". The number is typed with its `+`, and the country is left to follow it. */
export async function fillYou(page: Page, who: Applicant, country?: string): Promise<void> {
  await control(page, 'givenName').fill(who.givenName);
  await control(page, 'familyName').fill('Example');
  await control(page, 'email').fill(who.email);
  await control(page, 'phone').fill('+40 700 000 001');
  await control(page, 'birthDate.day').fill('14');
  await control(page, 'birthDate.month').selectOption('3');
  await control(page, 'birthDate.year').fill(who.born);
  if (country !== undefined) await control(page, 'country').selectOption(country);
  await control(page, 'city').fill('Example Town');
  await press(page, 'languages', 'ro');
  await press(page, 'languages', 'en');
}

/** Fills in the church, the help and the T-shirt. */
export async function fillChurch(page: Page): Promise<void> {
  await control(page, 'church').fill('Example Church');
  await control(page, 'pastor.name').fill('Pavel Example');
  await control(page, 'pastor.reach').fill('pastor@example.org');
  await page.locator('[data-field="helpDuring"] label').first().click();
  await press(page, 'tshirtSize', 'm');
  await page.locator('[data-field="tshirtFit"] label').first().click();
}

/** Fills in the emergency contact and a medical need. */
export async function fillSafety(page: Page): Promise<void> {
  await control(page, 'emergency.name').fill('Eva Example');
  await control(page, 'emergency.phone').fill('+40 700 000 002');
  await page.locator('[data-field="emergency.relationship"] label').first().click();
  await press(page, 'medical.hasNeeds', 'yes');
  await control(page, 'medical.needs').fill('An invented allergy to walnuts');
}

/** The rest: no children, the season's one required question, and the consents. */
export async function fillRest(page: Page): Promise<void> {
  await press(page, 'hasDependents', 'no');
  await press(page, 'q.qseedweeks1', 'oseedweek01');
  await control(page, 'consents.privacy').check();
  await control(page, 'consents.conduct').check();
  await press(page, 'consents.photo', 'no');
}

/** A parent's part, for someone under 18; `email` is where the request goes. */
export async function fillGuardian(page: Page, email: string): Promise<void> {
  await control(page, 'guardian.name').fill('Gina Example');
  await control(page, 'guardian.reach').fill(email);
  await page.locator('[data-field="guardian.relationship"] label').first().click();
  await press(page, 'guardian.locale', 'ro');
}

/** What the server takes for a machine's haste: a form sent less than two seconds after it was drawn. */
const HASTE_MS = 2_100;

/** Opens the form as someone new, and lets the two seconds pass that no person fills it in within. */
export async function openForm(page: Page, locale: ApplyLocale = 'en'): Promise<void> {
  const answer = await page.goto(`${APP_ORIGIN}${APPLY_PATH}?lang=${locale}`);
  expect(answer?.status()).toBe(200);
  await unhurried(page);
}

/** Waits as long as a person at least takes before a form just drawn is sent. */
export async function unhurried(page: Page): Promise<void> {
  await page.waitForTimeout(HASTE_MS);
}

/** The six digits of the last message to `address`; an earlier one is passed over by naming it. */
export async function codeMailedTo(address: string, not?: string): Promise<string> {
  let code: string | undefined;
  await expect(async () => {
    code = await withHomeAdmin(async (client) => {
      const found = await client.query<{ body_text: string }>(
        `select body_text from email_outbox where kind = 'applicant.code' and recipient = $1
          order by created_at desc limit 1`,
        [address],
      );
      return /\b[0-9]{6}\b/.exec(found.rows[0]?.body_text ?? '')?.[0];
    });
    expect(code).toBeDefined();
    expect(code).not.toBe(not);
  }).toPass({ timeout: 10_000 });
  return code ?? '';
}

/** Six digits that are not `code`. */
export function otherThan(code: string): string {
  return code === '000000' ? '111111' : '000000';
}

/** What the database holds of someone who applies: the people of the name, the address, the applications. */
export async function footprint(who: Applicant): Promise<{
  people: number;
  contacts: number;
  applications: string[];
}> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{ people: number; contacts: number; statuses: string[] }>(
      `select (select count(*)::int from person where given_name = $1) as people,
              (select count(*)::int from person_contact where email = $2) as contacts,
              (select coalesce(array_agg(a.status::text order by a.created_at), '{}') from application a
                 join person p on p.id = a.person_id where p.given_name = $1) as statuses`,
      [who.givenName, who.email],
    );
    const [row] = rows;
    if (row === undefined) throw new Error('The database gave no row');
    return { people: row.people, contacts: row.contacts, applications: row.statuses };
  });
}

/** Nothing of an address is kept before it is proven (rule 3). */
export const NOTHING = { people: 0, contacts: 0, applications: [] } as const;

/** The core answers of the application of a person of this name, and the account of the person. */
export async function applicationOf(
  who: Applicant,
): Promise<{ core: Record<string, unknown>; account: string | null; minor: boolean }> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{
      core: Record<string, unknown>;
      account: string | null;
      minor: boolean;
    }>(
      `select a.core, a.minor, p.account_sub as account
         from application a join person p on p.id = a.person_id where p.given_name = $1`,
      [who.givenName],
    );
    const [row] = rows;
    if (row === undefined) throw new Error('The person has no application');
    return row;
  });
}

/** How many messages of a kind are queued to an address. */
export async function mailsTo(address: string, kind: string): Promise<number> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{ sent: number }>(
      `select count(*)::int as sent from email_outbox where recipient = $1 and kind = $2`,
      [address, kind],
    );
    return rows[0]?.sent ?? 0;
  });
}

/** Takes an account from the person it was tied to, so that the next run finds it as an account of nobody. */
export async function freeAccount(sub: string): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('update person set account_sub = null where account_sub = $1', [sub]);
  });
}

/**
 * Runs `work` while the season takes nobody younger than its stated age, and takes that away again. The lowest age is
 * a staff value (docs/slices/P1-22.md, P-297), so the seed holds none: the one set here is the age the site says.
 */
export async function withLowestAge(work: () => Promise<void>): Promise<void> {
  const clear = 'delete from season_lowest_age where season_id = $1';
  await withHomeAdmin(async (client) => {
    await client.query(clear, [HOME_SEASON.id]);
    await client.query(
      `insert into season_lowest_age (season_id, age) select id, stated_age from season where id = $1`,
      [HOME_SEASON.id],
    );
  });
  try {
    await work();
  } finally {
    await withHomeAdmin((client) => client.query(clear, [HOME_SEASON.id]));
  }
}

/** Suspends the person of this name, as a System Admin of the seed; their passes end with it. */
export async function suspend(who: Applicant): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update person set suspended_at = now(),
              suspended_by = (select person_id from role_assignment where role = 'system_admin' limit 1)
        where given_name = $1`,
      [who.givenName],
    );
  });
}
