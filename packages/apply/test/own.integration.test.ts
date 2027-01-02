/**
 * Acceptance test 13 of docs/slices/P1-12.md (decisions 6, 7 and 17; the lead's ruling 2): what a person
 * reads of their own application in their own context. They read the application, its dependents, its
 * consents and its guardian requests, their medical row and their sensitive answers; another person's own
 * context and no context read nothing; a context made for `applications.read` writes nothing. The own
 * context selects no row of `application_pastor` or `application_guardian` and cannot update or delete one;
 * `application_part_state` gives the person each part's completeness and time and gives another person's
 * context nothing; under the person's own context, and a context of theirs made for a permission, each reader
 * of `pastor.ts` and `guardian.ts` finds no row and records nothing (as docs/slices/P1-13.md restates the
 * rule, with staff's readers there), and `openGuardianForRequest` and `openGuardianForInvitation` are refused
 * outside `guardian-consent`;
 * `readOwnApplication` returns no value of either group.
 *
 * The application and its rows are put in through the superuser, the sealed ones sealed with the ring as
 * the helpers seal them, so that the test reads what the policies and the services give.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import * as guardianModule from '../../db/src/c3/guardian.ts';
import {
  GuardianRequestError,
  openGuardianForInvitation,
  openGuardianForRequest,
  readGuardianDetails,
  readGuardianEvidence,
} from '../../db/src/c3/guardian.ts';
import * as pastorModule from '../../db/src/c3/pastor.ts';
import { readPastor } from '../../db/src/c3/pastor.ts';
import { seal } from '../../db/src/c3/core.ts';
import { type Client } from '../../db/src/client.ts';
import { type Context } from '../../db/src/context.ts';
import { openApplication, readOwnApplication } from '../src/application.ts';
import {
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  Q_SENSITIVE,
  Q_SHORT,
  SEALED_TABLES,
  type World,
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asAdmin,
  asApp,
  asAppWithoutContext,
  asOwner,
  databaseRefusalOf,
  insertApplication,
  insertSealed,
  madeFor,
  makeWorld,
  markSubmitted,
  openSeason,
  own,
  rejectionOf,
  seedPerson,
  yearsBefore,
} from './support.ts';

const MEDICAL = {
  hasNeeds: true,
  needs: 'Invented need: an inhaler kept close by, marker medical-7Q2',
  allergies: 'Invented allergy: hazelnuts, marker medical-7Q2',
  diet: 'No pork, marker medical-7Q2',
};
const SENSITIVE_ANSWER = 'Invented sensitive answer, marker sensitive-4K9';
const PASTOR = {
  name: 'Pastor Example, marker pastor-3M8',
  email: 'pastor.marker-3m8@example.org',
};
const GUARDIAN = {
  name: 'Guardian Example, marker guardian-5P1',
  relationship: 'mother',
  email: 'guardian.marker-5p1@example.org',
  locale: 'ro',
};

let world: World;
let seasonId: string;
let seasonDefinition: string;
let applicant: string;
let other: string;
let staff: string;
let application: string;
let otherApplication: string;

/** Counts of the person's rows in each table the own context reads, as one context sees them. */
async function visibleCounts(context: Context | null): Promise<Record<string, number>> {
  const read = async (client: Client): Promise<Record<string, number>> => {
    const counts: Record<string, number> = {};
    const queries: Record<string, string> = {
      application: `select count(id) as n from application where id = $1`,
      dependent: `select count(id) as n from dependent where application_id = $1`,
      consent: `select count(id) as n from consent where application_id = $1`,
      guardianRequest: `select count(id) as n from guardian_consent_request where application_id = $1`,
      medical: `select count(id) as n from application_medical where application_id = $1`,
      sensitiveAnswer: `select count(id) as n from application_sensitive_answer where application_id = $1`,
      pastor: `select count(id) as n from application_pastor where application_id = $1`,
      guardian: `select count(id) as n from application_guardian where application_id = $1`,
    };
    for (const [name, text] of Object.entries(queries)) {
      const result = await client.query<{ n: string }>(text, [application]);
      counts[name] = Number(result.rows[0]?.n ?? -1);
    }
    return counts;
  };
  return context === null ? asAppWithoutContext(world, read) : asApp(world, context, read);
}

