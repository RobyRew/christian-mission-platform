/**
 * Rules of P2-02 (docs/hardening.md, "The rules their builders named", "P2-02 — the portal's shell") that
 * live in the code of packages/apply/src/portal over a database: the refusals of the requests about one's
 * data, the language, and the dashboard's reading of seasons; and, with no database, the next step of an
 * application and the dates the dashboard keeps. Rows are written as the superuser; the
 * functions run as `app_rw` in a context made by the helpers of this folder. Names are invented. A refusal is
 * asked beside the same call by someone the rule allows.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import type { ApplicationStatus } from '../src/application.ts';
import { comingDates, type NextStep, nextStepOf, readDashboard } from '../src/portal/dashboard.ts';
import {
  isPortalError,
  isRequestUndone,
  isWordsRefused,
  type PortalErrorCode,
  type RequestWork,
} from '../src/portal/errors.ts';
import { setLanguage } from '../src/portal/profile.ts';
import {
  askRequest,
  closeRequest,
  CORRECTION_LONGEST,
  listOwnRequests,
  listRequests,
  type RequestKind,
  withdrawRequest,
} from '../src/portal/requests.ts';
import {
  adminRow,
  adminRows,
  asApp,
  insertApplication,
  LONG_TIMEOUT,
  makeWorld,
  openSeason,
  own,
  seedPerson,
  type World,
} from './support.ts';

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** A context made for `exports.people`, held for the organisation. */
function exporter(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'exports.people',
      permissions: ['exports.people'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** The same permission held for one region only. */
function regional(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'exports.people',
      permissions: [],
      regions: ['5eed0202-0000-4000-8000-000000000001'],
      seasons: [],
      teams: [],
    },
  };
}

/** The code of the refusal a promise ends in, or `ok` when it does not refuse. */
async function codeOf(promise: Promise<unknown>): Promise<PortalErrorCode | 'ok'> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (isPortalError(error)) return error.code;
    throw error;
  }
}

/** Changes a season as the superuser, in a context and with the season's guard off for the statement. */
async function changeSeason(person: string, text: string, values: unknown[]): Promise<void> {
  await withClient(world.database.urls.admin, (client) =>
    withContext(client, own(person), async (inner) => {
      await inner.query('alter table season disable trigger season_guard');
      await inner.query(text, values);
      await inner.query('alter table season enable trigger season_guard');
    }),
  );
}

async function openRequestOf(person: string, kind: 'export' | 'erasure' = 'export') {
  const row = await adminRow<{ id: string }>(
    world,
    `insert into data_request (person_id, kind) values ($1, $2) returning id::text as id`,
    [person, kind],
  );
  return row.id;
}

describe('askRequest (requests.ts)', () => {
  test('a second ask of a kind is refused as exists and makes no second request; another kind is taken', async () => {
    const person = await seedPerson(world);
    const first = await asApp(world, own(person), (client) =>
      askRequest(client, person, { kind: 'export' }),
    );
    expect(first).toMatchObject({ kind: 'export', state: 'open', closedAt: null });
    expect(
      await codeOf(
        asApp(world, own(person), (client) => askRequest(client, person, { kind: 'export' })),
      ),
    ).toBe('exists');
    expect(
      await adminRows(
        world,
        `select id from data_request where person_id = $1 and kind = 'export'`,
        [person],
      ),
    ).toHaveLength(1);
    expect(
      await codeOf(
        asApp(world, own(person), (client) => askRequest(client, person, { kind: 'erasure' })),
      ),
    ).toBe('ok');
  });
});

