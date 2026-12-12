/**
 * Acceptance tests 14 and 15 of docs/slices/P1-12.md.
 *
 * 14 (decisions 7, 8, 11, 13, 15, 17): `saveStep` refuses a stale version; the medical, pastor, guardian and
 * sensitive answers reach their tables sealed under the active key of their kind, and no C2 column or row,
 * no `audit_event`, no `data_access_event`, no error and no line the process writes holds one of them in
 * plain (each searched for, beside a positive control that the search finds what it looks for); a church
 * step saved with the pastor's fields empty keeps the pastor's row, and one with the group typed again
 * leaves exactly one row, the new one; an edit that makes a minor an adult deletes the guardian's `details`
 * row; no source of `packages/apply` names one of the four sealed tables (P-158).
 *
 * 15 (decision 12): a version published during a draft moves the draft at its next save, keeps the answers
 * whose keys remain, drops the others from `extra` and deletes their sensitive rows; after sending, the
 * version does not move, and the database refuses a change of it. The refusals of decision 12 for a draft
 * (a lower version, another season's, a version still a draft) are held beside it.
 *
 * After the review of part 1: ruling 17, an edit after sending names only the core keys whose value
 * changed (compared whatever the order of the stored keys), a sensitive answer only when the post holds one
 * and a sealed group posted by its kind, and the same answers saved again write no event and no entry;
 * ruling 22, refused saves are counted for the limit of decision 15, and a save over it is refused with the
 * seconds until the counter's window ends.
 *
 * After the build of part 3: ruling 56, the answer of a file question is not the step's to give; ruling 59,
 * the consents name the texts in the language they were drawn in, and that language.
 *
 * The inputs of the steps are read as `support.ts` reads decision 8: the groups of a third person and the
 * medical answers as objects under their group's name, the season's answers under the questions' keys. The
 * pastor and the guardian are given by an email, so that no phone's form is assumed.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { JsonValue } from '../../db/src/c3/core.ts';
import { openSealed } from '../../db/src/c3/sealing.ts';
import {
  fileQuestion,
  longText,
  optionKey,
  shortText,
  singleChoice,
  questionKey,
} from '../../forms/test/support/store.ts';
import {
  messageRef,
  type OwnApplication,
  readOwnApplication,
  saveStep,
} from '../src/application.ts';
import type { StepKey } from '../src/steps.ts';
import {
  CHECK_VIOLATION,
  LONG_TIMEOUT,
  Q_CHOICE,
  Q_SENSITIVE,
  Q_SHORT,
  SEALED_TABLES,
  type World,
  aboutInput,
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asAdmin,
  asOwner,
  captureOutput,
  churchInput,
  databaseRefusalOf,
  everythingIn,
  fillApplication,
  fullAbout,
  fullSteps,
  guardianInput,
  healthInput,
  insertApplication,
  insertDefinition,
  makeWorld,
  markSubmitted,
  openSeason,
  plainValuesInDatabase,
  publishPage,
  saveCounter,
  saveWith,
  seasonInput,
  seedPerson,
  seedSeason,
  setSaveCounter,
  startDraft,
  tableHolds,
  versionOf,
  yearsBefore,
  sendSettings,
  withAppPool,
} from './support.ts';

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

type SealedTable = (typeof SEALED_TABLES)[keyof typeof SEALED_TABLES];

/** `saveStep` in the person's own context, with the version the caller read. */
function save(
  person: string,
  application: { id: string; version: number },
  step: StepKey,
  input: unknown,
  shown?: 'en' | 'ro' | 'es',
): Promise<{ application: OwnApplication; moved: boolean }> {
  return saveWith(world, person, application, step, input, shown);
}

/** Saves the steps in turn, each with the version the one before left; gives the application at the end. */
async function saveAll(
  person: string,
  start: OwnApplication,
  steps: readonly [StepKey, unknown][],
): Promise<OwnApplication> {
  let application = start;
  for (const [step, input] of steps) {
    application = (await save(person, application, step, input)).application;
  }
  return application;
}

interface SealedRow extends Record<string, unknown> {
  id: string;
  key_id: string;
  sealed: Buffer;
}

/** The rows of a sealed table for one application, as the superuser reads them. */
function sealedRows(of: SealedTable, application: string, where = 'true'): Promise<SealedRow[]> {
  return adminRows<SealedRow>(
    world,
    `select id::text as id, key_id::text as key_id, sealed from ${of.table}
      where application_id = $1 and ${where} order by created_at, id`,
    [application],
  );
}

/** What a row of a sealed table holds, opened with the test's ring: the test's own check of the seal. */
function opened(of: SealedTable, row: SealedRow): JsonValue {
  return openSealed(world.ring, of, row.id, row.key_id, new Uint8Array(row.sealed));
}

function written(value: unknown): string {
  return JSON.stringify(value);
}

/** The keys of `extra` of an application, sorted. */
async function extraOf(application: string): Promise<Record<string, unknown>> {
  const row = await adminRow<{ extra: Record<string, unknown> }>(
    world,
    `select extra from application where id = $1`,
    [application],
  );
  return row.extra;
}

/** The question keys of the sensitive answers of an application, sorted. */
async function sensitiveKeys(application: string): Promise<string[]> {
  const rows = await adminRows<{ question_key: string }>(
    world,
    `select question_key from ${SEALED_TABLES.sensitiveAnswer.table} where application_id = $1 order by question_key`,
    [application],
  );
  return rows.map((row) => row.question_key);
}

// ---------------------------------------------------------------------------------------------------------
// Test 14
// ---------------------------------------------------------------------------------------------------------

