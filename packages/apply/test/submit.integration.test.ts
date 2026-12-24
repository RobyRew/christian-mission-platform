/**
 * Acceptance tests 16 and 17 of docs/slices/P1-12.md (decisions 19 to 22 and 26).
 *
 * 16. `submitApplication` sets `submitted`, writes the consent rows with their references, copies to
 * `person` and `person_contact`, writes one event and one audit entry and queues `application.received` to
 * the verified address in the person's language, all in one transaction; a second call with the same
 * submission answers `already` and changes nothing; it is refused after the window, with a step missing,
 * with a sealed part not complete, with a newer version and with no published revision of `rules`; a
 * refusal of the outbox leaves the row a draft with no consent.
 *
 * 17. A minor: sending queues the guardian's email with a link in a second transaction under
 * `guardian-consent`, its opening of the details recorded under that context; the outbox row is C3 with its
 * key, loses its address once the lane sends it, is counted by its key and writes nothing to the
 * suppression list on a hard bounce; a refusal of the second transaction leaves the application sent with
 * no request; details with a phone and no email write no request.
 *
 * After the review of part 1: sending copies the region of the person's country (ruling 27, with a region
 * and a country of the test's own); an adult's sent application made a minor's by a save owes the guardian's
 * step, and the save that completes it issues the guardian's link once (ruling 18).
 *
 * The messages go through the outbox's own lane statements to a mail catcher (support.ts, `deliverQueued`).
 */
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { sealGuardianEvidence } from '../../db/src/c3/guardian.ts';
import { type Client, withClient } from '../../db/src/client.ts';
import { withContext } from '../../db/src/context.ts';
import { applyMailEvent } from '../../email/src/events.ts';
import { addressKey, sentToRecipient } from '../../email/src/outbox.ts';
import type { CaughtMessage } from '../../email/src/testing/catcher.ts';
import { en } from '../../i18n/src/messages/en.ts';
import { es } from '../../i18n/src/messages/es.ts';
import { ro } from '../../i18n/src/messages/ro.ts';
import { type OwnApplication, definitionOf, messageRef, readRow } from '../src/application.ts';
import { GUARDIAN_CONSENTS } from '../src/consents.ts';
import type { ApplyError } from '../src/errors.ts';
import { incompleteSteps } from '../src/submit.ts';
import { guardianTokenHash, newGuardianToken } from '../src/token.ts';
import {
  ADDRESS_SECRET,
  APP_ORIGIN,
  type FullApplication,
  LONG_TIMEOUT,
  PLAIN,
  SEALED_TABLES,
  type World,
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asAdmin,
  asApp,
  asOwner,
  captureOutput,
  fillApplication,
  fullAbout,
  fullSteps,
  insertDefinition,
  insertSealed,
  makeWorld,
  newAddress,
  openSeason,
  publishPage,
  rejectionOf,
  saveOwnStep,
  seedPerson,
  standardQuestions,
  startDraft,
  startMail,
  submitOwn,
  versionOf,
  tableHolds,
  yearsBefore,
  deliverQueued,
} from './support.ts';

let world: World;
let mail: Awaited<ReturnType<typeof startMail>>;
let privacyRevision: string;
let rulesRevision: string;

beforeAll(async () => {
  world = await makeWorld();
  mail = await startMail();
  privacyRevision = await publishPage(world, 'privacy');
  rulesRevision = await publishPage(world, 'rules');
}, LONG_TIMEOUT);

