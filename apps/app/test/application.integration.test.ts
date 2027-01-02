/**
 * The status and the rest of the pages of what was sent over HTTP against the built service (docs/slices/
 * P1-12.md, part 3: rulings 39 to 41, 46, 47, 49 and 50; decisions 7, 15, 22, 24, 27 and 30; acceptance tests 33
 * to 35 for what needs no browser). The form and its sending are docs/slices/P1-19.md's:
 * apply-one.integration.test.ts.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The answers are filled by the services of packages/apply (support/application-world.ts), so that a test
 * begins at a draft of the earlier form or after its sending. A form is taken from the page as drawn and posted as a browser would,
 * its token aged as if the person had taken ten seconds; what the post did is read in the database through
 * the superuser. Words are looked for by their message keys, through the same translator as the pages; what
 * the steps draw is compared between two drawings. After the review of part 3: rulings 68 to 70 and 75 to 78.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { OwnApplication } from '../../../packages/apply/src/application.ts';
import {
  confirmGuardianConsent,
  recordGuardianConsent,
} from '../../../packages/apply/src/guardian.ts';
import type { StepKey } from '../../../packages/apply/src/steps.ts';
import { guardianTokenHash } from '../../../packages/apply/src/token.ts';
import {
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  dayIn,
  fillApplication,
  type FullApplication,
  fullAbout,
  madeFor,
  newAddress,
  PLAIN,
  publishPage,
  saveOwnStep,
  startDraft,
  submitOwn,
  versionOf,
  yearsBefore,
} from '../../../packages/apply/test/support.ts';
import { withClient } from '../../../packages/db/src/client.ts';
import { withContext } from '../../../packages/db/src/context.ts';
import {
  claimDue,
  type FinalState,
  markFinal,
  markSent,
  release,
} from '../../../packages/email/src/outbox.ts';
import { siteDateLocale } from '../../../packages/i18n/src/dates.ts';
import { type MessageKey, translator } from '../../../packages/i18n/src/index.ts';
import { FEED_PATH } from '../src/components/events/paths.ts';
import {
  aged,
  blocksOf,
  bodyOf,
  type Form,
  formFor,
  formsFor,
  type Link,
  linksOf,
  mainOf,
  targetOf,
  textOf,
  valueOf,
} from './support/application-page.ts';
import {
  account,
  type Account,
  type Answer,
  type AppWorld,
  closeRegistration,
  headerOf,
  locationOf,
  LONG_TIMEOUT,
  member,
  type Member,
  saysDay,
  season as seasonOf,
  signIn,
  browser,
  startWorld,
  type TestSeason,
  WEB_ORIGIN,
} from './support/application-world.ts';

const t = translator('en');

/** The values of the guardian's group of every minor of this file: never in a page, a line or an address. */
const GUARDIAN = {
  name: 'Gabriela Exemplara',
  relationship: 'stepmother',
  email: 'guardian.of.the.test@example.org',
  locale: 'es',
} as const;

/** A guardian's group without an email: staff ask by phone or on paper (decision 22). */
const PHONE_ALONE = {
  name: GUARDIAN.name,
  relationship: GUARDIAN.relationship,
  phone: { country: 'RO', national: '0766 555 019' },
  locale: 'es',
} as const;

/** The values of the pastor's group as `fullSteps` types them, the phone in the ways it could be written. */
const PASTOR_VALUES = [
  PLAIN.pastorName,
  'pastor.example@example.org',
  '0744 555 013',
  '0744555013',
  '744555013',
  '744 555 013',
];

const GUARDIAN_VALUES = [GUARDIAN.name, GUARDIAN.relationship, GUARDIAN.email];

/** The statuses a sent application can be in, with the message of each. */
const SENT_STATUSES = [
  'submitted',
  'in_review',
  'accepted',
  'waitlisted',
  'declined',
  'withdrawn',
] as const;

let world: AppWorld;

