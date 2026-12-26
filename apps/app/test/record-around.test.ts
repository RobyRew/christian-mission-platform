// What the record of a person reads around their application (apps/app/src/components/applications/around.ts): each part
// under the permission it belongs to, the emergency contact and who opened the record only once they are asked for, one
// that fails with the rest standing, and whose private rows were opened asked only for whoever may read that private part.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { readEmergency, readPersonCourse } from '@platform/apply/staff/course';
import { personLines } from '@platform/apply/staff/groups';
import { PRIVATE_SUBJECTS, privateRows, ROW_KINDS } from '@platform/apply/staff/history';
import { lastReminders } from '@platform/apply/staff/remind';
import type { Actor } from '@platform/core/access/authorize';
import { type Opening, readOpenings } from '@platform/db/reports/openings';

import { EMERGENCY, HISTORY, readAround } from '../src/components/applications/around.ts';
import { colouredTeam } from '../src/components/applications/load.ts';
import type * as StaffOf from '../src/staff.ts';
import { ana, daysAgo, idOf, tudor, TUDOR } from './support/record-world.ts';
import { actorNamed, LAST_YEAR } from './support/shell-world.ts';

/** The permission of every transaction, in order. */
const under: string[] = [];

vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof StaffOf>();
  const run = (...given: unknown[]): unknown => {
    under.push(String(given[2]));
    return Promise.resolve((given.at(-1) as (client: unknown) => unknown)({}));
  };
  return { ...actual, asStaff: vi.fn(run), asStaffSensitive: vi.fn(run) };
});
vi.mock('@platform/apply/staff/course', () => ({
  readPersonCourse: vi.fn(),
  readEmergency: vi.fn(),
  applicationIn: vi.fn(),
}));
vi.mock('@platform/apply/staff/groups', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  personLines: vi.fn(),
}));
vi.mock('@platform/apply/staff/remind', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  lastReminders: vi.fn(),
}));
vi.mock('@platform/apply/staff/history', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  privateRows: vi.fn(),
}));
vi.mock('@platform/db/reports/openings', () => ({ readOpenings: vi.fn() }));
vi.mock('../src/components/applications/load.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  colouredTeam: vi.fn(),
}));

const DIRECTOR = actorNamed('director');
const COORDINATOR = actorNamed('coordinator of season A');
const POOL = {} as never;
const where = { requestId: 'example-request-id', page: 'example' };

const COURSE = {
  ...tudor().around?.course,
  person: idOf('b', 1),
  others: [
    {
      application: idOf('a', 90),
      season: LAST_YEAR.id,
      name: { en: 'Example Camps 2025' },
      year: 2025,
      status: 'accepted' as const,
      before: true,
    },
  ],
};

const around = (actor: Actor, opened: string[] = [], screen = tudor()) => {
  const { page, trip } = screen;
  if (page === undefined || page === null || trip === undefined)
    throw new Error('the stand-in has no page');
  return readAround(POOL, actor, { detail: page.detail, trip, opened: new Set(opened), where });
};

