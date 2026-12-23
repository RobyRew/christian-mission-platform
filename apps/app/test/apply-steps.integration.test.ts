/**
 * The steps of `/apply/[season]` and their guards (docs/slices/P1-12.md, part 3: rulings 39, 40, 42 to 44,
 * 53, 59, 66 to 73, 78 and 79; decisions 2, 3, 7, 8, 12 to 18 and 25), over HTTP against the built service, on a migrated
 * database of the file's own (test/support/apply-service.ts). The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * A step is found by its form: the one that holds a form token and a button `next`, `back` or `leave`; the
 * token, read with the key of the account it was drawn for, names the step the page drew. Fields are posted under the names of
 * `FIELDS`, and a fault is looked for in the words its field's `aria-describedby` names. Rows are read as the
 * superuser, and a sealed row is opened with the file's own ring. Every value is invented.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Socket } from 'node:net';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { messageRef } from '../../../packages/apply/src/application.ts';
import { APPLICANT_CONSENTS } from '../../../packages/apply/src/consents.ts';
import { type FieldErrorCode } from '../../../packages/apply/src/core.ts';
import { FIELDS, fieldsOf, fieldSpec } from '../../../packages/apply/src/fields.ts';
import { type StepKey } from '../../../packages/apply/src/steps.ts';
import { type FormClaim, issueFormToken } from '../../../packages/apply/src/token.ts';
import {
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asOwner,
  fillApplication,
  fullAbout,
  type FullApplication,
  fullSteps,
  insertApplication,
  insertDefinition,
  plainValuesInDatabase,
  publishPage,
  Q_CHOICE,
  Q_SENSITIVE,
  Q_SHORT,
  saveOwnStep,
  SEALED_TABLES,
  seedPerson,
  startDraft,
  submitOwn,
  tableHolds,
  yearsBefore,
} from '../../../packages/apply/test/support.ts';
import type { JsonValue } from '../../../packages/db/src/c3/core.ts';
import { openSealed } from '../../../packages/db/src/c3/sealing.ts';
import { createPool } from '../../../packages/db/src/client.ts';
import { hitCounter } from '../../../packages/db/src/rate-counter.ts';
import {
  optionKey,
  questionKey,
  shortText,
  singleChoice,
} from '../../../packages/forms/test/support/store.ts';
import { type MessageKey, translator } from '../../../packages/i18n/src/index.ts';
import { type ApplyAstro, handleApply } from '../src/components/apply/handle.ts';
import { loadSettings } from '../src/settings.ts';

import {
  actionsOf,
  all,
  announced,
  besideField,
  type Changes,
  type Element,
  entriesOf,
  type Form,
  formsOf,
  languageOf,
  named,
  namesDay,
  targetOf,
  ticked,
  valueIn,
  wordsAbove,
  wordsOf,
} from './support/apply-page.ts';
import {
  accountSecret,
  agedToken,
  type Answer,
  applicationRow,
  applicationsOf,
  type Browser,
  claimOf,
  DAY_MS,
  drawnStep,
  fillStep,
  foundIn,
  headerOf,
  type Instance,
  locationOf,
  newApplicant,
  newBrowser,
  newClientAddress,
  newSeason,
  open,
  post,
  postStep,
  seasonPath,
  type Service,
  startService,
  stepForm,
  type TestSeason,
  theStepForm,
} from './support/apply-service.ts';

const LONG_TIMEOUT = 180_000;

const t = translator('en');

let service: Service;
/** The season most tests apply to: open, with a short text, a choice and a sensitive long text. */
let season: TestSeason;
let adult: string;
let minor: string;

beforeAll(async () => {
  service = await startService();
  await publishPage(service.world, 'privacy');
  await publishPage(service.world, 'rules');
  season = await newSeason(service.world);
  adult = await yearsBefore(service.world, season.startsOn, 25);
  minor = await yearsBefore(service.world, season.startsOn, 16);
}, LONG_TIMEOUT);

afterAll(async () => {
  // The service is not there when its start failed, whatever its type says.
  await (service as Service | undefined)?.close();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// What the tests share
// ---------------------------------------------------------------------------------------------------------

/** The fields of the step `about` as a person types them. */
function typedAbout(changes: Changes = {}): Changes {
  return {
    givenName: 'Ioana Maria',
    familyName: 'Example Typed',
    birthDate: adult,
    languages: ['ro', 'en'],
    tshirtSize: 'm',
    tshirtFit: 'straight',
    ...changes,
  };
}

const CONTACT: Changes = {
  phoneCountry: 'RO',
  phone: '0722 987 654',
  country: 'RO',
  city: 'Orasul Exemplu',
};

interface Draft {
  browser: Browser;
  person: string;
  id: string;
}

const GUARDIAN = {
  name: 'Gabriela Example Stored',
  relationship: 'mother',
  email: 'guardian.stored@example.org',
  locale: 'ro',
} as const;

/**
 * A person with a draft saved through the services up to the step before `step`, so that `step` is the one
 * their browser was led to. A minor's draft carries a guardian's group.
 */
async function draftAt(
  step: StepKey,
  options: { of?: TestSeason; full?: Partial<FullApplication>; locale?: 'en' | 'ro' | 'es' } = {},
): Promise<Draft> {
  const { world } = service;
  const { browser, person } = await newApplicant(
    service,
    options.locale === undefined ? {} : { locale: options.locale },
  );
  const full: FullApplication = { birthDate: adult, ...options.full };
  let application = await startDraft(world, person, (options.of ?? season).id, fullAbout(full));
  for (const [each, input] of fullSteps(full)) {
    if (each === step) break;
    application = await saveOwnStep(world, person, application, each, input);
  }
  return { browser, person, id: application.id };
}

function pageOf(step?: string): string {
  return seasonPath(season.slug, step);
}

/** Fails unless the answer is a 303 to the season's page at `step`. */
function expectStep(answer: Answer, step: StepKey, slug = season.slug): void {
  expect(answer.status, announced(answer.page, 'alert') || answer.body.slice(0, 200)).toBe(303);
  const location = locationOf(answer);
  expect(location.pathname).toBe(`/apply/${slug}`);
  expect(location.searchParams.get('step')).toBe(step);
}

interface SealedRow extends Record<string, unknown> {
  id: string;
  key_id: string;
  sealed: Buffer;
}

type Sealed = (typeof SEALED_TABLES)[keyof typeof SEALED_TABLES];

function sealedRows(of: Sealed, application: string): Promise<SealedRow[]> {
  return adminRows<SealedRow>(
    service.world,
    `select id::text as id, key_id::text as key_id, sealed from ${of.table} where application_id = $1`,
    [application],
  );
}

/** The one sealed row of an application in a table, opened with the file's ring. */
async function openedRow(of: Sealed, application: string): Promise<JsonValue> {
  const rows = await sealedRows(of, application);
  expect(rows, `the rows of ${of.table}`).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) throw new Error('no row');
  return openSealed(service.world.ring, of, row.id, row.key_id, new Uint8Array(row.sealed));
}

async function completeOf(of: Sealed, application: string): Promise<boolean> {
  const row = await adminRow<{ complete: boolean }>(
    service.world,
    `select complete from ${of.table} where application_id = $1`,
    [application],
  );
  return row.complete;
}

/** The name the form gives the question `key`. */
function questionName(form: Form, key: string): string {
  const control = form.controls.find((each) => each.name === key || each.name.endsWith(`.${key}`));
  if (control === undefined) throw new Error(`The form has no field of the question ${key}`);
  return control.name;
}

/** The value of the yes or of the no of a radio group or a box, as the form draws it. */
function answerValue(form: Form, name: string, yes: boolean): string {
  const words = yes ? ['yes', 'true', 'on'] : ['no', 'false'];
  const control = named(form, name).find((each) => words.includes(each.value));
  if (control === undefined) throw new Error(`The field ${name} has no ${yes ? 'yes' : 'no'}`);
  return control.value;
}

/** Fails unless the form draws every typed value again. */
function expectKept(form: Form, typed: Changes): void {
  for (const [name, value] of Object.entries(typed)) {
    if (value === null) continue;
    const controls = named(form, name);
    expect(controls.length, `the field ${name} is drawn`).toBeGreaterThan(0);
    const choice = controls.some((each) => each.type === 'checkbox' || each.type === 'radio');
    if (choice) {
      const wanted = typeof value === 'string' ? [value] : [...value];
      expect(ticked(form, name).sort(), `the ticks of ${name}`).toEqual(wanted.sort());
    } else {
      expect(valueIn(form, name), `the value of ${name}`).toBe(value);
    }
  }
}

/** A first-step or a later token as the service draws it for `browser`'s account, for a season and a step. */
function tokenFor(
  browser: Browser,
  of: TestSeason,
  claim: Partial<FormClaim> & { step: StepKey },
): string {
  return issueFormToken(accountSecret(service, browser.sub), {
    season: of.slug,
    at: Date.now() - 10_000,
    submission: randomUUID(),
    ...claim,
  });
}

/** The elements that take the focus as the page loads. */
function focused(page: Element): Element[] {
  return all(page, (each) => each.attributes.has('autofocus'));
}

/** The addresses the links of the summary of the faults lead to, in their order. */
function summaryLinks(page: Element): string[] {
  return all(page, (each) => each.attributes.has('data-error-summary')).flatMap((summary) =>
    all(summary, (each) => each.tag === 'a').map((link) => link.attributes.get('href') ?? ''),
  );
}

/** The words of the sentences of one kind above a step (`data-notice`). */
function noticed(page: Element, kind: string): string {
  return all(page, (each) => each.attributes.get('data-notice') === kind)
    .map(wordsOf)
    .join(' ');
}

/** The sentence a fault of `field` is drawn with: one that says what to do with that field. */
function faultWords(field: string, code: FieldErrorCode): string {
  const own: Readonly<Record<string, MessageKey>> = {
    'birthDate out_of_range': 'applyPage.fault.birthDate',
    'dependents.0.age out_of_range': 'applyPage.fault.age',
  };
  return t(own[`${field} ${code}`] ?? `apply.error.${code}`);
}

function personsOf(sub: string): Promise<Record<string, unknown>[]> {
  return adminRows(
    service.world,
    `select id::text as id, given_name, family_name, source, locale from person where account_sub = $1`,
    [sub],
  );
}

/** The entries of a `body` as one posts it by hand. */
function bodyOf(fields: Changes): string {
  const body = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    if (value === null) continue;
    for (const each of typeof value === 'string' ? [value] : value) body.append(name, each);
  }
  return body.toString();
}

// ---------------------------------------------------------------------------------------------------------
// Who sees a form, and who is made a person
// ---------------------------------------------------------------------------------------------------------

describe('40. a session whose email is not verified', () => {
  test('sees a sentence and no form, and the page names no field of the application', async () => {
    const browser = await newBrowser(service, { email: null });
    const answer = await open(service, browser, pageOf());
    expect(answer.status).toBe(200);
    const controls = formsOf(answer.page).flatMap((form) => form.controls.map((each) => each.name));
    expect(controls).not.toContain('token');
    expect(controls.filter((name) => FIELDS.some((field) => field.name === name))).toEqual([]);
    const [main] = all(answer.page, (each) => each.tag === 'main');
    expect(main === undefined ? '' : wordsOf(main)).not.toBe('');
    // The same address with a verified email is a form, so the page above is the answer to the email.
    const verified = await open(service, await newBrowser(service), pageOf());
    expect(stepForm(verified.page)).toBeDefined();
  });

  test('a post of the first step with a token of the service stores nothing and draws no form', async () => {
    const browser = await newBrowser(service, { email: null });
    const token = tokenFor(browser, season, { step: 'about' });
    const before = await adminCount(service.world, `select count(*) as n from person`);
    const answer = await post(
      service,
      browser,
      pageOf('about'),
      bodyOf({ action: 'next', token, website: '', ...typedAbout() }),
    );
    expect(answer.status).not.toBe(303);
    expect(answer.status).toBeLessThan(500);
    expect(stepForm(answer.page)).toBeUndefined();
    expect(await adminCount(service.world, `select count(*) as n from person`)).toBe(before);
    expect(await personsOf(browser.sub)).toEqual([]);
  });
});