describe('test 14: saveStep refuses a stale version', () => {
  test('a save that carries a version already written over is refused as stale and changes nothing', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);
    const draft = await startDraft(
      world,
      person,
      season.id,
      aboutInput(await yearsBefore(world, season.startsOn, 30)),
    );
    const first = await save(person, draft, 'contact', { city: 'Satul Exemplu' });
    expect(first.application.version).toBe(draft.version + 1);

    // The second device still holds the version the draft had before the first save.
    const error = await applyErrorOf(save(person, draft, 'contact', { city: 'Orașul Exemplu' }));

    expect(error.code).toBe('stale');
    expect(await versionOf(world, draft.id)).toBe(first.application.version);
    const row = await adminRow<{ city: string | null }>(
      world,
      `select core ->> 'city' as city from application where id = $1`,
      [draft.id],
    );
    expect(row.city).toBe('Satul Exemplu');
  });

  test('a save with a version ahead of the row is refused as stale', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);
    const draft = await startDraft(
      world,
      person,
      season.id,
      aboutInput(await yearsBefore(world, season.startsOn, 30)),
    );

    const error = await applyErrorOf(
      save(person, { id: draft.id, version: draft.version + 5 }, 'contact', { city: 'Exemplu' }),
    );

    expect(error.code).toBe('stale');
    expect(await versionOf(world, draft.id)).toBe(draft.version);
  });
});

describe('test 14: the sensitive answers are sealed and found in plain nowhere else', () => {
  // Each plain value carries a marker of its own, so that a search finds it wherever it is written.
  const MEDICAL = {
    hasNeeds: true,
    needs: 'Invented need: an inhaler kept close by, marker med-needs-K1Z',
    allergies: 'Invented allergy to kiwi, marker med-allergy-K2Z',
    diet: 'Invented diet without pork, marker med-diet-K3Z',
  };
  const PASTOR = {
    name: 'Pastor Example marker pastor-K4Z',
    email: 'pastor.k5z.marker@example.org',
  };
  const GUARDIAN = {
    name: 'Guardian Example marker guardian-K6Z',
    relationship: 'mother',
    email: 'guardian.k7z.marker@example.org',
    locale: 'ro' as const,
  };
  const SENSITIVE = 'An invented sensitive answer, marker sensitive-K8Z';
  /** A plain answer of class C2: the positive control of the searches. */
  const PLAIN_SHORT = 'An invented short answer, marker plain-K9Z';
  const NEEDLES = [
    'med-needs-K1Z',
    'med-allergy-K2Z',
    'med-diet-K3Z',
    'pastor-K4Z',
    'pastor.k5z.marker@example.org',
    'guardian-K6Z',
    'guardian.k7z.marker@example.org',
    'sensitive-K8Z',
  ];

  let person: string;
  let application: OwnApplication;
  let output = '';
  const errors: unknown[] = [];

  beforeAll(async () => {
    const season = await openSeason(world);
    person = await seedPerson(world, { givenName: 'Ioana' });
    // A minor on the season's first day, so that the guardian's step is one of the application's.
    const birthDate = await yearsBefore(world, season.startsOn, 15);

    const capture = captureOutput();
    try {
      // The control of the capture: a line written now is in what the capture gives.
      process.stdout.write('capture-control-K0Z\n');
      const draft = await startDraft(world, person, season.id, aboutInput(birthDate, 'Ioana'));
      application = await saveAll(person, draft, [
        ['contact', { city: 'Satul Exemplu' }],
        ['church', churchInput(PASTOR)],
        ['help', { earlierTrips: 'None so far.' }],
        ['health', healthInput(MEDICAL)],
        ['guardian', guardianInput(GUARDIAN)],
        ['dependents', { hasDependents: false }],
        [
          'season',
          seasonInput({
            [Q_SHORT]: PLAIN_SHORT,
            [Q_CHOICE]: optionKey(1),
            [Q_SENSITIVE]: SENSITIVE,
          }),
        ],
      ]);
      // Refused saves that carry the plain values: a stale one, and one with a medical answer too long.
      errors.push(
        await applyErrorOf(
          save(person, { id: application.id, version: 1 }, 'health', healthInput(MEDICAL)),
        ),
      );
      errors.push(
        await applyErrorOf(
          save(
            person,
            application,
            'health',
            healthInput({ ...MEDICAL, needs: `${MEDICAL.needs} ${'x'.repeat(2001)}` }),
          ),
        ),
      );
      // The person reads their own application back: the openings are recorded (P-161).
      await asOwner(world, person, (client) =>
        readOwnApplication(client, world.ring, { person, application: application.id }),
      );
    } finally {
      output = capture.stop();
    }
  }, LONG_TIMEOUT);

  test('the draft is a minor, and the saves left one row in each sealed table', async () => {
    expect(application.minor).toBe(true);
    expect(await sealedRows(SEALED_TABLES.medical, application.id)).toHaveLength(1);
    expect(await sealedRows(SEALED_TABLES.pastor, application.id)).toHaveLength(1);
    expect(
      await sealedRows(SEALED_TABLES.guardian, application.id, `part = 'details'`),
    ).toHaveLength(1);
    expect(await sensitiveKeys(application.id)).toEqual([Q_SENSITIVE]);
  });

  test('each row is sealed under the active key of its kind, and opens to what was typed', async () => {
    const checks: [SealedTable, string, string[]][] = [
      [SEALED_TABLES.medical, 'true', [MEDICAL.needs, MEDICAL.allergies, MEDICAL.diet]],
      [SEALED_TABLES.pastor, 'true', [PASTOR.name, PASTOR.email]],
      [SEALED_TABLES.guardian, `part = 'details'`, [GUARDIAN.name, GUARDIAN.email]],
      [SEALED_TABLES.sensitiveAnswer, 'true', [SENSITIVE]],
    ];
    for (const [of, where, values] of checks) {
      const [row] = await sealedRows(of, application.id, where);
      if (row === undefined) throw new Error(`no row of ${of.table}`);
      expect(row.key_id, of.table).toBe(world.ring.active(of.kind).id);
      const text = written(opened(of, row));
      for (const value of values) expect(text, of.table).toContain(value);
      // The sealed bytes hold none of it in plain.
      for (const value of values) {
        expect(row.sealed.includes(Buffer.from(value, 'utf8')), of.table).toBe(false);
      }
    }
  });

  test('the C2 answers stay in their columns: the short answer in extra, the sensitive one not', async () => {
    const extra = await extraOf(application.id);
    expect(extra[Q_SHORT]).toBe(PLAIN_SHORT);
    expect(Object.keys(extra)).not.toContain(Q_SENSITIVE);
  });

  test('the searches find a plain value where it is: the positive control', async () => {
    expect(await tableHolds(world, 'application', 'plain-K9Z')).toBe(true);
    expect(await plainValuesInDatabase(world, ['plain-K9Z'])).toEqual(['application: plain-K9Z']);
    expect(output).toContain('capture-control-K0Z');
  });

  test('the readings were recorded, so the search of data_access_event reads rows that exist', async () => {
    expect(
      await adminCount(
        world,
        `select count(*) as n from data_access_event where actor_person = $1`,
        [person],
      ),
    ).toBeGreaterThan(0);
  });

  test('no table of the database holds a plain medical, pastor, guardian or sensitive value', async () => {
    expect(await plainValuesInDatabase(world, NEEDLES)).toEqual([]);
  });

  test('neither audit_event nor data_access_event holds one, searched by name', async () => {
    for (const table of ['audit_event', 'data_access_event']) {
      for (const needle of NEEDLES)
        expect(await tableHolds(world, table, needle), `${table}: ${needle}`).toBe(false);
    }
  });

  test('no line the process wrote while saving and reading holds one', () => {
    for (const needle of NEEDLES) expect(output, needle).not.toContain(needle);
  });

  test('the refusals of saves that carried the values hold none of them', () => {
    expect(errors).toHaveLength(2);
    const [stale, invalid] = errors as [{ code?: unknown }, { code?: unknown }];
    expect(stale.code).toBe('stale');
    expect(invalid.code).toBe('invalid');
    for (const error of errors) {
      const text = everythingIn(error);
      for (const needle of NEEDLES) expect(text, needle).not.toContain(needle);
    }
  });

  test('after sending, an edit of a sensitive answer is recorded by names, and the new value is found nowhere in plain', async () => {
    await markSubmitted(world, application.id);
    const version = await versionOf(world, application.id);
    const edited = 'An edited sensitive answer, marker sensitive-edit-L1Z';
    const capture = captureOutput();
    let editOutput: string;
    try {
      await save(
        person,
        { id: application.id, version },
        'season',
        seasonInput({ [Q_SHORT]: PLAIN_SHORT, [Q_CHOICE]: optionKey(1), [Q_SENSITIVE]: edited }),
      );
    } finally {
      editOutput = capture.stop();
    }

    // The edit is recorded (decision 27), so the search of audit_event reads a row that exists.
    expect(
      await adminCount(
        world,
        `select count(*) as n from audit_event where entity = 'application' and entity_id = $1 and action = 'application.edit'`,
        [application.id],
      ),
    ).toBe(1);
    const [row] = await sealedRows(SEALED_TABLES.sensitiveAnswer, application.id);
    if (row === undefined) throw new Error('no sensitive answer');
    expect(opened(SEALED_TABLES.sensitiveAnswer, row)).toBe(edited);
    expect(await plainValuesInDatabase(world, ['sensitive-edit-L1Z', ...NEEDLES])).toEqual([]);
    expect(editOutput).not.toContain('sensitive-edit-L1Z');
  });
});