beforeEach(() => {
  under.length = 0;
  vi.mocked(readPersonCourse)
    .mockReset()
    .mockResolvedValue(COURSE as never);
  vi.mocked(personLines).mockReset().mockResolvedValue(new Map());
  vi.mocked(lastReminders).mockReset().mockResolvedValue([]);
  vi.mocked(readEmergency).mockReset().mockResolvedValue(null);
  vi.mocked(readOpenings).mockReset().mockResolvedValue([]);
  vi.mocked(privateRows).mockReset().mockResolvedValue([]);
  vi.mocked(colouredTeam)
    .mockReset()
    .mockResolvedValue({ id: idOf('c', 1), name: 'Example Hill', order: 2 } as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

describe('before anything is pressed', () => {
  test('neither the emergency contact nor who opened the record is read', async () => {
    const read = await around(DIRECTOR);
    expect(read.emergency).toEqual({ state: 'closed' });
    expect(read.openings).toEqual({ state: 'closed' });
    expect(readEmergency).not.toHaveBeenCalled();
    expect(readOpenings).not.toHaveBeenCalled();
    expect(under).toEqual(['applications.read', 'teams.read']);
  });

  test('the team they had before is read for whoever reads the teams of that season', async () => {
    expect((await around(DIRECTOR)).former).toEqual({ name: 'Example Hill', order: 2 });
    under.length = 0;
    const own = await around(COORDINATOR);
    expect(own.former).toBeUndefined();
    expect(under).toEqual(['applications.read']);
  });

  test('a team they had before that is a secret has no name', async () => {
    vi.mocked(colouredTeam).mockResolvedValue({
      secret: { at: null, now: new Date(), timeZone: 'Europe/Bucharest' },
    });
    expect((await around(DIRECTOR)).former).toBeUndefined();
  });

  test('whether the contribution is owed goes to the line only where the trip says it', async () => {
    await around(DIRECTOR, [], ana());
    expect(vi.mocked(personLines).mock.calls[0]?.[2]).toEqual({
      owing: [ana().page?.detail.id],
    });
    vi.mocked(personLines).mockClear();
    // No contribution was read, as for a reader who has no such permission: nothing is said of it.
    await around(DIRECTOR, [], tudor());
    expect(vi.mocked(personLines).mock.calls[0]?.[2]).toEqual({});
  });
});

describe('what is asked for', () => {
  test('the emergency contact is read under the permission of the record', async () => {
    const contact = { name: 'Mihai Exemplu', relationship: null, phone: '+40700900111' };
    vi.mocked(readEmergency).mockResolvedValue(contact);
    const read = await around(COORDINATOR, [EMERGENCY]);
    expect(read.emergency).toEqual({ state: 'open', value: contact });
    expect(under).toEqual(['applications.read', 'applications.read']);
    expect(readOpenings).not.toHaveBeenCalled();
  });

  test('one that fails leaves its place failed and the rest standing', async () => {
    vi.mocked(readEmergency).mockRejectedValue(new Error('Example read failure'));
    const read = await around(DIRECTOR, [EMERGENCY]);
    expect(read.emergency).toEqual({ state: 'failed' });
    expect(read.course).toEqual(COURSE);
    vi.mocked(readPersonCourse).mockRejectedValue(new Error('Example read failure'));
    const none = await around(DIRECTOR);
    expect(none.course).toBeUndefined();
    expect(none.openings).toEqual({ state: 'closed' });
  });

  test('who opened it is asked only for whoever reads the history of the platform', async () => {
    const own = await around(COORDINATOR, [HISTORY]);
    expect(own.openings).toBeUndefined();
    expect(readOpenings).not.toHaveBeenCalled();
    expect((await around(DIRECTOR, [HISTORY])).openings).toEqual({ state: 'open', value: [] });
    expect(under).toContain('audit.read');
  });
});

describe('whose openings are looked for', () => {
  const ROW = idOf('e', 1);
  const asked = async (actor: Actor, screen = tudor()) => {
    vi.mocked(readOpenings).mockClear();
    vi.mocked(privateRows).mockClear().mockResolvedValue([ROW]);
    await around(actor, [HISTORY], screen);
    const given = vi.mocked(readOpenings).mock.calls[0]?.[1];
    if (given === undefined) throw new Error('no opening was read');
    return given;
  };
  const APPLICATION = [{ subject: 'application' }, { subject: 'emergency_contact' }];
  const NAMED = [
    { subject: PRIVATE_SUBJECTS.note },
    { subject: PRIVATE_SUBJECTS.sensitive_answer },
  ];

  test('a kind recorded by its own rows is asked for by the rows of this application', async () => {
    const screen = tudor();
    const given = await asked(DIRECTOR, screen);
    expect(given.application).toBe(TUDOR);
    expect(given.person).toBe(COURSE.person);
    expect(given.since).toBe(screen.page?.detail.submittedAt);
    expect(given.subjects).toEqual([
      ...APPLICATION,
      ...NAMED,
      ...ROW_KINDS.map((kind) => ({ subject: PRIVATE_SUBJECTS[kind], rows: [ROW] })),
    ]);
    expect(vi.mocked(privateRows).mock.calls.map((call) => call.slice(1))).toEqual(
      ROW_KINDS.map((kind) => [kind, TUDOR]),
    );
    expect(under).toContain('applications.read_medical');
  });

  test('and not at all for whoever opens that part with a reason alone, nor when it has no row', async () => {
    const admin = await asked(actorNamed('system admin'));
    expect(admin.subjects).toEqual([...APPLICATION, ...NAMED]);
    expect(privateRows).not.toHaveBeenCalled();
    vi.mocked(readOpenings).mockClear();
    vi.mocked(privateRows).mockResolvedValue([]);
    await around(DIRECTOR, [HISTORY]);
    expect(vi.mocked(readOpenings).mock.calls[0]?.[1].subjects).toEqual([...APPLICATION, ...NAMED]);
  });

  test('on one’s own application no private part is asked about', async () => {
    const screen = tudor();
    const { page } = screen;
    if (page === undefined || page === null) throw new Error('the stand-in has no page');
    const own = { ...screen, page: { ...page, detail: { ...page.detail, own: true } } };
    expect((await asked(DIRECTOR, own)).subjects).toEqual(APPLICATION);
    expect(privateRows).not.toHaveBeenCalled();
  });

  test('the last twenty of all kinds are told', async () => {
    const opening: Opening = {
      at: daysAgo(1),
      subject: 'application',
      person: idOf('b', 2),
      givenName: 'Olga',
      familyName: 'Exemplu',
      system: null,
    };
    vi.mocked(readOpenings).mockResolvedValue(Array.from({ length: 30 }, () => opening));
    const { openings } = await around(DIRECTOR, [HISTORY]);
    expect(openings?.state === 'open' ? openings.value.length : 0).toBe(20);
  });
});