describe('2 and 40. the person is made by the first save and not before', () => {
  test('a reading of the page makes no person and no draft, and draws the first step', async () => {
    const browser = await newBrowser(service);
    const answer = await open(service, browser, pageOf());
    expect(answer.status).toBe(200);
    expect(drawnStep(service, answer)).toBe('about');
    const form = theStepForm(answer);
    expect(valueIn(form, 'expected') ?? '', 'no version before the draft exists').toBe('');
    expect(
      claimOf(service, valueIn(form, 'token') ?? '').application,
      'the token names no application before one exists',
    ).toBeUndefined();
    expect(await personsOf(browser.sub)).toEqual([]);
  });

  test('the first save makes the person with the verified address, and the draft with its core', async () => {
    const browser = await newBrowser(service);
    const answer = await fillStep(service, browser, pageOf(), 'next', typedAbout());
    expectStep(answer, 'contact');

    const persons = await personsOf(browser.sub);
    expect(persons).toEqual([
      expect.objectContaining({
        given_name: 'Ioana Maria',
        family_name: 'Example Typed',
        source: 'self',
        locale: 'en',
      }),
    ]);
    const person = String(persons[0]?.['id']);
    const contact = await adminRow<{ email: string; verified: boolean }>(
      service.world,
      `select email, verified_at is not null as verified from person_contact where person_id = $1`,
      [person],
    );
    expect(contact).toEqual({ email: browser.email, verified: true });

    const own = (await applicationsOf(service.world, season.id)).filter(
      (row) => row.person === person,
    );
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      status: 'draft',
      step: 'about',
      minor: false,
      definition: season.definition,
      extra: {},
    });
    expect(own[0]?.core).toEqual({
      givenName: 'Ioana Maria',
      familyName: 'Example Typed',
      birthDate: adult,
      languages: ['ro', 'en'],
      tshirtSize: 'm',
      tshirtFit: 'straight',
    });
  });

  test('a first save refused for a field makes no person', async () => {
    const browser = await newBrowser(service);
    const typed = typedAbout({ birthDate: '1890-01-01' });
    const answer = await fillStep(service, browser, pageOf(), 'next', typed);
    expect(answer.status).toBe(422);
    const form = theStepForm(answer);
    expect(besideField(answer.page, form, 'birthDate')).toContain(
      faultWords('birthDate', 'out_of_range'),
    );
    expectKept(form, typed);
    expect(await personsOf(browser.sub)).toEqual([]);
  });

  test('a first save without a name is refused beside the name: a person has one', async () => {
    const browser = await newBrowser(service);
    const answer = await fillStep(
      service,
      browser,
      pageOf(),
      'next',
      typedAbout({ givenName: '  ' }),
    );
    expect(answer.status).toBe(422);
    expect(besideField(answer.page, theStepForm(answer), 'givenName')).toContain(
      t('apply.error.required'),
    );
    expect(await personsOf(browser.sub)).toEqual([]);
  });

  test('two first saves at once make one person and one draft, and neither fails', async () => {
    const browser = await newBrowser(service);
    const path = pageOf();
    const answer = await open(service, browser, path);
    const posted = await Promise.all(
      [0, 1].map(() => postStep(service, browser, { answer, path }, 'next', typedAbout())),
    );
    expect(posted.map((each) => each.status)).toContain(303);
    for (const each of posted) expect([303, 409]).toContain(each.status);
    const persons = await personsOf(browser.sub);
    expect(persons).toHaveLength(1);
    const own = (await applicationsOf(service.world, season.id)).filter(
      (row) => row.person === persons[0]?.['id'],
    );
    expect(own).toHaveLength(1);
  });

  test('an account already linked keeps its person, whose address becomes the verified one', async () => {
    const browser = await newBrowser(service);
    const person = await seedPerson(service.world, {
      accountSub: browser.sub,
      email: `older.${browser.sub}@example.org`,
      verified: false,
    });
    expectStep(await fillStep(service, browser, pageOf(), 'next', typedAbout()), 'contact');
    expect((await personsOf(browser.sub)).map((each) => each['id'])).toEqual([person]);
    const contact = await adminRow<{ email: string }>(
      service.world,
      `select email from person_contact where person_id = $1 and verified_at is not null`,
      [person],
    );
    expect(contact.email).toBe(browser.email);
    const own = (await applicationsOf(service.world, season.id)).filter(
      (row) => row.person === person,
    );
    expect(own).toHaveLength(1);
  });

  test('an imported person with the same address is linked, and no second person is made', async () => {
    const browser = await newBrowser(service);
    const imported = await seedPerson(service.world, {
      source: 'imported',
      verified: false,
      ...(browser.email === undefined ? {} : { email: browser.email }),
    });
    expectStep(await fillStep(service, browser, pageOf(), 'next', typedAbout()), 'contact');
    expect((await personsOf(browser.sub)).map((each) => each['id'])).toEqual([imported]);
    expect(
      await adminCount(service.world, `select count(*) as n from person_contact where email = $1`, [
        browser.email,
      ]),
    ).toBe(1);
  });

  test('an address another person holds verified is refused: no person, no draft, no failure', async () => {
    const browser = await newBrowser(service);
    const holder = await seedPerson(
      service.world,
      browser.email === undefined ? {} : { email: browser.email },
    );
    const typed = typedAbout();
    const answer = await fillStep(service, browser, pageOf(), 'next', typed);
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(answer.status).toBeLessThan(500);
    expect(announced(answer.page, 'alert')).not.toBe('');
    expect(await personsOf(browser.sub)).toEqual([]);
    expect(
      (await applicationsOf(service.world, season.id)).filter((row) => row.person === holder),
    ).toEqual([]);
  });

  test('the address of a suspended person without an account is refused as one held, with a way to write, and logged as a refusal', async () => {
    const browser = await newBrowser(service);
    const imported = await seedPerson(service.world, {
      source: 'imported',
      verified: false,
      ...(browser.email === undefined ? {} : { email: browser.email }),
    });
    await asAdmin(service.world, async (client) => {
      await client.query('begin');
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.permissions', 'system.manage', true)`,
        [service.world.staff],
      );
      await client.query(
        'update person set suspended_at = now(), suspended_by = $2 where id = $1',
        [imported, service.world.staff],
      );
      await client.query('commit');
    });
    const from = service.main.output().length;
    const answer = await fillStep(service, browser, pageOf(), 'next', typedAbout());
    expect(answer.status).toBe(409);
    expect(noticed(answer.page, 'held')).toContain(t('applyPage.notice.held'));
    expect(noticed(answer.page, 'held')).toContain(t('applyPage.contact'));
    expect(await personsOf(browser.sub)).toEqual([]);
    const lines = service.main.output().slice(from);
    expect(lines).toContain('"reason":"held"');
    expect(lines).not.toContain('application save failed');
  });

  test('the verified address is shown, and no field takes one in its place', async () => {
    const { browser } = await draftAt('church');
    const pages = [
      await open(service, browser, pageOf('about')),
      await open(service, browser, pageOf('contact')),
    ];
    expect(pages.map((each) => drawnStep(service, each))).toEqual(['about', 'contact']);
    expect(pages.map((each) => wordsOf(each.page)).join(' ')).toContain(browser.email);
    for (const each of pages) {
      const typable = theStepForm(each).controls.filter((control) => control.type !== 'hidden');
      expect(typable.map((control) => control.name)).not.toContain('email');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// The form of each step
// ---------------------------------------------------------------------------------------------------------

describe('8 and 43. the form of a step', () => {
  const STEPS: StepKey[] = [
    'about',
    'contact',
    'church',
    'help',
    'health',
    'guardian',
    'dependents',
    'consents',
  ];

  test('each step draws its fields with their label, their purpose and their autocomplete token', async () => {
    const draft = await draftAt('consents', {
      full: { birthDate: minor, guardian: GUARDIAN },
    });
    for (const step of STEPS) {
      const answer = await open(service, draft.browser, pageOf(step));
      expect(answer.status, step).toBe(200);
      expect(drawnStep(service, answer)).toBe(step);
      const form = theStepForm(answer);
      const words = wordsOf(answer.page);
      for (const field of fieldsOf(step)) {
        // The rows of the dependents are drawn under their positions, and their number is the page's.
        if (field.name.startsWith('dependent.')) continue;
        const controls = named(form, field.name);
        expect(controls.length, `${step} draws ${field.name}`).toBeGreaterThan(0);
        expect(words, `the label of ${field.name}`).toContain(t(field.labelKey));
        expect(words, `the purpose of ${field.name}`).toContain(t(field.purposeKey));
        const [control] = controls;
        if (control === undefined) continue;
        expect(control.type, `the input of ${field.name}`).toBe(field.input);
        expect(
          control.element.attributes.has('required'),
          `${field.name} carries the browser's own required`,
        ).toBe(false);
        if (field.input === 'radio' || field.input === 'checkbox') continue;
        expect(control.element.attributes.get('autocomplete'), field.name).toBe(field.autocomplete);
        if (field.inputMode !== undefined) {
          expect(control.element.attributes.get('inputmode'), field.name).toBe(field.inputMode);
        }
      }
    }
  });

  test('a step posts next, back and leave, the version it was drawn with and its claim', async () => {
    const draft = await draftAt('church');
    const answer = await open(service, draft.browser, pageOf('church'));
    const form = theStepForm(answer);
    expect(form.element.attributes.get('method')?.toLowerCase()).toBe('post');
    expect([...actionsOf(form)].sort()).toEqual(['back', 'leave', 'next']);
    const row = await applicationRow(service.world, draft.id);
    expect(valueIn(form, 'expected')).toBe(String(row.version));
    const claim = claimOf(service, valueIn(form, 'token') ?? '');
    expect(claim.application).toBe(draft.id);
    expect(claim.step).toBe('church');
    expect(Math.abs(Date.now() - claim.at), 'the token names when it was drawn').toBeLessThan(
      10_000,
    );
    expect(wordsOf(answer.page)).toMatch(/Step 3 of \d+/);
  });

  test('the honeypot is there for a program and out of the way of a person', async () => {
    const { browser } = await draftAt('contact');
    const form = theStepForm(await open(service, browser, pageOf('contact')));
    const [field] = named(form, 'website');
    expect(field?.type).toBe('text');
    expect(field?.value).toBe('');
    expect(field?.element.attributes.get('tabindex')).toBe('-1');
    expect(field?.element.attributes.get('autocomplete')).toBe('off');
  });

  test('no consent is ticked before the person answers', async () => {
    const { browser } = await draftAt('consents');
    const form = theStepForm(await open(service, browser, pageOf('consents')));
    for (const kind of APPLICANT_CONSENTS) {
      expect(named(form, `consents.${kind}`).length, kind).toBeGreaterThan(0);
      expect(ticked(form, `consents.${kind}`), kind).toEqual([]);
    }
  });

  test('what a step saved is drawn back when the step is opened again', async () => {
    const { browser } = await draftAt('dependents');
    const about = theStepForm(await open(service, browser, pageOf('about')));
    expectKept(about, {
      givenName: 'Ana',
      familyName: 'Example',
      birthDate: adult,
      languages: ['ro', 'en'],
      tshirtSize: 'm',
      tshirtFit: 'fitted',
    });
    const contact = theStepForm(await open(service, browser, pageOf('contact')));
    expectKept(contact, { phoneCountry: 'RO', country: 'RO', city: 'Satul Exemplu' });
    expect((valueIn(contact, 'phone') ?? '').replace(/\D/g, '').replace(/^0/, '')).toBe(
      '722123456',
    );
    const help = theStepForm(await open(service, browser, pageOf('help')));
    expectKept(help, { helpDuring: ['games', 'songs'], helpBefore: ['prayer'] });
  });
});

// ---------------------------------------------------------------------------------------------------------
// Saving each step, in draft mode
// ---------------------------------------------------------------------------------------------------------

describe('14. a step is saved in draft mode, whatever is missing', () => {
  test('a draft with nothing but a name and a date walks through every step to the review', async () => {
    const browser = await newBrowser(service);
    let answer = await fillStep(service, browser, pageOf(), 'next', {
      givenName: 'Ana',
      familyName: 'Example',
      birthDate: minor,
    });
    const walk: StepKey[] = [
      'contact',
      'church',
      'help',
      'health',
      'guardian',
      'dependents',
      'season',
      'consents',
      'review',
    ];
    for (const step of walk) {
      expectStep(answer, step);
      const { pathname, search } = locationOf(answer);
      if (step === 'review') break;
      const drawn = await open(service, browser, `${pathname}${search}`);
      expect(drawn.status).toBe(200);
      expect(drawnStep(service, drawn)).toBe(step);
      answer = await postStep(
        service,
        browser,
        { answer: drawn, path: `${pathname}${search}` },
        'next',
      );
    }
    const review = await open(service, browser, pageOf('review'));
    expect(review.status).toBe(200);
    expect(formsOf(review.page).flatMap(actionsOf)).toContain('send');
  });
});

describe('7 and 14. what each step stores, and where', () => {
  test('contact: the core holds the number in E.164 and the address as typed', async () => {
    const draft = await draftAt('contact');
    const before = await applicationRow(service.world, draft.id);
    const answer = await fillStep(service, draft.browser, pageOf('contact'), 'next', {
      ...CONTACT,
      postalAddress: 'Strada Exemplu 5\r\nScara B',
    });
    expectStep(answer, 'church');
    const row = await applicationRow(service.world, draft.id);
    expect(row.version).toBe(before.version + 1);
    expect(row.status).toBe('draft');
    expect(row.step).toBe('contact');
    expect(row.core).toEqual({
      ...before.core,
      phone: '+40722987654',
      phoneCountry: 'RO',
      country: 'RO',
      city: 'Orasul Exemplu',
      postalAddress: 'Strada Exemplu 5\nScara B',
    });
  });

  test.each([
    { name: "the country of the phone's selector", typed: { country: '' }, country: 'RO' },
    {
      name: 'the country a number typed with its + belongs to',
      typed: { country: '', phone: '+34 612 345 678' },
      country: 'ES',
    },
    { name: 'the one chosen', typed: { country: 'DE' }, country: 'DE' },
  ])('61. contact: the country of residence stored is $name', async ({ typed, country }) => {
    const draft = await draftAt('contact');
    expectStep(
      await fillStep(service, draft.browser, pageOf('contact'), 'next', { ...CONTACT, ...typed }),
      'church',
    );
    expect((await applicationRow(service.world, draft.id)).core['country']).toBe(country);
  });

  test("church: the church and the service in the core, the pastor's group sealed and nowhere in plain", async () => {
    const draft = await draftAt('church');
    const pastor = {
      'pastor.name': 'Petru Example Sealed',
      'pastor.phoneCountry': 'RO',
      'pastor.phone': '0744 111 222',
      'pastor.email': 'petru.sealed@example.org',
    };
    const answer = await fillStep(service, draft.browser, pageOf('church'), 'next', {
      church: 'Biserica Exemplu Noua',
      service: 'Two invented years\nat the sound desk.',
      ...pastor,
    });
    expectStep(answer, 'help');
    const row = await applicationRow(service.world, draft.id);
    expect(row.core['church']).toBe('Biserica Exemplu Noua');
    expect(row.core['service']).toBe('Two invented years\nat the sound desk.');
    expect(Object.keys(row.core)).not.toContain('pastor');
    expect(await openedRow(SEALED_TABLES.pastor, draft.id)).toEqual({
      name: 'Petru Example Sealed',
      phone: '+40744111222',
      phoneCountry: 'RO',
      email: 'petru.sealed@example.org',
    });
    expect(await completeOf(SEALED_TABLES.pastor, draft.id)).toBe(true);
    // The search finds a value that is kept in plain, and none of the pastor's.
    expect(await tableHolds(service.world, 'application', 'Biserica Exemplu Noua')).toBe(true);
    expect(
      await plainValuesInDatabase(service.world, [
        'Petru Example Sealed',
        '40744111222',
        'petru.sealed@example.org',
      ]),
    ).toEqual([]);
  });

  test("church: a pastor's name alone is kept, marked as not complete", async () => {
    const draft = await draftAt('church');
    const answer = await fillStep(service, draft.browser, pageOf('church'), 'next', {
      'pastor.name': 'Pavel Example',
    });
    expectStep(answer, 'help');
    expect(await openedRow(SEALED_TABLES.pastor, draft.id)).toMatchObject({
      name: 'Pavel Example',
    });
    expect(await completeOf(SEALED_TABLES.pastor, draft.id)).toBe(false);
    // Opened again, the step says that not all of it was given, and not that the group was.
    const again = wordsOf((await open(service, draft.browser, pageOf('church'))).page);
    const [part = ''] = t('applyPage.part', { date: '\u0001' }).split('\u0001');
    const [whole = ''] = t('apply.given.pastor', { date: '\u0001' }).split('\u0001');
    expect(again).toContain(part.trim());
    expect(again).not.toContain(whole.trim());
  });

  test('help: the keys of the lists and the words beside "other"', async () => {
    const draft = await draftAt('help');
    const answer = await fillStep(service, draft.browser, pageOf('help'), 'next', {
      experienceChildren: 'Invented puppets on Sundays',
      helpDuring: ['crafts', 'other'],
      helpDuringOther: 'Invented juggling',
      helpBefore: ['skits', 'donations'],
      serveWith: 'Mihai Example',
      preferredLocation: 'Valea Exemplu',
    });
    expectStep(answer, 'health');
    expect((await applicationRow(service.world, draft.id)).core).toMatchObject({
      experienceChildren: 'Invented puppets on Sundays',
      helpDuring: ['crafts', 'other'],
      helpDuringOther: 'Invented juggling',
      helpBefore: ['skits', 'donations'],
      serveWith: 'Mihai Example',
      preferredLocation: 'Valea Exemplu',
    });
  });

  test('health: the medical answers sealed and nowhere in plain, the emergency contact in the core', async () => {
    const draft = await draftAt('health');
    const path = pageOf('health');
    const drawn = await open(service, draft.browser, path);
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      'medical.hasNeeds': answerValue(theStepForm(drawn), 'medical.hasNeeds', true),
      'medical.needs': 'An invented need of rest',
      'medical.allergies': 'Invented allergy to quince',
      'medical.diet': '',
      'emergency.name': 'Elena Example',
      'emergency.relationship': 'elder sister',
      'emergency.phoneCountry': 'ES',
      'emergency.phone': '612 345 678',
    });
    expectStep(answer, 'dependents');
    const row = await applicationRow(service.world, draft.id);
    expect(row.core['emergency']).toEqual({
      name: 'Elena Example',
      relationship: 'elder sister',
      phone: '+34612345678',
      phoneCountry: 'ES',
    });
    expect(Object.keys(row.core)).not.toContain('medical');
    expect(await openedRow(SEALED_TABLES.medical, draft.id)).toEqual({
      hasNeeds: true,
      needs: 'An invented need of rest',
      allergies: 'Invented allergy to quince',
    });
    expect(await completeOf(SEALED_TABLES.medical, draft.id)).toBe(true);
    expect(await tableHolds(service.world, 'application', 'Elena Example')).toBe(true);
    expect(
      await plainValuesInDatabase(service.world, [
        'An invented need of rest',
        'Invented allergy to quince',
      ]),
    ).toEqual([]);
    // The applicant's own medical answers are drawn back to them (decision 7).
    expectKept(theStepForm(await open(service, draft.browser, path)), {
      'medical.needs': 'An invented need of rest',
      'medical.allergies': 'Invented allergy to quince',
    });
  });

  test("guardian: a minor's step, the group sealed and nowhere in plain", async () => {
    const draft = await draftAt('guardian', { full: { birthDate: minor, guardian: GUARDIAN } });
    const answer = await fillStep(service, draft.browser, pageOf('guardian'), 'next', {
      'guardian.name': 'Dorina Example Sealed',
      'guardian.relationship': 'godmother of old',
      'guardian.phoneCountry': 'RO',
      'guardian.phone': '',
      'guardian.email': 'Dorina.Sealed@example.org',
      'guardian.locale': 'es',
    });
    expectStep(answer, 'dependents');
    const value = await openedRow(SEALED_TABLES.guardian, draft.id);
    expect(value).toMatchObject({
      name: 'Dorina Example Sealed',
      relationship: 'godmother of old',
      email: 'dorina.sealed@example.org',
      locale: 'es',
    });
    expect(await completeOf(SEALED_TABLES.guardian, draft.id)).toBe(true);
    const row = await applicationRow(service.world, draft.id);
    expect(row.minor).toBe(true);
    expect(Object.keys(row.core)).not.toContain('guardian');
    expect(
      await plainValuesInDatabase(service.world, [
        'Dorina Example Sealed',
        'godmother of old',
        'dorina.sealed@example.org',
      ]),
    ).toEqual([]);
  });

  test('25. dependents: a row each in their order, and none once the answer turns to no', async () => {
    const draft = await draftAt('dependents');
    const path = pageOf('dependents');
    const drawn = await open(service, draft.browser, path);
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      hasDependents: answerValue(theStepForm(drawn), 'hasDependents', true),
      'dependents.0.name': 'Luca Example',
      'dependents.0.age': '7',
      'dependents.0.tshirtSize': '7-8',
      'dependents.1.name': 'Sara Example',
      'dependents.1.age': '0',
      'dependents.1.tshirtSize': '2-4',
    });
    expectStep(answer, 'season');
    const rows = (): Promise<Record<string, unknown>[]> =>
      adminRows(
        service.world,
        `select position, name, age, tshirt_size from dependent where application_id = $1 order by position`,
        [draft.id],
      );
    expect(await rows()).toEqual([
      { position: 0, name: 'Luca Example', age: 7, tshirt_size: '7-8' },
      { position: 1, name: 'Sara Example', age: 0, tshirt_size: '2-4' },
    ]);
    expect((await applicationRow(service.world, draft.id)).core['hasDependents']).toBe(true);

    const again = await open(service, draft.browser, path);
    const form = theStepForm(again);
    expectKept(form, {
      'dependents.0.name': 'Luca Example',
      'dependents.0.age': '7',
      'dependents.0.tshirtSize': '7-8',
      'dependents.1.name': 'Sara Example',
    });
    expectStep(
      await postStep(service, draft.browser, { answer: again, path }, 'next', {
        hasDependents: answerValue(form, 'hasDependents', false),
      }),
      'season',
    );
    expect(await rows()).toEqual([]);
  });

  test('61. dependents: a child ticked to be taken off is not saved, and the others are', async () => {
    const draft = await draftAt('dependents');
    const path = pageOf('dependents');
    const two = {
      hasDependents: 'yes',
      'dependents.0.name': 'Luca Example',
      'dependents.0.age': '7',
      'dependents.0.tshirtSize': '7-8',
      'dependents.1.name': 'Sara Example',
      'dependents.1.age': '3',
      'dependents.1.tshirtSize': '2-4',
    };
    expectStep(await fillStep(service, draft.browser, path, 'next', two), 'season');
    expectStep(
      await fillStep(service, draft.browser, path, 'next', { 'dependents.0.remove': 'yes' }),
      'season',
    );
    expect(
      await adminRows(service.world, `select name from dependent where application_id = $1`, [
        draft.id,
      ]),
    ).toEqual([{ name: 'Sara Example' }]);
  });

  test('7. season: the sensitive answer is drawn back in its field, and saving the step as drawn keeps it', async () => {
    const draft = await draftAt('season');
    const path = pageOf('season');
    const form = theStepForm(await open(service, draft.browser, path));
    const name = questionName(form, Q_SENSITIVE);
    const typed = { [name]: 'An invented confidence, drawn back' };
    expectStep(await fillStep(service, draft.browser, path, 'next', typed), 'consents');
    const again = await open(service, draft.browser, path);
    expect(valueIn(theStepForm(again), name)).toBe('An invented confidence, drawn back');
    expectStep(await postStep(service, draft.browser, { answer: again, path }, 'next'), 'consents');
    expect(await openedRow(SEALED_TABLES.sensitiveAnswer, draft.id)).toBe(
      'An invented confidence, drawn back',
    );
  });

  test('season: plain answers under their keys, the sensitive one sealed in a row of its own', async () => {
    const draft = await draftAt('season');
    const path = pageOf('season');
    const drawn = await open(service, draft.browser, path);
    const form = theStepForm(drawn);
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      [questionName(form, Q_SHORT)]: 'An invented typed answer',
      [questionName(form, Q_CHOICE)]: optionKey(2),
      [questionName(form, Q_SENSITIVE)]: 'An invented typed confidence',
    });
    expectStep(answer, 'consents');
    const row = await applicationRow(service.world, draft.id);
    expect(row.extra).toEqual({
      [Q_SHORT]: 'An invented typed answer',
      [Q_CHOICE]: optionKey(2),
    });
    expect(await openedRow(SEALED_TABLES.sensitiveAnswer, draft.id)).toBe(
      'An invented typed confidence',
    );
    expect(await tableHolds(service.world, 'application', 'An invented typed answer')).toBe(true);
    expect(await plainValuesInDatabase(service.world, ['An invented typed confidence'])).toEqual(
      [],
    );
  });

  test('18. consents: the answers with the text each was given to and the language', async () => {
    const draft = await draftAt('consents');
    const path = pageOf('consents');
    const drawn = await open(service, draft.browser, path);
    const form = theStepForm(drawn);
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      'consents.privacy': answerValue(form, 'consents.privacy', true),
      'consents.conduct': answerValue(form, 'consents.conduct', true),
      'consents.photo': answerValue(form, 'consents.photo', false),
    });
    expectStep(answer, 'review');
    const { consents } = (await applicationRow(service.world, draft.id)).core as {
      consents?: Record<string, unknown>;
    };
    expect(consents).toMatchObject({
      privacy: true,
      conduct: true,
      photo: false,
      newsletter: false,
      locale: 'en',
    });
    expect(consents?.['refs']).toEqual({
      privacy: expect.stringMatching(/^page:privacy@[0-9a-f-]{36}$/) as unknown,
      conduct: expect.stringMatching(/^page:rules@[0-9a-f-]{36}$/) as unknown,
      photo: expect.stringMatching(/^text:consent\.photo\.text@[0-9a-f]{16}$/) as unknown,
      newsletter: expect.stringMatching(/^text:consent\.newsletter\.text@[0-9a-f]{16}$/) as unknown,
    });
    // A draft is not given yet: the records are written at sending (decision 19).
    expect(
      await adminCount(
        service.world,
        `select count(*) as n from consent where application_id = $1`,
        [draft.id],
      ),
    ).toBe(0);
  });

  test("59. consents opened in another language than the person's: the texts drawn and the references stored are of the page's", async () => {
    const draft = await draftAt('consents', { locale: 'en' });
    const path = `${pageOf('consents')}&lang=ro`;
    const drawn = await open(service, draft.browser, path);
    const ro = translator('ro');
    expect(languageOf(drawn.page)).toBe('ro');
    const words = wordsOf(drawn.page);
    for (const key of ['consent.photo.text', 'consent.newsletter.text'] as const) {
      expect(ro(key)).not.toBe(t(key));
      expect(words).toContain(ro(key));
      expect(words).not.toContain(t(key));
    }
    const origin = service.settings['WEB_ORIGIN'] ?? '';
    const pages = all(
      drawn.page,
      (each) =>
        each.attributes.get('hreflang') === 'ro' &&
        (each.attributes.get('href') ?? '').startsWith(`${origin}/`),
    ).map((each) => each.attributes.get('href'));
    expect(pages).toEqual([`${origin}/privacy?lang=ro`, `${origin}/rules?lang=ro`]);

    const typed = {
      'consents.privacy': 'yes',
      'consents.conduct': 'yes',
      'consents.photo': 'yes',
    };
    const before = await applicationRow(service.world, draft.id);
    // The same form posted to the page in the person's own language: nobody read those words.
    const form = theStepForm(drawn);
    const token = agedToken(service, valueIn(form, 'token') ?? '');
    const body = new URLSearchParams(entriesOf(form, 'next', { token, ...typed })).toString();
    const other = await post(service, draft.browser, pageOf('consents'), body);
    expect(other.status).toBe(409);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);

    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', typed);
    expectStep(answer, 'review');
    const { consents } = (await applicationRow(service.world, draft.id)).core as {
      consents?: Record<string, unknown>;
    };
    expect(consents).toMatchObject({
      photo: true,
      newsletter: false,
      locale: 'ro',
      refs: { photo: messageRef('photo', 'ro'), newsletter: messageRef('newsletter', 'ro') },
    });
    expect(messageRef('photo', 'ro')).not.toBe(messageRef('photo', 'en'));
  });
});