beforeAll(async () => {
  world = await startWorld();
  await publishPage(world, 'privacy');
  await publishPage(world, 'rules');
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.close();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The applications of the tests
// ---------------------------------------------------------------------------------------------------------

interface Applying extends Member {
  season: TestSeason;
  /** The path of the season's page. */
  path: string;
  application: OwnApplication;
}

/**
 * The words the page of an application has in one state and in no other (docs/slices/P1-23.md, sections 7 and 10): its
 * title, or, for somebody accepted, whose title counts the days, the heading of the short second part.
 */
const SAID = {
  submitted: 'applicationPage.state.sent',
  // Nobody is told that somebody of the office opened it (docs/slices/P1-24.md, 2.3, rule 10).
  in_review: 'applicationPage.state.sent',
  waitlisted: 'portal.next.waitlisted',
  accepted: 'applicationPage.second',
  declined: 'portal.next.declined',
  withdrawn: 'applicationPage.state.withdrawn',
} as const satisfies Record<(typeof SENT_STATUSES)[number], MessageKey>;

/** A person with every step of a season of their own answered and nothing sent. */
async function ready(
  options: {
    season?: TestSeason;
    who?: Member;
    minor?: boolean;
    guardian?: FullApplication['guardian'];
    full?: Partial<FullApplication>;
    locale?: 'en' | 'ro' | 'es';
  } = {},
): Promise<Applying> {
  const season = options.season ?? (await seasonOf(world));
  const who =
    options.who ?? (await member(world, { locale: options.locale ?? 'en', givenName: 'Ilinca' }));
  const birthDate = await yearsBefore(world, season.startsOn, options.minor === true ? 16 : 30);
  const application = await fillApplication(world, who.person, season.id, {
    birthDate,
    givenName: 'Ilinca',
    ...(options.minor === true ? { guardian: options.guardian ?? { ...GUARDIAN } } : {}),
    ...options.full,
  });
  expect(application.minor).toBe(options.minor === true);
  return { ...who, season, path: `/apply/${season.slug}`, application };
}

/** The same, sent through the service of packages/apply, a minor's guardian asked as sending asks. */
async function sent(options: Parameters<typeof ready>[0] = {}): Promise<Applying> {
  const applying = await ready(options);
  expect(await submitOwn(world, applying.person, applying.application, randomUUID())).toBe(
    'submitted',
  );
  return applying;
}

/** Moves a sent application as staff's decision would (P1-13), through the superuser. */
async function moveTo(application: string, status: string): Promise<void> {
  const moved = await adminRows(
    world,
    `update application
        set status = $2, version = version + 1,
            withdrawn_at = case when $2 = 'withdrawn' then now() else withdrawn_at end
      where id = $1 returning id`,
    [application, status],
  );
  expect(moved).toHaveLength(1);
}

async function statusOf(application: string): Promise<string> {
  return (
    await adminRow<{ status: string }>(world, `select status from application where id = $1`, [
      application,
    ])
  ).status;
}

function eventsOf(application: string, kind: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from application_event where application_id = $1 and kind = $2`,
    [application, kind],
  );
}

/** The messages of a kind queued to an address. */
function messagesTo(kind: string, address: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from email_outbox where kind = $1 and lower(recipient) = lower($2)`,
    [kind, address],
  );
}

function requestCount(application: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from guardian_consent_request where application_id = $1`,
    [application],
  );
}

// ---------------------------------------------------------------------------------------------------------
// The pages as read
// ---------------------------------------------------------------------------------------------------------

interface Page {
  answer: Answer;
  url: URL;
  /** The text of the main region. */
  text: string;
  /** The texts of the main region, one element's run at a time. */
  blocks: string[];
  links: Link[];
}

/** An answer that is a page, read at the address it was asked for. */
function read(answer: Answer, path: string): Page {
  expect(headerOf(answer, 'content-type')).toContain('text/html');
  const url = new URL(path, world.app.origin);
  const main = mainOf(answer.body);
  return { answer, url, text: textOf(main), blocks: blocksOf(main), links: linksOf(main, url) };
}

/** A page the reader is given with 200. */
async function open(who: Pick<Account, 'get'>, path: string): Promise<Page> {
  const answer = await who.get(path);
  expect(answer.status, `GET ${path}`).toBe(200);
  return read(answer, path);
}

/** The form over a draft of the earlier form, which sends it (docs/slices/P1-19.md). */
async function openReview(who: Applying): Promise<Page & { form: Form }> {
  const page = await open(who, who.path);
  return { ...page, form: formFor(page.answer.body, 'send') };
}

/** The keys the form tokens of the accounts of this file are signed with, the latest account's first. */
function keys(): Uint8Array[] {
  return [...world.formKeys.values()].reverse();
}

/** A new sign-in of `who` once the provider says `email` is the verified address of their account. */
async function movedTo(who: Applying, email: string): Promise<Applying> {
  world.provider.updateUser(who.sub, { primaryEmail: email });
  return { ...who, email, ...browser(world, await signIn(world, who.sub)) };
}

/** The address a person is written to. */
async function addressOf(person: string): Promise<string> {
  return (
    await adminRow<{ email: string }>(
      world,
      `select email from person_contact where person_id = $1 and verified_at is not null`,
      [person],
    )
  ).email;
}

/** The form of About us on the public site, in English. */
const CONTACT = `${WEB_ORIGIN}/about?lang=en#write`;

/** How many links of a page lead to the team. */
function waysToTeam(page: Page): number {
  return page.links.filter((link) => link.href.href === CONTACT).length;
}

function leadsToTeam(page: Page): boolean {
  return waysToTeam(page) > 0;
}

/** The fields of a drawn form for `action`, its token aged as if the person had taken ten seconds. */
function filled(
  form: Form,
  action: string,
  changes: Record<string, string | null> = {},
): URLSearchParams {
  const token = valueOf(form, 'token');
  if (token === undefined) throw new Error(`The form that posts ${action} carries no token`);
  return bodyOf(form, action, { token: aged(keys(), token), ...changes });
}

/** The links of a page that lead to a step of the season's own page. */
function stepLinks(page: Page, path: string, step?: StepKey): Link[] {
  return page.links.filter(
    (link) =>
      link.href.origin === world.app.origin &&
      link.href.pathname === path &&
      link.href.searchParams.has('step') &&
      (step === undefined || link.href.searchParams.get('step') === step),
  );
}

/** The sentences of `page` that `other` does not have. */
function only(page: Page, other: Page): string[] {
  const there = new Set(other.blocks);
  return page.blocks.filter((block) => !there.has(block));
}

/** An answer whose place is a refusal of the post: a page drawn again, never a save and never a fault. */
function expectRefusal(answer: Answer, status: number): Page {
  expect(answer.status, 'the status of the refusal').toBe(status);
  return read(answer, '/apply');
}

/** The last redirect of a post that was done, as a path and its parameters. */
function doneAt(answer: Answer): URL {
  expect(answer.status).toBe(303);
  return new URL(locationOf(answer, world.app), world.app.origin);
}

/** Fails when any of the values is in the answer as it came, its markup included. */
function expectNone(answer: Answer, values: readonly string[]): void {
  for (const value of values) {
    expect(answer.body.includes(value), 'a value of a sealed group is in the page').toBe(false);
  }
}

describe('decision 15: the limit of the posts per network address', () => {
  test(
    'past 120 posts from one address the next is refused with 429 and the seconds to wait (decision 15)',
    async () => {
      const who = await sent();
      const page = await open(who, who.path);
      const form = formFor(page.answer.body, 'withdraw');
      const target = targetOf(form, page.url);
      // The question before a withdrawal: a post that changes nothing however often it is sent.
      const body = filled(form, 'withdraw', { confirm: null });
      const statuses: number[] = [];
      for (let batch = 0; batch < 12; batch += 1) {
        const answers = await Promise.all(Array.from({ length: 10 }, () => who.post(target, body)));
        statuses.push(...answers.map((answer) => answer.status));
      }
      expect(new Set(statuses)).toEqual(new Set([200]));

      const past = await who.post(target, body);

      expect(past.status).toBe(429);
      expect(read(past, who.path).text).toContain(t('applicationPage.refused.limit'));
      expect(Number(headerOf(past, 'retry-after'))).toBeGreaterThan(0);
      expect(await statusOf(who.application.id)).toBe('submitted');
      // The limit is the address's: the same person elsewhere is answered.
      const elsewhere = browser(world, await signIn(world, who.sub));
      expect((await elsewhere.post(target, body)).status).toBe(200);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The deployment without what applying needs (rulings 43 and 53)
// ---------------------------------------------------------------------------------------------------------

describe('ruling 53: a deployment that lacks what applying needs', () => {
  test(
    '/apply and /applications are 503 with the sentence and no season, and dates.ics is 503 without a body',
    async () => {
      const season = await seasonOf(world);
      const who = await sent({ season });
      const instance = await world.start({ APP_FORM_SECRET: '' });
      const there = browser({ ...world, app: instance }, await signIn(world, who.sub));
      for (const path of ['/apply', '/applications?list=all']) {
        const answer = await there.get(path);
        expect(answer.status, path).toBe(503);
        const page = read(answer, path);
        expect(page.text).toContain(t('guardian.unavailable.text'));
        expect(page.text).not.toContain(season.name);
      }
      const dates = await there.get(`${who.path}/dates.ics`);
      expect([dates.status, dates.body]).toEqual([503, '']);
    },
    LONG_TIMEOUT,
  );

  test(
    'a send to a service whose master key opens no key of the ring is 503 and sends nothing',
    async () => {
      const who = await ready();
      const page = await openReview(who);
      const instance = await world.start({
        C3_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
      });
      const there = browser({ ...world, app: instance }, await signIn(world, who.sub));

      const answer = await there.post(targetOf(page.form, page.url), filled(page.form, 'send'));

      expect(answer.status).toBe(503);
      expect(read(answer, who.path).text).toContain(t('guardian.unavailable.text'));
      expect(await statusOf(who.application.id)).toBe('draft');
      expect(await messagesTo('application.received', who.email)).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The address of the session (ruling 70)
// ---------------------------------------------------------------------------------------------------------

describe("ruling 70: sending, withdrawing and asking again bring the session's address", () => {
  test(
    'an account whose email changed since the draft is written to at the new one, for what it sends and what it withdraws',
    async () => {
      const draft = await ready();
      const old = draft.email;
      const who = await movedTo(draft, newAddress('moved'));
      const review = await openReview(who);
      doneAt(await who.post(targetOf(review.form, review.url), filled(review.form, 'send')));
      expect(await addressOf(who.person)).toBe(who.email);
      expect(await messagesTo('application.received', who.email)).toBe(1);
      expect(await messagesTo('application.received', old)).toBe(0);

      const again = await movedTo(who, newAddress('moved'));
      const status = await open(again, who.path);
      const form = formFor(status.answer.body, 'withdraw');
      doneAt(await again.post(who.path, filled(form, 'withdraw', { confirm: 'yes' })));
      expect(await addressOf(who.person)).toBe(again.email);
      expect(await messagesTo('application.withdrawn', again.email)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'an address another person holds: 409 with its sentence and the way to the team, and nothing is sent, withdrawn or asked',
    async () => {
      const holder = await member(world);
      const held = t('applicationPage.refused.held');
      // Each account takes an address that another person then holds verified: the provider keeps one
      // account for an address, so the holder's own account is given another first.
      world.provider.updateUser(holder.sub, { primaryEmail: newAddress('other') });

      const draft = await movedTo(await ready(), holder.email);
      const review = await openReview(draft);
      const send = await draft.post(targetOf(review.form, review.url), filled(review.form, 'send'));
      const refused = expectRefusal(send, 409);
      // The form says it in words of its own (docs/slices/P1-19.md).
      expect(refused.text).toContain(t('applyOne.notice.held'));
      expect(leadsToTeam(refused)).toBe(true);
      expect(await statusOf(draft.application.id)).toBe('draft');
      expect(await messagesTo('application.received', holder.email)).toBe(0);
      world.provider.updateUser(draft.sub, { primaryEmail: newAddress('other') });

      const minor = await movedTo(await sent({ minor: true }), holder.email);
      const page = await open(minor, minor.path);
      for (const [action, changes] of [
        ['ask', {}],
        ['withdraw', { confirm: 'yes' }],
      ] as const) {
        const form = formFor(page.answer.body, action);
        const answer = await minor.post(minor.path, filled(form, action, changes));
        const again = expectRefusal(answer, 409);
        expect(again.text, action).toContain(held);
        expect(leadsToTeam(again), action).toBe(true);
      }
      expect(await requestCount(minor.application.id)).toBe(1);
      expect(await statusOf(minor.application.id)).toBe('submitted');
      expect(await addressOf(holder.person)).toBe(holder.email);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The status page (ruling 46)
// ---------------------------------------------------------------------------------------------------------

describe('ruling 46: the status page', () => {
  test.each(SENT_STATUSES)(
    'in the status %s: its words, what was sent, and only what may be done in it',
    async (status) => {
      const who = await sent();
      if (status !== 'submitted') await moveTo(who.application.id, status);

      const page = await open(who, who.path);

      for (const each of SENT_STATUSES) {
        expect(page.blocks.includes(t(SAID[each])), each).toBe(SAID[each] === SAID[status]);
      }
      // What was sent. Of a sealed answer, the person's own too, only the day it was given (docs/slices/P1-23.md, B7).
      expect(page.text).toContain('Biserica Exemplu');
      expectNone(page.answer, [PLAIN.allergies, PLAIN.sensitiveAnswer]);
      const today = [await dayIn(world, 'UTC'), await dayIn(world, 'Europe/Bucharest')];
      expect(today.some((day) => saysDay(page.text, day))).toBe(true);
      expectNone(page.answer, PASTOR_VALUES);

      // The form over what was sent, until an answer is told (docs/slices/P1-19.md; docs/slices/P1-24.md, 2.3, rule 10).
      const edits = page.links.filter(({ href }) => href.searchParams.has('edit'));
      expect(edits.length > 0).toBe(['submitted', 'in_review'].includes(status));
      const withdrawable = ['submitted', 'in_review', 'accepted', 'waitlisted'].includes(status);
      expect(formsFor(page.answer.body, 'withdraw')).toHaveLength(withdrawable ? 1 : 0);
      for (const action of ['send', 'next', 'ask'] as const) {
        expect(formsFor(page.answer.body, action), action).toEqual([]);
      }

      // The way to the link that keeps the dates, for whoever has an account, while they are the person's; the address of
      // the file answers in each (ruling 64).
      const dates = `${who.path}/dates.ics`;
      const offered = !['declined', 'withdrawn'].includes(status);
      expect(page.links.some((link) => link.href.pathname === FEED_PATH)).toBe(offered);
      expect((await who.get(dates)).status).toBe(200);
      expect(headerOf(page.answer, 'cache-control')).toContain('no-store');
    },
    LONG_TIMEOUT,
  );

  test(
    'each status has a title in words of its own',
    async () => {
      const said = new Map<(typeof SENT_STATUSES)[number], Page>();
      for (const status of SENT_STATUSES) {
        const who = await sent();
        if (status !== 'submitted') await moveTo(who.application.id, status);
        said.set(status, await open(who, who.path));
      }
      for (const [status, page] of said) {
        for (const [other, against] of said) {
          // The two that the office tells apart and the page does not are left out.
          if (SAID[other] === SAID[status]) continue;
          // A sentence, not a date or a name.
          expect(
            only(page, against).some((block) => block.split(' ').length >= 4),
            `${status} against ${other}`,
          ).toBe(true);
        }
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'what an address says was done is said only while the application bears it out',
    async () => {
      const said = {
        sent: t('applicationPage.done.sent'),
        saved: t('applicationPage.done.saved'),
        asked: t('applicationPage.done.asked'),
      };
      const saying = async (who: Applying): Promise<string[]> => {
        const found: string[] = [];
        for (const [done, sentence] of Object.entries(said)) {
          const page = await open(who, `${who.path}?${done}=1`);
          if (page.text.includes(sentence)) found.push(done);
        }
        return found;
      };
      const adult = await sent();
      expect(await saying(adult)).toEqual(['sent', 'saved']);
      // That somebody of the office opened it changes nothing (docs/slices/P1-24.md, 2.3, rule 10).
      await moveTo(adult.application.id, 'in_review');
      expect(await saying(adult)).toEqual(['sent', 'saved']);
      await moveTo(adult.application.id, 'withdrawn');
      expect(await saying(adult)).toEqual([]);
      expect(await saying(await sent({ minor: true }))).toEqual(['sent', 'saved', 'asked']);
    },
    LONG_TIMEOUT,
  );

  test(
    'every application leads to the team; ruling 78: a withdrawn one says that they are written to, who alone can put it right',
    async () => {
      const who = await sent();
      const before = await open(who, who.path);
      expect(before.text).not.toContain(t('applicationPage.changedMind'));
      expect(waysToTeam(before)).toBe(1);
      await moveTo(who.application.id, 'withdrawn');
      const page = await open(who, who.path);
      expect(page.text).toContain(t('applicationPage.changedMind'));
      expect(waysToTeam(page)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'while sent, ?edit= opens the form over it, and so does a link to a step of the earlier one; once review started it is the status page still',
    async () => {
      const who = await sent();
      for (const asked of ['edit=1', 'step=church']) {
        const editing = await open(who, `${who.path}?${asked}`);
        const form = formFor(editing.answer.body, 'send');
        expect(valueOf(form, 'church'), asked).toBe('Biserica Exemplu');
        expect(valueOf(form, 'expected'), asked).toBe(
          String(await versionOf(world, who.application.id)),
        );
        expectNone(editing.answer, PASTOR_VALUES);
      }
      const editing = await open(who, `${who.path}?edit=1`);
      const form = formFor(editing.answer.body, 'send');

      await moveTo(who.application.id, 'in_review');
      const after = await open(who, `${who.path}?edit=1`);
      expect(formsFor(after.answer.body, 'send')).toEqual([]);
      expect(after.text).toContain(t(SAID.in_review));

      // The form opened before the review started, posted after it: refused, and the answer stays.
      const late = await who.post(
        targetOf(form, editing.url),
        filled(form, 'send', {
          church: 'Another Example Church',
          expected: String(await versionOf(world, who.application.id)),
        }),
      );
      expect(late.status).toBe(409);
      expect(
        await adminRow(world, `select core ->> 'church' as church from application where id = $1`, [
          who.application.id,
        ]),
      ).toEqual({ church: 'Biserica Exemplu' });
    },
    LONG_TIMEOUT,
  );

  test(
    'an application of a season whose registration ended is still shown to its owner',
    async () => {
      const who = await sent();
      await closeRegistration(world, who.season.id);
      const page = await open(who, who.path);
      expect(page.text).toContain(t(SAID.submitted));
      expect(page.text).toContain('Biserica Exemplu');
    },
    LONG_TIMEOUT,
  );

  test(
    "it is drawn in the person's own language, and links to the rules of the public site",
    async () => {
      const who = await sent({ locale: 'ro' });
      const page = await open(who, who.path);
      expect(page.answer.body).toMatch(/<html[^>]*\blang="ro"/);
      expect(page.text).toContain(translator('ro')(SAID.submitted));
      const rulesLinks = page.links.filter(
        (link) => link.href.origin === WEB_ORIGIN && link.href.pathname.includes('rules'),
      );
      expect(rulesLinks.map((link) => link.text)).toEqual([
        translator('ro')('applicationPage.rules'),
      ]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Withdrawing (ruling 46; decision 24)
// ---------------------------------------------------------------------------------------------------------

describe('ruling 46: withdrawing', () => {
  /** Posts the withdrawal of the status page, which asks; gives the page that asks. */
  async function asked(who: Applying): Promise<Page> {
    const page = await open(who, who.path);
    const form = formFor(page.answer.body, 'withdraw');
    const body = filled(form, 'withdraw');
    expect(body.get('confirm'), 'the first form does not confirm by itself').not.toBe('yes');
    const answer = await who.post(targetOf(form, page.url), body);
    expect(answer.status).toBe(200);
    return read(answer, who.path);
  }

  /** The form of the question that confirms: the one that posts `confirm=yes`. */
  function confirming(page: Page): Form {
    const found = formsFor(page.answer.body, 'withdraw').filter((form) =>
      form.controls.some(
        (control) => control.attributes.get('name') === 'confirm' && control.value === 'yes',
      ),
    );
    const [form] = found;
    if (form === undefined || found.length !== 1) throw new Error('no one form confirms');
    return form;
  }

  test.each(['submitted', 'accepted'] as const)(
    'from %s: the first post asks and changes nothing, the second withdraws once, with its event and its message',
    async (status) => {
      const who = await sent();
      if (status !== 'submitted') await moveTo(who.application.id, status);

      const question = await asked(who);
      expect(await statusOf(who.application.id)).toBe(status);
      expect(await messagesTo('application.withdrawn', who.email)).toBe(0);

      const form = confirming(question);
      const body = filled(form, 'withdraw', { confirm: 'yes' });
      const target = targetOf(form, question.url);
      const answer = await who.post(target, body);
      expect(doneAt(answer).pathname).toBe(who.path);
      expect(await statusOf(who.application.id)).toBe('withdrawn');

      // The same post again withdraws nothing twice.
      const again = await who.post(target, body);
      expect(again.status).toBe(409);
      expect(await eventsOf(who.application.id, 'withdrawn')).toBe(1);
      expect(await messagesTo('application.withdrawn', who.email)).toBe(1);

      const after = await open(who, who.path);
      expect(after.text).toContain(t(SAID.withdrawn));
      expect(formsFor(after.answer.body, 'withdraw')).toEqual([]);
      expect(stepLinks(after, who.path)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a confirmation other than yes asks again',
    async () => {
      const who = await sent();
      const form = confirming(await asked(who));
      const answer = await who.post(
        targetOf(form, new URL(who.path, world.app.origin)),
        filled(form, 'withdraw', { confirm: 'no' }),
      );
      expect(answer.status).toBe(200);
      expect(await statusOf(who.application.id)).toBe('submitted');
    },
    LONG_TIMEOUT,
  );

  test(
    'a confirmation drawn before the application changed is refused: stale with 409, and not at all once it was declined',
    async () => {
      const edited = await sent();
      const stale = confirming(await asked(edited));
      await saveOwnStep(
        world,
        edited.person,
        { id: edited.application.id, version: await versionOf(world, edited.application.id) },
        'contact',
        { phoneCountry: 'RO', phone: '0722 123 456', country: 'RO', city: 'Alt Sat Exemplu' },
      );
      const answer = await edited.post(edited.path, filled(stale, 'withdraw', { confirm: 'yes' }));
      const page = expectRefusal(answer, 409);
      expect(page.text).toContain(t(SAID.submitted));
      expect(await statusOf(edited.application.id)).toBe('submitted');

      const decided = await sent();
      const late = confirming(await asked(decided));
      await moveTo(decided.application.id, 'declined');
      const refused = await decided.post(
        decided.path,
        filled(late, 'withdraw', { confirm: 'yes' }),
      );
      expect(expectRefusal(refused, 409).text).toContain(t(SAID.declined));
      expect(await statusOf(decided.application.id)).toBe('declined');
      expect(await messagesTo('application.withdrawn', decided.email)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a confirmation with a token out of form answers 400 and withdraws nothing',
    async () => {
      const who = await sent();
      const form = confirming(await asked(who));
      const answer = await who.post(
        who.path,
        filled(form, 'withdraw', { confirm: 'yes', token: 'not a token' }),
      );
      expectRefusal(answer, 400);
      expect(await statusOf(who.application.id)).toBe('submitted');
    },
    LONG_TIMEOUT,
  );

  test(
    "rulings 68 and 69: the confirmation of another account's page withdraws nothing here; one posted too fast keeps its version, so an edit in between makes the next press stale",
    async () => {
      const season = await seasonOf(world);
      const [who, other] = [await sent({ season }), await sent({ season })];
      const theirs = confirming(await asked(other));
      const foreign = expectRefusal(
        await who.post(who.path, filled(theirs, 'withdraw', { confirm: 'yes' })),
        400,
      );
      expect(foreign.text).toContain(t('applicationPage.refused.token'));
      expect(foreign.answer.body).not.toContain(other.application.id);
      for (const each of [who, other]) {
        expect(await statusOf(each.application.id)).toBe('submitted');
      }

      const form = confirming(await asked(who));
      const version = valueOf(form, 'expected');
      await saveOwnStep(
        world,
        who.person,
        { id: who.application.id, version: await versionOf(world, who.application.id) },
        'contact',
        { phoneCountry: 'RO', phone: '0722 123 456', country: 'RO', city: 'Alt Sat Exemplu' },
      );
      const token = aged(keys(), valueOf(form, 'token') ?? '', 0);
      const fast = expectRefusal(
        await who.post(who.path, filled(form, 'withdraw', { confirm: 'yes', token })),
        400,
      );
      // The question stays drawn, with the sentence of a press that came too soon.
      expect(fast.text).toContain(t('applicationPage.refused.fast'));
      const again = confirming(fast);
      expect(valueOf(again, 'expected')).toBe(version);
      const stale = expectRefusal(
        await who.post(who.path, filled(again, 'withdraw', { confirm: 'yes' })),
        409,
      );
      expect(stale.text).toContain(t('applicationPage.refused.stale'));
      expect(await statusOf(who.application.id)).toBe('submitted');
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The guardian's part (ruling 47)
// ---------------------------------------------------------------------------------------------------------

describe("ruling 47: the guardian's part of a minor", () => {
  /** The message of the application's latest request. */
  async function messageOf(application: string): Promise<string> {
    const [row] = await adminRows<{ id: string | null }>(
      world,
      `select outbox_id::text as id from guardian_consent_request
        where application_id = $1 order by created_at desc, id desc limit 1`,
      [application],
    );
    if (row?.id === undefined || row.id === null) throw new Error('the request names no message');
    return row.id;
  }

  /** Runs one step of the worker's lane on the message `id`: claimed, then ended as `end` says. */
  async function lane(id: string, end: 'sent' | FinalState): Promise<void> {
    await withClient(world.database.urls.worker, (client) =>
      withContext(client, { system: 'mail-delivery' }, async (inner) => {
        const others: string[] = [];
        let found = false;
        for (;;) {
          const rows = await claimDue(inner, 20, new Date(Date.now() + 1_000));
          if (rows.length === 0) break;
          for (const row of rows) {
            if (row.id === id) found = true;
            else others.push(row.id);
          }
        }
        expect(found).toBe(true);
        await release(inner, others);
        const done =
          end === 'sent'
            ? await markSent(inner, id, `provider-${randomUUID()}`, new Date())
            : await markFinal(inner, id, end, 'smtp-550');
        expect(done).toBe(true);
      }),
    );
  }

  /** The guardian's answer by the link of the message still in the outbox. */
  async function answered(application: string, outcome: 'given' | 'declined'): Promise<void> {
    const { text } = await adminRow<{ text: string }>(
      world,
      `select body_text as text from email_outbox where id = $1`,
      [await messageOf(application)],
    );
    const hash = guardianTokenHash(/\/guardian\/([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? '');
    if (hash === undefined) throw new Error('the message holds no link');
    expect(
      await asApp(world, { system: 'guardian-consent' }, (client) =>
        confirmGuardianConsent(client, world.ring, {
          tokenHash: hash,
          outcome,
          answers: { photo: false, chat: false },
          locale: 'es',
        }),
      ),
    ).toBe('recorded');
  }

  /** A request of an application left with no message, as a refused queueing leaves it. */
  async function unnamed(application: string, person: string): Promise<void> {
    await asAdmin(world, async (client) => {
      await client.query(
        `update guardian_consent_request set superseded_at = now()
          where application_id = $1 and used_at is null and superseded_at is null`,
        [application],
      );
      await client.query(
        `insert into guardian_consent_request (application_id, token_hash, locale, created_by)
         values ($1, decode(md5(random()::text) || md5(random()::text), 'hex'), 'es', $2)`,
        [application, person],
      );
    });
  }

  /** The sentence of each state of the part, by the name its key has. */
  const STATES = [
    'notAsked',
    'details',
    'noEmail',
    'waiting',
    'asked',
    'undelivered',
    'unsent',
    'expired',
    'given',
    'declined',
  ] as const;

  /** How long ago the latest request was made as the page writes it, in the season's zone; none without one. */
  async function agoOf(application: string): Promise<string> {
    const [row] = await adminRows<{ days: number }>(
      world,
      `select (created_at at time zone 'Europe/Bucharest')::date
                - (now() at time zone 'Europe/Bucharest')::date as days
         from guardian_consent_request
        where application_id = $1 order by created_at desc, id desc limit 1`,
      [application],
    );
    return row === undefined
      ? ''
      : new Intl.RelativeTimeFormat(siteDateLocale('en'), { numeric: 'auto' }).format(
          row.days,
          'day',
        );
  }

  /** The page of `who`, which says this state of the guardian's part and no other. */
  async function inState(who: Applying, state: (typeof STATES)[number]): Promise<Page> {
    const page = await open(who, who.path);
    const ago = await agoOf(who.application.id);
    for (const each of STATES) {
      // Whole sentences: the one of a link that expired begins with the one of a request that waits.
      const sentence = t(`applicationPage.guardian.${each}`, { ago });
      expect(page.blocks.includes(sentence), `${each} where ${state} is said`).toBe(each === state);
    }
    return page;
  }

  /** Staff's record of what the guardian said by phone. */
  async function recorded(who: Applying, yes: boolean): Promise<void> {
    // The form staff record from carries the application's version and a note (docs/slices/P1-13.md).
    const [row] = await asAdmin(world, async (client) => {
      const found = await client.query<{ version: number }>(
        `select version from application where id = $1`,
        [who.application.id],
      );
      return found.rows;
    });
    await asApp(
      world,
      madeFor(world.staff, 'applications.record_consent', [who.season.id]),
      (client) =>
        recordGuardianConsent(client, world.ring, {
          application: who.application.id,
          expected: row?.version ?? 0,
          answers: { processing: yes, rules: yes, photo: false, chat: false },
          method: 'phone',
          note: 'Spoken to by phone, an example note',
        }),
    );
  }

  /** Requests made `hours` hours ago, superseded, as the superuser writes them. */
  async function earlier(who: Applying, count: number, hours: number): Promise<void> {
    await asAdmin(world, (client) =>
      client.query(
        `insert into guardian_consent_request
           (application_id, token_hash, locale, created_by, created_at, superseded_at)
         select $1, decode(md5(random()::text) || md5(random()::text), 'hex'), 'es', $2,
                now() - make_interval(hours => $3), now()
           from generate_series(1, $4)`,
        [who.application.id, who.person, hours, count],
      ),
    );
  }

  function asks(page: Page): number {
    return formsFor(page.answer.body, 'ask').length;
  }

  test(
    'asked: how long ago, and by when their yes is needed; not delivered: said in other words, and asked again from there',
    async () => {
      const who = await sent({ minor: true });
      const { ends } = await adminRow<{ ends: string }>(
        world,
        `select (expires_at at time zone 'Europe/Bucharest')::date::text as ends
           from guardian_consent_request where application_id = $1`,
        [who.application.id],
      );
      // The day stands in the sentence under the title, with its weekday and without a year.
      const by = new Intl.DateTimeFormat(siteDateLocale('en'), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      }).format(new Date(`${ends}T00:00:00Z`));

      const waiting = await inState(who, 'waiting');
      expect(waiting.blocks).toContain(t('applicationPage.state.parent'));
      expect(waiting.blocks).toContain(by);
      expect(asks(waiting)).toBe(1);

      await lane(await messageOf(who.application.id), 'sent');
      const delivered = await inState(who, 'asked');
      expect(delivered.blocks).toContain(by);
      expect(asks(delivered)).toBe(1);

      // A bounce the provider reports after the server took it (docs/slices/P0-08.md, decision 11).
      await withClient(world.database.urls.worker, (client) =>
        withContext(client, { system: 'mail-webhook' }, async (inner) => {
          const result = await inner.query(
            `update email_outbox set state = 'bounced' where id = $1`,
            [await messageOf(who.application.id)],
          );
          expect(result.rowCount).toBe(1);
        }),
      );
      const bounced = await inState(who, 'undelivered');
      expect(bounced.blocks).toContain(t('applicationPage.state.unreached'));
      expect(bounced.blocks).not.toContain(by);
      expect(asks(bounced)).toBe(1);
      for (const page of [waiting, delivered, bounced]) {
        expectNone(page.answer, [...GUARDIAN_VALUES, ...PASTOR_VALUES]);
      }
    },
    LONG_TIMEOUT,
  );

  test.each(['failed', 'suppressed', 'limited', 'bounced'] as const)(
    'the email ended as %s is said not to be delivered',
    async (state) => {
      const who = await sent({ minor: true });

      await lane(await messageOf(who.application.id), state);

      const page = await inState(who, 'undelivered');
      expect(asks(page)).toBe(1);
      expectNone(page.answer, GUARDIAN_VALUES);
    },
    LONG_TIMEOUT,
  );

  test(
    'an email that was never queued is not said to have been sent, and is asked for again',
    async () => {
      const who = await sent({ minor: true });

      await unnamed(who.application.id, who.person);

      expect(asks(await inState(who, 'unsent'))).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'given, declined and no email each in words of their own; the part goes once the consent is given, which stands with what was agreed to',
    async () => {
      const [asked, given, declined] = [
        await sent({ minor: true }),
        await sent({ minor: true }),
        await sent({ minor: true }),
      ];
      await answered(given.application.id, 'given');
      await answered(declined.application.id, 'declined');
      const noEmail = await sent({
        minor: true,
        guardian: PHONE_ALONE,
      });
      expect(await requestCount(noEmail.application.id)).toBe(0);

      const pages = {
        asked: await inState(asked, 'waiting'),
        given: await inState(given, 'given'),
        declined: await inState(declined, 'declined'),
        noEmail: await inState(noEmail, 'noEmail'),
      };
      for (const page of Object.values(pages)) {
        expectNone(page.answer, [...GUARDIAN_VALUES, '766555019', '766 555 019']);
      }
      expect(asks(pages.given)).toBe(0);
      expect(pages.given.blocks).toContain(t(SAID.submitted));
      expect(pages.declined.blocks).toContain(t('applicationPage.state.refused'));
      expect(asks(pages.declined)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  // docs/hardening.md, H7.
  test(
    'after a no, other details are not asked: no form, the way to the team, and a kept form is refused with nothing sent',
    async () => {
      const who = await sent({ minor: true });
      await answered(who.application.id, 'declined');
      const kept = await inState(who, 'declined');
      expect(asks(kept)).toBe(1);
      const form = formFor(kept.answer.body, 'ask');

      const other = newAddress('other-guardian');
      await saveOwnStep(
        world,
        who.person,
        { id: who.application.id, version: await versionOf(world, who.application.id) },
        'guardian',
        { guardian: { ...GUARDIAN, email: other } },
      );
      const page = await inState(who, 'declined');
      expect(asks(page)).toBe(0);
      expect(page.text).toContain(t('applicationPage.guardian.limitRefused'));
      expect(waysToTeam(page)).toBe(2);

      const answer = await who.post(
        targetOf(form, kept.url),
        filled(form, 'ask', { expected: String(await versionOf(world, who.application.id)) }),
      );
      expect(expectRefusal(answer, 409).text).toContain(t('applicationPage.refused.declined'));
      expect(await requestCount(who.application.id)).toBe(1);
      expect(await messagesTo('guardian.consent_request', other)).toBe(0);
      expectNone(answer, [...GUARDIAN_VALUES, other]);
    },
    LONG_TIMEOUT,
  );

  test(
    "H7: the applicant's own address given as the guardian's: sent all the same, with no link, and the page says who asks",
    async () => {
      const who = await ready({ minor: true });
      const email = await addressOf(who.person);
      const application = await saveOwnStep(world, who.person, who.application, 'guardian', {
        guardian: { ...GUARDIAN, email },
      });
      expect(await submitOwn(world, who.person, application, randomUUID())).toBe('submitted');
      expect(await requestCount(application.id)).toBe(0);
      expect(await messagesTo('guardian.consent_request', email)).toBe(0);

      const page = await inState(who, 'noEmail');
      const form = formFor(page.answer.body, 'ask');
      const done = doneAt(await who.post(targetOf(form, page.url), filled(form, 'ask')));
      expect(done.searchParams.get('asked')).toBe('no-email');
      expect(await requestCount(application.id)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 75: a no that staff record by phone is said, with a request out and with none, and a yes after it; asked again after it, the page waits for the new answer',
    async () => {
      const asked = await sent({ minor: true });
      await inState(asked, 'waiting');
      await recorded(asked, false);
      const page = await inState(asked, 'declined');
      const form = formFor(page.answer.body, 'ask');
      doneAt(await asked.post(targetOf(form, page.url), filled(form, 'ask')));
      await inState(asked, 'waiting');

      const phoned = await sent({ minor: true, guardian: PHONE_ALONE });
      await recorded(phoned, false);
      await inState(phoned, 'declined');
      await recorded(phoned, true);
      expect(asks(await inState(phoned, 'given'))).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 75: after an email that came back, details with a phone alone: the page says who asks then, and asking again says that no email went out and who asks',
    async () => {
      const who = await sent({ minor: true });
      await lane(await messageOf(who.application.id), 'bounced');
      await saveOwnStep(
        world,
        who.person,
        { id: who.application.id, version: await versionOf(world, who.application.id) },
        'guardian',
        {
          guardian: {
            name: GUARDIAN.name,
            relationship: GUARDIAN.relationship,
            phoneCountry: 'RO',
            phone: '0766 555 019',
            locale: 'es',
          },
        },
      );
      const page = await inState(who, 'undelivered');
      expect(page.text).toContain('by phone or on paper');

      const form = formFor(page.answer.body, 'ask');
      const done = doneAt(await who.post(targetOf(form, page.url), filled(form, 'ask')));
      expect(done.searchParams.get('asked')).toBe('no-email');
      const told = await open(who, `${done.pathname}${done.search}`);
      expect(told.text).toContain(t('applicationPage.done.noEmail'));
      expect(t('applicationPage.done.noEmail')).toContain('by phone or on paper');
      expect(await requestCount(who.application.id)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a request past its end says that its link can no longer be used, and is asked for again',
    async () => {
      const who = await sent({ minor: true });
      await lane(await messageOf(who.application.id), 'sent');
      await asAdmin(world, async (client) => {
        // No statement of the service moves a request's days: the guard is off for this one alone.
        await client.query(
          `alter table guardian_consent_request disable trigger guardian_consent_request_guard`,
        );
        await client.query(
          `update guardian_consent_request
              set created_at = now() - interval '15 days', expires_at = now() - interval '1 day'
            where application_id = $1`,
          [who.application.id],
        );
        await client.query(
          `alter table guardian_consent_request enable always trigger guardian_consent_request_guard`,
        );
      });
      const page = await inState(who, 'expired');
      const form = formFor(page.answer.body, 'ask');
      doneAt(await who.post(targetOf(form, page.url), filled(form, 'ask')));
      await inState(who, 'waiting');
    },
    LONG_TIMEOUT,
  );

  test(
    "a sent minor's application without the guardian's details says so, with the link to its part of the form and no form to ask",
    async () => {
      const who = await sent();
      await saveOwnStep(
        world,
        who.person,
        { id: who.application.id, version: await versionOf(world, who.application.id) },
        'about',
        fullAbout({
          givenName: 'Ilinca',
          birthDate: await yearsBefore(world, who.season.startsOn, 15),
        }),
      );
      const page = await inState(who, 'details');
      expect(asks(page)).toBe(0);
      const fill = page.links
        .filter(({ href }) => href.searchParams.has('edit'))
        .map((link) => link.text);
      expect(fill).toContain(t('applicationPage.guardian.fill'));
    },
    LONG_TIMEOUT,
  );

  test(
    'a draft of the earlier form is not asked for: its page offers no request, and a post of one makes none',
    async () => {
      const who = await ready({ minor: true });
      const other = await sent({ minor: true, season: who.season });
      const page = await open(who, who.path);
      expect(asks(page)).toBe(0);

      // A form of another application's page: refused by its token, whatever it asks.
      const form = formFor((await open(other, other.path)).answer.body, 'withdraw');
      const answer = await who.post(who.path, filled(form, 'withdraw', { action: 'ask' }));

      expect(answer.status).toBe(400);
      expect(await requestCount(who.application.id)).toBe(0);
      expect(await statusOf(who.application.id)).toBe('draft');
    },
    LONG_TIMEOUT,
  );

  test(
    'a form to ask again kept since before the consent was given asks nobody',
    async () => {
      const who = await sent({ minor: true });
      const page = await open(who, who.path);
      const form = formFor(page.answer.body, 'ask');
      await answered(who.application.id, 'given');

      const answer = await who.post(targetOf(form, page.url), filled(form, 'ask'));

      expect(answer.status).toBe(409);
      expect(await requestCount(who.application.id)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    "an adult's status page has no guardian's part",
    async () => {
      const who = await sent();
      const own = await open(who, who.path);
      expect(asks(own)).toBe(0);
      expect(own.text).not.toContain(t('applicationPage.parent'));
      expect(own.text).not.toContain(t('apply.step.guardian'));
      // The control: a minor's has it.
      const minor = await sent({ minor: true });
      expect((await open(minor, minor.path)).text).toContain(t('applicationPage.parent'));
    },
    LONG_TIMEOUT,
  );

  test(
    'asked again within the limit: 303, a new link and a new message, the old one superseded; past three in a day no form is drawn and a kept one is refused with 429',
    async () => {
      const who = await sent({ minor: true });
      const post = async (): Promise<Answer> => {
        const page = await open(who, who.path);
        const form = formFor(page.answer.body, 'ask');
        return who.post(targetOf(form, page.url), filled(form, 'ask'));
      };

      expect(doneAt(await post()).pathname).toBe(who.path);
      expect(await requestCount(who.application.id)).toBe(2);
      const rows = await adminRows(
        world,
        `select superseded_at is not null as superseded, outbox_id is not null as mailed
           from guardian_consent_request where application_id = $1 order by created_at`,
        [who.application.id],
      );
      expect(rows).toEqual([
        { superseded: true, mailed: true },
        { superseded: false, mailed: true },
      ]);

      // The form as it stood before the third request, kept by the browser.
      const kept = await open(who, who.path);
      const form = formFor(kept.answer.body, 'ask');
      expect(doneAt(await post()).pathname).toBe(who.path);
      expect(await requestCount(who.application.id)).toBe(3);

      const full = await open(who, who.path);
      expect(asks(full)).toBe(0);
      expect(full.text).toContain(t('applicationPage.guardian.limit'));
      expect(full.text).not.toContain(t('applicationPage.guardian.limitAll'));
      const refused = await who.post(
        targetOf(form, kept.url),
        filled(form, 'ask', { expected: String(await versionOf(world, who.application.id)) }),
      );
      const page = expectRefusal(refused, 429);
      expect(page.text).toContain(t('applicationPage.state.parent'));
      expect(page.text).toContain(t('applicationPage.refused.asked'));
      expect(Number(headerOf(refused, 'retry-after'))).toBeGreaterThan(0);
      expect(await requestCount(who.application.id)).toBe(3);
      expectNone(refused, GUARDIAN_VALUES);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 75: at ten requests in all no tomorrow is promised: a sentence of its own with the way to the team, and a kept form is refused with no time to wait',
    async () => {
      const who = await sent({ minor: true });
      await earlier(who, 8, 72);
      const kept = await open(who, who.path);
      const form = formFor(kept.answer.body, 'ask');
      // The question at the foot of every page, and nothing in the parent's part.
      expect(waysToTeam(kept)).toBe(1);
      await earlier(who, 1, 72);

      const page = await open(who, who.path);
      expect(asks(page)).toBe(0);
      expect(page.text).toContain(t('applicationPage.guardian.limitAll'));
      expect(page.text).not.toContain(t('applicationPage.guardian.limit'));
      expect(waysToTeam(page)).toBe(2);

      const answer = await who.post(targetOf(form, kept.url), filled(form, 'ask'));
      expect(expectRefusal(answer, 429).text).toContain(t('applicationPage.refused.asked'));
      expect(headerOf(answer, 'retry-after')).toBe('');
      expect(await requestCount(who.application.id)).toBe(10);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// /apply (ruling 41)
// ---------------------------------------------------------------------------------------------------------

describe('ruling 41: /apply', () => {
  /** The links of a page that lead to the page of a season. */
  function seasonLinks(page: Page): string[] {
    return page.links
      .filter((link) => link.href.origin === world.app.origin)
      .map((link) => link.href.pathname)
      .filter((path) => path.startsWith('/apply/'));
  }

  test(
    'with none open and none to come: a sentence and the public site, no season',
    async () => {
      await closeRegistration(world);
      const page = await open(await account(world), '/apply');
      expect(seasonLinks(page)).toEqual([]);
      expect(page.text.length).toBeGreaterThan(10);
      expect(page.links.some((link) => link.href.origin === WEB_ORIGIN)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'with one to come: the day it opens; a draft is not named',
    async () => {
      await closeRegistration(world);
      const who = await account(world);
      const without = await open(who, '/apply');
      const zone = 'Europe/Bucharest';
      const opensOn = await dayIn(world, zone, 5);
      await seasonOf(world, { state: 'announced', opensOn });
      const hidden = await seasonOf(world, {
        state: 'draft',
        opensOn: await dayIn(world, zone, 3),
      });

      const page = await open(who, '/apply');

      expect(saysDay(without.text, opensOn)).toBe(false);
      expect(saysDay(page.text, opensOn)).toBe(true);
      expect(page.answer.body).not.toContain(hidden.name);
      expect(page.answer.body).not.toContain(hidden.slug);
    },
    LONG_TIMEOUT,
  );

  test(
    'with one open: 303 to it, the language asked for kept',
    async () => {
      await closeRegistration(world);
      const season = await seasonOf(world);
      const who = await account(world);

      expect(locationOf(await who.get('/apply'), world.app)).toBe(`/apply/${season.slug}`);
      const spoken = doneAt(await who.get('/apply?lang=ro'));
      expect(spoken.pathname).toBe(`/apply/${season.slug}`);
      expect(spoken.searchParams.get('lang')).toBe('ro');
    },
    LONG_TIMEOUT,
  );

  test(
    'with two open: both named with their dates and their links, the closed and the announced ones not',
    async () => {
      await closeRegistration(world);
      const zone = 'Europe/Bucharest';
      const [one, two] = [
        await seasonOf(world, { closesOn: await dayIn(world, zone, 11) }),
        await seasonOf(world, {
          closesOn: await dayIn(world, zone, 17),
          startsOn: await dayIn(world, zone, 90),
          endsOn: await dayIn(world, zone, 99),
        }),
      ];
      const closed = await seasonOf(world);
      await closeRegistration(world, closed.id);
      const announced = await seasonOf(world, { state: 'announced' });

      const page = await open(await account(world), '/apply');

      expect([...new Set(seasonLinks(page))]).toEqual([`/apply/${one.slug}`, `/apply/${two.slug}`]);
      for (const season of [one, two]) {
        expect(page.text).toContain(season.name);
        expect(saysDay(page.text, season.closesOn)).toBe(true);
      }
      for (const season of [closed, announced]) expect(page.text).not.toContain(season.name);
      expect(headerOf(page.answer, 'cache-control')).toContain('no-store');
    },
    LONG_TIMEOUT,
  );

  test(
    'a reader without a session is given the same as anyone, and the page of the applications asks for an address',
    async () => {
      await closeRegistration(world);
      const season = await seasonOf(world);
      const nobody = browser(world);
      const only = await nobody.get('/apply');
      expect([only.status, locationOf(only, world.app)]).toEqual([303, `/apply/${season.slug}`]);
      expect((await nobody.get(`/apply/${season.slug}`)).status).toBe(200);
      expect((await nobody.get('/apply/no-such-season')).status).toBe(404);
      const asking = await open(nobody, '/applications');
      expect(asking.text).toContain(t('applyOne.enter.title'));
      expect(asking.text).not.toContain(season.name);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// /applications (ruling 50)
// ---------------------------------------------------------------------------------------------------------

describe('ruling 50: /applications', () => {
  function lines(page: Page): string[] {
    return page.links.map((link) => link.href.pathname).filter((path) => /^\/apply\/./.test(path));
  }

  test(
    'empty, for an account with no person and for a person with none: the way to /apply',
    async () => {
      for (const who of [await account(world), await member(world)]) {
        const page = await open(who, '/applications?list=all');
        expect(lines(page)).toEqual([]);
        expect(page.links.map((link) => link.href.pathname)).toContain('/apply');
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'one that was sent is opened at once, in the language of the address, and a draft stays in the list',
    async () => {
      const applying = await sent();
      const { season } = applying;
      for (const [address, leads] of [
        ['/applications?list=all', `/apply/${season.slug}`],
        // The bare address leads to Today for a session (docs/slices/P1-23.md, section 2).
        ['/applications?lang=ro', '/?lang=ro'],
        [`/applications?season=${season.slug}&lang=ro`, `/apply/${season.slug}?lang=ro`],
      ] as const) {
        const answer = await applying.get(address);
        expect([answer.status, locationOf(answer, world.app)], address).toEqual([303, leads]);
      }

      const starts = await member(world);
      const kept = await seasonOf(world);
      await startDraft(world, starts.person, kept.id, {
        givenName: 'Ilinca',
        familyName: 'Example',
      });
      const page = await open(starts, `/applications?season=${kept.slug}`);
      expect([...new Set(lines(page))]).toEqual([`/apply/${kept.slug}`]);
    },
    LONG_TIMEOUT,
  );

  test(
    'someone signed in who has none for the season an email names is told of the address they applied with',
    async () => {
      const applying = await sent();
      const another = await member(world);
      const words = t('applicationPage.own.elsewhere');
      const asked = await open(another, `/applications?season=${applying.season.slug}`);
      expect(asked.text).toContain(words);
      expect(asked.text).not.toContain(applying.season.name);
      // Nobody who comes without a season's address has another application to look for.
      expect((await open(another, '/applications?list=all')).text).not.toContain(words);
    },
    LONG_TIMEOUT,
  );

  test(
    "three, the newest first, each with its season, its status in words and its link; another person's is not among them",
    async () => {
      const who = await member(world, { givenName: 'Ilinca' });
      const oldest = await sent({ who });
      await moveTo(oldest.application.id, 'in_review');
      const middle = await sent({ who });
      await moveTo(middle.application.id, 'declined');
      const newest = await seasonOf(world);
      await startDraft(world, who.person, newest.id, {
        givenName: 'Ilinca',
        familyName: 'Example',
      });
      const other = await sent();

      const page = await open(who, '/applications?list=all');

      const expected = [newest, middle.season, oldest.season];
      expect([...new Set(lines(page))]).toEqual(expected.map((season) => `/apply/${season.slug}`));
      const at = (words: string): number => {
        const index = page.text.indexOf(words);
        expect(index, words).toBeGreaterThanOrEqual(0);
        return index;
      };
      const places = [
        at(newest.name),
        at(t('apply.status.draft')),
        at(middle.season.name),
        at(t('apply.status.declined')),
        at(oldest.season.name),
        // That somebody of the office opened it is not said here either (P1-24, 2.3, rule 10).
        at(t('apply.status.submitted')),
      ];
      // Season by season: each with its own status beside it, in either order.
      const order = [places.slice(0, 2), places.slice(2, 4), places.slice(4, 6)];
      expect(Math.max(...(order[0] ?? []))).toBeLessThan(Math.min(...(order[1] ?? [])));
      expect(Math.max(...(order[1] ?? []))).toBeLessThan(Math.min(...(order[2] ?? [])));
      expect(page.text).not.toContain(other.season.name);

      const romanian = await open(who, '/applications?list=all&lang=ro');
      expect(romanian.text).toContain(newest.name.replace('Example season', 'Sezonul exemplu'));
      expect(romanian.text).toContain(translator('ro')('apply.status.declined'));
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// dates.ics (ruling 49)
// ---------------------------------------------------------------------------------------------------------

describe('ruling 49: the dates as a calendar file', () => {
  interface Event {
    properties: Map<string, string>;
    /** The properties as written, with their parameters. */
    lines: string[];
  }

  /** The events of a calendar, its folded lines joined (RFC 5545, 3.1). */
  function eventsIn(calendar: string): Event[] {
    const lines = calendar.replace(/\r\n[ \t]/g, '').split('\r\n');
    const events: Event[] = [];
    let current: Event | undefined;
    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') current = { properties: new Map(), lines: [] };
      else if (line === 'END:VEVENT') {
        if (current !== undefined) events.push(current);
        current = undefined;
      } else if (current !== undefined) {
        const colon = line.indexOf(':');
        current.lines.push(line);
        current.properties.set(line.slice(0, colon), line.slice(colon + 1));
      }
    }
    return events;
  }

  function compact(day: string): string {
    return day.replaceAll('-', '');
  }

  /** The day after, as an all-day event's exclusive end. */
  function after(day: string): string {
    const next = new Date(`${day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
  }

  test(
    "the owner's file: each date of the season an all-day event on its own day whatever the zone, its UID the same at every reading, and nothing of a person",
    async () => {
      // A zone 14 hours ahead: a day counted in UTC would be the day before.
      const season = await seasonOf(world, { zone: 'Pacific/Kiritimati' });
      const who = await sent({ season });

      const answer = await who.get(`${who.path}/dates.ics`);

      expect(answer.status).toBe(200);
      expect(headerOf(answer, 'content-type')).toContain('text/calendar');
      expect(headerOf(answer, 'cache-control')).toMatch(/no-store|private/);
      expect(answer.body.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
      const events = eventsIn(answer.body);
      const days = events.map((event) => [
        event.properties.get('DTSTART;VALUE=DATE'),
        event.properties.get('DTEND;VALUE=DATE'),
      ]);
      const whole = (first: string, last = first): [string, string] => [
        compact(first),
        compact(after(last)),
      ];
      expect(days.toSorted()).toEqual(
        [
          whole(season.closesOn),
          whole(season.trainingDay ?? ''),
          whole(season.startsOn, season.endsOn),
          whole(season.evaluationDay ?? ''),
        ].toSorted(),
      );
      for (const event of events) {
        expect(event.properties.get('SUMMARY') ?? '').not.toBe('');
        expect(event.lines.filter((line) => /^(ATTENDEE|ORGANIZER|CONTACT)/.test(line))).toEqual(
          [],
        );
      }
      const uids = events.map((event) => event.properties.get('UID') ?? '');
      expect(uids.every((uid) => uid !== '')).toBe(true);
      expect(new Set(uids).size).toBe(4);

      const again = eventsIn((await who.get(`${who.path}/dates.ics`)).body);
      expect(again.map((event) => event.properties.get('UID'))).toEqual(uids);

      const unfolded = answer.body.replace(/\r\n[ \t]/g, '');
      for (const personal of [
        who.person,
        who.application.id,
        who.sub,
        who.handle,
        who.email,
        'Ilinca',
        'Satul Exemplu',
        ...PASTOR_VALUES,
      ]) {
        expect(unfolded.includes(personal), 'the calendar holds something of a person').toBe(false);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    "a draft's owner has it too, a date the season does not have is left out, and its words are in the language asked for",
    async () => {
      const season = await seasonOf(world, { trainingDay: null, evaluationDay: null });
      const who = await ready({ season, locale: 'ro' });
      const summaries = async (path: string): Promise<(string | undefined)[]> => {
        const answer = await who.get(path);
        expect(answer.status).toBe(200);
        return eventsIn(answer.body).map((event) => event.properties.get('SUMMARY'));
      };

      const own = await summaries(`${who.path}/dates.ics`);
      const english = await summaries(`${who.path}/dates.ics?lang=en`);

      expect(own).toHaveLength(2);
      expect(english).toHaveLength(2);
      expect(own).not.toEqual(english);
      expect(await summaries(`${who.path}/dates.ics?lang=ro`)).toEqual(own);
    },
    LONG_TIMEOUT,
  );

  test(
    'anyone else is answered 404, the same for a season with no application of theirs and for one that is not there',
    async () => {
      const who = await sent();
      const announced = await seasonOf(world, { state: 'draft' });
      const answers: Answer[] = [];
      for (const other of [await member(world), await account(world)]) {
        for (const path of [
          `${who.path}/dates.ics`,
          `/apply/${announced.slug}/dates.ics`,
          '/apply/no-such-season/dates.ics',
          '/apply/Not-A-Slug/dates.ics',
        ]) {
          answers.push(await other.get(path));
        }
      }
      for (const answer of answers) {
        expect(answer.status).toBe(404);
        expect(answer.body).not.toContain('VCALENDAR');
        expect(answer.body).toBe(answers[0]?.body);
        expect(headerOf(answer, 'cache-control')).toContain('no-store');
      }
      const nobody = await browser(world).get(`${who.path}/dates.ics`);
      expect(nobody.status).toBe(401);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// A session without a verified email (ruling 40), and what leaves the process
// ---------------------------------------------------------------------------------------------------------

describe('ruling 40, as P1-19 leaves it: a session whose provider holds no verified email', () => {
  test(
    'someone with an address proven before acts by it; someone with none is asked for one and its code',
    async () => {
      const done = await sent();
      world.provider.updateUser(done.sub, { primaryEmail: null });
      const unverified = browser(world, await signIn(world, done.sub));
      const page = await open(unverified, done.path);
      const form = formFor(page.answer.body, 'withdraw');
      doneAt(await unverified.post(done.path, filled(form, 'withdraw', { confirm: 'yes' })));
      expect(await statusOf(done.application.id)).toBe('withdrawn');
      expect(await messagesTo('application.withdrawn', done.email)).toBe(1);

      const season = await seasonOf(world);
      const nobody = await account(world, { verified: false });
      const asked = await open(nobody, `/apply/${season.slug}`);
      const asking = formFor(asked.answer.body, 'send');
      expect(valueOf(asking, 'email')).toBe('');
    },
    LONG_TIMEOUT,
  );
});

describe('the log of the service', () => {
  test('holds nothing a person typed, no address and no token of this file', async () => {
    const who = await ready();
    const page = await openReview(who);
    await who.post(
      targetOf(page.form, page.url),
      filled(page.form, 'send', { token: 'typed-text' }),
    );
    const written = world.app.output();
    // The control: what the service writes is captured.
    expect(written).toContain('listening');
    for (const value of [
      ...PASTOR_VALUES,
      ...GUARDIAN_VALUES,
      PLAIN.allergies,
      PLAIN.sensitiveAnswer,
      'Satul Exemplu',
      'Biserica Exemplu',
      'Ilinca',
      'typed-text',
      who.email,
      who.handle,
    ]) {
      expect(written.includes(value), 'a typed value reached the log').toBe(false);
    }
  });
});