// docs/slices/P1-22.md, 3.9; 0106_correction.sql.
describe('askRequest, a correction (requests.ts)', () => {
  const WORDS = 'My birth date is a day early.\nIt is 12 April.';
  const correct = (person: string, words: unknown) =>
    asApp(world, own(person), (client) =>
      askRequest(client, person, { kind: 'correction', words }),
    );
  const ofOwn = (person: string) =>
    asApp(world, own(person), (client) => listOwnRequests(client, person));
  const ofOffice = async (boss: string, id: string) =>
    (await asApp(world, exporter(boss), listRequests)).find((each) => each.id === id);

  test('is asked for with what is wrong, which its person and the office read, and is recorded without it', async () => {
    const person = await seedPerson(world);
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const made = await correct(person, `  ${WORDS.replace('\n', '\r\n')}  `);
    expect(made).toMatchObject({ kind: 'correction', state: 'open', words: WORDS });
    expect(await ofOwn(person)).toMatchObject([{ id: made.id, words: WORDS }]);
    expect(await ofOffice(boss, made.id)).toMatchObject({ words: WORDS, work: null });
    const recorded = await adminRows<{ action: string; fields: string[]; whole: string }>(
      world,
      `select e.action, e.fields, to_jsonb(e)::text as whole from audit_event e where e.entity_id = $1`,
      [made.id],
    );
    expect(recorded).toMatchObject([{ action: 'data_request.ask', fields: ['kind', 'words'] }]);
    expect(recorded[0]?.whole).not.toContain('birth date');
  });

  test('without words, with too many and with markup it is refused, and nothing is asked', async () => {
    const person = await seedPerson(world);
    const faultOf = async (words: unknown): Promise<string | undefined> => {
      try {
        await correct(person, words);
        return undefined;
      } catch (error) {
        // Neither the message nor the error hands on what was typed: it can reach a log.
        expect(JSON.stringify([String(error), error])).not.toContain('typed');
        return isWordsRefused(error) ? error.fault : String(error);
      }
    };
    expect(await faultOf(undefined)).toBe('missing');
    expect(await faultOf(' \n ')).toBe('missing');
    expect(await faultOf('typed '.repeat(CORRECTION_LONGEST / 5))).toBe('long');
    expect(await faultOf('typed <b>here</b>')).toBe('markup');
    expect(await ofOwn(person)).toEqual([]);
    expect(await faultOf('a'.repeat(CORRECTION_LONGEST))).toBeUndefined();
  });

  test('its words go as it is withdrawn and as it is done', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const person = await seedPerson(world);
    const first = await correct(person, WORDS);
    const back = await asApp(world, own(person), (client) =>
      withdrawRequest(client, person, { id: first.id }),
    );
    expect(back).toMatchObject({ state: 'withdrawn', words: null });
    const second = await correct(person, WORDS);
    await asApp(world, exporter(boss), (client) => closeRequest(client, boss, { id: second.id }));
    expect((await ofOwn(person)).map(({ state, words }) => [state, words])).toEqual([
      ['done', null],
      ['withdrawn', null],
    ]);
    expect(
      await adminRows(
        world,
        `select id from data_request where person_id = $1 and words is not null`,
        [person],
      ),
    ).toEqual([]);
  });
});

describe('withdrawRequest (requests.ts)', () => {
  test('another person’s request gives not_found, a closed one gives closed, an open one of the person is withdrawn', async () => {
    const person = await seedPerson(world);
    const other = await seedPerson(world);
    const mine = await openRequestOf(person, 'export');
    const done = await openRequestOf(person, 'erasure');
    await adminRows(world, `update data_request set state = 'done', closed_by = $2 where id = $1`, [
      done,
      other,
    ]);
    const withdraw = (who: string, id: string) =>
      asApp(world, own(who), (client) => withdrawRequest(client, who, { id }));
    expect(await codeOf(withdraw(other, mine))).toBe('not_found');
    expect(await codeOf(withdraw(person, done))).toBe('closed');
    const result = await withdraw(person, mine);
    expect(result).toMatchObject({ id: mine, state: 'withdrawn' });
    // Once withdrawn, it is closed.
    expect(await codeOf(withdraw(person, mine))).toBe('closed');
  });
});