beforeAll(async () => {
  world = await makeWorld();
  const season = await openSeason(world);
  seasonId = season.id;
  seasonDefinition = season.definition;
  applicant = await seedPerson(world, { givenName: 'Ioana' });
  other = await seedPerson(world, { givenName: 'Elena' });
  staff = await seedPerson(world, { givenName: 'Maria', source: 'staff' });
  // A minor on the season's first day, so that the guardian's details belong to the application.
  const birthDate = await yearsBefore(world, season.startsOn, 15);
  application = await insertApplication(world, {
    season: season.id,
    person: applicant,
    definition: season.definition,
    core: { givenName: 'Ioana', familyName: 'Example', birthDate },
  });
  otherApplication = await insertApplication(world, {
    season: season.id,
    person: other,
    definition: season.definition,
    core: { givenName: 'Elena', familyName: 'Example', birthDate: '1990-05-05' },
  });

  await insertSealed(world, SEALED_TABLES.medical, application, MEDICAL, { complete: true });
  await insertSealed(world, SEALED_TABLES.sensitiveAnswer, application, SENSITIVE_ANSWER, {
    question_key: Q_SENSITIVE,
  });
  await insertSealed(world, SEALED_TABLES.pastor, application, PASTOR, { complete: true });
  await insertSealed(world, SEALED_TABLES.guardian, application, GUARDIAN, {
    part: 'details',
    complete: false,
  });

  await asAdmin(world, async (client) => {
    await client.query(
      `insert into dependent (application_id, position, name, age, tshirt_size)
       values ($1, 0, 'Child Example', 7, '7-8'), ($1, 1, 'Second Child Example', 4, '2-4')`,
      [application],
    );
    await client.query(
      `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
       values ($1, $2, 'privacy', $3, 'en', true, 'self'), ($1, $2, 'photo', 'text:consent.photo@0123456789abcdef', 'en', false, 'self')`,
      [applicant, application, `page:privacy@${randomUUID()}`],
    );
  });
  await markSubmitted(world, application);
  await asAdmin(world, (client) =>
    client.query(
      `insert into guardian_consent_request (application_id, token_hash, locale, created_by) values ($1, $2, 'ro', $3)`,
      [application, randomBytes(32), applicant],
    ),
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

describe('test 13: the person reads what is their own', () => {
  test('in their own context: the application, its dependents, consents and requests, the medical row and the sensitive answers', async () => {
    const counts = await visibleCounts(own(applicant));

    expect(counts).toMatchObject({
      application: 1,
      dependent: 2,
      consent: 2,
      guardianRequest: 1,
      medical: 1,
      sensitiveAnswer: 1,
    });
  });

  test('the database holds the rows the context does not show: the control of the counts below', async () => {
    expect(
      await adminCount(
        world,
        `select count(*) as n from application_pastor where application_id = $1`,
        [application],
      ),
    ).toBe(1);
    expect(
      await adminCount(
        world,
        `select count(*) as n from application_guardian where application_id = $1`,
        [application],
      ),
    ).toBe(1);
  });

  test('another person in their own context reads nothing of it', async () => {
    const counts = await visibleCounts(own(other));

    expect(counts).toEqual({
      application: 0,
      dependent: 0,
      consent: 0,
      guardianRequest: 0,
      medical: 0,
      sensitiveAnswer: 0,
      pastor: 0,
      guardian: 0,
    });
  });

  test('no context reads nothing of it', async () => {
    const counts = await visibleCounts(null);

    expect(Object.values(counts)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('openApplication gives the person their application with its dependents and the state of each part', async () => {
    const opened = await asOwner(world, applicant, (client) =>
      openApplication(client, { person: applicant, season: seasonId }),
    );

    expect(opened).not.toBeNull();
    if (opened === null) throw new Error('no application');
    expect(opened.id).toBe(application);
    expect(opened.status).toBe('submitted');
    expect(opened.minor).toBe(true);
    expect(opened.dependents).toHaveLength(2);
    expect(opened.parts.medical?.complete).toBe(true);
    expect(opened.parts.pastor?.complete).toBe(true);
    expect(opened.parts.guardian?.complete).toBe(false);
    expect(typeof opened.parts.pastor?.at).toBe('string');
    const written = JSON.stringify(opened);
    for (const marker of [
      'medical-7Q2',
      'pastor-3M8',
      'marker-3m8',
      'guardian-5P1',
      'marker-5p1',
      'sensitive-4K9',
    ]) {
      expect(written).not.toContain(marker);
    }
  });

  test('openApplication gives another person nothing for that season', async () => {
    const stranger = await seedPerson(world, { givenName: 'Stranger' });

    const opened = await asOwner(world, stranger, (client) =>
      openApplication(client, { person: stranger, season: seasonId }),
    );

    expect(opened).toBeNull();
  });

  test('readOwnApplication opens the medical answers and the sensitive answers, and no value of the pastor or the guardian', async () => {
    const view = await asOwner(world, applicant, (client) =>
      readOwnApplication(client, world.ring, { person: applicant, application }),
    );

    const written = JSON.stringify(view);
    expect(written).toContain(MEDICAL.needs);
    expect(written).toContain(MEDICAL.allergies);
    expect(written).toContain(SENSITIVE_ANSWER);
    for (const value of [
      PASTOR.name,
      PASTOR.email,
      GUARDIAN.name,
      GUARDIAN.email,
      'pastor-3M8',
      'guardian-5P1',
    ]) {
      expect(written).not.toContain(value);
    }
  });

  test('without the ring readOwnApplication opens nothing sealed, names the questions that were answered, and records no reading of either', async () => {
    const sealedReads = (): Promise<number> =>
      adminCount(
        world,
        `select count(*) as n from data_access_event
          where actor_person = $1 and subject in ('application_medical', 'application_sensitive_answer')`,
        [applicant],
      );
    const before = await sealedReads();

    const view = await asOwner(world, applicant, (client) =>
      readOwnApplication(client, null, { person: applicant, application }),
    );

    expect(view.medical).toBeNull();
    expect(view.sensitive).toEqual({});
    expect(view.sealed).toEqual([Q_SENSITIVE]);
    // The day each part was given is all the page of what was sent says of it.
    expect(view.parts.medical?.complete).toBe(true);
    expect(typeof view.parts.medical?.at).toBe('string');
    const written = JSON.stringify(view);
    expect(written).not.toContain(MEDICAL.needs);
    expect(written).not.toContain(SENSITIVE_ANSWER);
    expect(await sealedReads()).toBe(before);

    // The control: with the ring the same reading opens both and records each.
    await asOwner(world, applicant, (client) =>
      readOwnApplication(client, world.ring, { person: applicant, application }),
    );
    expect(await sealedReads()).toBe(before + 2);
  });

  test('readOwnApplication of another person application is refused as not found', async () => {
    const error = await applyErrorOf(
      asOwner(world, other, (client) =>
        readOwnApplication(client, world.ring, { person: other, application }),
      ),
    );

    expect(error.code).toBe('not-found');
  });
});

describe('test 13: a context made for applications.read writes nothing to the application', () => {
  const reader = (): Context => madeFor(staff, 'applications.read', [seasonId]);

  test('an update of the application changes no row', async () => {
    const before = await adminRow<{ version: number }>(
      world,
      `select version from application where id = $1`,
      [application],
    );

    const result = await asApp(world, reader(), (client) =>
      client.query(`update application set step = 'church', version = version + 1 where id = $1`, [
        application,
      ]),
    );

    expect(result.rowCount).toBe(0);
    const after = await adminRow<{ version: number }>(
      world,
      `select version from application where id = $1`,
      [application],
    );
    expect(after.version).toBe(before.version);
  });

  test('a dependent, a consent, a medical row and a sensitive answer are refused', async () => {
    const medicalId = randomUUID();
    const sealedMedical = seal(world.ring, SEALED_TABLES.medical, medicalId, MEDICAL);
    const answerId = randomUUID();
    const sealedAnswer = seal(
      world.ring,
      SEALED_TABLES.sensitiveAnswer,
      answerId,
      SENSITIVE_ANSWER,
    );
    const statements: [string, unknown[]][] = [
      [
        `insert into dependent (application_id, position, name, age, tshirt_size) values ($1, 2, 'Third Example', 5, '5-6')`,
        [application],
      ],
      [
        `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
         values ($1, $2, 'newsletter', 'text:consent.newsletter@0123456789abcdef', 'en', true, 'self')`,
        [applicant, application],
      ],
      [
        `insert into application_medical (id, application_id, key_id, sealed, complete) values ($1, $2, $3, $4, true)`,
        [medicalId, otherApplication, sealedMedical.keyId, Buffer.from(sealedMedical.sealed)],
      ],
      [
        `insert into application_sensitive_answer (id, application_id, question_key, key_id, sealed)
         values ($1, $2, $3, $4, $5)`,
        [answerId, application, Q_SHORT, sealedAnswer.keyId, Buffer.from(sealedAnswer.sealed)],
      ],
    ];

    for (const [text, values] of statements) {
      const refusal = await databaseRefusalOf(
        asApp(world, reader(), (client) => client.query(text, values)),
      );
      expect(refusal.code, text).toBe(INSUFFICIENT_PRIVILEGE);
    }
    expect(
      await adminCount(world, `select count(*) as n from dependent where application_id = $1`, [
        application,
      ]),
    ).toBe(2);
    expect(
      await adminCount(world, `select count(*) as n from consent where application_id = $1`, [
        application,
      ]),
    ).toBe(2);
    expect(
      await adminCount(
        world,
        `select count(*) as n from application_medical where application_id = $1`,
        [otherApplication],
      ),
    ).toBe(0);
    expect(
      await adminCount(
        world,
        `select count(*) as n from application_sensitive_answer where application_id = $1`,
        [application],
      ),
    ).toBe(1);
  });

  test('the applicant in a context made for applications.read: a dependent, a consent, a medical row and a sensitive answer of their own draft are refused, and taken in their own context', async () => {
    // A draft of a person of its own, so that the rows the control writes touch no other test's counts.
    const person = await seedPerson(world, { givenName: 'Ilinca' });
    const draft = await insertApplication(world, {
      season: seasonId,
      person,
      definition: seasonDefinition,
      core: { givenName: 'Ilinca', familyName: 'Example', birthDate: '1990-05-05' },
    });
    const statements = (): [string, string, unknown[]][] => {
      const medicalId = randomUUID();
      const medical = seal(world.ring, SEALED_TABLES.medical, medicalId, MEDICAL);
      const answerId = randomUUID();
      const answer = seal(world.ring, SEALED_TABLES.sensitiveAnswer, answerId, SENSITIVE_ANSWER);
      return [
        [
          'dependent',
          `insert into dependent (application_id, position, name, age, tshirt_size) values ($1, 0, 'Child Example', 5, '5-6')`,
          [draft],
        ],
        [
          'consent',
          `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
           values ($1, $2, 'newsletter', 'text:consent.newsletter@0123456789abcdef', 'en', true, 'self')`,
          [person, draft],
        ],
        [
          'application_medical',
          `insert into application_medical (id, application_id, key_id, sealed, complete) values ($1, $2, $3, $4, true)`,
          [medicalId, draft, medical.keyId, Buffer.from(medical.sealed)],
        ],
        [
          'application_sensitive_answer',
          `insert into application_sensitive_answer (id, application_id, question_key, key_id, sealed)
           values ($1, $2, $3, $4, $5)`,
          [answerId, draft, Q_SENSITIVE, answer.keyId, Buffer.from(answer.sealed)],
        ],
      ];
    };
    const rowsOf = (table: string): Promise<number> =>
      adminCount(world, `select count(*) as n from ${table} where application_id = $1`, [draft]);

    // The same person, their own application, in a context made for a permission: refused.
    for (const [table, text, values] of statements()) {
      const refusal = await databaseRefusalOf(
        asApp(world, madeFor(person, 'applications.read', [seasonId]), (client) =>
          client.query(text, values),
        ),
      );
      expect(refusal.code, table).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await rowsOf(table), table).toBe(0);
    }

    // The positive control: the same statements in the person's own context are taken.
    for (const [table, text, values] of statements()) {
      const result = await asOwner(world, person, (client) => client.query(text, values));
      expect(result.rowCount, table).toBe(1);
      expect(await rowsOf(table), table).toBe(1);
    }
  });
});

describe("ruling 12: a person's own row", () => {
  test('an update of person with no condition, in the own context, changes the person and no other', async () => {
    const person = await seedPerson(world, { givenName: 'Ilinca' });
    const city = `Orasul Exemplu ${randomUUID().slice(0, 8)}`;
    const people = await adminCount(world, `select count(*) as n from person`);
    expect(people).toBeGreaterThan(1);

    const result = await asOwner(world, person, (client) =>
      client.query(`update person set city = $1`, [city]),
    );

    expect(result.rowCount).toBe(1);
    const changed = await adminRows<{ id: string }>(
      world,
      `select id from person where city = $1`,
      [city],
    );
    expect(changed).toEqual([{ id: person }]);
  });

  test('the same update in a context made for a permission changes no row', async () => {
    const person = await seedPerson(world, { givenName: 'Ilinca' });
    const city = `Orasul Exemplu ${randomUUID().slice(0, 8)}`;

    const result = await asApp(world, madeFor(person, 'applications.read', [seasonId]), (client) =>
      client.query(`update person set city = $1`, [city]),
    );

    expect(result.rowCount).toBe(0);
    expect(
      await adminCount(world, `select count(*) as n from person where city = $1`, [city]),
    ).toBe(0);
  });
});

describe('test 13: the pastor and the guardian are never read back in the own context', () => {
  test('the own context selects no row of either table', async () => {
    const counts = await visibleCounts(own(applicant));

    expect(counts['pastor']).toBe(0);
    expect(counts['guardian']).toBe(0);
  });

  test('the own context can neither update nor delete a row of either table', async () => {
    const statements = [
      `update application_pastor set complete = false where application_id = $1`,
      `delete from application_pastor where application_id = $1`,
      `update application_guardian set complete = true where application_id = $1`,
      `delete from application_guardian where application_id = $1`,
    ];

    for (const text of statements) {
      const outcome = await asOwner(world, applicant, (client) =>
        client.query(text, [application]),
      ).then(
        (result) => ({ refused: false, rows: result.rowCount }),
        (error: unknown) => ({ refused: true, code: (error as { code?: string }).code }),
      );
      // Refused for want of a right, or a statement that reaches no row: never a row changed.
      expect(outcome, text).toSatisfy(
        (value: { refused: boolean; code?: string; rows?: number | null }) =>
          value.refused ? value.code === INSUFFICIENT_PRIVILEGE : value.rows === 0,
      );
    }
    const pastor = await adminRow<{ complete: boolean }>(
      world,
      `select complete from application_pastor where application_id = $1`,
      [application],
    );
    expect(pastor.complete).toBe(true);
    const guardian = await adminRow<{ complete: boolean }>(
      world,
      `select complete from application_guardian where application_id = $1 and part = 'details'`,
      [application],
    );
    expect(guardian.complete).toBe(false);
  });
});

describe('test 13: application_part_state', () => {
  async function partState(context: Context, of: string): Promise<Record<string, unknown>[]> {
    return asApp(world, context, async (client) => {
      const result = await client.query<Record<string, unknown>>(
        `select * from application_part_state($1) order by part`,
        [of],
      );
      return result.rows;
    });
  }

  test('gives the person each part, whether it is complete and when it was written, and nothing else', async () => {
    const rows = await partState(own(applicant), application);

    expect(rows.map((row) => Object.keys(row).sort())).toEqual([
      ['complete', 'part', 'written_at'],
      ['complete', 'part', 'written_at'],
      ['complete', 'part', 'written_at'],
    ]);
    expect(rows.map((row) => [row['part'], row['complete']])).toEqual([
      ['guardian', false],
      ['medical', true],
      ['pastor', true],
    ]);
    for (const row of rows) expect(row['written_at']).toBeInstanceOf(Date);
  });

  test('gives another person own context nothing, and the person in a context made for a permission nothing', async () => {
    await expect(partState(own(other), application)).resolves.toEqual([]);
    await expect(
      partState(madeFor(applicant, 'applications.read', [seasonId]), application),
    ).resolves.toEqual([]);
    await expect(
      partState(madeFor(staff, 'applications.read', [seasonId]), application),
    ).resolves.toEqual([]);
  });
});

describe('test 13: the modules of the pastor and the guardian', () => {
  const READER = /^(?:read|open|get|list|find|load|select|view|fetch)/i;
  const readersOf = (module: object): string[] =>
    Object.entries(module)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name)
      .filter((name) => READER.test(name))
      .sort();

  // The readers of each module by name, so that another one fails here until it is asked below what it
  // gives the applicant.
  test("pastor.ts exports one reader, staff's", () => {
    expect(readersOf(pastorModule)).toEqual(['readPastor']);
    expect(typeof pastorModule.writePastor).toBe('function');
  });

  test('guardian.ts exports the two readers of staff and the two openers of an email to a parent', () => {
    expect(readersOf(guardianModule)).toEqual([
      'openGuardianForInvitation',
      'openGuardianForRequest',
      'readGuardianDetails',
      'readGuardianEvidence',
    ]);
  });

  test("under the applicant's own context, and under one of theirs made for the permission, each reader finds no row and records nothing", async () => {
    const openings = (): Promise<number> =>
      adminCount(
        world,
        `select count(*) as n from data_access_event
          where subject in ('application_pastor', 'application_guardian')`,
      );
    // The rows are there: what the readers do not find is kept from them.
    expect(
      await adminCount(
        world,
        `select (select count(*) from application_pastor where application_id = $1)
              + (select count(*) from application_guardian where application_id = $1) as n`,
        [application],
      ),
    ).toBeGreaterThanOrEqual(2);
    const before = await openings();

    const contexts: Context[] = [
      own(applicant),
      madeFor(applicant, 'applications.read_pastor', [seasonId]),
      madeFor(applicant, 'applications.read_guardian', [seasonId]),
    ];
    for (const context of contexts) {
      const read = await asApp(world, context, async (client) => ({
        pastor: await readPastor(client, world.ring, application),
        details: await readGuardianDetails(client, world.ring, application),
        evidence: await readGuardianEvidence(client, world.ring, application),
      }));
      expect(read).toEqual({ pastor: null, details: null, evidence: [] });
    }

    expect(await openings()).toBe(before);
  });

  test('openGuardianForRequest is refused in the own context and in a context made for a permission', async () => {
    const contexts: Context[] = [own(applicant), madeFor(staff, 'applications.read', [seasonId])];
    for (const context of contexts) {
      const outcome = await asApp(world, context, (client) =>
        openGuardianForRequest(client, world.ring, application, applicant),
      ).then(
        (value) => ({ refused: false, value }),
        (error: unknown) => ({ refused: true, value: error }),
      );
      expect(outcome.refused || outcome.value === null).toBe(true);
      expect(JSON.stringify(outcome.value ?? null) + String(outcome.value)).not.toContain(
        'guardian-5P1',
      );
    }
  });

  test('openGuardianForRequest is refused under another system context', async () => {
    const outcome = await asApp(world, { system: 'reminders' }, (client) =>
      openGuardianForRequest(client, world.ring, application, applicant),
    ).then(
      (value) => ({ refused: false, value }),
      (error: unknown) => ({ refused: true, value: error }),
    );

    expect(outcome.refused || outcome.value === null).toBe(true);
  });

  // What it opens under guardian-consent is asked in everyone.integration.test.ts, beside the taking of an invitation.
  test('openGuardianForInvitation is refused before it reads anything outside guardian-consent', async () => {
    const contexts: Context[] = [
      own(applicant),
      madeFor(staff, 'campaigns.send', [seasonId]),
      { system: 'reminders' },
    ];
    for (const context of contexts) {
      const error = await rejectionOf(
        asApp(world, context, (client) =>
          openGuardianForInvitation(client, world.ring, randomUUID()),
        ),
      );
      expect(error).toBeInstanceOf(GuardianRequestError);
    }
  });

  test('under guardian-consent it opens the details for the applicant, the control of the refusals above', async () => {
    const opened = await asApp(world, { system: 'guardian-consent' }, (client) =>
      openGuardianForRequest(client, world.ring, application, applicant),
    );

    expect(opened).toEqual(GUARDIAN);
  });

  test('under guardian-consent it gives nothing for an application of another person', async () => {
    const outcome = await asApp(world, { system: 'guardian-consent' }, (client) =>
      openGuardianForRequest(client, world.ring, application, other),
    ).then(
      (value) => ({ refused: false, value }),
      (error: unknown) => ({ refused: true, value: error }),
    );

    expect(outcome.refused || outcome.value === null).toBe(true);
  });

  test('a refusal of the own context carries no value of the guardian', async () => {
    const error = await rejectionOf(
      asOwner(world, applicant, (client) =>
        client
          .query(`select * from guardian_request_details($1, $2)`, [application, applicant])
          .then((result) => {
            if (result.rows.length === 0) throw new Error('no row');
            return result;
          }),
      ),
    );

    expect(String(error)).not.toContain('guardian-5P1');
  });
});