// ---------------------------------------------------------------------------------------------------------
// Where a save leads, and which step an address opens
// ---------------------------------------------------------------------------------------------------------

describe('14 and 44. next, back and leave save what was posted and answer 303', () => {
  test('back leads to the step before, with what was typed saved', async () => {
    const draft = await draftAt('church');
    const answer = await fillStep(service, draft.browser, pageOf('church'), 'back', {
      church: 'Biserica de Intoarcere',
    });
    expectStep(answer, 'contact');
    expect((await applicationRow(service.world, draft.id)).core['church']).toBe(
      'Biserica de Intoarcere',
    );
  });

  test("back passes over a step the draft has not: from an adult's dependents to health", async () => {
    const draft = await draftAt('dependents');
    expectStep(await fillStep(service, draft.browser, pageOf('dependents'), 'back', {}), 'health');
  });

  test('leave leads to the season with saved=1, which says the draft is kept and until when', async () => {
    const draft = await draftAt('church');
    const answer = await fillStep(service, draft.browser, pageOf('church'), 'leave', {
      church: 'Biserica de Plecare',
    });
    expect(answer.status).toBe(303);
    const location = locationOf(answer);
    expect(location.pathname).toBe(`/apply/${season.slug}`);
    expect(location.searchParams.get('saved')).toBe('1');
    expect(location.searchParams.has('step')).toBe(false);
    expect((await applicationRow(service.world, draft.id)).core['church']).toBe(
      'Biserica de Plecare',
    );
    const saved = await open(service, draft.browser, `${location.pathname}${location.search}`);
    expect(saved.status).toBe(200);
    expect(namesDay(wordsOf(saved.page), season.closesOn), wordsOf(saved.page)).toBe(true);
    const plain = await open(service, draft.browser, pageOf());
    expect(wordsOf(saved.page)).not.toBe(wordsOf(plain.page));
  });

  test('61. the draft is taken up at the step it was left in while that lacks an answer, else after it', async () => {
    const draft = await draftAt('contact');
    const resumed = async (typed: Changes): Promise<string | null> => {
      const left = await fillStep(service, draft.browser, pageOf('contact'), 'leave', typed);
      const { pathname, search } = locationOf(left);
      const saved = await open(service, draft.browser, `${pathname}${search}`);
      const [link] = all(
        saved.page,
        (each) => each.tag === 'a' && wordsOf(each) === t('applyPage.button.resume'),
      );
      const href = link?.attributes.get('href') ?? '';
      return new URL(href, 'http://app.invalid').searchParams.get('step');
    };
    expect(await resumed({ ...CONTACT, city: '' })).toBe('contact');
    expect(await resumed(CONTACT)).toBe('church');
  });

  test('a save by an action the step does not have stores nothing', async () => {
    const draft = await draftAt('church');
    const before = await applicationRow(service.world, draft.id);
    const path = pageOf('church');
    const drawn = await open(service, draft.browser, path);
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      action: 'delete',
      church: 'Biserica Necunoscuta',
    });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(answer.status).toBeLessThan(500);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });
});