describe('closeRequest (requests.ts)', () => {
  /** An export of the person's data kept until `until`, for the request. */
  const exportFor = (person: string, request: string | null, by: string, until: string) =>
    adminRows(
      world,
      `insert into data_export (person_id, request_id, made_by, expires_at, file, entries)
       values ($1, $2, $3, now() + $4::interval, decode(repeat('00', 22), 'hex'), 1)`,
      [person, request, by, until],
    );
  /** What is still to do, by the refusal of the closing: `done` when it does not refuse. */
  const undoneOf = async (promise: Promise<unknown>): Promise<RequestWork | 'done'> => {
    try {
      await promise;
      return 'done';
    } catch (error) {
      if (isRequestUndone(error)) return error.work;
      throw error;
    }
  };
  const asked = (person: string, kind: RequestKind): Promise<string> =>
    asApp(world, own(person), async (client) => {
      const words = kind === 'correction' ? 'My city is wrong.' : undefined;
      return (await askRequest(client, person, { kind, words })).id;
    });
  const close = (boss: string, id: string) =>
    asApp(world, exporter(boss), (client) => closeRequest(client, boss, { id }));
  const work = async (boss: string, id: string) =>
    (await asApp(world, exporter(boss), listRequests)).find((each) => each.id === id)?.work;

  test('refuses the staff member’s own request as own, and closes another person’s', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const asker = await seedPerson(world);
    const mine = await openRequestOf(boss);
    const theirs = await openRequestOf(asker);
    await exportFor(asker, theirs, boss, '7 days');
    expect(await codeOf(close(boss, mine))).toBe('own');
    const closed = await close(boss, theirs);
    expect(closed).toMatchObject({ id: theirs, state: 'done' });
    expect(closed.closedAt).not.toBeNull();
    expect(await codeOf(close(boss, theirs))).toBe('closed');
  });

  // docs/slices/P1-22.md, repair 5: the request closes when the work is done, not by a tick.
  test('a request to export waits for a file that answers it and is still kept', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const asker = await seedPerson(world);
    const request = await asked(asker, 'export');
    expect(await undoneOf(close(boss, request))).toBe('copy');
    expect(await work(boss, request)).toBe('copy');
    // A file made for no request, and one no longer kept, answer nothing.
    await exportFor(asker, null, boss, '7 days');
    await exportFor(asker, request, boss, '-1 minute');
    expect(await undoneOf(close(boss, request))).toBe('copy');
    await exportFor(asker, request, boss, '7 days');
    expect(await work(boss, request)).toBeNull();
    expect(await undoneOf(close(boss, request))).toBe('done');
    const [kept] = await adminRows<{ state: string }>(
      world,
      `select state from data_request where id = $1`,
      [request],
    );
    expect(kept?.state).toBe('done');
  });

  test('a request to erase waits for the erasure to be decided, then carried out', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const asker = await seedPerson(world);
    const request = await asked(asker, 'erasure');
    expect(await undoneOf(close(boss, request))).toBe('erase');
    // A copy answers no request to erase.
    await exportFor(asker, null, boss, '7 days');
    expect(await work(boss, request)).toBe('erase');
    await adminRows(world, `insert into erasure (person_id, decided_by) values ($1, $2)`, [
      asker,
      boss,
    ]);
    expect(await work(boss, request)).toBe('erasing');
    expect(
      (await asApp(world, exporter(boss), listRequests)).find((each) => each.id === request)
        ?.erased,
    ).toBe(false);
    expect(await undoneOf(close(boss, request))).toBe('erasing');
    const [open] = await adminRows<{ state: string; recorded: number }>(
      world,
      `select r.state,
              (select count(*)::int from audit_event e
                where e.action = 'data_request.close' and e.entity_id = r.id::text) as recorded
         from data_request r where r.id = $1`,
      [request],
    );
    expect(open).toEqual({ state: 'open', recorded: 0 });
    // Of a person already erased there is nothing left to do, whatever they asked for.
    const erased = await seedPerson(world);
    const both = [await asked(erased, 'erasure'), await asked(erased, 'export')];
    await adminRows(
      world,
      `insert into erasure (person_id, decided_by, state, done_at) values ($1, $2, 'done', now())`,
      [erased, boss],
    );
    const list = await asApp(world, exporter(boss), listRequests);
    for (const id of both) {
      expect(await work(boss, id)).toBeNull();
      // The list says so: the copy they asked for is not one that is ready.
      expect(list.find((each) => each.id === id)?.erased).toBe(true);
      expect(await undoneOf(close(boss, id))).toBe('done');
    }
  });

  test('a request to correct the data is marked done by whoever corrected them', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const asker = await seedPerson(world);
    const request = await asked(asker, 'correction');
    expect(await work(boss, request)).toBeNull();
    expect(await close(boss, request)).toMatchObject({ kind: 'correction', state: 'done' });
  });

  test('the open requests stand in the order they are due, one month after each came', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const cameOn = async (day: string): Promise<string> => {
      const [row] = await adminRows<{ id: string }>(
        world,
        `insert into data_request (person_id, kind, created_at) values ($1, 'export', $2) returning id::text as id`,
        [await seedPerson(world), `${day} 12:00Z`],
      );
      return row?.id ?? '';
    };
    const later = await cameOn('2025-02-10');
    const late = await cameOn('2025-01-31');
    const list = await asApp(world, exporter(boss), listRequests);
    const open = list.filter((each) => each.state === 'open');
    expect(open.slice(0, 2).map(({ id, dueAt }) => [id, dueAt])).toEqual([
      [late, '2025-02-28T12:00:00.000Z'],
      [later, '2025-03-10T12:00:00.000Z'],
    ]);
    const firstClosed = list.findIndex((each) => each.state !== 'open');
    expect(list.slice(firstClosed).some((each) => each.state === 'open')).toBe(false);
  });

  test('the month of a request is counted from the day it came where the organisation is', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    // Half past midnight on 31 January in Bucharest is still 30 January in UTC.
    const [row] = await adminRows<{ id: string }>(
      world,
      `insert into data_request (person_id, kind, created_at)
       values ($1, 'export', '2024-01-30 22:30Z') returning id::text as id`,
      [await seedPerson(world)],
    );
    const list = await asApp(world, exporter(boss), (client) =>
      listRequests(client, 'Europe/Bucharest'),
    );
    expect(list.find(({ id }) => id === row?.id)?.dueAt).toBe('2024-02-28T22:30:00.000Z');
  });

  test('a region-scoped holder reaches no request: not_found', async () => {
    const boss = await seedPerson(world, { givenName: 'Boss' });
    const asker = await seedPerson(world);
    const request = await openRequestOf(asker);
    expect(
      await codeOf(
        asApp(world, regional(boss), (client) => closeRequest(client, boss, { id: request })),
      ),
    ).toBe('not_found');
  });
});