describe('test 14: the pastor group, kept or replaced whole', () => {
  test('a church step with the pastor fields empty keeps the row; typed again, exactly one row stands, the new one', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);
    const draft = await startDraft(
      world,
      person,
      season.id,
      aboutInput(await yearsBefore(world, season.startsOn, 30)),
    );
    const first = {
      name: 'Pastor Example marker first-M1Z',
      email: 'pastor.first.m1z@example.org',
    };
    const second = {
      name: 'Pastor Example marker second-M2Z',
      email: 'pastor.second.m2z@example.org',
    };

    let application = (await save(person, draft, 'church', churchInput(first))).application;
    const [given] = await sealedRows(SEALED_TABLES.pastor, application.id);
    if (given === undefined) throw new Error('no pastor row');
    expect(written(opened(SEALED_TABLES.pastor, given))).toContain(first.name);

    // Saved again with every field of the group empty: the row that stands is kept as it was.
    application = (await save(person, application, 'church', churchInput(null))).application;
    const kept = await sealedRows(SEALED_TABLES.pastor, application.id);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.id).toBe(given.id);
    expect(kept[0]?.sealed.equals(given.sealed)).toBe(true);
    expect(application.parts.pastor).not.toBeNull();

    // Typed again whole: the new group replaces the old one.
    application = (await save(person, application, 'church', churchInput(second))).application;
    const replaced = await sealedRows(SEALED_TABLES.pastor, application.id);
    expect(replaced).toHaveLength(1);
    const [now] = replaced;
    if (now === undefined) throw new Error('no pastor row');
    expect(now.id).not.toBe(given.id);
    const text = written(opened(SEALED_TABLES.pastor, now));
    expect(text).toContain(second.name);
    expect(text).not.toContain(first.name);
    expect(application.parts.pastor).not.toBeNull();
  });
});