describe('42. the step an address opens', () => {
  test('none named: the furthest reached; a step reached: that one; a later one: the furthest', async () => {
    const { browser } = await draftAt('church');
    const drawn = async (step?: string): Promise<StepKey> => {
      const answer = await open(service, browser, pageOf(step));
      expect(answer.status, step).toBe(200);
      return drawnStep(service, answer);
    };
    expect(await drawn()).toBe('church');
    expect(await drawn('about')).toBe('about');
    expect(await drawn('contact')).toBe('contact');
    expect(await drawn('church')).toBe('church');
    for (const later of ['help', 'consents', 'review']) {
      expect(await drawn(later), `${later} was not reached`).toBe('church');
    }
  });

  test('a step the draft has not, or no step at all: the furthest reached', async () => {
    const { browser } = await draftAt('consents');
    for (const step of ['guardian', 'nothing-of-the-kind']) {
      const answer = await open(service, browser, pageOf(step));
      expect(answer.status, step).toBe(200);
      expect(drawnStep(service, answer), step).toBe('consents');
    }
  });

  test('a draft saved to its last step opens at the review', async () => {
    const { browser } = await draftAt('review');
    const answer = await open(service, browser, pageOf());
    expect(answer.status).toBe(200);
    expect(stepForm(answer.page)).toBeUndefined();
    expect(formsOf(answer.page).flatMap(actionsOf)).toContain('send');
  });

  test('another browser of the same account takes the draft up where it was left', async () => {
    const { browser } = await draftAt('health');
    const other: Browser = { ...browser, address: newClientAddress() };
    expect(drawnStep(service, await open(service, other, pageOf()))).toBe('health');
  });

  test("a post of the guardian's step of an adult is refused and stores nothing", async () => {
    const draft = await draftAt('consents');
    const before = await applicationRow(service.world, draft.id);
    const token = tokenFor(draft.browser, season, { step: 'guardian', application: draft.id });
    const answer = await post(
      service,
      draft.browser,
      pageOf('guardian'),
      bodyOf({
        action: 'next',
        token,
        expected: String(before.version),
        website: '',
        'guardian.name': 'Nimeni Example',
        'guardian.relationship': 'invented uncle',
        'guardian.email': 'nimeni.example@example.org',
        'guardian.locale': 'ro',
      }),
    );
    expect(answer.status).toBe(404);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
    expect(await sealedRows(SEALED_TABLES.guardian, draft.id)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A refused value
// ---------------------------------------------------------------------------------------------------------

interface Refusal {
  step: StepKey;
  typed: Changes;
  field: string;
  code: FieldErrorCode;
}

describe('13 and 43. a value refused is 422, with every value typed kept and the fault beside its field', () => {
  const LONG = 'a'.repeat(101);
  const REFUSALS: Refusal[] = [
    {
      step: 'about',
      typed: {
        givenName: 'Ioana <b>Example',
        familyName: 'Example Kept',
        birthDate: '2001-04-05',
        languages: ['es', 'other'],
        otherLanguage: 'Esperanto or so',
        tshirtSize: 'xl',
        tshirtFit: 'straight',
      },
      field: 'givenName',
      code: 'markup',
    },
    {
      step: 'contact',
      typed: {
        phoneCountry: 'ES',
        phone: 'call me maybe',
        country: 'ES',
        city: 'Villa Ejemplo',
        postalAddress: 'Calle Ejemplo 7',
      },
      field: 'phone',
      code: 'not_a_phone',
    },
    {
      step: 'church',
      typed: {
        church: 'Biserica Pastrata',
        'pastor.name': 'Simion Example',
        'pastor.phoneCountry': 'RO',
        'pastor.phone': '0744 000 111',
        'pastor.email': 'not an address',
        service: 'Invented service, kept.',
      },
      field: 'pastor.email',
      code: 'not_an_email',
    },
    {
      step: 'help',
      typed: {
        experienceChildren: 'Invented games, kept',
        earlierTrips: 'One invented trip',
        helpDuring: ['chapel', 'other'],
        helpDuringOther: LONG,
        helpBefore: ['prayer'],
        serveWith: 'Radu Example',
      },
      field: 'helpDuringOther',
      code: 'too_long',
    },
    {
      step: 'health',
      typed: {
        'medical.needs': 'An invented need, kept',
        'emergency.name': 'Ilinca Example',
        'emergency.relationship': 'an aunt',
        'emergency.phoneCountry': 'RO',
        // The applicant's own number, as `fullSteps` gives it.
        'emergency.phone': '0722 123 456',
      },
      field: 'emergency.phone',
      code: 'same_phone',
    },
    {
      step: 'guardian',
      typed: {
        'guardian.name': 'Tudora Example',
        'guardian.relationship': 'a guardian',
        'guardian.phoneCountry': 'ES',
        'guardian.phone': '12',
        'guardian.email': 'tudora.example@example.org',
        'guardian.locale': 'es',
      },
      field: 'guardian.phone',
      code: 'not_a_phone',
    },
    {
      step: 'dependents',
      typed: {
        'dependents.0.name': 'Robin Example',
        'dependents.0.age': '18',
        'dependents.0.tshirtSize': '12-14',
      },
      field: 'dependents.0.age',
      code: 'out_of_range',
    },
  ];

  test.each(REFUSALS)('$step: $field is $code', async ({ step, typed, field, code }) => {
    const draft = await draftAt(step, { full: { birthDate: minor, guardian: GUARDIAN } });
    const path = pageOf(step);
    const drawn = await open(service, draft.browser, path);
    const before = await applicationRow(service.world, draft.id);
    const own = theStepForm(drawn);
    const changes: Changes =
      step === 'health'
        ? { ...typed, 'medical.hasNeeds': answerValue(own, 'medical.hasNeeds', true) }
        : step === 'dependents'
          ? { ...typed, hasDependents: answerValue(own, 'hasDependents', true) }
          : typed;
    const sentence = faultWords(field, code);
    expect(besideField(drawn.page, own, field)).not.toContain(sentence);

    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', changes);
    expect(answer.status).toBe(422);
    expect(drawnStep(service, answer)).toBe(step);
    const form = theStepForm(answer);
    expectKept(form, changes);
    expect(besideField(answer.page, form, field)).toContain(sentence);
    // The summary above the fields names the field at fault and says why.
    const above = wordsAbove(answer.page, form);
    const label = fieldSpec(field)?.labelKey;
    expect(label).toBeDefined();
    if (label !== undefined) expect(above).toContain(t(label));
    expect(above).toContain(sentence);
    expect(wordsAbove(drawn.page, own)).not.toContain(sentence);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
    for (const of of Object.values(SEALED_TABLES)) {
      if (step === 'church' && of.kind === 'pastor')
        expect(await sealedRows(of, draft.id)).toEqual([]);
      if (step === 'health' && of.kind === 'medical')
        expect(await sealedRows(of, draft.id)).toEqual([]);
      if (step === 'guardian' && of.kind === 'guardian')
        expect(await sealedRows(of, draft.id)).toEqual([]);
    }

    // The page drawn again carries a token of its own, so the corrected step is saved from it.
    const corrected = await postStep(
      service,
      draft.browser,
      { answer, path: targetOf(form, path) },
      'next',
      { [field]: field === 'dependents.0.age' ? '12' : field.endsWith('hone') ? '' : null },
    );
    expect(corrected.status).toBe(303);
  });

  test("season: a question's answer over its length is refused beside the question", async () => {
    const draft = await draftAt('season');
    const path = pageOf('season');
    const drawn = await open(service, draft.browser, path);
    const form = theStepForm(drawn);
    const typed = {
      [questionName(form, Q_SHORT)]: LONG,
      [questionName(form, Q_CHOICE)]: optionKey(3),
      [questionName(form, Q_SENSITIVE)]: 'An invented confidence, kept',
    };
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', typed);
    expect(answer.status).toBe(422);
    const again = theStepForm(answer);
    expectKept(again, typed);
    expect(besideField(answer.page, again, questionName(form, Q_SHORT))).toContain(
      t('forms.error.too_long', { max: '100' }),
    );
    expect((await applicationRow(service.world, draft.id)).extra).toEqual({});
    expect(await sealedRows(SEALED_TABLES.sensitiveAnswer, draft.id)).toEqual([]);
  });

  test('what was typed is drawn as text, never as markup', async () => {
    const { browser } = await draftAt('contact');
    const answer = await fillStep(service, browser, pageOf('contact'), 'next', {
      city: '"><script>alert("example")</script>',
    });
    expect(answer.status).toBe(422);
    expect(answer.body).not.toContain('<script>alert("example")');
    expect(valueIn(theStepForm(answer), 'city')).toBe('"><script>alert("example")</script>');
  });

  test('markup typed in a text area is drawn as text too', async () => {
    const { browser } = await draftAt('contact');
    const markup = '</textarea><script>alert("example")</script>';
    const answer = await fillStep(service, browser, pageOf('contact'), 'next', {
      postalAddress: markup,
    });
    expect(answer.status).toBe(422);
    expect(answer.body).not.toContain('<script>alert("example")');
    expect(valueIn(theStepForm(answer), 'postalAddress')).toBe(markup);
  });
});

describe('13. a field the step does not have is refused', () => {
  test.each(['person', 'season', 'application', 'status', 'email', 'givenName', 'minor'])(
    'contact with %s: 422 and nothing stored',
    async (name) => {
      const draft = await draftAt('contact');
      const before = await applicationRow(service.world, draft.id);
      const answer = await fillStep(service, draft.browser, pageOf('contact'), 'next', {
        ...CONTACT,
        [name]: randomUUID(),
      });
      expect(answer.status).toBe(422);
      expect(await applicationRow(service.world, draft.id)).toEqual(before);
    },
  );
});

describe('13. a field of no question is refused in the step of the questions', () => {
  test.each(['status', 'person', 'q.not-a-question'])(
    'season with %s: 422, a sentence that takes the focus, and nothing stored',
    async (name) => {
      const draft = await draftAt('season');
      const before = await applicationRow(service.world, draft.id);
      const answer = await fillStep(service, draft.browser, pageOf('season'), 'next', {
        [name]: 'accepted',
      });
      expect(answer.status).toBe(422);
      expect(announced(answer.page, 'alert')).toContain(t('apply.error.unknown_field'));
      expect(focused(answer.page).map(wordsOf)).toEqual([t('apply.error.unknown_field')]);
      expect(await applicationRow(service.world, draft.id)).toEqual(before);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------
// The two groups that are never drawn back
// ---------------------------------------------------------------------------------------------------------

describe("7 and 8. the pastor's and the guardian's groups are never drawn back", () => {
  const GROUPS = [
    {
      step: 'church',
      table: SEALED_TABLES.pastor,
      given: 'apply.given.pastor',
      secrets: ['Stefan Example Hidden', '744555013', '0744 555 013', 'pastor.example@example.org'],
      again: {
        'pastor.name': 'Toma Example',
        'pastor.phone': '',
        'pastor.email': 'toma.example@example.org',
      },
      name: 'Toma Example',
    },
    {
      step: 'guardian',
      table: SEALED_TABLES.guardian,
      given: 'apply.given.guardian',
      secrets: ['Gabriela Example Stored', 'guardian.stored@example.org'],
      again: {
        'guardian.name': 'Veta Example',
        'guardian.relationship': 'grandmother',
        'guardian.email': 'veta.example@example.org',
        'guardian.locale': 'ro',
      },
      name: 'Veta Example',
    },
  ] as const;

  test.each(GROUPS)(
    '$step: given on a day, drawn empty, kept by an empty save, replaced when typed whole',
    async ({ step, table, given, secrets, again, name }) => {
      const draft = await draftAt('dependents', {
        full: {
          birthDate: minor,
          guardian: GUARDIAN,
          pastorName: 'Stefan Example Hidden',
        },
      });
      const path = pageOf(step);
      const answer = await open(service, draft.browser, path);
      expect(drawnStep(service, answer)).toBe(step);
      const form = theStepForm(answer);
      for (const field of fieldsOf(step).filter((each) => !each.drawnBack)) {
        if (field.input === 'select') continue;
        expect(valueIn(form, field.name), field.name).toBe('');
      }
      for (const secret of secrets) expect(answer.body).not.toContain(secret);
      const [before = ''] = t(given, { date: '\u0001' }).split('\u0001');
      expect(wordsOf(answer.page)).toContain(before.trim());

      const stood = await sealedRows(table, draft.id);
      expect(stood).toHaveLength(1);
      const kept = await postStep(service, draft.browser, { answer, path }, 'next');
      expect(kept.status).toBe(303);
      expect(await sealedRows(table, draft.id)).toEqual(stood);

      const replaced = await fillStep(service, draft.browser, path, 'next', again);
      expect(replaced.status).toBe(303);
      expect(await openedRow(table, draft.id)).toMatchObject({ name });
      const after = await open(service, draft.browser, path);
      expect(after.body).not.toContain(name);
    },
  );

  test('no page of the applicant holds a value of either group', async () => {
    const draft = await draftAt('review', {
      full: { birthDate: minor, guardian: GUARDIAN, pastorName: 'Stefan Example Hidden' },
    });
    const steps = ['about', 'contact', 'church', 'help', 'health', 'guardian', 'dependents'];
    for (const step of [...steps, 'season', 'consents', 'review']) {
      const answer = await open(service, draft.browser, pageOf(step));
      expect(answer.status, step).toBe(200);
      for (const secret of GROUPS.flatMap((group) => [...group.secrets])) {
        expect(answer.body.includes(secret), `${step} holds a hidden value`).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Two devices
// ---------------------------------------------------------------------------------------------------------

describe('15 and 43. a save that carries an older version is 409', () => {
  test('nothing is overwritten, what was typed is kept, and the page saves from its new version', async () => {
    const draft = await draftAt('contact');
    const path = pageOf('contact');
    const drawn = await open(service, draft.browser, path);
    const first = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      ...CONTACT,
      city: 'Primul Oras',
    });
    expect(first.status).toBe(303);
    const stored = await applicationRow(service.world, draft.id);

    const second = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      ...CONTACT,
      city: 'Al Doilea Oras',
    });
    expect(second.status).toBe(409);
    expect(await applicationRow(service.world, draft.id)).toEqual(stored);
    expect(announced(second.page, 'alert')).not.toBe('');
    expect(drawnStep(service, second)).toBe('contact');
    const form = theStepForm(second);
    // The field holds what is saved now, and the sentence beside it what was typed.
    expect(valueIn(form, 'city')).toBe('Primul Oras');
    expect(announced(second.page, 'alert')).toContain('Al Doilea Oras');
    expect(valueIn(form, 'expected')).toBe(String(stored.version));

    const third = await postStep(service, draft.browser, { answer: second, path }, 'next', {
      city: 'Al Treilea Oras',
    });
    expect(third.status).toBe(303);
    expect((await applicationRow(service.world, draft.id)).core['city']).toBe('Al Treilea Oras');
  });

  test('a first step drawn before the draft existed does not write over the draft made since', async () => {
    const browser = await newBrowser(service);
    const path = pageOf();
    const drawn = await open(service, browser, path);
    expectStep(
      await postStep(service, browser, { answer: drawn, path }, 'next', typedAbout()),
      'contact',
    );
    const [person] = await personsOf(browser.sub);
    const [stored] = (await applicationsOf(service.world, season.id)).filter(
      (row) => row.person === person?.['id'],
    );
    const late = await postStep(
      service,
      browser,
      { answer: drawn, path },
      'next',
      typedAbout({ givenName: 'Anca Tarzie' }),
    );
    expect(late.status).toBe(409);
    expect(await applicationRow(service.world, stored?.id ?? '')).toEqual(stored);
  });

  test.each(['', '0', '-1', '1.5', '999999999999', 'two'])(
    'the version "%s" of a draft that exists saves nothing and is no failure',
    async (expected) => {
      const draft = await draftAt('contact');
      const before = await applicationRow(service.world, draft.id);
      const answer = await fillStep(service, draft.browser, pageOf('contact'), 'next', {
        ...CONTACT,
        expected,
      });
      expect([400, 409]).toContain(answer.status);
      expect(await applicationRow(service.world, draft.id)).toEqual(before);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------
// The guards of a post, in the order of decision 16
// ---------------------------------------------------------------------------------------------------------

describe('16. the honeypot is answered as a save, with nothing stored', () => {
  test('on a draft: the 303 of a save, the row as it was, a line of the log that names no value', async () => {
    const draft = await draftAt('contact');
    const before = await applicationRow(service.world, draft.id);
    const logged = service.main.output().length;
    const answer = await fillStep(service, draft.browser, pageOf('contact'), 'next', {
      ...CONTACT,
      website: 'https://spam.example.org/offer of the day',
    });
    expectStep(answer, 'church');
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
    const refusedLines = (): string[] =>
      service.main
        .output()
        .slice(logged)
        .split('\n')
        .filter((line) => line.includes('application refused'));
    // The line comes through a pipe of the child process, which can be behind its answer.
    await expect.poll(refusedLines, { timeout: 5_000 }).toHaveLength(1);
    const refused = refusedLines();
    expect(JSON.parse(refused[0] ?? '{}')).toMatchObject({
      msg: 'application refused',
      reason: 'honeypot',
    });
    expect(refused[0]).not.toContain('spam');
  });

  test('back and leave are answered as their saves are', async () => {
    const draft = await draftAt('contact');
    const before = await applicationRow(service.world, draft.id);
    const website = 'https://spam.example.org';
    expectStep(
      await fillStep(service, draft.browser, pageOf('contact'), 'back', { website }),
      'about',
    );
    const left = await fillStep(service, draft.browser, pageOf('contact'), 'leave', { website });
    expect(left.status).toBe(303);
    expect(locationOf(left).searchParams.get('saved')).toBe('1');
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });

  test('on the first step: the 303 of a save, no person and no draft', async () => {
    const browser = await newBrowser(service);
    const answer = await fillStep(
      service,
      browser,
      pageOf(),
      'next',
      typedAbout({ website: 'anything' }),
    );
    expectStep(answer, 'contact');
    expect(await personsOf(browser.sub)).toEqual([]);
  });

  test('it comes before the fill time and the fields, and after the token', async () => {
    const draft = await draftAt('contact');
    const before = await applicationRow(service.world, draft.id);
    const path = pageOf('contact');
    const drawn = await open(service, draft.browser, path);
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    const quick = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      phone: 'no number at all',
      website: 'anything',
      token: own,
    });
    expectStep(quick, 'church');
    const forged = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      website: 'anything',
      token: 'forged',
    });
    expect(forged.status).toBe(400);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });
});

describe('16. the form token', () => {
  /** The token a page drew with one letter of its payload changed for another. */
  function changed(token: string): string {
    const letter = token.at(12) === 'A' ? 'B' : 'A';
    return `${token.slice(0, 12)}${letter}${token.slice(13)}`;
  }

  interface Case {
    name: string;
    token: (own: string, draft: Draft) => Promise<string | null> | string | null;
  }

  const UNREAD: Case[] = [
    { name: 'missing', token: () => null },
    { name: 'empty', token: () => '' },
    { name: 'of no form', token: () => 'not.a-token' },
    { name: 'changed in one letter', token: (own) => changed(agedToken(service, own)) },
    {
      name: 'signed under another secret',
      token: (own) =>
        issueFormToken(randomBytes(32), { ...claimOf(service, own), at: Date.now() - 10_000 }),
    },
    {
      name: 'of another season',
      token: async (_own, draft) =>
        tokenFor(draft.browser, await newSeason(service.world), {
          step: 'contact',
          application: draft.id,
        }),
    },
    {
      name: "of another person's application",
      token: async (own) => agedToken(service, own, { application: (await draftAt('contact')).id }),
    },
    {
      name: 'of another account, for the same application',
      token: async (own) =>
        issueFormToken(accountSecret(service, (await newBrowser(service)).sub), {
          ...claimOf(service, own),
          at: Date.now() - 10_000,
        }),
    },
  ];

  const LATE: Case[] = [
    { name: 'drawn this moment (too fast)', token: (own) => own },
    {
      name: 'drawn 25 hours ago (too old)',
      token: (own) => agedToken(service, own, { age: 1.05 * DAY_MS }),
    },
  ];

  async function refusedWith(token: Case['token']): Promise<{ draft: Draft; answer: Answer }> {
    const draft = await draftAt('contact');
    const before = await applicationRow(service.world, draft.id);
    const path = pageOf('contact');
    const drawn = await open(service, draft.browser, path);
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      ...CONTACT,
      token: await token(own, draft),
    });
    expect(answer.status).toBe(400);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
    expect(announced(answer.page, 'alert')).not.toBe('');
    expect(drawnStep(service, answer)).toBe('contact');
    return { draft, answer };
  }

  test.each(UNREAD)(
    '68. $name: 400, the step as it is now with nothing of what was posted, and a sentence',
    async ({ token }) => {
      const { answer } = await refusedWith(token);
      for (const typed of ['Orasul Exemplu', '0722 987 654', '722987654']) {
        expect(answer.body, typed).not.toContain(typed);
      }
      expect(valueIn(theStepForm(answer), 'city')).toBe('');
      expect(announced(answer.page, 'alert')).toBe(t('applyPage.notice.foreign'));
    },
  );

  test.each(LATE)(
    '$name: 400, nothing stored, what was typed kept with a sentence and a fresh token',
    async ({ token }) => {
      const path = pageOf('contact');
      const { draft, answer } = await refusedWith(token);
      expectKept(theStepForm(answer), CONTACT);

      const again = await postStep(service, draft.browser, { answer, path }, 'next');
      expectStep(again, 'church');
      expect((await applicationRow(service.world, draft.id)).core['city']).toBe('Orasul Exemplu');
    },
  );

  test('of another step: neither step is stored', async () => {
    const draft = await draftAt('help');
    const before = await applicationRow(service.world, draft.id);
    const path = pageOf('contact');
    const drawn = await open(service, draft.browser, path);
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      ...CONTACT,
      token: agedToken(service, own, { step: 'church' }),
    });
    // 400 where the address names the step the form is of; 422 where the token alone names it.
    expect([400, 422]).toContain(answer.status);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });

  test('the token as the page drew it is taken once 2 seconds have passed', async () => {
    const draft = await draftAt('contact');
    const path = pageOf('contact');
    const drawn = await open(service, draft.browser, path);
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 2_200);
    });
    expectStep(
      await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
        ...CONTACT,
        token: own,
      }),
      'church',
    );
  });

  test('a token drawn 23 hours ago is still taken', async () => {
    const draft = await draftAt('contact');
    const path = pageOf('contact');
    const drawn = await open(service, draft.browser, path);
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    expectStep(
      await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
        ...CONTACT,
        token: agedToken(service, own, { age: DAY_MS - 3_600_000 }),
      }),
      'church',
    );
  });
});

