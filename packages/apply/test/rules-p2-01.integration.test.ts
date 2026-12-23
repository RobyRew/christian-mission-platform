/**
 * Rules of P2-01 (docs/hardening.md, "The rules their builders named") for the import of a participants' list,
 * its command, what a returning person's application starts from, and the view of the people directory an
 * address names. The reading of a list (`participantsOf`) and of an address (`peopleViewOf`) needs no database;
 * the rest runs in a database of the file's own, written through the superuser and read through `app_rw`.
 * Names and addresses are invented.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Context } from '../../db/src/context.ts';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { startApplication } from '../src/application.ts';
import { isPeopleError } from '../src/people/errors.ts';
import { peopleViewOf } from '../src/people/directory.ts';
import { importParticipants, type Participant, participantsOf } from '../src/people/import.ts';
import { readPrefill } from '../src/prefill.ts';
import {
  LONG_TIMEOUT,
  type World,
  adminRows,
  asApp,
  asOwner,
  aboutInput,
  dayIn,
  makeWorld,
  openSeason,
  seedPerson,
  seedSeason,
  yearsBefore,
  ZONE,
} from './support.ts';

const IMPORT_CLI = fileURLToPath(new URL('../src/people/import-cli.ts', import.meta.url));

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** A context made for system.manage, held for the organisation. */
function importer(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'system.manage',
      permissions: ['system.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Reading a list.
// ---------------------------------------------------------------------------------------------------------

describe('the header of a list is recognised in English, Romanian and Spanish, and a full name is read in its order', () => {
  test('English words of a header name the fields, after a row that is no header', () => {
    const read = participantsOf([
      ['Participants of an example season'],
      ['First name', 'Surname', 'E-mail', 'Date of birth', 'Country', 'City', 'Church', 'Phone'],
      [
        'Ana',
        'Example',
        'Ana.Example@Example.org',
        '1990-05-17',
        'RO',
        'Town',
        'Example Church',
        '',
      ],
    ]);
    expect(read.columns).toEqual([
      'givenName',
      'familyName',
      'email',
      'birthDate',
      'country',
      'city',
      'church',
      'phone',
    ]);
    expect(read.findings).toEqual([]);
    expect(read.participants).toEqual([
      {
        line: 3,
        givenName: 'Ana',
        familyName: 'Example',
        email: 'ana.example@example.org',
        birthDate: '1990-05-17',
        country: 'RO',
        city: 'Town',
        church: 'Example Church',
      },
    ]);
  });

  test('Romanian words name the fields, and "Nume și prenume" is a full name with the family name first', () => {
    const read = participantsOf([
      ['Nume și prenume', 'Data nașterii', 'Țara', 'Biserica', 'Adresa de email'],
      ['Exemplu Toma Ion', '17.05.1990', 'România', 'Biserica Exemplu', 'toma@example.org'],
    ]);
    expect(read.columns).toEqual(['familyFirst', 'birthDate', 'country', 'church', 'email']);
    expect(read.participants).toEqual([
      {
        line: 2,
        givenName: 'Toma Ion',
        familyName: 'Exemplu',
        birthDate: '1990-05-17',
        country: 'RO',
        church: 'Biserica Exemplu',
        email: 'toma@example.org',
      },
    ]);
  });

  test('Spanish words name the fields, and a plain full name is given name first', () => {
    const spanish = participantsOf([
      [
        'Nombre',
        'Apellidos',
        'Fecha de nacimiento',
        'País',
        'Iglesia',
        'Correo electrónico',
        'Ciudad',
      ],
      [
        'Rosa',
        'Ejemplo',
        '17/05/1990',
        'España',
        'Iglesia Ejemplo',
        'rosa@example.org',
        'Ciudad Ejemplo',
      ],
    ]);
    expect(spanish.columns).toEqual([
      'givenName',
      'familyName',
      'birthDate',
      'country',
      'church',
      'email',
      'city',
    ]);
    expect(spanish.participants[0]).toMatchObject({
      givenName: 'Rosa',
      familyName: 'Ejemplo',
      birthDate: '1990-05-17',
      country: 'ES',
    });

    const full = participantsOf([
      ['Full name', 'Email'],
      ['Toma Ion Example', 'toma@example.org'],
    ]);
    expect(full.participants[0]).toMatchObject({ givenName: 'Toma Ion', familyName: 'Example' });
  });

  test('a sheet with no row that names the people has no column', () => {
    expect(
      participantsOf([
        ['Email', 'City'],
        ['a@example.org', 'Town'],
      ]),
    ).toEqual({
      participants: [],
      findings: [],
      columns: [],
    });
  });
});

describe('the email, birth date, country and phone of a row are checked, and a value refused is named by its line and field', () => {
  const header = ['Given name', 'Family name', 'Email', 'Birth date', 'Country', 'Phone'];

  test('a value that passes is kept, in its form', () => {
    const read = participantsOf([
      header,
      ['Ana', 'Example', 'ANA@Example.org', '17.05.1990', 'Romania', '+40712345678'],
    ]);
    expect(read.findings).toEqual([]);
    expect(read.participants[0]).toMatchObject({
      email: 'ana@example.org',
      birthDate: '1990-05-17',
      country: 'RO',
      phone: '+40712345678',
    });
  });

  test('a value that does not pass is left out with a finding of its line and field, and the row stays', () => {
    const read = participantsOf([
      header,
      ['Ana', 'Example', 'not an address', '31.02.1990', 'Nowhere Example', 'abc'],
      ['Toma', 'Example', 'toma@example.org', '2999-01-01', '', ''],
    ]);
    expect(read.findings).toEqual([
      { line: 2, field: 'country' },
      { line: 2, field: 'email' },
      { line: 2, field: 'phone' },
      { line: 2, field: 'birthDate' },
      { line: 3, field: 'birthDate' },
    ]);
    expect(read.participants).toHaveLength(2);
    expect(read.participants[0]).toEqual({ line: 2, givenName: 'Ana', familyName: 'Example' });
    expect(read.participants[1]).toEqual({
      line: 3,
      givenName: 'Toma',
      familyName: 'Example',
      email: 'toma@example.org',
    });
  });

  test('a row with no usable names is left out as "names", and an empty row is skipped', () => {
    const read = participantsOf([
      header,
      ['', 'Example', '', '', '', ''],
      ['', '', '', '', '', ''],
      ['Ana', 'Example'],
    ]);
    expect(read.findings).toEqual([{ line: 2, field: 'names' }]);
    expect(read.participants.map((each) => each.line)).toEqual([4]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Writing a list.
// ---------------------------------------------------------------------------------------------------------

/** The options of a season that started `days` ago, its registration closed before it began. */
async function pastSeason(
  days: number,
): Promise<{ startsOn: string; opensOn: string; closesOn: string }> {
  return {
    startsOn: await dayIn(world, ZONE, -days),
    opensOn: await dayIn(world, ZONE, -days - 30),
    closesOn: await dayIn(world, ZONE, -days - 10),
  };
}

function participant(
  line: number,
  rest: Partial<Participant> & Pick<Participant, 'givenName'>,
): Participant {
  return { line, familyName: 'Example', ...rest };
}

async function peopleCount(season: string): Promise<number> {
  const rows = await adminRows<{ n: string }>(
    world,
    `select count(*)::text as n from participation where season_id = $1`,
    [season],
  );
  return Number(rows[0]?.n ?? 0);
}

async function participatesIn(person: string, season: string): Promise<boolean> {
  const rows = await adminRows(
    world,
    `select 1 from participation where person_id = $1 and season_id = $2`,
    [person, season],
  );
  return rows.length === 1;
}

describe('importParticipants matches by email, then by names with the birth date, and leaves an ambiguous row out', () => {
  test('a row finds the person with its address, whatever its names, before the person of its names', async () => {
    const season = (await seedSeason(world)).id;
    const byAddress = await seedPerson(world, {
      givenName: 'Holder',
      source: 'imported',
      email: 'holder.p2@example.org',
      verified: false,
    });
    const byNames = await seedPerson(world, { givenName: 'Named', source: 'imported' });
    await adminRows(world, `update person set birth_date = '1990-05-17' where id = $1`, [byNames]);

    const result = await asApp(world, importer(world.staff), (client) =>
      importParticipants(client, {
        season,
        participants: [
          participant(2, {
            givenName: 'Named',
            birthDate: '1990-05-17',
            email: 'holder.p2@example.org',
          }),
        ],
      }),
    );
    expect(result).toMatchObject({ created: 0, matched: 1, participations: 1 });
    expect(await participatesIn(byAddress, season)).toBe(true);
    expect(await participatesIn(byNames, season)).toBe(false);

    const again = await asApp(world, importer(world.staff), (client) =>
      importParticipants(client, {
        season,
        participants: [
          participant(2, {
            givenName: 'NAMED',
            birthDate: '1990-05-17',
            email: 'other.p2@example.org',
          }),
        ],
      }),
    );
    expect(again).toMatchObject({ created: 0, matched: 1, participations: 1 });
    expect(await participatesIn(byNames, season)).toBe(true);
  });

  test('a row that fits two people is left out as ambiguous, and the rows beside it are written', async () => {
    const season = (await seedSeason(world)).id;
    const first = await seedPerson(world, {
      givenName: 'Twin',
      source: 'imported',
      email: 'twin.p2@example.org',
      verified: false,
    });
    const second = await seedPerson(world, {
      givenName: 'Twin',
      source: 'imported',
      email: 'twin.p2@example.org',
      verified: false,
    });
    const result = await asApp(world, importer(world.staff), (client) =>
      importParticipants(client, {
        season,
        participants: [
          participant(2, { givenName: 'Twin', email: 'twin.p2@example.org' }),
          participant(3, { givenName: 'Single', email: 'single.p2@example.org' }),
        ],
      }),
    );
    expect(result.findings).toEqual([{ line: 2, field: 'ambiguous' }]);
    expect(result).toMatchObject({ created: 1, matched: 0, participations: 1 });
    expect(await participatesIn(first, season)).toBe(false);
    expect(await participatesIn(second, season)).toBe(false);
    expect(await peopleCount(season)).toBe(1);
  });
});

describe('importParticipants writes a participation once per season, adds an unknown church and keeps one audit record', () => {
  test('a second run of the same list adds no participation, and a known church or alias is not added again', async () => {
    const season = (await seedSeason(world)).id;
    await adminRows(world, `insert into church (name) values ('Known Church Example')`);
    await adminRows(
      world,
      `insert into church_alias (church_id, name)
       select id, 'Old Spelling Example' from church where name = 'Known Church Example'`,
    );
    const list = [
      participant(2, {
        givenName: 'Once',
        email: 'once.p2@example.org',
        church: 'Fresh Church Example',
      }),
      participant(3, {
        givenName: 'Twice',
        email: 'twice.p2@example.org',
        church: 'known church example',
      }),
      participant(4, {
        givenName: 'Thrice',
        email: 'thrice.p2@example.org',
        church: 'Old Spelling Example',
      }),
    ];
    const before = await adminRows<{ n: string }>(
      world,
      `select count(*)::text as n from audit_event where action = 'person.import' and entity_id = $1`,
      [season],
    );
    const first = await asApp(world, importer(world.staff), (client) =>
      importParticipants(client, { season, participants: list }),
    );
    expect(first).toMatchObject({
      created: 3,
      matched: 0,
      participations: 3,
      already: 0,
      churches: 1,
    });
    const second = await asApp(world, importer(world.staff), (client) =>
      importParticipants(client, { season, participants: list }),
    );
    expect(second).toMatchObject({
      created: 0,
      matched: 3,
      participations: 0,
      already: 3,
      churches: 0,
    });
    expect(await peopleCount(season)).toBe(3);

    const fresh = await adminRows(
      world,
      `select 1 from church where name = 'Fresh Church Example'`,
    );
    expect(fresh).toHaveLength(1);
    const known = await adminRows(world, `select 1 from church where name like '%Spelling%'`);
    expect(known).toHaveLength(0);

    const after = await adminRows<{ n: string }>(
      world,
      `select count(*)::text as n from audit_event where action = 'person.import' and entity_id = $1`,
      [season],
    );
    expect(Number(after[0]?.n) - Number(before[0]?.n)).toBe(2);
  });

  test('the person a row makes is an imported one, without an account, with the address unverified', async () => {
    const season = (await seedSeason(world)).id;
    await asApp(world, importer(world.staff), (client) =>
      importParticipants(client, {
        season,
        participants: [participant(2, { givenName: 'Made', email: 'made.p2@example.org' })],
      }),
    );
    const rows = await adminRows<{
      source: string;
      account_sub: string | null;
      verified_at: string | null;
    }>(
      world,
      `select p.source, p.account_sub, c.verified_at::text
         from person p join person_contact c on c.person_id = p.id where c.email = 'made.p2@example.org'`,
    );
    expect(rows).toEqual([{ source: 'imported', account_sub: null, verified_at: null }]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The command.
// ---------------------------------------------------------------------------------------------------------

describe('the import command exits 2 for usage and file problems, 1 when refused, rolls back on --dry-run and prints no value of the file', () => {
  let directory: string;
  let admin: string;
  let nobody: string;
  let slug: string;
  let season: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'p2-01-'));
    admin = await seedPerson(world, { givenName: 'Admin' });
    await adminRows(
      world,
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'system_admin', 'org', true)`,
      [admin],
    );
    nobody = await seedPerson(world, { givenName: 'Nobody' });
    const made = await seedSeason(world);
    season = made.id;
    const row = await adminRows<{ slug: string }>(world, `select slug from season where id = $1`, [
      season,
    ]);
    slug = row[0]?.slug ?? '';
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  interface Run {
    code: number;
    stdout: string;
    stderr: string;
  }

  function run(args: string[], environment: Record<string, string> = {}): Promise<Run> {
    return new Promise((resolve) => {
      execFile(
        process.execPath,
        [IMPORT_CLI, ...args],
        { env: { ...process.env, DATABASE_APP_URL: world.database.urls.app, ...environment } },
        (error, stdout, stderr) => {
          resolve({ code: error === null ? 0 : Number(error.code ?? 1), stdout, stderr });
        },
      );
    });
  }

  async function sheet(name: string, content: string): Promise<string> {
    const file = join(directory, name);
    await writeFile(file, content);
    return file;
  }

  const LIST =
    'Given name,Family name,Email,Church\nZephyrine,Quillfeather,zephyrine.q@example.org,Quill Church Example\nBroken,Quillfeather,notanaddress-Quill,\n';

  async function made(): Promise<number> {
    const rows = await adminRows<{ n: string }>(
      world,
      `select count(*)::text as n from person where family_name = 'Quillfeather'`,
    );
    return Number(rows[0]?.n);
  }

  test(
    'exits 2 for a command line, a setting and a file that cannot be used',
    async () => {
      const file = await sheet('list.csv', LIST);
      const none = await sheet('none.csv', 'Email,City\na@example.org,Town\n');
      expect((await run([])).code).toBe(2);
      expect((await run(['--file', file, '--season', slug])).code).toBe(2);
      expect((await run(['--file', file, '--season', slug, '--as', 'not-an-id'])).code).toBe(2);
      expect(
        (await run(['--file', file, '--season', slug, '--as', admin], { DATABASE_APP_URL: '' }))
          .code,
      ).toBe(2);
      expect(
        (await run(['--file', join(directory, 'missing.csv'), '--season', slug, '--as', admin]))
          .code,
      ).toBe(2);
      expect((await run(['--file', none, '--season', slug, '--as', admin])).code).toBe(2);
      expect(await made()).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'exits 1 for a season that does not exist and for a person who may not import',
    async () => {
      const file = await sheet('refused.csv', LIST);
      expect(
        (await run(['--file', file, '--season', 'no-such-season-example', '--as', admin])).code,
      ).toBe(1);
      expect((await run(['--file', file, '--season', slug, '--as', nobody])).code).toBe(1);
      expect(await made()).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'with --dry-run counts and writes nothing; without it writes; neither prints a value of the file',
    async () => {
      const file = await sheet('dry.csv', LIST);
      const dry = await run(['--file', file, '--season', slug, '--as', admin, '--dry-run']);
      expect(dry.code).toBe(0);
      expect(dry.stdout).toContain('created: 2');
      expect(dry.stdout).toContain('dry run: nothing was written');
      expect(await made()).toBe(0);
      expect(await peopleCount(season)).toBe(0);
      const churches = await adminRows(
        world,
        `select 1 from church where name = 'Quill Church Example'`,
      );
      expect(churches).toHaveLength(0);

      const real = await run(['--file', file, '--season', slug, '--as', admin]);
      expect(real.code).toBe(0);
      expect(await made()).toBe(2);
      expect(await peopleCount(season)).toBe(2);

      for (const output of [dry.stdout + dry.stderr, real.stdout + real.stderr]) {
        for (const value of [
          'Zephyrine',
          'Quillfeather',
          'zephyrine.q',
          'notanaddress',
          'Quill Church',
        ]) {
          expect(output).not.toContain(value);
        }
        expect(output).toContain('left out: line 3 email');
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// What a returning person's application starts from.
// ---------------------------------------------------------------------------------------------------------

describe('the prefill carries only the carried core keys, the profile wins, and else the church of the latest participation', () => {
  test('the answers of the last sent application come back without consents, dependents or season answers, and the profile wins', async () => {
    const person = await seedPerson(world, { givenName: 'Prefill' });
    await adminRows(world, `update person set country = 'RO' where id = $1`, [person]);
    const earlier = await openSeason(world, await pastSeason(400));
    await adminRows(
      world,
      `insert into application (season_id, person_id, status, form_definition_id, core, extra, submitted_at,
                                idempotency_key)
       values ($1, $2, 'submitted', $3, $4::jsonb, '{"q-example":"an answer"}', now(), gen_random_uuid())`,
      [
        earlier.id,
        person,
        earlier.definition,
        JSON.stringify({
          church: 'Earlier Church Example',
          service: 'Choir',
          country: 'ES',
          city: 'Earlier Town',
          consents: { photos: true },
          hasDependents: true,
          dependents: [{ name: 'Example' }],
          givenName: 'Typed Before',
        }),
      ],
    );

    const prefill = await asOwner(world, person, (client) => readPrefill(client, person));
    expect(prefill).toMatchObject({
      church: 'Earlier Church Example',
      service: 'Choir',
      city: 'Earlier Town',
      country: 'RO',
      givenName: 'Prefill',
    });
    for (const absent of ['consents', 'hasDependents', 'dependents', 'extra', 'q-example']) {
      expect(prefill).not.toHaveProperty(absent);
    }
  });

  test('with no application, the church of the latest participation is carried', async () => {
    const person = await seedPerson(world, { givenName: 'Imported', source: 'imported' });
    const older = await seedSeason(world, await pastSeason(800));
    const newer = await seedSeason(world, await pastSeason(400));
    await adminRows(
      world,
      `insert into participation (person_id, season_id, church) values ($1, $2, 'Older Church Example'),
                                                                        ($1, $3, 'Newer Church Example')`,
      [person, older.id, newer.id],
    );
    const prefill = await asOwner(world, person, (client) => readPrefill(client, person));
    expect(prefill['church']).toBe('Newer Church Example');
    const nobody = await seedPerson(world, { givenName: 'Nobody' });
    expect(
      await asOwner(world, nobody, (client) => readPrefill(client, nobody)),
    ).not.toHaveProperty('church');
  });

  test('startApplication starts the draft from the carried answers with the about step over them', async () => {
    const person = await seedPerson(world, { givenName: 'Returning' });
    const earlier = await openSeason(world, await pastSeason(300));
    await adminRows(
      world,
      `insert into application (season_id, person_id, status, form_definition_id, core, submitted_at,
                                idempotency_key)
       values ($1, $2, 'submitted', $3, '{"church":"Carried Church Example","city":"Carried Town"}'::jsonb,
               now(), gen_random_uuid())`,
      [earlier.id, person, earlier.definition],
    );
    const next = await openSeason(world);
    const about = aboutInput(await yearsBefore(world, next.startsOn, 30), 'Typed Now');
    const draft = await asOwner(world, person, (client) =>
      startApplication(client, world.ring, { person, season: next.id, about }),
    );
    expect(draft.id).toBeDefined();
    const rows = await adminRows<{ core: Record<string, unknown> }>(
      world,
      `select core from application where id = $1`,
      [draft.id],
    );
    expect(rows[0]?.core).toMatchObject({
      church: 'Carried Church Example',
      city: 'Carried Town',
      givenName: 'Typed Now',
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The view of the directory.
// ---------------------------------------------------------------------------------------------------------

describe('the view an address names ignores an unknown source or state, holds the page to 1 to 10000 and the search to 1 to 100 code points', () => {
  const view = (query: string): ReturnType<typeof peopleViewOf> =>
    peopleViewOf(new URLSearchParams(query));

  test('a source and a state that exist are taken, and others leave the defaults', () => {
    expect(view('source=imported&state=suspended')).toMatchObject({
      source: 'imported',
      state: 'suspended',
    });
    expect(view('source=nobody&state=nowhere')).toMatchObject({ source: null, state: 'standing' });
  });

  test('a page is taken from 1 to 10000, and any other value is page 1', () => {
    expect(view('page=2').page).toBe(2);
    expect(view('page=10000').page).toBe(10_000);
    for (const bad of ['0', '-3', '10001', '1.5', 'many', '']) {
      expect(view(`page=${bad}`).page).toBe(1);
    }
  });

  test('a search of 1 to 100 code points is taken, an empty one is none, a longer one is refused as invalid', () => {
    expect(view('q=%20%20').search).toBe('');
    expect(view('q=Ana').search).toBe('Ana');
    expect(view(`q=${'a'.repeat(100)}`).search).toBe('a'.repeat(100));
    const astral = encodeURIComponent('😀'.repeat(100));
    expect(view(`q=${astral}`).search).toBe('😀'.repeat(100));
    const refusal = ((): unknown => {
      try {
        return view(`q=${'a'.repeat(101)}`);
      } catch (error) {
        return error;
      }
    })();
    expect(isPeopleError(refusal, 'invalid')).toBe(true);
  });
});