describe('test 14: an edit that makes a minor an adult', () => {
  test('deletes the guardian details row in the same save', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);
    const minorBirth = await yearsBefore(world, season.startsOn, 15);
    const draft = await startDraft(world, person, season.id, aboutInput(minorBirth));
    expect(draft.minor).toBe(true);
    let application = (
      await save(
        person,
        draft,
        'guardian',
        guardianInput({
          name: 'Guardian Example',
          relationship: 'father',
          email: 'guardian.adult-edit@example.org',
          locale: 'en',
        }),
      )
    ).application;
    // The control: the details stand before the edit.
    expect(
      await sealedRows(SEALED_TABLES.guardian, application.id, `part = 'details'`),
    ).toHaveLength(1);
    expect(application.parts.guardian).not.toBeNull();

    application = (
      await save(
        person,
        application,
        'about',
        aboutInput(await yearsBefore(world, season.startsOn, 30)),
      )
    ).application;

    expect(application.minor).toBe(false);
    const row = await adminRow<{ minor: boolean }>(
      world,
      `select minor from application where id = $1`,
      [application.id],
    );
    expect(row.minor).toBe(false);
    expect(await sealedRows(SEALED_TABLES.guardian, application.id, `part = 'details'`)).toEqual(
      [],
    );
    expect(application.parts.guardian).toBeNull();
  });

  test('an edit that keeps a minor a minor keeps the details', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);
    const draft = await startDraft(
      world,
      person,
      season.id,
      aboutInput(await yearsBefore(world, season.startsOn, 15)),
    );
    let application = (
      await save(
        person,
        draft,
        'guardian',
        guardianInput({
          name: 'Guardian Example',
          relationship: 'aunt',
          email: 'guardian.kept@example.org',
          locale: 'es',
        }),
      )
    ).application;

    application = (
      await save(
        person,
        application,
        'about',
        aboutInput(await yearsBefore(world, season.startsOn, 16)),
      )
    ).application;

    expect(application.minor).toBe(true);
    expect(
      await sealedRows(SEALED_TABLES.guardian, application.id, `part = 'details'`),
    ).toHaveLength(1);
  });
});