describe('15. the limits', () => {
  test(
    'the 121st post of an address in an hour is 429 with Retry-After; another address is not',
    async () => {
      const draft = await draftAt('contact');
      const path = pageOf('contact');
      const drawn = await open(service, draft.browser, path);
      const started = Date.now();
      const typed = { ...CONTACT, phone: 'no number' };
      for (let batch = 0; batch < 12; batch += 1) {
        const answers = await Promise.all(
          Array.from({ length: 10 }, () =>
            postStep(service, draft.browser, { answer: drawn, path }, 'next', typed),
          ),
        );
        expect(answers.map((each) => each.status)).toEqual(Array(10).fill(422));
      }
      // The bucket gives one more every 30 seconds: no more than that passes after the 120th.
      let refused: Answer | undefined;
      for (let count = 0; count < 4 && refused === undefined; count += 1) {
        const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
          ...CONTACT,
          phone: 'no number',
        });
        if (answer.status === 429) refused = answer;
      }
      expect(refused, `after ${String(Date.now() - started)} ms`).toBeDefined();
      if (refused === undefined) return;
      const seconds = Number(headerOf(refused, 'retry-after'));
      expect(Number.isInteger(seconds)).toBe(true);
      expect(seconds).toBeGreaterThanOrEqual(1);
      expect(seconds).toBeLessThanOrEqual(30);
      expect(announced(refused.page, 'alert')).not.toBe('');
      expectKept(theStepForm(refused), typed);

      // Reading is not a post, and the same person from another address has a bucket of their own.
      expect((await open(service, draft.browser, path)).status).toBe(200);
      const elsewhere: Browser = { ...draft.browser, address: newClientAddress() };
      expectStep(
        await postStep(service, elsewhere, { answer: drawn, path }, 'next', CONTACT),
        'church',
      );
    },
    LONG_TIMEOUT,
  );

  test('the 301st save of a person in an hour is 429 with Retry-After, and nothing is stored', async () => {
    const draft = await draftAt('contact');
    await asOwner(service.world, draft.person, async (client) => {
      let hits = 0;
      while (hits < 300) {
        ({ hits } = await hitCounter(client, {
          name: 'application.save',
          key: draft.person,
          windowSeconds: 3600,
          limit: 300,
          secret: service.world.secret,
        }));
      }
    });
    const before = await applicationRow(service.world, draft.id);
    /** The seconds left of the counter's window, an hour of the database's clock. */
    const left = async (): Promise<number> =>
      (
        await adminRow<{ left: number }>(
          service.world,
          `select ceil(3600 - extract(epoch from now())::numeric % 3600)::integer as left`,
        )
      ).left;
    const most = await left();
    const answer = await fillStep(service, draft.browser, pageOf('contact'), 'next', CONTACT);
    const least = await left();
    expect(answer.status).toBe(429);
    expect(headerOf(answer, 'retry-after')).toMatch(/^[1-9][0-9]*$/);
    const wait = Number(headerOf(answer, 'retry-after'));
    expect(wait).toBeLessThanOrEqual(most);
    expect(wait).toBeGreaterThanOrEqual(least);
    expect(announced(answer.page, 'alert')).not.toBe('');
    expectKept(theStepForm(answer), CONTACT);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });
});