describe('setLanguage (profile.ts)', () => {
  const localeOf = async (person: string) =>
    (await adminRow<{ locale: string }>(world, `select locale from person where id = $1`, [person]))
      .locale;

  test('takes en, ro and es, changes the person’s own locale, and records the field', async () => {
    const person = await seedPerson(world);
    for (const locale of ['ro', 'es', 'en'] as const) {
      expect(
        await asApp(world, own(person), (client) => setLanguage(client, person, { locale })),
      ).toBe(locale);
      expect(await localeOf(person)).toBe(locale);
    }
    const recorded = await adminRows<{ fields: string[] }>(
      world,
      `select fields from audit_event where action = 'person.language' and entity_id = $1`,
      [person],
    );
    expect(recorded).toHaveLength(3);
    expect(recorded[0]?.fields).toEqual(['locale']);
  });

  test('refuses any other language as invalid and leaves the locale as it was', async () => {
    const person = await seedPerson(world, { locale: 'es' });
    for (const locale of ['fr', 'EN', '', 'en-GB', 3, undefined, null]) {
      expect(
        await codeOf(
          asApp(world, own(person), (client) => setLanguage(client, person, { locale })),
        ),
      ).toBe('invalid');
    }
    expect(await localeOf(person)).toBe('es');
  });

  test('does not change another person’s locale, nor the own one in a context made for a purpose', async () => {
    const person = await seedPerson(world, { locale: 'en' });
    const other = await seedPerson(world, { locale: 'en' });
    expect(
      await codeOf(
        asApp(world, own(person), (client) => setLanguage(client, other, { locale: 'ro' })),
      ),
    ).toBe('not_found');
    expect(await localeOf(other)).toBe('en');
    expect(
      await codeOf(
        asApp(world, exporter(person), (client) => setLanguage(client, person, { locale: 'ro' })),
      ),
    ).toBe('not_found');
    expect(await localeOf(person)).toBe('en');
    // The control: the same call in the person's own context.
    expect(
      await codeOf(
        asApp(world, own(person), (client) => setLanguage(client, person, { locale: 'ro' })),
      ),
    ).toBe('ok');
  });
});