describe('test 14: no source of packages/apply names a sealed table (P-158)', () => {
  const SOURCES = fileURLToPath(new URL('../src/', import.meta.url));
  const TABLES = Object.values(SEALED_TABLES).map((of) => of.table);
  /** What the list of tables exports for each sealed table: `application_medical` as `applicationMedical`. */
  const EXPORTS = TABLES.map((table) =>
    table.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase()),
  );

  function sourcesUnder(directory: string): { name: string; text: string }[] {
    const found: { name: string; text: string }[] = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) found.push(...sourcesUnder(file));
      else
        found.push({
          name: relative(SOURCES, file).split(sep).join('/'),
          text: readFileSync(file, 'utf8'),
        });
    }
    return found;
  }

  /** `file: name` for each source that names a table, an export of one, or the opening of a seal. */
  function misplaced(sources: readonly { name: string; text: string }[]): string[] {
    const found: string[] = [];
    for (const { name, text } of sources) {
      for (const table of TABLES)
        if (new RegExp(`\\b${table}\\b`, 'i').test(text)) found.push(`${name}: ${table}`);
      for (const exported of EXPORTS)
        if (new RegExp(`\\b${exported}\\b`).test(text)) found.push(`${name}: ${exported}`);
      if (/\bopenSealed\b/.test(text)) found.push(`${name}: openSealed`);
      if (text.includes('c3/sealing')) found.push(`${name}: the sealing module`);
    }
    return found;
  }

  test('the check reads the sources of the services: the modules of the database functions are among them', () => {
    const names = sourcesUnder(SOURCES).map((source) => source.name);
    for (const name of [
      'application.ts',
      'submit.ts',
      'guardian.ts',
      'person.ts',
      'keys.ts',
      'core.ts',
    ]) {
      expect(names).toContain(name);
    }
  });

  test('the check finds a planted name, in any case, an export of the list, and the opening of a seal', () => {
    expect(
      misplaced([
        { name: 'a.ts', text: "const q = 'select sealed from APPLICATION_PASTOR';" },
        { name: 'b.ts', text: '// writes to application_guardian\nexport const x = 1;' },
        { name: 'c.ts', text: "import { applicationMedical } from '@platform/db/schema';" },
        { name: 'd.ts', text: "import { openSealed } from '../../db/src/c3/sealing.ts';" },
      ]),
    ).toEqual([
      'a.ts: application_pastor',
      'b.ts: application_guardian',
      'c.ts: applicationMedical',
      'd.ts: openSealed',
      'd.ts: the sealing module',
    ]);
  });

  test('no source of packages/apply, in code or in comments, names one', () => {
    expect(misplaced(sourcesUnder(SOURCES))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// After the review, ruling 17: an edit after sending names what changed, and only that
// ---------------------------------------------------------------------------------------------------------

describe('ruling 17: an edit after sending names what changed, and only that', () => {
  let person: string;
  let birthDate: string;
  let application: string;

  beforeAll(async () => {
    const season = await openSeason(world);
    person = await seedPerson(world);
    birthDate = await yearsBefore(world, season.startsOn, 30);
    application = (await fillApplication(world, person, season.id, { birthDate })).id;
    await markSubmitted(world, application);
  }, LONG_TIMEOUT);

  /** The input of a step of the whole application this block filled, with `change` laid over it. */
  function stepInput(step: StepKey, change: Record<string, unknown> = {}): Record<string, unknown> {
    const found = fullSteps({ birthDate }).find(([key]) => key === step);
    if (found === undefined) throw new Error(`no input for ${step}`);
    return { ...found[1], ...change };
  }

  /** The season's answers that are not marked sensitive, as the whole application gave them. */
  function plainSeason(change: Record<string, unknown> = {}): Record<string, unknown> {
    const plain = Object.fromEntries(
      Object.entries(stepInput('season')).filter(([key]) => key !== Q_SENSITIVE),
    );
    return { ...plain, ...change };
  }

  async function saveNow(step: StepKey, input: unknown): Promise<void> {
    await save(
      person,
      { id: application, version: await versionOf(world, application) },
      step,
      input,
    );
  }

  /** The fields of each `edited` event and of each `application.edit` entry, in the order written. */
  async function edits(): Promise<{ events: string[][]; audits: string[][] }> {
    const events = await adminRows<{ fields: string[] }>(
      world,
      `select fields from application_event where application_id = $1 and kind = 'edited'
        order by created_at, id`,
      [application],
    );
    const audits = await adminRows<{ fields: string[] }>(
      world,
      `select fields from audit_event
        where entity = 'application' and entity_id = $1 and action = 'application.edit' order by id`,
      [application],
    );
    return { events: events.map((row) => row.fields), audits: audits.map((row) => row.fields) };
  }

  test(
    'the same answers saved again write no edited event and no audit entry, whatever the order of the stored keys',
    async () => {
      const before = await edits();
      expect(before).toEqual({ events: [], audits: [] });
      const versionBefore = await versionOf(world, application);

      // The steps without a sealed group, each with what the application already holds. The consents are
      // an object whose keys the stored jsonb holds in an order of its own. (The health step posts the
      // medical group once sent, which is named by its kind: the next test holds its emergency contact.)
      const steps: [StepKey, unknown][] = [
        ['about', fullAbout({ birthDate })],
        ['contact', stepInput('contact')],
        ['help', stepInput('help')],
        ['dependents', stepInput('dependents')],
        ['season', plainSeason()],
        ['consents', stepInput('consents')],
      ];
      for (const [step, input] of steps) await saveNow(step, input);

      // The control: every save was taken.
      expect(await versionOf(world, application)).toBe(versionBefore + steps.length);
      expect(await edits()).toEqual({ events: [], audits: [] });
    },
    LONG_TIMEOUT,
  );

  test(
    'an edit names the core key it changed, the season answers, a sensitive answer posted and a sealed group posted, each alone',
    async () => {
      const last = async (): Promise<{ event: string[]; audit: string[] }> => {
        const { events, audits } = await edits();
        return { event: events.at(-1) ?? [], audit: audits.at(-1) ?? [] };
      };

      await saveNow('contact', stepInput('contact', { city: 'Orasul Exemplu Nou' }));
      expect(await last()).toEqual({ event: ['city'], audit: ['city'] });

      await saveNow('season', plainSeason({ [Q_SHORT]: 'An invented short answer, changed' }));
      expect(await last()).toEqual({ event: ['extra'], audit: ['extra'] });

      // Posted again with the same plain answers: the sensitive one is re-sealed and named by its kind.
      await saveNow(
        'season',
        plainSeason({
          [Q_SHORT]: 'An invented short answer, changed',
          [Q_SENSITIVE]: 'An invented sensitive answer, posted again',
        }),
      );
      expect(await last()).toEqual({ event: ['sensitive_answer'], audit: ['sensitive_answer'] });

      // The medical group posted with the emergency contact as it stands (an object whose keys the stored
      // jsonb holds in an order of its own): the group alone is named.
      await saveNow('health', stepInput('health'));
      expect(await last()).toEqual({ event: ['medical'], audit: ['medical'] });

      expect((await edits()).events).toHaveLength(4);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// After the review, ruling 22: every save attempt is counted for the limit of decision 15
// ---------------------------------------------------------------------------------------------------------

describe('ruling 22: every save attempt is counted, the refused ones included', () => {
  test(
    'ten refused saves (stale, invalid, not editable) leave the counter at ten; a save taken adds one',
    async () => {
      const season = await openSeason(world);
      const person = await seedPerson(world);
      const adult = await yearsBefore(world, season.startsOn, 30);
      const draft = await startDraft(world, person, season.id, aboutInput(adult));

      // Another application of the same person, in review: no longer editable.
      const other = await openSeason(world);
      const reviewed = await insertApplication(world, {
        season: other.id,
        person,
        definition: other.definition,
        core: { givenName: 'Ana', familyName: 'Example', birthDate: adult },
      });
      await markSubmitted(world, reviewed);
      await asAdmin(world, (client) =>
        client.query(
          `update application set status = 'in_review', version = version + 1 where id = $1`,
          [reviewed],
        ),
      );
      expect(await saveCounter(world, person)).toBe(0);

      const codes: string[] = [];
      for (let round = 0; round < 4; round += 1) {
        const stale = { id: draft.id, version: draft.version + 5 };
        codes.push((await applyErrorOf(save(person, stale, 'contact', {}))).code);
      }
      for (let round = 0; round < 3; round += 1) {
        const input = aboutInput('not a date');
        codes.push((await applyErrorOf(save(person, draft, 'about', input))).code);
      }
      for (let round = 0; round < 3; round += 1) {
        const version = await versionOf(world, reviewed);
        const input = { city: 'Satul Exemplu' };
        codes.push(
          (await applyErrorOf(save(person, { id: reviewed, version }, 'contact', input))).code,
        );
      }
      expect(codes).toEqual([
        ...Array<string>(4).fill('stale'),
        ...Array<string>(3).fill('invalid'),
        ...Array<string>(3).fill('not-editable'),
      ]);
      expect(await versionOf(world, draft.id)).toBe(draft.version);

      expect(await saveCounter(world, person)).toBe(10);

      // The control: a save that is taken counts too.
      await save(person, draft, 'contact', { city: 'Satul Exemplu' });
      expect(await saveCounter(world, person)).toBe(11);
    },
    LONG_TIMEOUT,
  );

  test(
    "the save over the limit is refused as limit with the seconds left of the counter's window, and writes nothing",
    async () => {
      const season = await openSeason(world);
      const person = await seedPerson(world);
      const adult = await yearsBefore(world, season.startsOn, 30);
      const draft = await startDraft(world, person, season.id, aboutInput(adult));
      /** The seconds left of the hour, which is the counter's window, by the database's clock. */
      const left = async (): Promise<number> =>
        (
          await adminRow<{ left: number }>(
            world,
            `select ceil(3600 - extract(epoch from now())::numeric % 3600)::integer as left`,
          )
        ).left;

      // The window is an hour of the clock: one that ends during the test would count from one again.
      const ending = await left();
      if (ending <= 20) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, (ending + 1) * 1000);
        });
      }
      const saved = await save(person, draft, 'contact', { city: 'Satul Exemplu' });
      expect(saved.application.version).toBe(draft.version + 1);
      await setSaveCounter(world, person, 300);
      expect(await saveCounter(world, person)).toBe(300);

      const before = await left();
      const error = await applyErrorOf(
        save(person, saved.application, 'contact', { city: 'Orasul Exemplu' }),
      );
      const after = await left();

      expect(error.code).toBe('limit');
      // Between the two readings of the clock, whatever is left of the hour.
      expect(error.retryAfterSeconds).toBeLessThanOrEqual(before);
      expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(after);
      expect(await versionOf(world, draft.id)).toBe(saved.application.version);
      expect(error.message).toBe('Application limit');

      // The control: a refusal that is not the limit's carries no seconds.
      const other = await seedPerson(world);
      const stale = await applyErrorOf(save(other, saved.application, 'contact', {}));
      expect([stale.code, stale.retryAfterSeconds]).toEqual(['not-found', undefined]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// After the build of part 3, ruling 59: the consents name the texts in the language they were drawn in
// ---------------------------------------------------------------------------------------------------------

describe('ruling 59: the language of the texts a consent is given to', () => {
  const ANSWERS = { consents: { privacy: true, conduct: true, photo: true, newsletter: false } };

  interface Kept {
    locale: string;
    refs: Record<string, string>;
  }

  async function consentsOf(application: string): Promise<Kept> {
    const { consents } = await adminRow<{ consents: Kept }>(
      world,
      `select core -> 'consents' as consents from application where id = $1`,
      [application],
    );
    return consents;
  }

  let privacy: string;
  let rules: string;

  beforeAll(async () => {
    privacy = await publishPage(world, 'privacy');
    rules = await publishPage(world, 'rules');
  }, LONG_TIMEOUT);

  test(
    'ruling 67: a save told the texts the page showed is refused when another stands, and stores nothing',
    async () => {
      const season = await openSeason(world);
      const person = await seedPerson(world, { locale: 'en' });
      const draft = await startDraft(
        world,
        person,
        season.id,
        aboutInput(await yearsBefore(world, season.startsOn, 30)),
      );
      const shown = {
        privacy: `page:privacy@${privacy}`,
        conduct: `page:rules@${rules}`,
        photo: messageRef('photo', 'en'),
        newsletter: messageRef('newsletter', 'en'),
      };
      const saveUnder = (texts: Partial<typeof shown>): Promise<unknown> =>
        withAppPool(world, (pool) =>
          saveStep(pool, world.ring, {
            person,
            application: draft.id,
            version: draft.version,
            step: 'consents',
            input: ANSWERS,
            shown: 'en',
            texts,
            secret: world.secret,
            settings: sendSettings(),
          }),
        );
      const without: Partial<typeof shown> = { ...shown };
      delete without.conduct;
      for (const texts of [
        { ...shown, privacy: `page:privacy@${rules}` },
        { ...shown, photo: messageRef('photo', 'ro') },
        without,
        {},
      ]) {
        expect((await applyErrorOf(saveUnder(texts))).code).toBe('texts-changed');
      }
      expect(await versionOf(world, draft.id)).toBe(draft.version);
      await saveUnder(shown);
      expect((await consentsOf(draft.id)).refs).toEqual(shown);
    },
    LONG_TIMEOUT,
  );

  test(
    "a save told another language than the person's names the texts and the locale of that one; told none, the person's own",
    async () => {
      const season = await openSeason(world);
      const person = await seedPerson(world, { locale: 'en' });
      const draft = await startDraft(
        world,
        person,
        season.id,
        aboutInput(await yearsBefore(world, season.startsOn, 30)),
      );
      const inRomanian = {
        locale: 'ro',
        refs: {
          privacy: `page:privacy@${privacy}`,
          conduct: `page:rules@${rules}`,
          photo: messageRef('photo', 'ro'),
          newsletter: messageRef('newsletter', 'ro'),
        },
      };
      // The control: the words of the two languages differ, and so do their references.
      expect(inRomanian.refs.photo).not.toBe(messageRef('photo', 'en'));
      expect(inRomanian.refs.newsletter).not.toBe(messageRef('newsletter', 'en'));

      const shown = await save(person, draft, 'consents', ANSWERS, 'ro');
      expect(await consentsOf(draft.id)).toEqual({ ...ANSWERS.consents, ...inRomanian });

      await save(person, shown.application, 'consents', ANSWERS);
      expect(await consentsOf(draft.id)).toEqual({
        ...ANSWERS.consents,
        locale: 'en',
        refs: {
          ...inRomanian.refs,
          photo: messageRef('photo', 'en'),
          newsletter: messageRef('newsletter', 'en'),
        },
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'after sending, the row of a changed answer names the text and the language it was drawn in',
    async () => {
      const season = await openSeason(world);
      const person = await seedPerson(world, { locale: 'en' });
      const birthDate = await yearsBefore(world, season.startsOn, 30);
      const { id } = await fillApplication(world, person, season.id, { birthDate });
      await markSubmitted(world, id);
      const held = await adminRow<{ photo: boolean }>(
        world,
        `select (core -> 'consents' ->> 'photo')::boolean as photo from application where id = $1`,
        [id],
      );

      const changed = { consents: { ...ANSWERS.consents, photo: !held.photo, newsletter: false } };
      await save(person, { id, version: await versionOf(world, id) }, 'consents', changed, 'es');

      const rows = await adminRows(
        world,
        `select locale, text_ref, given from consent where application_id = $1 and kind = 'photo'`,
        [id],
      );
      expect(rows).toEqual([
        { locale: 'es', text_ref: messageRef('photo', 'es'), given: !held.photo },
      ]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// After the build of part 3, ruling 56: the answer of a file question is written by the post of the file alone
// ---------------------------------------------------------------------------------------------------------

describe('ruling 56: a step never writes the answer of a file question', () => {
  const Q_FILE = questionKey(8);
  const Q_SENSITIVE_FILE = questionKey(9);
  let person: string;
  let draft: string;
  let own: string;
  let others: string;

  /** A file of a person, as an upload leaves it. */
  async function assetOf(uploader: string): Promise<string> {
    const row = await adminRow<{ id: string }>(
      world,
      `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
       values ('pdf', 'application/pdf', repeat('0', 64), 10, 'ready', $1) returning id::text as id`,
      [uploader],
    );
    return row.id;
  }

  function saveSeason(answers: Record<string, unknown>): ReturnType<typeof save> {
    return versionOf(world, draft).then((version) =>
      save(person, { id: draft, version }, 'season', answers),
    );
  }

  beforeAll(async () => {
    const season = await seedSeason(world);
    await insertDefinition(world, season.id, 1, [
      shortText(1),
      fileQuestion(8),
      fileQuestion(9, { class: 'C3' }),
    ]);
    person = await seedPerson(world);
    const adult = await yearsBefore(world, season.startsOn, 30);
    draft = (await startDraft(world, person, season.id, aboutInput(adult))).id;
    own = await assetOf(person);
    others = await assetOf(await seedPerson(world));
  }, LONG_TIMEOUT);

  test('no file yet: an asset of the person, one of another person, one of nobody and a text are refused, and nothing is written', async () => {
    const version = await versionOf(world, draft);
    for (const asset of [own, others, randomUUID(), 'example.pdf', [own], { id: own }]) {
      const error = await applyErrorOf(saveSeason({ [Q_SHORT]: 'Typed', [Q_FILE]: asset }));
      expect([error.code, error.fields]).toEqual([
        'invalid',
        [{ field: Q_FILE, code: 'unknown_option' }],
      ]);
    }
    expect(await extraOf(draft)).toEqual({});
    expect(await versionOf(world, draft)).toBe(version);
  });

  test('a file that stands: another asset is refused; the same one, an empty value and none keep it', async () => {
    await asAdmin(world, (client) =>
      client.query(
        `update application set extra = jsonb_build_object($2::text, $3::text), version = version + 1
          where id = $1`,
        [draft, Q_FILE, own],
      ),
    );

    const error = await applyErrorOf(saveSeason({ [Q_FILE]: others }));
    expect([error.code, error.fields]).toEqual([
      'invalid',
      [{ field: Q_FILE, code: 'unknown_option' }],
    ]);
    expect(await extraOf(draft)).toEqual({ [Q_FILE]: own });

    for (const answers of [{ [Q_FILE]: own }, { [Q_FILE]: '' }, { [Q_FILE]: null }, {}]) {
      await saveSeason({ [Q_SHORT]: 'Typed', ...answers });
      expect(await extraOf(draft)).toEqual({ [Q_SHORT]: 'Typed', [Q_FILE]: own });
    }
  });

  test("a file question marked sensitive takes no asset, the person's own included, and holds no row", async () => {
    for (const asset of [own, others]) {
      const error = await applyErrorOf(saveSeason({ [Q_SENSITIVE_FILE]: asset }));
      expect([error.code, error.fields]).toEqual([
        'invalid',
        [{ field: Q_SENSITIVE_FILE, code: 'unknown_option' }],
      ]);
    }
    expect(await sensitiveKeys(draft)).toEqual([]);
    expect((await extraOf(draft))[Q_SENSITIVE_FILE]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 15
// ---------------------------------------------------------------------------------------------------------

describe('test 15: a version published during a draft, and the version after sending', () => {
  // Version 1: a short answer, a choice and a sensitive answer that version 2 keeps, and a short and a
  // sensitive answer that it drops; version 2 adds a question of its own.
  const Q_DROPPED_SHORT = questionKey(4);
  const Q_DROPPED_SENSITIVE = questionKey(5);
  const Q_ADDED = questionKey(6);
  const KEPT_SHORT = 'An invented short answer that stays';
  const KEPT_SENSITIVE = 'An invented sensitive answer that stays, marker kept-N1Z';
  const DROPPED_SHORT = 'An invented short answer to a question gone, marker gone-N2Z';
  const DROPPED_SENSITIVE = 'An invented sensitive answer to a question gone, marker gone-N3Z';

  let seasonId: string;
  let startsOn: string;
  let v1: string;
  let v2: string;
  let person: string;
  let application: OwnApplication;

  beforeAll(async () => {
    const season = await seedSeason(world);
    seasonId = season.id;
    startsOn = season.startsOn;
    v1 = await insertDefinition(world, season.id, 1, [
      shortText(1),
      singleChoice(2),
      longText(3, { class: 'C3' }),
      shortText(4),
      longText(5, { class: 'C3' }),
    ]);
    person = await seedPerson(world);
    const draft = await startDraft(
      world,
      person,
      season.id,
      aboutInput(await yearsBefore(world, startsOn, 30)),
    );
    application = (
      await save(
        person,
        draft,
        'season',
        seasonInput({
          [Q_SHORT]: KEPT_SHORT,
          [Q_CHOICE]: optionKey(2),
          [Q_SENSITIVE]: KEPT_SENSITIVE,
          [Q_DROPPED_SHORT]: DROPPED_SHORT,
          [Q_DROPPED_SENSITIVE]: DROPPED_SENSITIVE,
        }),
      )
    ).application;
  }, LONG_TIMEOUT);

  test('before the new version: the draft answers version 1 and holds every answer, the control', async () => {
    expect(application.formDefinitionId).toBe(v1);
    const extra = await extraOf(application.id);
    expect(extra).toEqual({
      [Q_SHORT]: KEPT_SHORT,
      [Q_CHOICE]: optionKey(2),
      [Q_DROPPED_SHORT]: DROPPED_SHORT,
    });
    expect(await sensitiveKeys(application.id)).toEqual([Q_SENSITIVE, Q_DROPPED_SENSITIVE].sort());
  });

  test('the next save moves the draft to the new version, keeps the answers whose keys remain and drops the others', async () => {
    v2 = await insertDefinition(world, seasonId, 2, [
      shortText(1),
      singleChoice(2),
      longText(3, { class: 'C3' }),
      shortText(6),
    ]);

    const saved = await save(person, application, 'help', { earlierTrips: 'None so far.' });
    application = saved.application;

    expect(saved.moved).toBe(true);
    expect(application.formDefinitionId).toBe(v2);
    const row = await adminRow<{ form_definition_id: string }>(
      world,
      `select form_definition_id from application where id = $1`,
      [application.id],
    );
    expect(row.form_definition_id).toBe(v2);
    expect(await extraOf(application.id)).toEqual({
      [Q_SHORT]: KEPT_SHORT,
      [Q_CHOICE]: optionKey(2),
    });
    expect(await sensitiveKeys(application.id)).toEqual([Q_SENSITIVE]);
    const [kept] = await sealedRows(SEALED_TABLES.sensitiveAnswer, application.id);
    if (kept === undefined) throw new Error('no sensitive answer');
    expect(opened(SEALED_TABLES.sensitiveAnswer, kept)).toBe(KEPT_SENSITIVE);
    expect(await plainValuesInDatabase(world, ['gone-N2Z'])).toEqual([]);
  });

  test('a save after the move does not move again, and the added question takes an answer', async () => {
    const saved = await save(
      person,
      application,
      'season',
      seasonInput({
        [Q_SHORT]: KEPT_SHORT,
        [Q_CHOICE]: optionKey(2),
        [Q_ADDED]: 'An invented answer to the new question',
      }),
    );
    application = saved.application;

    expect(saved.moved).toBe(false);
    expect(application.formDefinitionId).toBe(v2);
    expect((await extraOf(application.id))[Q_ADDED]).toBe('An invented answer to the new question');
  });

  test('after sending, a version published later does not move the application at its next save', async () => {
    await markSubmitted(world, application.id);
    await insertDefinition(world, seasonId, 3, [shortText(1)]);
    const version = await versionOf(world, application.id);

    const saved = await save(
      person,
      { id: application.id, version },
      'about',
      fullAbout({ birthDate: await yearsBefore(world, startsOn, 30) }),
    );

    expect(saved.moved).toBe(false);
    expect(saved.application.formDefinitionId).toBe(v2);
    expect(saved.application.version).toBe(version + 1);
    const row = await adminRow<{ form_definition_id: string; status: string }>(
      world,
      `select form_definition_id, status from application where id = $1`,
      [application.id],
    );
    expect(row).toEqual({ form_definition_id: v2, status: 'submitted' });
    expect(await extraOf(application.id)).toMatchObject({
      [Q_SHORT]: KEPT_SHORT,
      [Q_CHOICE]: optionKey(2),
    });
    expect(await sensitiveKeys(application.id)).toEqual([Q_SENSITIVE]);
  });

  test('after sending, the database refuses a change of the version, in the own context and with none', async () => {
    const v3 = await adminRow<{ id: string }>(
      world,
      `select id from form_definition where season_id = $1 and kind = 'application' and version = 3`,
      [seasonId],
    );
    const before = await versionOf(world, application.id);
    const statement = `update application set form_definition_id = $2, version = version + 1 where id = $1`;

    const asPerson = await databaseRefusalOf(
      asOwner(world, person, (client) => client.query(statement, [application.id, v3.id])),
    );
    const withNone = await databaseRefusalOf(
      asAdmin(world, (client) => client.query(statement, [application.id, v3.id])),
    );

    for (const refusal of [asPerson, withNone]) {
      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.constraint).toBe('application_guard');
    }
    const row = await adminRow<{ form_definition_id: string }>(
      world,
      `select form_definition_id from application where id = $1`,
      [application.id],
    );
    expect(row.form_definition_id).toBe(v2);
    expect(await versionOf(world, application.id)).toBe(before);
  });
});

describe('test 15: the versions the database refuses for a draft (decision 12)', () => {
  test('a lower version, another season version and a version still a draft are refused; a change of the step is not', async () => {
    const season = await seedSeason(world);
    const v1 = await insertDefinition(world, season.id, 1, [shortText(1)]);
    await insertDefinition(world, season.id, 2, [shortText(1)]);
    const unpublished = await insertDefinition(world, season.id, 3, [shortText(1)], 'draft');
    const elsewhere = await openSeason(world);
    const person = await seedPerson(world);
    const draft = await startDraft(
      world,
      person,
      season.id,
      aboutInput(await yearsBefore(world, season.startsOn, 30)),
    );
    const before = draft.formDefinitionId;
    const statement = `update application set form_definition_id = $2, version = version + 1 where id = $1`;

    for (const target of [v1, elsewhere.definition, unpublished]) {
      const refusal = await databaseRefusalOf(
        asOwner(world, person, (client) => client.query(statement, [draft.id, target])),
      );
      expect(refusal.code, target).toBe(CHECK_VIOLATION);
      expect(refusal.constraint, target).toBe('application_guard');
    }

    // The control: the same context changes the row when the version of the questions stays.
    const control = await asOwner(world, person, (client) =>
      client.query(`update application set step = 'contact', version = version + 1 where id = $1`, [
        draft.id,
      ]),
    );
    expect(control.rowCount).toBe(1);
    const row = await adminRow<{ form_definition_id: string }>(
      world,
      `select form_definition_id from application where id = $1`,
      [draft.id],
    );
    expect(row.form_definition_id).toBe(before);
  });
});