afterAll(async () => {
  await mail.close();
  await world.database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// What the tests read
// ---------------------------------------------------------------------------------------------------------

interface Applicant {
  person: string;
  email: string;
}

/** A person with a verified address in `locale`, as the provider's claim leaves one. */
async function applicant(locale: 'en' | 'ro' | 'es' = 'ro'): Promise<Applicant> {
  const email = newAddress('applicant');
  const person = await seedPerson(world, {
    email,
    verified: true,
    locale,
    accountSub: `sub-${randomUUID()}`,
  });
  return { person, email };
}

/** An adult's whole application in a season of its own, ready to be sent. */
async function adultReady(
  locale: 'en' | 'ro' | 'es' = 'ro',
  full: Partial<FullApplication> = {},
): Promise<Applicant & { season: string; definition: string; application: OwnApplication }> {
  const season = await openSeason(world);
  const who = await applicant(locale);
  const birthDate = await yearsBefore(world, season.startsOn, 30);
  const application = await fillApplication(world, who.person, season.id, { birthDate, ...full });
  return { ...who, season: season.id, definition: season.definition, application };
}

/** The steps an `incomplete` refusal names; the specification gives the refusal its steps. */
function stepsOf(error: ApplyError): string[] {
  const steps = (error as unknown as { steps?: unknown }).steps;
  expect(Array.isArray(steps)).toBe(true);
  return Array.isArray(steps) ? steps.map(String) : [];
}

interface ApplicationRow extends Record<string, unknown> {
  status: string;
  submitted_at: Date | null;
  idempotency_key: string | null;
  version: number;
  minor: boolean;
}

function applicationRow(id: string): Promise<ApplicationRow> {
  return adminRow<ApplicationRow>(
    world,
    'select status, submitted_at, idempotency_key, version, minor from application where id = $1',
    [id],
  );
}

interface ConsentRow extends Record<string, unknown> {
  kind: string;
  text_ref: string;
  locale: string;
  given: boolean;
  given_by: string;
  recorded_by: string | null;
  person_id: string;
}

function consentsOf(application: string): Promise<ConsentRow[]> {
  return adminRows<ConsentRow>(
    world,
    `select kind, text_ref, locale, given, given_by, recorded_by, person_id
       from consent where application_id = $1 order by kind`,
    [application],
  );
}

function eventsOf(application: string, kind: string): Promise<number> {
  return adminCount(
    world,
    'select count(*) as n from application_event where application_id = $1 and kind = $2',
    [application, kind],
  );
}

function auditsOf(application: string, action: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from audit_event where entity = 'application' and entity_id = $1 and action = $2`,
    [application, action],
  );
}

interface OutboxRow extends Record<string, unknown> {
  id: string;
  kind: string;
  state: string;
  recipient: string | null;
  recipient_class: string;
  recipient_key: Buffer | null;
  locale: string;
  subject: string | null;
  queued_by_person: string | null;
  queued_by_system: string | null;
}

const OUTBOX_COLUMNS = `id, kind, state, recipient, recipient_class, recipient_key, locale, subject,
                        queued_by_person, queued_by_system`;

/** The outbox rows of a kind to an address, found by the address or, once it is gone, by its key. */
function outboxTo(kind: string, address: string): Promise<OutboxRow[]> {
  return adminRows<OutboxRow>(
    world,
    `select ${OUTBOX_COLUMNS} from email_outbox
      where kind = $1 and (lower(recipient) = lower($2) or recipient_key = $3)
      order by created_at`,
    [kind, address, addressKey(ADDRESS_SECRET, address)],
  );
}

function outboxCount(kind: string): Promise<number> {
  return adminCount(world, 'select count(*) as n from email_outbox where kind = $1', [kind]);
}

/** Sends every queued row to the catcher; gives the messages that reached `address`. */
async function deliverTo(address: string): Promise<CaughtMessage[]> {
  await deliverQueued(world, mail.mailer);
  return mail.catcher
    .messages()
    .filter((message) =>
      message.envelope.to.some((to) => to.toLowerCase() === address.toLowerCase()),
    );
}

/** The lines of captured output that are JSON objects: the structured log's lines. */
function logLines(output: string): Record<string, unknown>[] {
  const lines: Record<string, unknown>[] = [];
  for (const text of output.split('\n')) {
    if (!text.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed))
        lines.push(parsed as Record<string, unknown>);
    } catch {
      // Not a line of the log.
    }
  }
  return lines;
}

/** The words of a subject before its first placeholder: the part no value changes. */
function subjectStart(subject: string): string {
  return subject.split('{')[0] ?? subject;
}

/** Moves the season's last day of registration to yesterday, as staff with `seasons.manage` would. */
async function closeRegistration(season: string): Promise<void> {
  await asAdmin(world, (client) =>
    withContext(
      client,
      {
        actor: {
          person: world.staff,
          purpose: 'seasons.manage',
          permissions: ['seasons.manage'],
          regions: [],
          seasons: [],
          teams: [],
        },
      },
      async (inner) => {
        const result = await inner.query(
          `update season
              set registration_closes_on = (now() at time zone time_zone)::date - 1, version = version + 1
            where id = $1`,
          [season],
        );
        expect(result.rowCount).toBe(1);
      },
    ),
  );
}

// ---------------------------------------------------------------------------------------------------------
// 16
// ---------------------------------------------------------------------------------------------------------

describe('test 16: submitApplication', () => {
  test(
    'sets submitted, writes the consents with their references, copies to the person, one event, one audit entry, and queues application.received in the person language',
    async () => {
      const ready = await adultReady('ro', { givenName: 'Ioana' });
      const { person, email, application } = ready;
      const born = await adminRow<{ day: string }>(
        world,
        `select core ->> 'birthDate' as day from application where id = $1`,
        [application.id],
      );
      const submission = randomUUID();
      const before = await versionOf(world, application.id);

      expect(await submitOwn(world, person, application, submission)).toBe('submitted');

      const row = await applicationRow(application.id);
      expect(row.status).toBe('submitted');
      expect(row.submitted_at).toBeInstanceOf(Date);
      expect(row.idempotency_key).toBe(submission);
      expect(row.version).toBeGreaterThan(before);

      const consents = await consentsOf(application.id);
      const byKind = new Map(consents.map((consent) => [consent.kind, consent]));
      expect(byKind.get('privacy')).toMatchObject({
        text_ref: `page:privacy@${privacyRevision}`,
        given: true,
        given_by: 'self',
        recorded_by: null,
        locale: 'ro',
        person_id: person,
      });
      expect(byKind.get('conduct')).toMatchObject({
        text_ref: `page:rules@${rulesRevision}`,
        given: true,
        given_by: 'self',
        locale: 'ro',
      });
      const photo = byKind.get('photo');
      expect(photo).toMatchObject({ given: false, given_by: 'self', locale: 'ro' });
      expect(photo?.text_ref).toMatch(/^text:[A-Za-z0-9_.]{1,120}@[0-9a-f]{16}$/);
      // Only the applicant's own kinds, one row each.
      for (const consent of consents)
        expect(['privacy', 'conduct', 'photo', 'newsletter']).toContain(consent.kind);
      expect(new Set(consents.map((consent) => consent.kind)).size).toBe(consents.length);

      const copied = await adminRow<Record<string, unknown>>(
        world,
        `select p.given_name, p.family_name, p.birth_date::text as birth_date, p.country, p.city,
                p.tshirt_size, p.tshirt_fit,
                p.region_id is not distinct from (select cr.region_id from country_region cr where cr.country = 'RO')
                  as region_copied,
                c.phone, c.email
           from person p join person_contact c on c.person_id = p.id
          where p.id = $1`,
        [person],
      );
      expect(copied).toEqual({
        given_name: 'Ioana',
        family_name: 'Example',
        birth_date: born.day,
        country: 'RO',
        city: 'Satul Exemplu',
        tshirt_size: 'm',
        tshirt_fit: 'fitted',
        region_copied: true,
        phone: '+40722123456',
        email,
      });

      expect(await eventsOf(application.id, 'submitted')).toBe(1);
      const audits = await adminRows<{ fields: string[]; actor_person: string | null }>(
        world,
        `select fields, actor_person from audit_event
          where action = 'application.submit' and entity = 'application' and entity_id = $1`,
        [application.id],
      );
      expect(audits).toEqual([{ fields: [], actor_person: person }]);

      const queued = await outboxTo('application.received', email);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        state: 'queued',
        recipient: email,
        recipient_class: 'C2',
        locale: 'ro',
        queued_by_person: person,
        queued_by_system: null,
      });

      const caught = await deliverTo(email);
      expect(caught).toHaveLength(1);
      const subject = caught[0]?.subject ?? '';
      expect(subject.startsWith(subjectStart(ro['email.application.received.subject']))).toBe(true);
      expect(subject.startsWith(subjectStart(en['email.application.received.subject']))).toBe(
        false,
      );
      // The button opens the application, and not the season's form (docs/slices/P1-19.md, "The flow", 4).
      const { slug } = await adminRow<{ slug: string }>(
        world,
        `select s.slug from season s join application a on a.season_id = s.id where a.id = $1`,
        [application.id],
      );
      expect(caught[0]?.html).toContain(`href="${APP_ORIGIN}/applications?season=${slug}"`);
      expect(caught[0]?.html).not.toContain(`${APP_ORIGIN}/apply/`);
      expect((await outboxTo('application.received', email))[0]?.state).toBe('sent');
    },
    LONG_TIMEOUT,
  );

  test(
    'sets submitted, writes the consents: an answer the stored consents do not hold is written as not given (the newsletter is not pre-ticked)',
    async () => {
      const { person, application } = await adultReady('en');
      // The stored consents without the newsletter's answer, which submit mode does not require.
      await asAdmin(world, async (client) => {
        const result = await client.query(
          `update application set core = core #- '{consents,newsletter}', version = version + 1 where id = $1`,
          [application.id],
        );
        expect(result.rowCount).toBe(1);
      });
      const stored = await adminRow<{ held: boolean; privacy: boolean }>(
        world,
        `select core -> 'consents' ? 'newsletter' as held, (core -> 'consents' ->> 'privacy')::boolean as privacy
           from application where id = $1`,
        [application.id],
      );
      expect(stored).toEqual({ held: false, privacy: true });
      const version = await versionOf(world, application.id);

      expect(await submitOwn(world, person, { id: application.id, version }, randomUUID())).toBe(
        'submitted',
      );

      const given = new Map(
        (await consentsOf(application.id)).map((consent) => [consent.kind, consent.given]),
      );
      expect(Object.fromEntries(given)).toEqual({
        conduct: true,
        newsletter: false,
        photo: false,
        privacy: true,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    "sending copies the region of the person's country to the person",
    async () => {
      // A region of the test's own, and the country of the whole application (RO) placed in it.
      const region = await adminRow<{ id: string }>(
        world,
        `insert into region (key, name) values ($1, $2::jsonb) returning id::text as id`,
        [
          `example-${randomUUID().slice(0, 8)}`,
          JSON.stringify({ en: 'Example Region', ro: 'Regiunea Exemplu' }),
        ],
      );
      await asAdmin(world, (client) =>
        client.query(
          `insert into country_region (country, region_id) values ('RO', $1)
           on conflict (country) do update set region_id = excluded.region_id`,
          [region.id],
        ),
      );
      const { person, application } = await adultReady('ro');
      const before = await adminRow<{ region_id: string | null }>(
        world,
        'select region_id::text as region_id from person where id = $1',
        [person],
      );
      expect(before.region_id).toBeNull();

      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');

      const after = await adminRow<{ country: string; region_id: string | null }>(
        world,
        'select country, region_id::text as region_id from person where id = $1',
        [person],
      );
      expect(after).toEqual({ country: 'RO', region_id: region.id });
    },
    LONG_TIMEOUT,
  );

  test(
    'a second call with the same submission answers already and changes nothing',
    async () => {
      const { person, email, application } = await adultReady('en');
      const submission = randomUUID();
      expect(await submitOwn(world, person, application, submission)).toBe('submitted');

      const state = async (): Promise<unknown[]> => [
        await applicationRow(application.id),
        await consentsOf(application.id),
        await eventsOf(application.id, 'submitted'),
        await auditsOf(application.id, 'application.submit'),
        (await outboxTo('application.received', email)).length,
        await adminRow(world, 'select tshirt_size, city, updated_at from person where id = $1', [
          person,
        ]),
      ];
      const first = await state();

      expect(await submitOwn(world, person, application, submission)).toBe('already');

      expect(await state()).toEqual(first);
      expect(first[4]).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused after the last day of registration, and the row stays a draft',
    async () => {
      const { person, season, application } = await adultReady('en');
      await closeRegistration(season);

      const error = await applyErrorOf(submitOwn(world, person, application, randomUUID()));

      expect(error.code).toBe('closed');
      expect((await applicationRow(application.id)).status).toBe('draft');
      expect(await consentsOf(application.id)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused with a required step missing, naming that step and not the steps given',
    async () => {
      const season = await openSeason(world);
      const who = await applicant('en');
      const birthDate = await yearsBefore(world, season.startsOn, 30);
      let application = await startDraft(world, who.person, season.id, fullAbout({ birthDate }));
      for (const [step, input] of fullSteps({ birthDate })) {
        if (step === 'help') continue;
        application = await saveOwnStep(world, who.person, application, step, input);
      }

      const error = await applyErrorOf(submitOwn(world, who.person, application, randomUUID()));

      expect(error.code).toBe('incomplete');
      const steps = stepsOf(error);
      expect(steps).toContain('help');
      expect(steps).not.toContain('contact');
      expect(steps).not.toContain('church');
      expect((await applicationRow(application.id)).status).toBe('draft');
    },
    LONG_TIMEOUT,
  );

  test.each([
    ['medical', 'health'],
    ['pastor', 'church'],
  ] as const)(
    'is refused when the %s part is not complete, naming the step %s',
    async (part, step) => {
      const { person, application } = await adultReady('en');
      if (part === 'medical') {
        await asAdmin(world, (client) =>
          client.query(
            'update application_medical set complete = false where application_id = $1',
            [application.id],
          ),
        );
      } else {
        // A new pastor row, not complete, replaces the one the step wrote.
        await insertSealed(
          world,
          SEALED_TABLES.pastor,
          application.id,
          { name: 'Example' },
          { complete: false },
        );
      }
      const parts = await adminCount(
        world,
        `select count(*) as n from ${part === 'medical' ? 'application_medical' : 'application_pastor'}
          where application_id = $1 and not complete`,
        [application.id],
      );
      expect(parts).toBe(1);

      const error = await applyErrorOf(submitOwn(world, person, application, randomUUID()));

      expect(error.code).toBe('incomplete');
      expect(stepsOf(error)).toContain(step);
      expect((await applicationRow(application.id)).status).toBe('draft');
    },
    LONG_TIMEOUT,
  );

  test(
    "is refused for a minor whose guardian's details are not complete, naming the step guardian",
    async () => {
      const season = await openSeason(world);
      const who = await applicant('en');
      const birthDate = await yearsBefore(world, season.startsOn, 15);
      const application = await fillApplication(world, who.person, season.id, {
        birthDate,
        guardian: {
          name: 'Example Guardian',
          relationship: 'parent',
          email: newAddress('guardian'),
          locale: 'en',
        },
      });
      await insertSealed(
        world,
        SEALED_TABLES.guardian,
        application.id,
        { name: 'Example Guardian' },
        { part: 'details', complete: false },
      );

      const error = await applyErrorOf(submitOwn(world, who.person, application, randomUUID()));

      expect(error.code).toBe('incomplete');
      expect(stepsOf(error)).toContain('guardian');
      expect((await applicationRow(application.id)).status).toBe('draft');
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused with form-changed when a newer version is published, and the row stays a draft',
    async () => {
      const { person, season, application } = await adultReady('en');
      await insertDefinition(world, season, 2, standardQuestions());

      const error = await applyErrorOf(submitOwn(world, person, application, randomUUID()));

      expect(error.code).toBe('form-changed');
      expect((await applicationRow(application.id)).status).toBe('draft');
      expect(await consentsOf(application.id)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'is refused with closed while rules has no published revision, and asks for the consent once it has one',
    async () => {
      // A database of its own: a published revision is never removed, and this file's has both pages.
      const bare = await makeWorld();
      const saved = world;
      try {
        world = bare;
        await publishPage(world, 'privacy');
        const { person, application } = await adultReady('en');

        const error = await applyErrorOf(submitOwn(world, person, application, randomUUID()));
        expect(error.code).toBe('closed');
        expect((await applicationRow(application.id)).status).toBe('draft');
        expect(await consentsOf(application.id)).toEqual([]);

        // Ruling 67: the box ticked while `rules` had no text named none. Published since, the text is not
        // written beside the tick: the step is missing until it is answered under that text.
        const rules = await publishPage(world, 'rules');
        const again = await applyErrorOf(submitOwn(world, person, application, randomUUID()));
        expect({ code: again.code, steps: again.steps }).toEqual({
          code: 'incomplete',
          steps: ['consents'],
        });
        expect(await consentsOf(application.id)).toEqual([]);

        // A tick stored without its reference is missing as well, whoever wrote the row.
        const { version } = await adminRow<{ version: number }>(
          world,
          `update application
              set core = jsonb_set(core, '{consents,conduct}', 'true'), version = version + 1
            where id = $1 returning version`,
          [application.id],
        );
        const ticked = { id: application.id, version };
        const unnamed = await applyErrorOf(submitOwn(world, person, ticked, randomUUID()));
        expect({ code: unnamed.code, steps: unnamed.steps }).toEqual({
          code: 'incomplete',
          steps: ['consents'],
        });

        const answered = await saveOwnStep(world, person, ticked, 'consents', {
          consents: { privacy: true, conduct: true, photo: false },
        });
        expect(await submitOwn(world, person, answered, randomUUID())).toBe('submitted');
        const conduct = (await consentsOf(application.id)).find((each) => each.kind === 'conduct');
        expect(conduct).toMatchObject({ given: true, text_ref: `page:rules@${rules}` });
      } finally {
        world = saved;
        await bare.database.drop();
      }
    },
    LONG_TIMEOUT * 2,
  );

  test(
    'a refusal of the outbox rolls everything back: the row a draft, no consent, no event, no audit entry, no copy',
    async () => {
      const { person, email, application } = await adultReady('en');
      const trigger = 'test_refuse_received';
      await asAdmin(world, async (client) => {
        await client.query(
          `create function ${trigger}() returns trigger language plpgsql as $$
           begin
             raise exception 'refused by the test' using errcode = '23514', constraint = '${trigger}';
           end $$`,
        );
        await client.query(
          `create trigger ${trigger} before insert on email_outbox
             for each row when (new.kind = 'application.received') execute function ${trigger}()`,
        );
      });
      try {
        await rejectionOf(submitOwn(world, person, application, randomUUID()));
      } finally {
        await asAdmin(world, async (client) => {
          await client.query(`drop trigger ${trigger} on email_outbox`);
          await client.query(`drop function ${trigger}()`);
        });
      }

      const row = await applicationRow(application.id);
      expect(row.status).toBe('draft');
      expect(row.submitted_at).toBeNull();
      expect(row.idempotency_key).toBeNull();
      expect(await consentsOf(application.id)).toEqual([]);
      expect(await eventsOf(application.id, 'submitted')).toBe(0);
      expect(await auditsOf(application.id, 'application.submit')).toBe(0);
      expect(await outboxTo('application.received', email)).toEqual([]);
      const copied = await adminRow<Record<string, unknown>>(
        world,
        `select p.tshirt_size, p.city, c.phone
           from person p join person_contact c on c.person_id = p.id where p.id = $1`,
        [person],
      );
      expect(copied).toEqual({ tshirt_size: null, city: null, phone: null });

      // The positive control: with the outbox taking rows again, the same application is sent.
      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 17
// ---------------------------------------------------------------------------------------------------------

interface MinorReady extends Applicant {
  season: string;
  application: OwnApplication;
  guardianEmail: string;
}

async function minorReady(guardian: 'email' | 'phone'): Promise<MinorReady> {
  const season = await openSeason(world);
  const who = await applicant('ro');
  const birthDate = await yearsBefore(world, season.startsOn, 15);
  const guardianEmail = newAddress('guardian');
  const application = await fillApplication(world, who.person, season.id, {
    birthDate,
    guardian:
      guardian === 'email'
        ? { name: 'Example Guardian', relationship: 'parent', email: guardianEmail, locale: 'es' }
        : {
            name: 'Example Guardian',
            relationship: 'parent',
            phone: { country: 'RO', national: '0755 555 014' },
            locale: 'es',
          },
  });
  return { ...who, season: season.id, application, guardianEmail };
}

/** The steps still owed by the person's application, as `incompleteSteps` names them in their own context. */
function owedSteps(person: string, application: string): Promise<string[]> {
  return asOwner(world, person, async (client) => {
    const row = await readRow(client, person, { application });
    if (row === undefined) throw new Error('no application');
    return incompleteSteps(client, row, await definitionOf(client, row.formDefinitionId));
  });
}

function requestsOf(application: string): Promise<Record<string, unknown>[]> {
  return adminRows(
    world,
    `select token_hash, locale, created_by, used_at, superseded_at,
            expires_at - created_at = interval '14 days' as fourteen_days
       from guardian_consent_request where application_id = $1 order by created_at`,
    [application],
  );
}

const GUARDIAN_CONSENT = { system: 'guardian-consent' } as const;

/** A promise opened from outside: `wait` settles once `open` is called. */
function opening(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

/** Waits until a statement naming `name` waits on a lock in this file's database. */
async function waitingOnLock(name: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const waiting = await adminCount(
      world,
      `select count(*) as n from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid()
          and wait_event_type = 'Lock' and position($1 in query) > 0`,
      [name],
    );
    if (waiting > 0) return;
    await delay(50);
  }
  throw new Error(`no statement of ${name} waited on a lock`);
}

/** `guardian_request_confirm` for a digest with the four answers given, as the guardian's module calls it. */
async function confirmOn(client: Client, hash: Uint8Array, outcome: string): Promise<string> {
  const answers: Record<string, { given: boolean; text_ref: string }> = {};
  for (const kind of GUARDIAN_CONSENTS)
    answers[kind] = { given: true, text_ref: messageRef(kind, 'es') };
  const evidenceId = randomUUID();
  const { keyId, sealed } = sealGuardianEvidence(world.ring, evidenceId, {
    method: 'link',
    at: new Date().toISOString(),
    outcome,
  });
  const result = await client.query<{ answer: string }>(
    `select guardian_request_confirm($1::bytea, $2, $3::jsonb, $4::uuid, $5::uuid, $6::bytea) as answer`,
    [Buffer.from(hash), outcome, JSON.stringify(answers), evidenceId, keyId, Buffer.from(sealed)],
  );
  const [row] = result.rows;
  if (row === undefined) throw new Error('no answer');
  return row.answer;
}

/** The guardian's consent rows of an application. */
function guardianAnswers(application: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from consent where application_id = $1 and given_by = 'guardian'`,
    [application],
  );
}

describe('test 17: a minor', () => {
  test(
    "sending queues the guardian's email with a link under guardian-consent; the C3 row loses its address once sent, is counted by its key, and a hard bounce suppresses nothing",
    async () => {
      const { person, email, application, guardianEmail } = await minorReady('email');
      expect(application.minor).toBe(true);
      expect((await applicationRow(application.id)).minor).toBe(true);
      const details = await adminRow<{ id: string }>(
        world,
        `select id from application_guardian where application_id = $1 and part = 'details'`,
        [application.id],
      );

      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');
      expect((await applicationRow(application.id)).status).toBe('submitted');

      // The request: one, live, in the guardian's language, made by the applicant.
      const requests = await requestsOf(application.id);
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        locale: 'es',
        created_by: person,
        used_at: null,
        superseded_at: null,
        fourteen_days: true,
      });
      expect(await eventsOf(application.id, 'guardian_requested')).toBe(1);

      // The opening of the details, recorded under the system context and not as the applicant.
      const openings = await adminRows<{
        actor_person: string | null;
        actor_system: string | null;
      }>(
        world,
        `select actor_person, actor_system from data_access_event
          where subject = 'application_guardian'
            and (filter ->> 'id' = $1 or coalesce(filter -> 'id', '[]'::jsonb) ? $1)`,
        [details.id],
      );
      expect(openings).toEqual([{ actor_person: null, actor_system: 'guardian-consent' }]);

      // The outbox row: C3, with the key of the address, queued under the context of the guardian's link.
      const key = addressKey(ADDRESS_SECRET, guardianEmail);
      const queued = await outboxTo('guardian.consent_request', guardianEmail);
      expect(queued).toHaveLength(1);
      const row = queued[0];
      expect(row).toMatchObject({
        state: 'queued',
        recipient: guardianEmail,
        recipient_class: 'C3',
        locale: 'es',
        queued_by_person: null,
        queued_by_system: 'guardian-consent',
      });
      expect(Buffer.from(row?.recipient_key ?? Buffer.alloc(0)).equals(key)).toBe(true);
      // The applicant's own message went in the first transaction, as the applicant.
      expect((await outboxTo('application.received', email))[0]?.queued_by_person).toBe(person);

      // The lane sends it: the guardian's language, a link whose token's digest is the request's.
      const caught = await deliverTo(guardianEmail);
      expect(caught).toHaveLength(1);
      const message = caught[0];
      expect(message?.subject).toBe(es['email.guardian.consent_request.subject']);
      const link = new RegExp(
        `${APP_ORIGIN.replace(/[.]/g, '\\.')}/guardian/([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])`,
      );
      const token = link.exec(`${message?.text ?? ''}\n${message?.html ?? ''}`)?.[1];
      expect(token).toBeDefined();
      // The digest of the token of 32 random bytes the link carries, as the guardian's page reads it
      // (decision 22, `guardianTokenHash`).
      const digest = guardianTokenHash(token ?? '');
      expect(digest).toBeDefined();
      expect(
        Buffer.from(requests[0]?.['token_hash'] as Buffer).equals(Buffer.from(digest ?? [])),
      ).toBe(true);

      const sent = await outboxTo('guardian.consent_request', guardianEmail);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        state: 'sent',
        recipient: null,
        recipient_class: 'C3',
        subject: null,
      });
      expect(await tableHolds(world, 'email_outbox', guardianEmail)).toBe(false);

      // The limit per address counts the row by its key once the address is gone, and not without it.
      const since = new Date(Date.now() - 60 * 60 * 1000);
      const counted = await asWorker((client) =>
        sentToRecipient(client, guardianEmail, since, key),
      );
      const byAddress = await asWorker((client) => sentToRecipient(client, guardianEmail, since));
      expect(counted).toBe(1);
      expect(byAddress).toBe(0);

      // A hard bounce of the C3 row: the row bounced, no address on the suppression list.
      const providerId = await adminRow<{ provider_id: string }>(
        world,
        'select provider_id from email_outbox where id = $1',
        [row?.id],
      );
      await withWorkerPool((pool) =>
        applyMailEvent(
          pool,
          {
            kind: 'bounce',
            bounce: 'hard',
            address: guardianEmail,
            providerId: providerId.provider_id,
            source: 'webhook',
          },
          { addressSecret: ADDRESS_SECRET },
        ),
      );
      expect((await outboxTo('guardian.consent_request', guardianEmail))[0]?.state).toBe('bounced');
      expect(await suppressionsOf(guardianEmail)).toBe(0);
      expect(await tableHolds(world, 'email_suppression', guardianEmail)).toBe(false);

      // The positive control: a hard bounce of the applicant's C2 message suppresses that address.
      const received = await adminRow<{ provider_id: string }>(
        world,
        `select provider_id from email_outbox where kind = 'application.received' and recipient = $1`,
        [email],
      );
      await withWorkerPool((pool) =>
        applyMailEvent(
          pool,
          {
            kind: 'bounce',
            bounce: 'hard',
            address: email,
            providerId: received.provider_id,
            source: 'webhook',
          },
          { addressSecret: ADDRESS_SECRET },
        ),
      );
      expect(await suppressionsOf(email)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a refusal of the second transaction leaves the application sent, no new request, no guardian email, and no address in the output',
    async () => {
      const { person, application, guardianEmail } = await minorReady('email');
      // Three requests in the last day: the limit of decision 22 refuses a fourth.
      await asAdmin(world, async (client) => {
        for (let index = 0; index < 3; index += 1) {
          await client.query(
            `insert into guardian_consent_request (application_id, token_hash, locale, created_by, superseded_at)
             values ($1, $2, 'es', $3, now())`,
            [application.id, createHash('sha256').update(randomUUID()).digest(), person],
          );
        }
      });
      const guardianMessages = await outboxCount('guardian.consent_request');

      const capture = captureOutput();
      let outcome: string;
      let output: string;
      try {
        outcome = await submitOwn(world, person, application, randomUUID());
      } finally {
        output = capture.stop();
        expect(output).not.toContain(guardianEmail);
        expect(output).not.toContain(PLAIN.pastorName);
      }

      expect(outcome).toBe('submitted');
      // The refusal is logged once, by its code and the application's id.
      expect(logLines(output).filter((line) => line['msg'] === 'guardian request refused')).toEqual(
        [
          expect.objectContaining({
            level: 'warn',
            service: 'app',
            reason: 'limit',
            application: application.id,
          }),
        ],
      );
      expect((await applicationRow(application.id)).status).toBe('submitted');
      const requests = await requestsOf(application.id);
      expect(requests).toHaveLength(3);
      for (const request of requests) expect(request['superseded_at']).not.toBeNull();
      expect(await eventsOf(application.id, 'guardian_requested')).toBe(0);
      expect(await outboxCount('guardian.consent_request')).toBe(guardianMessages);
      expect(await outboxTo('guardian.consent_request', guardianEmail)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    "an adult's sent application made a minor's by a save owes the guardian's step, and its completion issues the link once (ruling 18)",
    async () => {
      const { person, season, application } = await adultReady('ro');
      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');
      expect(await requestsOf(application.id)).toEqual([]);
      const { starts_on: startsOn } = await adminRow<{ starts_on: string }>(
        world,
        'select starts_on::text as starts_on from season where id = $1',
        [season],
      );

      // Saved after sending with a birth date that makes the person 15 on the season's first day.
      const minorBirth = await yearsBefore(world, startsOn, 15);
      let saved = await saveOwnStep(
        world,
        person,
        { id: application.id, version: await versionOf(world, application.id) },
        'about',
        fullAbout({ birthDate: minorBirth }),
      );
      expect(saved.status).toBe('submitted');
      expect(saved.minor).toBe(true);
      expect(await owedSteps(person, application.id)).toEqual(['guardian']);
      expect(await requestsOf(application.id)).toEqual([]);

      // The guardian's step, taken for the sent minor's application: the part complete, the link issued.
      const guardianEmail = newAddress('guardian');
      const guardian = {
        guardian: {
          name: 'Example Guardian',
          relationship: 'parent',
          email: guardianEmail,
          locale: 'es',
        },
      };
      saved = await saveOwnStep(world, person, saved, 'guardian', guardian);
      expect(saved.parts.guardian?.complete).toBe(true);
      expect(await owedSteps(person, application.id)).toEqual([]);

      const requests = await requestsOf(application.id);
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        locale: 'es',
        created_by: person,
        used_at: null,
        superseded_at: null,
      });
      expect(await eventsOf(application.id, 'guardian_requested')).toBe(1);
      expect(await auditsOf(application.id, 'application.guardian_request')).toBe(1);
      const queued = await outboxTo('guardian.consent_request', guardianEmail);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        recipient_class: 'C3',
        locale: 'es',
        queued_by_system: 'guardian-consent',
      });

      // The guardian's step saved again with the part already complete issues no second link.
      const again = await saveOwnStep(world, person, saved, 'guardian', guardian);
      expect(again.version).toBe(saved.version + 1);
      expect(await requestsOf(application.id)).toHaveLength(1);
      expect(await outboxTo('guardian.consent_request', guardianEmail)).toHaveLength(1);
      expect((await applicationRow(application.id)).status).toBe('submitted');
    },
    LONG_TIMEOUT,
  );

  test(
    "guardian's details with a phone and no email write no request and queue no guardian email",
    async () => {
      const { person, application } = await minorReady('phone');
      const guardianMessages = await outboxCount('guardian.consent_request');

      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');

      expect((await applicationRow(application.id)).status).toBe('submitted');
      expect(await requestsOf(application.id)).toEqual([]);
      expect(await eventsOf(application.id, 'guardian_requested')).toBe(0);
      expect(await outboxCount('guardian.consent_request')).toBe(guardianMessages);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 28: a confirmation that meets an issue not yet committed waits for it and answers gone, writing nothing',
    async () => {
      const { person, application } = await minorReady('email');
      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');
      const [first] = await requestsOf(application.id);
      const firstHash = first?.['token_hash'];
      if (!Buffer.isBuffer(firstHash)) throw new Error('no request');
      const next = newGuardianToken().hash;

      // A new request issued in a transaction held open: the live one superseded, not yet committed.
      const issuedOpen = opening();
      const commit = opening();
      const issuing = asApp(world, GUARDIAN_CONSENT, async (client) => {
        const result = await client.query<{ answer: string }>(
          `select guardian_request_issue($1::uuid, $2::uuid, $3::bytea, 'es') as answer`,
          [application.id, person, Buffer.from(next)],
        );
        issuedOpen.open();
        await commit.wait;
        return result.rows[0]?.answer;
      });
      await Promise.race([issuedOpen.wait, issuing]);

      // The guardian's answer to the first link, while the issue holds its transaction.
      const confirming = asApp(world, GUARDIAN_CONSENT, (client) =>
        confirmOn(client, firstHash, 'given'),
      ).then(
        (answer) => ({ answer }),
        (error: unknown) => ({ refused: (error as { code?: unknown }).code }),
      );
      await waitingOnLock('guardian_request_confirm');
      commit.open();

      expect(await issuing).toBe('issued');
      expect(await confirming).toEqual({ answer: 'gone' });
      const requests = await adminRows<{ first: boolean; used: boolean; superseded: boolean }>(
        world,
        `select token_hash = $2 as first, used_at is not null as used, superseded_at is not null as superseded
           from guardian_consent_request where application_id = $1 order by created_at`,
        [application.id, firstHash],
      );
      expect(requests).toEqual([
        { first: true, used: false, superseded: true },
        { first: false, used: false, superseded: false },
      ]);
      expect(await guardianAnswers(application.id)).toBe(0);
      expect(await eventsOf(application.id, 'guardian_consented')).toBe(0);

      // The positive control: the request the issue left live is recorded by the same call.
      expect(
        await asApp(world, GUARDIAN_CONSENT, (client) => confirmOn(client, next, 'given')),
      ).toBe('recorded');
      expect(await guardianAnswers(application.id)).toBe(4);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The worker's side
// ---------------------------------------------------------------------------------------------------------

async function withWorkerPool<T>(work: (pool: pg.Pool) => Promise<T>): Promise<T> {
  const pool = new pg.Pool({ connectionString: world.database.urls.worker, max: 2 });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

/** Runs `work` on a `worker_rw` connection under `mail-delivery`, as the lane does. */
function asWorker<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(world.database.urls.worker, (client) =>
    withContext(client, { system: 'mail-delivery' }, work),
  );
}

function suppressionsOf(address: string): Promise<number> {
  return adminCount(
    world,
    'select count(*) as n from email_suppression where lower(address) = lower($1)',
    [address],
  );
}