describe('16. the body of a post', () => {
  test.each([false, true])(
    'over 1 MiB (in pieces without a length: %s): 413 and nothing stored',
    async (chunked) => {
      const draft = await draftAt('contact');
      const before = await applicationRow(service.world, draft.id);
      const path = pageOf('contact');
      const form = theStepForm(await open(service, draft.browser, path));
      const token = agedToken(service, valueIn(form, 'token') ?? '');
      const body = new URLSearchParams(
        entriesOf(form, 'next', { token, city: 'x'.repeat(1_048_576) }),
      );
      const answer = await post(
        service,
        draft.browser,
        targetOf(form, path),
        body.toString(),
        chunked ? { chunked } : {},
      );
      expect(answer.status).toBe(413);
      expect(await applicationRow(service.world, draft.id)).toEqual(before);
    },
  );

  test('of 700 KiB is read: its field is refused, not the body', async () => {
    const { browser } = await draftAt('help');
    const answer = await fillStep(service, browser, pageOf('help'), 'next', {
      experienceChildren: 'x'.repeat(716_800),
    });
    expect(answer.status).toBe(422);
  });

  test.each(['application/json', 'multipart/form-data; boundary=example', 'text/plain', ''])(
    'of the type "%s": 415 and nothing stored',
    async (type) => {
      const draft = await draftAt('contact');
      const before = await applicationRow(service.world, draft.id);
      const path = pageOf('contact');
      const form = theStepForm(await open(service, draft.browser, path));
      const token = agedToken(service, valueIn(form, 'token') ?? '');
      const body = new URLSearchParams(entriesOf(form, 'next', { ...CONTACT, token }));
      const answer = await post(service, draft.browser, targetOf(form, path), body.toString(), {
        type,
      });
      expect(answer.status).toBe(415);
      expect(await applicationRow(service.world, draft.id)).toEqual(before);
    },
  );

  test('bytes that are no UTF-8 are 400 and nothing stored', async () => {
    const draft = await draftAt('contact');
    const before = await applicationRow(service.world, draft.id);
    const path = pageOf('contact');
    const form = theStepForm(await open(service, draft.browser, path));
    const token = agedToken(service, valueIn(form, 'token') ?? '');
    const body = new URLSearchParams(entriesOf(form, 'next', { token, city: null }));
    const bytes = Buffer.concat([
      Buffer.from(`${body.toString()}&city=`, 'utf8'),
      Buffer.from([0xc3, 0x28]),
    ]);
    const answer = await post(service, draft.browser, targetOf(form, path), bytes);
    expect(answer.status).toBe(400);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The season
// ---------------------------------------------------------------------------------------------------------

describe('42. a season that is not there, or takes no applications', () => {
  test('unknown, out of form or in draft: 404 to a reading and to a post', async () => {
    const draft = await newSeason(service.world, { state: 'draft' });
    const browser = await newBrowser(service);
    const token = tokenFor(browser, draft, { step: 'about' });
    for (const slug of ['example-nowhere', 'Example_Nowhere', 'x'.repeat(61), draft.slug]) {
      const read = await open(service, browser, seasonPath(slug));
      expect(read.status, slug).toBe(404);
      expect(stepForm(read.page), slug).toBeUndefined();
      expect(wordsOf(read.page), slug).not.toContain('Example Season');
      const posted = await post(
        service,
        browser,
        seasonPath(slug),
        bodyOf({ action: 'next', token, website: '', ...typedAbout() }),
      );
      expect(posted.status, slug).toBe(404);
    }
    expect(await personsOf(browser.sub)).toEqual([]);
    expect(await applicationsOf(service.world, draft.id)).toEqual([]);
  });

  test('not open yet: a sentence with its day, no form', async () => {
    const later = await newSeason(service.world, { state: 'announced', opens: 4, closes: 20 });
    const answer = await open(service, await newBrowser(service), seasonPath(later.slug));
    expect(answer.status).toBe(200);
    expect(stepForm(answer.page)).toBeUndefined();
    expect(namesDay(wordsOf(answer.page), later.opensOn), wordsOf(answer.page)).toBe(true);
  });

  test('closed, by its state or by its last day: a sentence that differs from the one before, no form', async () => {
    const later = await newSeason(service.world, { state: 'announced', opens: 4, closes: 20 });
    const browser = await newBrowser(service);
    const soon = wordsOf((await open(service, browser, seasonPath(later.slug))).page);
    for (const closed of [
      await newSeason(service.world, { state: 'preparation', opens: -30, closes: -2 }),
      await newSeason(service.world, { state: 'preparation', opens: -30, closes: 5 }),
      await newSeason(service.world, { opens: -30, closes: -1 }),
    ]) {
      const answer = await open(service, browser, seasonPath(closed.slug));
      expect(answer.status).toBe(200);
      expect(stepForm(answer.page)).toBeUndefined();
      expect(wordsOf(answer.page)).not.toBe('');
      expect(wordsOf(answer.page)).not.toBe(soon);
      expect(wordsOf(answer.page)).toContain(
        t('applyPage.closed.text', { season: 'Example Season' }),
      );
    }
  });

  test('a first step posted to a season that closed since makes no person and no draft', async () => {
    const closed = await newSeason(service.world, { opens: -30, closes: -1 });
    const browser = await newBrowser(service);
    const token = tokenFor(browser, closed, { step: 'about' });
    const answer = await post(
      service,
      browser,
      seasonPath(closed.slug),
      bodyOf({ action: 'next', token, website: '', ...typedAbout() }),
    );
    expect(answer.status).not.toBe(303);
    expect(answer.status).toBeLessThan(500);
    expect(stepForm(answer.page)).toBeUndefined();
    expect(await applicationsOf(service.world, closed.id)).toEqual([]);
    expect(await personsOf(browser.sub)).toEqual([]);
  });

  test('a draft of a season that has left its registration is still shown to its owner', async () => {
    const closed = await newSeason(service.world, { state: 'preparation', opens: -30, closes: -2 });
    const { browser, person } = await newApplicant(service);
    const stranger = await newBrowser(service);
    await insertApplication(service.world, {
      season: closed.id,
      person,
      definition: closed.definition,
      core: { givenName: 'Ana', familyName: 'Example', birthDate: adult },
    });
    const own = await open(service, browser, seasonPath(closed.slug));
    const others = await open(service, stranger, seasonPath(closed.slug));
    expect(own.status).toBe(200);
    expect(others.status).toBe(200);
    expect(wordsOf(own.page)).not.toBe(wordsOf(others.page));
  });
});

// ---------------------------------------------------------------------------------------------------------
// Another person's application
// ---------------------------------------------------------------------------------------------------------

describe("39. another person's application is untouchable, whatever the form says", () => {
  test("a post with another's token and version changes neither application", async () => {
    const owner = await draftAt('contact');
    const other = await draftAt('contact');
    const path = pageOf('contact');
    const page = await open(service, owner.browser, path);
    const rows = [
      await applicationRow(service.world, owner.id),
      await applicationRow(service.world, other.id),
    ];
    const answer = await postStep(service, other.browser, { answer: page, path }, 'next', {
      ...CONTACT,
      city: 'Orasul Altuia',
    });
    expect(answer.status).toBe(400);
    expect([
      await applicationRow(service.world, owner.id),
      await applicationRow(service.world, other.id),
    ]).toEqual(rows);
  });

  test("an account with no application posts another's token: the owner's is as it was, and none is made", async () => {
    const owner = await draftAt('contact');
    const browser = await newBrowser(service);
    const path = pageOf('contact');
    const page = await open(service, owner.browser, path);
    const before = await applicationRow(service.world, owner.id);
    const answer = await postStep(service, browser, { answer: page, path }, 'next', CONTACT);
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(answer.status).toBeLessThan(500);
    expect(answer.body).not.toContain(owner.id);
    expect(await applicationRow(service.world, owner.id)).toEqual(before);
    expect(await personsOf(browser.sub)).toEqual([]);
  });

  test("a page never shows another's answers", async () => {
    const owner = await draftAt('contact');
    await fillStep(service, owner.browser, pageOf('contact'), 'next', {
      ...CONTACT,
      city: 'Orasul Ascuns',
    });
    const mine = await open(service, owner.browser, pageOf('contact'));
    expect(mine.body).toContain('Orasul Ascuns');
    const other = await draftAt('church');
    for (const path of [pageOf('contact'), `${pageOf('contact')}&application=${owner.id}`]) {
      const answer = await open(service, other.browser, path);
      expect(answer.status).toBe(200);
      expect(answer.body).not.toContain('Orasul Ascuns');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// A later version of the questions
// ---------------------------------------------------------------------------------------------------------

describe('12. a draft moves to a later version of the questions at its next save', () => {
  test('the answers it no longer asks are dropped, the sealed ones too, and the next page says so', async () => {
    const { world } = service;
    const own = await newSeason(world);
    const draft = await draftAt('consents', { of: own });
    const before = await applicationRow(world, draft.id);
    expect(Object.keys(before.extra).sort()).toEqual([Q_SHORT, Q_CHOICE].sort());
    expect(await sealedRows(SEALED_TABLES.sensitiveAnswer, draft.id)).toHaveLength(1);
    const added = questionKey(7);
    const later = await insertDefinition(world, own.id, 2, [singleChoice(2), shortText(7)]);

    // Before any save, the step that asks them says so, and is drawn from the later version.
    const early = await open(service, draft.browser, seasonPath(own.slug, 'season'));
    expect(noticed(early.page, 'changed')).toBe(t('applyPage.notice.changed'));
    expect(questionName(theStepForm(early), added)).not.toBe('');

    const path = seasonPath(own.slug, 'church');
    const answer = await fillStep(service, draft.browser, path, 'next');
    expectStep(answer, 'help', own.slug);
    const row = await applicationRow(world, draft.id);
    expect(row.definition).toBe(later);
    expect(row.extra).toEqual({ [Q_CHOICE]: before.extra[Q_CHOICE] });
    expect(await sealedRows(SEALED_TABLES.sensitiveAnswer, draft.id)).toEqual([]);

    const { pathname, search } = locationOf(answer);
    const next = await open(service, draft.browser, `${pathname}${search}`);
    expect(drawnStep(service, next)).toBe('help');
    const plain = await open(service, draft.browser, seasonPath(own.slug, 'help'));
    const said = (page: Answer): string =>
      [announced(page.page, 'status'), announced(page.page, 'alert')].join(' ').trim();
    expect(said(next)).not.toBe('');
    expect(said(next)).not.toBe(said(plain));

    const form = theStepForm(await open(service, draft.browser, seasonPath(own.slug, 'season')));
    expect(questionName(form, added)).not.toBe('');
    expect(form.controls.some((each) => each.name.endsWith(Q_SHORT))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// An edit after sending
// ---------------------------------------------------------------------------------------------------------

describe('3, 13 and 44. an edit of a sent application', () => {
  async function sent(): Promise<Draft> {
    const { world } = service;
    const { browser, person } = await newApplicant(service);
    const application = await fillApplication(world, person, season.id, { birthDate: adult });
    await submitOwn(world, person, application, randomUUID());
    return { browser, person, id: application.id };
  }

  test('the group ?step= names is drawn, its save changes the row and goes back to the status page', async () => {
    const application = await sent();
    const path = pageOf('contact');
    const drawn = await open(service, application.browser, path);
    expect(drawn.status).toBe(200);
    expect(drawnStep(service, drawn)).toBe('contact');
    const [action] = actionsOf(theStepForm(drawn)).filter((each) => each !== 'back');
    const answer = await postStep(
      service,
      application.browser,
      { answer: drawn, path },
      action === 'leave' ? 'leave' : 'next',
      { city: 'Orasul Schimbat' },
    );
    expect(answer.status).toBe(303);
    const location = locationOf(answer);
    expect(location.pathname).toBe(`/apply/${season.slug}`);
    expect(location.searchParams.has('step')).toBe(false);
    const row = await applicationRow(service.world, application.id);
    expect(row.status).toBe('submitted');
    expect(row.core['city']).toBe('Orasul Schimbat');
    const status = await open(
      service,
      application.browser,
      `${location.pathname}${location.search}`,
    );
    expect(stepForm(status.page)).toBeUndefined();
    expect(wordsOf(status.page)).toContain('Orasul Schimbat');
  });

  test('it is checked as a sending is: a required field emptied is refused beside it', async () => {
    const application = await sent();
    const before = await applicationRow(service.world, application.id);
    const answer = await fillStep(service, application.browser, pageOf('contact'), 'next', {
      city: '',
    });
    expect(answer.status).toBe(422);
    expect(besideField(answer.page, theStepForm(answer), 'city')).toContain(
      t('apply.error.required'),
    );
    expect(await applicationRow(service.world, application.id)).toEqual(before);
  });

  test('once its review has begun no step is drawn, and a form drawn before saves nothing', async () => {
    const application = await sent();
    const path = pageOf('contact');
    const drawn = await open(service, application.browser, path);
    await asAdmin(service.world, (client) =>
      client.query(
        `update application set status = 'in_review', version = version + 1 where id = $1`,
        [application.id],
      ),
    );
    const before = await applicationRow(service.world, application.id);
    const answer = await postStep(service, application.browser, { answer: drawn, path }, 'next', {
      city: 'Orasul Tarziu',
      expected: String(before.version),
    });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(answer.status).toBeLessThan(500);
    expect(await applicationRow(service.world, application.id)).toEqual(before);
    const again = await open(service, application.browser, path);
    expect(again.status).toBe(200);
    expect(stepForm(again.page)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------
// A deployment without what applying needs
// ---------------------------------------------------------------------------------------------------------

describe('53. a deployment without a secret or the keys', () => {
  let instances: { name: string; instance: Instance }[] = [];

  beforeAll(async () => {
    const lacking: [string, Record<string, string>][] = [
      ['APP_FORM_SECRET', { APP_FORM_SECRET: '' }],
      ['RATE_COUNTER_SECRET', { RATE_COUNTER_SECRET: '' }],
      ['MAIL_ADDRESS_SECRET', { MAIL_ADDRESS_SECRET: '' }],
      ['the C3 keys', { C3_MASTER_KEY: '', C3_MASTER_KEY_ID: '' }],
    ];
    instances = await Promise.all(
      lacking.map(async ([name, changes]) => ({ name, instance: await service.start(changes) })),
    );
  }, LONG_TIMEOUT);

  test('answers 503 with a sentence to a reading and to a post, and the rest of app runs', async () => {
    const draft = await draftAt('contact');
    const path = pageOf('contact');
    const before = await applicationRow(service.world, draft.id);
    const drawn = await open(service, draft.browser, path);
    for (const { name, instance } of instances) {
      const read = await open(service, draft.browser, path, { instance });
      expect(read.status, name).toBe(503);
      expect(wordsOf(read.page), name).toContain(t('guardian.unavailable.text'));
      expect(stepForm(read.page), name).toBeUndefined();
      const posted = await postStep(
        service,
        draft.browser,
        { answer: drawn, path },
        'next',
        CONTACT,
        { instance },
      );
      expect(posted.status, name).toBe(503);
      expect((await open(service, draft.browser, '/account', { instance })).status, name).toBe(200);
      expect(instance.output(), name).not.toContain('Orasul Exemplu');
    }
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });

  test('keys that open nothing of the database are 503 for a step that holds a sealed value', async () => {
    const instance = await service.start({ C3_MASTER_KEY: randomBytes(32).toString('base64') });
    const draft = await draftAt('dependents');
    const health = await open(service, draft.browser, pageOf('health'), { instance });
    expect(health.status).toBe(503);
    expect(wordsOf(health.page)).toContain(t('guardian.unavailable.text'));

    const path = pageOf('church');
    const before = await applicationRow(service.world, draft.id);
    const stood = await sealedRows(SEALED_TABLES.pastor, draft.id);
    const drawn = await open(service, draft.browser, path);
    const posted = await postStep(
      service,
      draft.browser,
      { answer: drawn, path },
      'next',
      { 'pastor.name': 'Ilie Example', 'pastor.email': 'ilie.example@example.org' },
      { instance },
    );
    expect(posted.status).toBe(503);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
    expect(await sealedRows(SEALED_TABLES.pastor, draft.id)).toEqual(stood);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The language, what the answers carry, and what leaves no trace
// ---------------------------------------------------------------------------------------------------------

describe('30 and 39. the language of a page', () => {
  test('without a person: ?lang=, then the browser; the redirect keeps ?lang= and the person takes it', async () => {
    const browser = await newBrowser(service);
    const plain = await open(service, browser, pageOf());
    expect(languageOf(plain.page)).toBe('en');
    expect(wordsOf(plain.page)).toContain(t('apply.field.givenName.label'));

    const path = `${pageOf()}?lang=ro`;
    const romanian = await open(service, browser, path);
    expect(languageOf(romanian.page)).toBe('ro');
    expect(wordsOf(romanian.page)).toContain(translator('ro')('apply.field.givenName.label'));

    const answer = await postStep(
      service,
      browser,
      { answer: romanian, path },
      'next',
      typedAbout(),
    );
    expectStep(answer, 'contact');
    expect(locationOf(answer).searchParams.get('lang')).toBe('ro');
    expect((await personsOf(browser.sub)).map((each) => each['locale'])).toEqual(['ro']);
  });

  test("with a person: their own language over the browser's, and ?lang= over both", async () => {
    const { browser } = await draftAt('contact', { locale: 'es' });
    const own = await open(service, browser, pageOf('contact'));
    expect(languageOf(own.page)).toBe('es');
    expect(wordsOf(own.page)).toContain(translator('es')('apply.field.city.label'));
    const asked = await open(service, browser, `${pageOf('contact')}&lang=en`);
    expect(languageOf(asked.page)).toBe('en');
    const unknown = await open(service, browser, `${pageOf('contact')}&lang=xx`);
    expect(languageOf(unknown.page)).toBe('es');
  });

  test("a refusal is in the page's language", async () => {
    const { browser } = await draftAt('contact', { locale: 'ro' });
    const answer = await fillStep(service, browser, pageOf('contact'), 'next', {
      phoneCountry: 'RO',
      phone: 'none',
    });
    expect(answer.status).toBe(422);
    expect(languageOf(answer.page)).toBe('ro');
    expect(besideField(answer.page, theStepForm(answer), 'phone')).toContain(
      translator('ro')('apply.error.not_a_phone'),
    );
  });
});

describe('39. what every answer carries', () => {
  test('a page, a refusal and a redirect are no-store and noindex', async () => {
    const { browser } = await draftAt('contact');
    const path = pageOf('contact');
    const page = await open(service, browser, path);
    const refused = await postStep(service, browser, { answer: page, path }, 'next', {
      phone: 'none',
    });
    const saved = await postStep(service, browser, { answer: page, path }, 'next', CONTACT);
    const missing = await open(service, browser, seasonPath('example-nowhere'));
    expect([page, refused, saved, missing].map((each) => each.status)).toEqual([
      200, 422, 303, 404,
    ]);
    for (const answer of [page, refused, saved, missing]) {
      expect(headerOf(answer, 'cache-control'), String(answer.status)).toContain('no-store');
      expect(headerOf(answer, 'x-robots-tag'), String(answer.status)).toContain('noindex');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// After the review of part 3: the consents (66, 67), the account and the version of a form (68 to 71), the
// database (72), what was typed (73), the words (78) and the focus (79)
// ---------------------------------------------------------------------------------------------------------

/** A person with an application sent through the services. */
async function sentApplication(full: Partial<FullApplication> = {}): Promise<Draft> {
  const { world } = service;
  const { browser, person } = await newApplicant(service);
  const application = await fillApplication(world, person, season.id, {
    birthDate: adult,
    ...full,
  });
  await submitOwn(world, person, application, randomUUID());
  return { browser, person, id: application.id };
}

describe('66. a consent is drawn ticked only under the text it was given to', () => {
  const ALL: Changes = {
    'consents.privacy': 'yes',
    'consents.conduct': 'yes',
    'consents.photo': 'yes',
    'consents.newsletter': 'yes',
  };

  const ticks = (answer: Answer): Record<string, string[]> =>
    Object.fromEntries(
      APPLICANT_CONSENTS.map((kind) => [kind, ticked(theStepForm(answer), `consents.${kind}`)]),
    );

  /** The consents whose box says that its text is another one than was answered. */
  const renewed = (page: Element): (string | undefined)[] =>
    all(page, (each) => each.attributes.has('data-consent'))
      .filter((each) => wordsOf(each).includes(t('applyPage.consent.renewed')))
      .map((each) => each.attributes.get('data-consent'));

  test('a notice published since empties its box, with a sentence, and the next save does not tick it', async () => {
    const draft = await draftAt('consents');
    const path = pageOf('consents');
    expectStep(await fillStep(service, draft.browser, path, 'next', ALL), 'review');
    const before = await open(service, draft.browser, path);
    expect(ticks(before)).toEqual({
      privacy: ['yes'],
      conduct: ['yes'],
      photo: ['yes'],
      newsletter: ['yes'],
    });
    expect(renewed(before.page)).toEqual([]);

    await publishPage(service.world, 'privacy');
    const again = await open(service, draft.browser, path);
    expect(again.status).toBe(200);
    expect(ticks(again)).toEqual({
      privacy: [],
      conduct: ['yes'],
      photo: ['yes'],
      newsletter: ['yes'],
    });
    expect(renewed(again.page)).toEqual(['privacy']);
    expect(besideField(again.page, theStepForm(again), 'consents.privacy')).toContain(
      t('applyPage.consent.renewed'),
    );

    // Saved as drawn, the box is not ticked under the later text either.
    await postStep(service, draft.browser, { answer: again, path }, 'next');
    const { consents } = (await applicationRow(service.world, draft.id)).core as {
      consents?: Record<string, unknown>;
    };
    expect(consents).toMatchObject({ privacy: false, conduct: true });
  });

  test('opened in another language, the two texts of the messages are asked again', async () => {
    const draft = await draftAt('review');
    const own = await open(service, draft.browser, pageOf('consents'));
    expect(ticks(own)['photo']).not.toEqual([]);
    const other = await open(service, draft.browser, `${pageOf('consents')}&lang=ro`);
    expect(ticks(other)).toMatchObject({
      privacy: ['yes'],
      conduct: ['yes'],
      photo: [],
      newsletter: [],
    });
    expect(wordsOf(other.page)).toContain(translator('ro')('applyPage.consent.renewed'));
  });

  test('18. a text changed between the drawing and the post: 409, its box empty, the other ticks kept', async () => {
    const draft = await draftAt('consents');
    const path = pageOf('consents');
    const drawn = await open(service, draft.browser, path);
    await publishPage(service.world, 'rules');
    const before = await applicationRow(service.world, draft.id);
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', ALL);
    expect(answer.status).toBe(409);
    expect(noticed(answer.page, 'texts')).toBe(t('applyPage.notice.texts'));
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
    expect(ticks(answer)).toEqual({
      privacy: ['yes'],
      conduct: [],
      photo: ['yes'],
      newsletter: ['yes'],
    });
    expect(renewed(answer.page)).toEqual(['conduct']);

    expectStep(
      await postStep(service, draft.browser, { answer, path }, 'next', {
        'consents.conduct': 'yes',
      }),
      'review',
    );
  });

  test('a form too old keeps no tick given to a text that changed since', async () => {
    const draft = await draftAt('consents');
    const path = pageOf('consents');
    const drawn = await open(service, draft.browser, path);
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    await publishPage(service.world, 'privacy');
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      ...ALL,
      token: agedToken(service, own, { age: 1.05 * DAY_MS }),
    });
    expect(answer.status).toBe(400);
    expect(ticks(answer)).toMatchObject({ privacy: [], conduct: ['yes'], photo: ['yes'] });
  });

  test.each([
    { name: 'without the references of the texts', texts: null },
    { name: 'with references out of form', texts: 'page:privacy@nothing - - -' },
  ])('73. a post of the consents $name is refused and stores nothing', async ({ texts }) => {
    const draft = await draftAt('consents');
    const before = await applicationRow(service.world, draft.id);
    const answer = await fillStep(service, draft.browser, pageOf('consents'), 'next', {
      ...ALL,
      texts,
    });
    expect(answer.status).toBe(400);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
    expect(ticks(answer)).toEqual({ privacy: [], conduct: [], photo: [], newsletter: [] });
  });
});

describe('67. a consent names the text that was shown, or there is none', () => {
  let bare: Service;

  beforeAll(async () => {
    bare = await startService();
    await publishPage(bare.world, 'privacy');
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await (bare as Service | undefined)?.close();
  }, LONG_TIMEOUT);

  test(
    'rules not published: no box, a sentence, the step stays to be finished; once published it is asked',
    async () => {
      const of = await newSeason(bare.world);
      const { browser, person } = await newApplicant(bare);
      const full = { birthDate: await yearsBefore(bare.world, of.startsOn, 25) };
      let draft = await startDraft(bare.world, person, of.id, fullAbout(full));
      for (const [step, input] of fullSteps(full)) {
        if (step === 'consents') break;
        draft = await saveOwnStep(bare.world, person, draft, step, input);
      }
      const path = seasonPath(of.slug, 'consents');
      const drawn = await open(bare, browser, path);
      const form = theStepForm(drawn);
      expect(named(form, 'consents.privacy')).toHaveLength(1);
      expect(named(form, 'consents.conduct')).toEqual([]);
      expect(wordsOf(drawn.page)).toContain(t('applyPage.consent.unpublished'));

      // Ticked by hand all the same: the answer is to nothing, and is not kept.
      const answer = await postStep(bare, browser, { answer: drawn, path }, 'next', {
        'consents.privacy': 'yes',
        'consents.conduct': 'yes',
        'consents.photo': 'no',
      });
      expectStep(answer, 'review', of.slug);
      const { consents } = (await applicationRow(bare.world, draft.id)).core as {
        consents?: Record<string, unknown>;
      };
      expect(consents).toMatchObject({ privacy: true, photo: false });
      expect(consents).not.toHaveProperty('conduct');

      const rules = await publishPage(bare.world, 'rules');
      const row = await applicationRow(bare.world, draft.id);
      await expect(submitOwn(bare.world, person, row, randomUUID())).rejects.toMatchObject({
        code: 'incomplete',
        steps: ['consents'],
      });
      const review = wordsOf((await open(bare, browser, seasonPath(of.slug, 'review'))).page);
      expect(review).toContain(t('applicationPage.missing.title'));

      expectStep(
        await fillStep(bare, browser, path, 'next', { 'consents.conduct': 'yes' }),
        'review',
        of.slug,
      );
      await submitOwn(bare.world, person, await applicationRow(bare.world, draft.id), randomUUID());
      expect(
        await adminRow(
          bare.world,
          `select given, text_ref from consent where application_id = $1 and kind = 'conduct'`,
          [draft.id],
        ),
      ).toEqual({ given: true, text_ref: `page:rules@${rules}` });
    },
    LONG_TIMEOUT,
  );
});

describe('68. a form belongs to the account it was drawn for', () => {
  test("one person's answers are not drawn into another's form, nor saved by its next press", async () => {
    const owner = await draftAt('health');
    const other = await draftAt('health');
    const path = pageOf('health');
    const page = await open(service, owner.browser, path);
    const health = {
      'medical.hasNeeds': 'yes',
      'medical.needs': 'The invented needs of person A',
      'emergency.name': 'Ancuta Example',
    };
    const answer = await postStep(service, other.browser, { answer: page, path }, 'next', health);
    expect(answer.status).toBe(400);
    expect(answer.body).not.toContain('The invented needs of person A');
    expect(answer.body).not.toContain('Ancuta Example');
    expect(announced(answer.page, 'alert')).toBe(t('applyPage.notice.foreign'));
    expect((await postStep(service, other.browser, { answer, path }, 'next')).status).toBe(303);
    expect(await sealedRows(SEALED_TABLES.medical, other.id)).toEqual([]);
  });

  test('a first step drawn for one account makes no person of another', async () => {
    const first = await newBrowser(service);
    const second = await newBrowser(service);
    const path = pageOf();
    const page = await open(service, first, path);
    const typed = typedAbout({ givenName: 'Persoana Example' });
    const answer = await postStep(service, second, { answer: page, path }, 'next', typed);
    expect(answer.status).toBe(400);
    expect(answer.body).not.toContain('Persoana Example');
    expect(await personsOf(second.sub)).toEqual([]);
  });
});

describe('69. a refused step keeps the version it was posted with', () => {
  async function savedElsewhere(): Promise<{ draft: Draft; drawn: Answer }> {
    const draft = await draftAt('contact');
    const path = pageOf('contact');
    const drawn = await open(service, draft.browser, path);
    expectStep(
      await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
        ...CONTACT,
        postalAddress: 'Strada Celuilalt 9',
      }),
      'church',
    );
    return { draft, drawn };
  }

  test.each([
    { name: 'too old', age: 1.05 * DAY_MS },
    { name: 'too fast', age: 0 },
  ])('$name: the next press is 409 when another device saved in between', async ({ age }) => {
    const { draft, drawn } = await savedElsewhere();
    const path = pageOf('contact');
    const stored = await applicationRow(service.world, draft.id);
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    const refused = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      ...CONTACT,
      city: 'Orasul Intarziat',
      token: agedToken(service, own, { age }),
    });
    expect(refused.status).toBe(400);
    const form = theStepForm(refused);
    expect(valueIn(form, 'city')).toBe('Orasul Intarziat');
    expect(valueIn(form, 'expected')).toBe(valueIn(theStepForm(drawn), 'expected'));
    const next = await postStep(service, draft.browser, { answer: refused, path }, 'next');
    expect(next.status).toBe(409);
    expect(announced(next.page, 'alert')).toContain('Orasul Intarziat');
    expect(await applicationRow(service.world, draft.id)).toEqual(stored);
  });

  test('a first step too old, with a draft made since: the next press is 409', async () => {
    const browser = await newBrowser(service);
    const path = pageOf();
    const drawn = await open(service, browser, path);
    expectStep(
      await postStep(service, browser, { answer: drawn, path }, 'next', typedAbout()),
      'contact',
    );
    const own = valueIn(theStepForm(drawn), 'token') ?? '';
    const refused = await postStep(service, browser, { answer: drawn, path }, 'next', {
      ...typedAbout({ givenName: 'Sorina Example' }),
      token: agedToken(service, own, { age: 1.05 * DAY_MS }),
    });
    expect(refused.status).toBe(400);
    const next = await postStep(service, browser, { answer: refused, path }, 'next');
    expect(next.status).toBe(409);
    expect((await personsOf(browser.sub)).map((each) => each['given_name'])).toEqual([
      'Ioana Maria',
    ]);
  });
});

describe("70. the address is the session's at every save", () => {
  const addressOf = async (person: string): Promise<string> =>
    (
      await adminRow<{ email: string }>(
        service.world,
        `select email from person_contact where person_id = $1`,
        [person],
      )
    ).email;

  const setAddress = (person: string, email: string): Promise<unknown> =>
    asAdmin(service.world, (client) =>
      client.query(`update person_contact set email = $2 where person_id = $1`, [person, email]),
    );

  test('a save brings the address of the account, and the confirmation goes to it', async () => {
    const draft = await draftAt('review');
    const old = `old.${randomUUID()}@example.org`;
    await setAddress(draft.person, old);
    expect((await fillStep(service, draft.browser, pageOf('church'), 'next')).status).toBe(303);
    expect(await addressOf(draft.person)).toBe(draft.browser.email);
    const row = await applicationRow(service.world, draft.id);
    await submitOwn(service.world, draft.person, row, randomUUID());
    const recipients = await adminRows<{ recipient: string }>(
      service.world,
      `select recipient from email_outbox where kind = 'application.received' and recipient = any($1)`,
      [[old, draft.browser.email]],
    );
    expect(recipients).toEqual([{ recipient: draft.browser.email }]);
  });

  test('an address another person holds is answered as the first step answers it, and nothing is saved', async () => {
    const draft = await draftAt('church');
    await setAddress(draft.person, `old.${randomUUID()}@example.org`);
    await seedPerson(
      service.world,
      draft.browser.email === undefined ? {} : { email: draft.browser.email },
    );
    const before = await applicationRow(service.world, draft.id);
    const answer = await fillStep(service, draft.browser, pageOf('church'), 'next', {
      church: 'Biserica Adresei',
    });
    expect(answer.status).toBe(409);
    expect(noticed(answer.page, 'held')).toContain(t('applyPage.notice.held'));
    expect(valueIn(theStepForm(answer), 'church')).toBe('Biserica Adresei');
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  });
});

describe('71. the honeypot answers a sent application as its save does', () => {
  test('both lead to the status page with the same address', async () => {
    const application = await sentApplication();
    const path = pageOf('church');
    const filled = await fillStep(service, application.browser, path, 'next', {
      website: 'anything',
    });
    const saved = await fillStep(service, application.browser, path, 'next');
    expect([filled.status, saved.status]).toEqual([303, 303]);
    expect(locationOf(filled).href).toBe(locationOf(saved).href);
    expect(locationOf(filled).searchParams.get('saved')).toBe('1');
  });
});

describe('72. a database that does not answer is 503', () => {
  /** A request of the page as the framework gives it, over a pool of the test's choosing. */
  function requestOf(
    draft: Draft,
    pool: unknown,
    form?: URLSearchParams,
  ): { astro: ApplyAstro; url: URL } {
    const url = new URL(pageOf('contact'), 'http://app.invalid');
    const settings = loadSettings({ ...service.settings, APP_ORIGIN: service.main.origin });
    const astro = {
      url,
      params: { season: season.slug },
      clientAddress: draft.browser.address,
      cookies: { get: () => undefined },
      response: { headers: new Headers() },
      request: new Request(url, {
        ...(form === undefined
          ? {}
          : {
              method: 'POST',
              body: form.toString(),
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(Buffer.byteLength(form.toString())),
              },
            }),
      }),
      locals: {
        requestId: randomUUID(),
        settings,
        access: {
          session: { sub: draft.browser.sub, verifiedEmail: draft.browser.email },
          person: draft.person,
        },
        services: () => ({ pool }),
      },
    };
    return { astro: astro as unknown as ApplyAstro, url };
  }

  const silentLog = { child: () => silentLog, info: () => undefined, error: () => undefined };
  const log = silentLog as never;

  /** A listener that takes a connection and never says a word. */
  async function silence(): Promise<{ address: string; close: () => Promise<void> }> {
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    return {
      address: `postgresql://app_rw@127.0.0.1:${String(address.port)}/nothing`,
      close: () =>
        new Promise<void>((resolve) => {
          for (const socket of sockets) socket.destroy();
          server.close(() => {
            resolve();
          });
        }),
    };
  }

  test(
    'to a reading, and to a post whose save it leaves unanswered',
    async () => {
      const draft = await draftAt('contact');
      const before = await applicationRow(service.world, draft.id);
      const form = theStepForm(await open(service, draft.browser, pageOf('contact')));
      const token = agedToken(service, valueIn(form, 'token') ?? '');
      const body = new URLSearchParams(entriesOf(form, 'next', { ...CONTACT, token }));
      const listener = await silence();
      const silent = createPool(listener.address, 2);
      silent.on('error', () => undefined);
      try {
        const read = await handleApply(requestOf(draft, silent).astro, { log });
        expect(read).toMatchObject({ view: 'unavailable', status: 503 });

        // The database answers until the guards have passed, and no more.
        let answers = true;
        const now = (): typeof silent => (answers ? service.pool : silent);
        const failing = {
          query: (...args: [string, unknown[]]) => now().query(...args),
          connect: () => now().connect(),
        };
        const bucket = {
          take: () => {
            answers = false;
            return { allowed: true, retryAfterSeconds: 0 };
          },
        };
        const posted = await handleApply(requestOf(draft, failing, body).astro, {
          log,
          bucket: bucket as never,
        });
        expect(answers).toBe(false);
        expect(posted).toMatchObject({ status: 503 });
        expect(await applicationRow(service.world, draft.id)).toEqual(before);
      } finally {
        await silent.end();
        await listener.close();
      }
    },
    LONG_TIMEOUT,
  );
});

describe('73. what was typed on a stale step is listed whole', () => {
  test('an answer of a question out of form is there as it was typed', async () => {
    const draft = await draftAt('season');
    const path = pageOf('season');
    const drawn = await open(service, draft.browser, path);
    const form = theStepForm(drawn);
    const name = questionName(form, Q_SHORT);
    expectStep(
      await postStep(service, draft.browser, { answer: drawn, path }, 'next', { [name]: 'Short' }),
      'consents',
    );
    const long = `An invented answer over its length: ${'z'.repeat(80)}`;
    const answer = await postStep(service, draft.browser, { answer: drawn, path }, 'next', {
      [name]: long,
    });
    expect(answer.status).toBe(409);
    expect(valueIn(theStepForm(answer), name)).toBe('Short');
    expect(noticed(answer.page, 'stale')).toContain(long);
  });

  test('so are a date and a phone out of form', async () => {
    const draft = await draftAt('church');
    const about = await open(service, draft.browser, pageOf('about'));
    const contact = await open(service, draft.browser, pageOf('contact'));
    expect((await fillStep(service, draft.browser, pageOf('church'), 'next')).status).toBe(303);
    const late = await postStep(
      service,
      draft.browser,
      { answer: about, path: pageOf('about') },
      'next',
      { birthDate: '2001-02-31' },
    );
    expect(noticed(late.page, 'stale')).toContain('2001-02-31');
    const { phone } = (await applicationRow(service.world, draft.id)).core;
    const national = String(phone).replace('+40', '');
    const other = await postStep(
      service,
      draft.browser,
      { answer: contact, path: pageOf('contact') },
      'next',
      { phone: `home ${national}` },
    );
    expect(noticed(other.page, 'stale')).toContain(`home ${national}`);
  });
});

describe('78. the words say what to do', () => {
  test('a phone typed without a country: the fault and the focus are at the country', async () => {
    const draft = await draftAt('contact');
    const answer = await fillStep(service, draft.browser, pageOf('contact'), 'next', {
      phoneCountry: '',
      phone: '0722 123 456',
    });
    expect(answer.status).toBe(422);
    const form = theStepForm(answer);
    expect(besideField(answer.page, form, 'phoneCountry')).toContain(
      t('applyPage.fault.phoneCountry'),
    );
    expect(besideField(answer.page, form, 'phone')).not.toContain(t('apply.error.not_a_phone'));
    expect(focused(answer.page).map((each) => each.attributes.get('name'))).toEqual([
      'phoneCountry',
    ]);
    expect(valueIn(form, 'phone')).toBe('0722 123 456');
  });

  test('the first step says that gaps can be left, and what is needed to begin', async () => {
    const page = await open(service, await newBrowser(service), pageOf());
    expect(wordsOf(page.page)).toContain(t('applyPage.first'));
    for (const key of ['givenName', 'familyName'] as const) {
      expect(t('applyPage.first')).toContain(t(`apply.field.${key}.label`).toLowerCase());
    }
  });

  test("the guardian's step says what follows: at sending for a draft, by the button once sent", async () => {
    const draft = await draftAt('dependents', { full: { birthDate: minor, guardian: GUARDIAN } });
    const path = pageOf('guardian');
    const before = wordsOf((await open(service, draft.browser, path)).page);
    expect(before).toContain(t('applyPage.guardian.next'));

    const sent = await sentApplication({ birthDate: minor, guardian: GUARDIAN });
    const after = wordsOf((await open(service, sent.browser, path)).page);
    expect(after).not.toContain(t('applyPage.guardian.next'));
    expect(after).toContain(
      t('applyPage.guardian.again', { button: t('applicationPage.guardian.ask') }),
    );
  });

  test("a sent application that became a minor's: the guardian is asked as the details are saved", async () => {
    const sent = await sentApplication();
    expect(
      (
        await fillStep(service, sent.browser, pageOf('about'), 'next', {
          birthDate: minor,
        })
      ).status,
    ).toBe(303);
    const words = wordsOf((await open(service, sent.browser, pageOf('guardian'))).page);
    expect(words).toContain(t('applyPage.guardian.sent'));
    expect(words).not.toContain(t('applyPage.guardian.next'));
  });
});

describe('79. the first field at fault takes the focus without a script', () => {
  /** Every field of a step out of form at once, under the names the step posts. */
  const BAD: { step: StepKey; typed: Changes }[] = [
    {
      step: 'about',
      typed: { givenName: 'a<b>', familyName: 'a<b>', birthDate: '1800-01-01', tshirtSize: 'none' },
    },
    { step: 'contact', typed: { phone: 'none', city: 'a<b>', postalAddress: 'a<b>' } },
    {
      step: 'church',
      typed: {
        church: 'a<b>',
        service: 'a<b>c',
        'pastor.name': '<b>x',
        'pastor.phone': 'none',
        'pastor.email': 'none',
      },
    },
    {
      step: 'help',
      typed: {
        experienceChildren: 'a<b>',
        earlierTrips: 'a<b>',
        helpDuringOther: 'a<b>',
        helpBeforeOther: 'a<b>',
        serveWith: 'a<b>',
        preferredLocation: 'a<b>',
      },
    },
    {
      step: 'health',
      typed: {
        'medical.hasNeeds': 'yes',
        'medical.needs': 'a<b>',
        'medical.diet': 'a<b>',
        'emergency.name': 'a<b>',
        'emergency.relationship': 'a<b>',
        'emergency.phone': 'none',
      },
    },
    {
      step: 'guardian',
      typed: {
        'guardian.name': 'a<b>',
        'guardian.relationship': 'a<b>',
        'guardian.phone': 'none',
        'guardian.email': 'none',
      },
    },
    {
      step: 'dependents',
      typed: {
        hasDependents: 'yes',
        'dependents.0.name': 'a<b>',
        'dependents.0.age': '18',
        'dependents.1.name': 'Sara Example',
        'dependents.1.age': 'old',
      },
    },
  ];

  test.each(BAD)(
    '$step: the summary names the faults in the order of the fields, and the first has the focus',
    async ({ step, typed }) => {
      const draft = await draftAt(step, { full: { birthDate: minor, guardian: GUARDIAN } });
      const answer = await fillStep(service, draft.browser, pageOf(step), 'next', typed);
      expect(answer.status).toBe(422);
      const links = summaryLinks(answer.page);
      expect(links.length).toBeGreaterThan(1);
      const orders = links.map(
        (link) => all(answer.page, (each) => `#${each.attributes.get('id') ?? ''}` === link)[0],
      );
      const places = orders.map((each) => each?.order ?? -1);
      expect(places).not.toContain(-1);
      expect(places).toEqual([...places].sort((a, b) => a - b));
      expect(focused(answer.page).map((each) => `#${each.attributes.get('id') ?? ''}`)).toEqual([
        links[0],
      ]);
    },
  );

  test('children said and none given: the message has the focus and is tied to the question', async () => {
    const sent = await sentApplication();
    const answer = await fillStep(service, sent.browser, pageOf('dependents'), 'next', {
      hasDependents: 'yes',
    });
    expect(answer.status).toBe(422);
    const sentence = t('applyPage.fault.children');
    expect(focused(answer.page).map(wordsOf)).toEqual([sentence]);
    const form = theStepForm(answer);
    expect(besideField(answer.page, form, 'hasDependents')).toContain(sentence);
    expect(
      named(form, 'hasDependents').map((each) => each.element.attributes.get('aria-invalid')),
    ).toEqual(['true', 'true']);
  });

  test("a question of the season: one thing has the focus, and it leads to the question's field", async () => {
    const draft = await draftAt('season');
    const form = theStepForm(await open(service, draft.browser, pageOf('season')));
    const name = questionName(form, Q_SHORT);
    const answer = await fillStep(service, draft.browser, pageOf('season'), 'next', {
      [name]: 'y'.repeat(101),
    });
    expect(answer.status).toBe(422);
    const [first, ...others] = focused(answer.page);
    expect(others).toEqual([]);
    const id = named(theStepForm(answer), name)[0]?.element.attributes.get('id') ?? '';
    expect([first?.attributes.get('id'), first?.attributes.get('href')]).toContain(
      first?.tag === 'a' ? `#${id}` : id,
    );
  });
});

describe('what a person typed', () => {
  test('is in no line of the log and in no address a browser was sent to', async () => {
    const draft = await draftAt('contact');
    await fillStep(service, draft.browser, pageOf('contact'), 'next', {
      ...CONTACT,
      city: 'Orasul Ultimei Cautari',
    });
    const log = service.main.output();
    expect(service.trace.typed.size, 'the tests typed values').toBeGreaterThan(40);
    expect(service.trace.typed).toContain('Orasul Ultimei Cautari');
    expect(log, 'the service wrote a log').toContain('"service":"app"');
    expect(foundIn(log, service.trace.typed)).toEqual([]);
    expect(service.trace.locations.length).toBeGreaterThan(20);
    expect(foundIn(service.trace.locations.join('\n'), service.trace.typed)).toEqual([]);
  });
});