describe('readDashboard (dashboard.ts)', () => {
  test('leaves out archived seasons and counts them as earlier, orders by start date, and records the read', async () => {
    const person = await seedPerson(world);
    const later = await openSeason(world, { startsOn: '2040-09-10' });
    const sooner = await openSeason(world, { startsOn: '2040-07-10' });
    const archived = await openSeason(world, { startsOn: '2040-05-10' });
    // The later season is applied to first, so the order of the applications is not the order of the start.
    await insertApplication(world, { season: later.id, person, definition: later.definition });
    await insertApplication(world, { season: sooner.id, person, definition: sooner.definition });
    await insertApplication(world, {
      season: archived.id,
      person,
      definition: archived.definition,
    });
    await changeSeason(person, `update season set state = 'archived' where id = $1`, [archived.id]);
    const before = await adminRow<{ n: string }>(
      world,
      `select count(*) as n from data_access_event where subject = 'application'`,
    );
    const dashboard = await asApp(world, own(person), (client) =>
      readDashboard(client, person, new Date()),
    );
    expect(dashboard.seasons.map((entry) => entry.season)).toEqual([sooner.id, later.id]);
    expect(dashboard.earlier).toBe(1);
    const after = await adminRow<{ n: string }>(
      world,
      `select count(*) as n from data_access_event where subject = 'application'`,
    );
    expect(Number(after.n) - Number(before.n)).toBe(1);
    const read = await adminRow<{ row_count: number }>(
      world,
      `select row_count from data_access_event where subject = 'application' order by occurred_at desc limit 1`,
    );
    expect(read.row_count).toBe(3);
  });

  test('keeps the dates of a season from today on in the season’s own zone', async () => {
    const person = await seedPerson(world);
    // At 12:00 UTC on the closing day it is still that day at UTC-11 and already the next at UTC+14.
    const west = await openSeason(world, { zone: 'Pacific/Pago_Pago', startsOn: '2040-09-10' });
    const east = await openSeason(world, { zone: 'Pacific/Kiritimati', startsOn: '2040-09-10' });
    for (const season of [west, east]) {
      await insertApplication(world, { season: season.id, person, definition: season.definition });
      await changeSeason(
        person,
        `update season set registration_closes_on = '2040-06-01', registration_opens_on = '2040-01-01'
          where id = $1`,
        [season.id],
      );
    }
    const dashboard = await asApp(world, own(person), (client) =>
      readDashboard(client, person, new Date('2040-06-01T12:00:00Z')),
    );
    const datesOf = (id: string) =>
      dashboard.seasons.find((entry) => entry.season === id)?.dates.map((entry) => entry.date);
    expect(datesOf(west.id)).toEqual(['registrationCloses', 'start', 'end']);
    expect(datesOf(east.id)).toEqual(['start', 'end']);
  });
});

describe('nextStepOf (dashboard.ts)', () => {
  test('a draft maps to send while the season takes applications and to closed when it does not', () => {
    expect(nextStepOf('draft', true)).toBe('send');
    expect(nextStepOf('draft', false)).toBe('closed');
  });

  test('each other status maps to its own step, whether or not the season takes applications', () => {
    const steps: [ApplicationStatus, NextStep][] = [
      ['submitted', 'sent'],
      // That somebody of the office opened it is told to nobody (docs/slices/P1-24.md, 2.3, rule 10).
      ['in_review', 'sent'],
      ['accepted', 'accepted'],
      ['waitlisted', 'waitlisted'],
      ['declined', 'declined'],
      ['withdrawn', 'withdrawn'],
    ];
    for (const [status, step] of steps) {
      expect([status, nextStepOf(status, true)]).toEqual([status, step]);
      expect([status, nextStepOf(status, false)]).toEqual([status, step]);
    }
  });
});

describe('comingDates (dashboard.ts)', () => {
  const ROW = {
    registration_closes_on: '2027-03-09',
    training_day: '2027-03-10',
    starts_on: '2027-03-15',
    ends_on: '2027-03-12',
    evaluation_day: '2027-03-12',
  };

  test('keeps the dates from today on, the day itself included, and drops the earlier ones', () => {
    const kept = comingDates(ROW, '2027-03-10').map((entry) => entry.date);
    expect(kept).toContain('trainingDay');
    expect(kept).not.toContain('registrationCloses');
    // The control: a day earlier, the earlier date is kept as well.
    expect(comingDates(ROW, '2027-03-09').map((entry) => entry.date)).toContain(
      'registrationCloses',
    );
  });

  test('lists them in the order of the calendar, and on one day in the order of the season’s columns', () => {
    expect(comingDates(ROW, '2027-03-10')).toEqual([
      { date: 'trainingDay', day: '2027-03-10' },
      { date: 'end', day: '2027-03-12' },
      { date: 'evaluationDay', day: '2027-03-12' },
      { date: 'start', day: '2027-03-15' },
    ]);
  });

  test('leaves out a date the season has not set', () => {
    expect(
      comingDates({ ...ROW, training_day: null, evaluation_day: null }, '2027-03-10').map(
        (entry) => entry.date,
      ),
    ).toEqual(['end', 'start']);
  });
});
