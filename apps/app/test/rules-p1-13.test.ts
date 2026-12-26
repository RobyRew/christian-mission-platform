// Rules of P1-13 part 2 (docs/hardening.md, "the screens of staff applications") that read the parts of
// `apps/app/src/components/applications` and the screens' routes without a database: the selection of a
// table, the addresses of its links, the moves of an application, how a refusal is drawn, what a person may
// use, the groups of the detail, the answers it lists, the contexts a sensitive group is opened under, and
// what the posts do (the change of a selection, the removal of a note or a file, the file stored for a row,
// the file of an export and its route). The transactions and the store are stand-ins whose calls are read in
// order; each test holds the control beside the refusal: the same call by someone allowed, or with the
// input in form, goes through. Every person, id and address is invented.
import { ApplyError } from '@platform/apply/errors';
import type { KeyRingHolder } from '@platform/apply/keys';
import { changeStatus } from '@platform/apply/staff/decide';
import type { Detail } from '@platform/apply/staff/detail';
import { addDocument, checkDocument, removeDocument } from '@platform/apply/staff/documents';
import { StaffError, type StaffErrorReason } from '@platform/apply/staff/errors';
import { exportRows } from '@platform/apply/staff/export';
import { deleteNote, listNotes } from '@platform/apply/staff/notes';
import { sensitiveOpens } from '@platform/apply/staff/sensitive';
import { type Status, viewOf } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { type Condition, ROLES, type RoleKey } from '@platform/core/access/catalogue';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import type { Scope, Target } from '@platform/core/access/scopes';
import type { KeyRing } from '@platform/db/c3/core';
import { type ActorContext, type Context, withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import { deleteAsset } from '@platform/media/assets';
import type { MediaStores } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';
import pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  actOnDocument,
  actOnNote,
  changeSelection,
  type ExportPost,
  leftRows,
  makeExport,
  parseOne,
  parseSelection,
  tickedRows,
} from '../src/components/applications/actions.ts';
import { staffRows } from '../src/components/applications/answers.ts';
import {
  type DetailPage,
  detailRights,
  groupWay,
  mayUse,
  readGroups,
} from '../src/components/applications/load.ts';
import {
  answersOf,
  asksFirst,
  movesOf,
  rareMovesOf,
} from '../src/components/applications/moves.ts';
import { tableAddress, viewAddress, viewOfUrl } from '../src/components/applications/paths.ts';
import { refusalOf } from '../src/components/applications/refusal.ts';
import { FieldFaults } from '../src/components/staff/form.ts';
import { POST } from '../src/pages/admin/applications/export/file.ts';
import type { AppSettings } from '../src/settings.ts';
import type * as StaffModule from '../src/staff.ts';
import { asStaffSensitive } from '../src/staff.ts';

const calls = vi.hoisted(() => ({
  order: [] as string[],
  slug: undefined as string | undefined,
  /** Whether a sensitive group is opened by the stand-in transaction instead of the real context. */
  standIn: false,
}));

vi.mock('@platform/db/context', () => ({ withContext: vi.fn() }));
vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof StaffModule>();
  const client = {
    query: (): Promise<{ rows: unknown[] }> =>
      Promise.resolve({ rows: calls.slug === undefined ? [] : [{ slug: calls.slug }] }),
  };
  const run = async (...args: unknown[]): Promise<unknown> => {
    const work = args[args.length - 1] as (client: unknown) => Promise<unknown>;
    calls.order.push(`transaction ${String(args[2])}`);
    return work(client);
  };
  return {
    ...actual,
    asStaff: vi.fn(run),
    // The real function unless a test of the posts asks for the stand-in.
    asStaffSensitive: vi.fn((...args: Parameters<typeof actual.asStaffSensitive>) =>
      calls.standIn ? run(...args) : actual.asStaffSensitive(...args),
    ),
  };
});
vi.mock('../src/upload.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    onConnection: vi.fn((_: unknown, work: (client: unknown) => Promise<unknown>) => work({})),
  };
});
vi.mock('@platform/apply/staff/decide', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, changeStatus: vi.fn() };
});
vi.mock('@platform/apply/staff/documents', () => ({
  addDocument: vi.fn(),
  checkDocument: vi.fn(),
  removeDocument: vi.fn(),
}));
vi.mock('@platform/apply/staff/notes', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listNotes: vi.fn(), deleteNote: vi.fn(), writeNote: vi.fn() };
});
vi.mock('@platform/apply/staff/sensitive', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, sensitiveOpens: vi.fn() };
});
vi.mock('@platform/apply/staff/export', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, exportRows: vi.fn() };
});
vi.mock('@platform/media/upload', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, acceptUpload: vi.fn() };
});
vi.mock('@platform/media/assets', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, deleteAsset: vi.fn() };
});

const SEASON = '5eed0002-0000-4000-8000-0000000000f1';
const APPLICATION = '5eed0004-0000-4000-8000-0000000000f1';
const OTHER = '5eed0004-0000-4000-8000-0000000000f2';
const PERSON = '5eed0001-0000-4000-8000-0000000000f1';
const REASON = '5eed0003-0000-4000-8000-0000000000f1';
const POOL = new pg.Pool({ max: 1 });

function actorOf(role: RoleKey, scope: Scope = { type: 'org' }): Actor {
  return {
    person: PERSON,
    secondFactor: true,
    assignments: [{ role, staff: ROLES[role].staff, scope, grants: ROLE_GRANTS[role] }],
  };
}

const DIRECTOR = actorOf('director');
const SYSTEM_ADMIN = actorOf('system_admin');
const TREASURER = actorOf('treasurer');
const TARGET: Target = { season: SEASON, region: undefined };

function form(...pairs: [string, string][]): URLSearchParams {
  return new URLSearchParams(pairs);
}

/** What a selection's refusal is a fault of: the field and its code. */
function faultOf(call: () => unknown): string {
  try {
    call();
  } catch (error) {
    const faults = (error as { faults?: Map<string, string> }).faults;
    return [...(faults ?? new Map()).entries()].map(([field, code]) => `${field}:${code}`).join();
  }
  return 'none';
}

describe('the selection of a table', () => {
  test('takes 1 to 50 rows, each id and version once, with a target status', () => {
    const change = parseSelection(
      form(['item', `${APPLICATION}:3`], ['item', `${OTHER}:1`], ['to', 'accepted']),
    );
    expect(change.rows).toEqual([
      { id: APPLICATION, expected: 3 },
      { id: OTHER, expected: 1 },
    ]);
    expect(change.to).toBe('accepted');
    const fifty = Array.from({ length: 50 }, (_, index): [string, string] => [
      'item',
      `5eed0004-0000-4000-8000-${String(index + 1).padStart(12, '0')}:1`,
    ]);
    expect(tickedRows(form(...fifty))).toHaveLength(50);
  });

  test.each([
    ['no row', [], 'items:required'],
    [
      'a row twice',
      [
        ['item', `${APPLICATION}:1`],
        ['item', `${APPLICATION}:2`],
      ],
      'items:twice',
    ],
    ['a version of zero', [['item', `${APPLICATION}:0`]], 'items:invalid'],
    ['a version beyond a 32-bit integer', [['item', `${APPLICATION}:2147483648`]], 'items:invalid'],
    ['an id out of form', [['item', 'not-an-id:1']], 'items:invalid'],
    ['a row with no version', [['item', APPLICATION]], 'items:invalid'],
  ] as [string, [string, string][], string][])('refuses %s', (_, rows, fault) => {
    expect(faultOf(() => parseSelection(form(...rows, ['to', 'accepted'])))).toBe(fault);
  });

  test('the rows the question left as they are come back beside the others, one out of form left out', () => {
    const posted = form(
      ['item', `${APPLICATION}:3`],
      ['left', `${OTHER}:1`],
      ['left', 'not-an-id:1'],
      ['to', 'declined'],
    );
    expect(leftRows(posted)).toEqual([{ id: OTHER, expected: 1 }]);
    // They are no part of the change.
    expect(parseSelection(posted).rows).toEqual([{ id: APPLICATION, expected: 3 }]);
  });

  test('the change of a detail is the one application, at the version its page was drawn with', () => {
    expect(
      parseOne(APPLICATION, form(['to', 'declined'], ['expected', '4'], ['email', 'on'])),
    ).toEqual({ rows: [{ id: APPLICATION, expected: 4 }], to: 'declined', email: true });
    expect(parseOne(APPLICATION, form(['to', 'declined'], ['expected', '4'])).email).toBe(false);
    expect(faultOf(() => parseOne(APPLICATION, form(['to', 'declined'])))).toBe(
      'expected:required',
    );
    expect(faultOf(() => parseOne(APPLICATION, form(['expected', '4'])))).toBe('to:required');
  });

  test('refuses 51 rows, and a target that is no status', () => {
    const fiftyOne = Array.from({ length: 51 }, (_, index): [string, string] => [
      'item',
      `5eed0004-0000-4000-8000-${String(index + 1).padStart(12, '0')}:1`,
    ]);
    expect(faultOf(() => parseSelection(form(...fiftyOne, ['to', 'accepted'])))).toBe(
      'items:too_many',
    );
    expect(
      faultOf(() => parseSelection(form(['item', `${APPLICATION}:1`], ['to', 'nowhere']))),
    ).toBe('to:required');
    expect(faultOf(() => parseSelection(form(['item', `${APPLICATION}:1`])))).toBe('to:required');
  });
});

describe('the links of the table', () => {
  const url = new URL(
    `https://app.example.org/admin/applications/${APPLICATION}?season=${SEASON}&status=submitted&sort=-name&page=3` +
      '&text=Example+Person&open=health&select=page&done=status&count=4&lang=es',
  );
  const view = viewOfUrl(url);

  test('keep the filters, the sort, the page and the language of the view', () => {
    const address = viewAddress('/admin/applications/export', view, url);
    const query = new URL(address, url).searchParams;
    expect(query.get('season')).toBe(SEASON);
    expect(query.getAll('status')).toEqual(['submitted']);
    expect(query.get('sort')).toBe('-name');
    expect(query.get('page')).toBe('3');
    expect(query.get('lang')).toBe('es');
  });

  test('never carry the search text, the selection, the opened groups or what was done', () => {
    for (const address of [
      viewAddress('/admin/applications/export', view, url),
      tableAddress(url, view),
      tableAddress(url, view, { page: 2 }),
    ]) {
      const query = new URL(address, url).searchParams;
      for (const name of ['text', 'select', 'open', 'done', 'count']) {
        expect(query.has(name), `${name} in ${address}`).toBe(false);
      }
    }
  });

  test('a change to the filters starts again at the first page', () => {
    const cleared = new URL(tableAddress(url, view, { status: [] }), url).searchParams;
    expect(cleared.has('status')).toBe(false);
    expect(cleared.has('page')).toBe(false);
    expect(cleared.get('season')).toBe(SEASON);
  });
});

describe('the moves of an application', () => {
  const free = { own: false, archived: false, consentMissing: false };

  test('are those of the process from its status, Accept left out while consent is missing', () => {
    expect(movesOf({ ...free, status: 'submitted' })).toEqual([
      'in_review',
      'accepted',
      'waitlisted',
      'declined',
      'withdrawn',
    ]);
    const without = movesOf({ ...free, status: 'submitted', consentMissing: true });
    expect(without).not.toContain('accepted');
    expect(without).toContain('in_review');
  });

  test('those that end the application come last, from every status', () => {
    expect(movesOf({ ...free, status: 'accepted' })).toEqual(['in_review', 'withdrawn']);
    expect(movesOf({ ...free, status: 'waitlisted' }).slice(-2)).toEqual(['declined', 'withdrawn']);
  });

  test('a refusal, a withdrawal and a change of several are asked about, any other is one press', () => {
    const one = ['in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn'] as const;
    expect(one.filter((to) => asksFirst({ to, rows: 1 }))).toEqual(['declined', 'withdrawn']);
    expect(one.filter((to) => asksFirst({ to, rows: 2 }))).toEqual([...one]);
  });

  test.each([
    ['one’s own', { own: true, archived: false }],
    ['an archived season’s', { own: false, archived: true }],
  ])('are none for %s application', (_, held) => {
    expect(movesOf({ ...held, consentMissing: false, status: 'submitted' })).toEqual([]);
    expect(
      movesOf({ own: false, archived: false, consentMissing: false, status: 'submitted' }),
    ).not.toEqual([]);
  });

  test('the answers are three, for an application that waits for one, and the rest is rare', () => {
    const answered = (status: Status): Status[] => answersOf({ ...free, status });
    const rare = (status: Status): Status[] => rareMovesOf({ ...free, status });
    // Refusing first and accepting last, as the strip shows them.
    expect(answered('submitted')).toEqual(['declined', 'waitlisted', 'accepted']);
    expect(answered('in_review')).toEqual(['declined', 'waitlisted', 'accepted']);
    expect(answered('waitlisted')).toEqual(['declined', 'accepted']);
    for (const status of ['accepted', 'declined', 'withdrawn'] as const) {
      expect(answered(status), status).toEqual([]);
      expect(rare(status), status).toEqual(movesOf({ ...free, status }));
    }
    expect(rare('submitted')).toEqual(['in_review', 'withdrawn']);
    expect(rare('in_review')).toEqual(['withdrawn']);
    // Acceptance is no answer when it is not among the moves.
    expect(answersOf({ ...free, status: 'in_review', consentMissing: true })).toEqual([
      'declined',
      'waitlisted',
    ]);
  });
});

describe('the refusals drawn by the screens', () => {
  const where = { requestId: 'example-request', page: 'applications.status' };
  const statusOf = (error: unknown): number => refusalOf(error, where).status;

  test.each([
    [new StaffError('invalid', [{ field: 'text', code: 'required' }]), 422],
    [new StaffError('limit'), 422],
    [new StaffError('too_many'), 422],
    [new StaffError('stale'), 409],
    [new StaffError('move'), 409],
    [new StaffError('own'), 409],
    [new StaffError('consent'), 409],
    [new StaffError('address'), 409],
    [new StaffError('archived'), 409],
    [new StaffError('reason'), 403],
    [new StaffError('not_found'), 404],
    [new ApplyError('invalid', { fields: [{ field: 'text', code: 'required' }] }), 422],
    [new ApplyError('limit'), 422],
    [new ApplyError('stale'), 409],
    [new ApplyError('not-found'), 404],
  ])('%s is answered %i', (error, status) => {
    expect(statusOf(error)).toBe(status);
  });

  test('an invalid refusal keeps the fields at fault', () => {
    const refusal = refusalOf(
      new StaffError('invalid', [{ field: 'text', code: 'too_long' }]),
      where,
    );
    expect(refusal).toMatchObject({ kind: 'invalid', status: 422 });
    if (refusal.kind !== 'invalid') throw new Error('The refusal is not an invalid one.');
    expect(refusal.faults.get('text')).toBe('too_long');
  });

  test('anything else is answered 500', () => {
    expect(refusalOf(new Error('Example failure'), where)).toEqual({ kind: 'failed', status: 500 });
    expect(refusalOf(new ApplyError('incomplete'), where)).toEqual({ kind: 'failed', status: 500 });
  });
});

describe('what the person may use', () => {
  test('a form is drawn only where the route’s guard would pass, a held condition counted as closed', () => {
    expect(mayUse(DIRECTOR, 'applications.notes', TARGET)).toBe(true);
    expect(mayUse(TREASURER, 'applications.notes', TARGET)).toBe(false);
    // A System Admin reaches the notes only through the reason step: closed unless the route holds it.
    expect(mayUse(SYSTEM_ADMIN, 'applications.notes', TARGET)).toBe(false);
    expect(mayUse(SYSTEM_ADMIN, 'applications.notes', TARGET, ['reason'])).toBe(true);
    // Without a target, in any place.
    expect(mayUse(DIRECTOR, 'applications.decide')).toBe(true);
    expect(mayUse(TREASURER, 'applications.decide')).toBe(false);
  });

  test('a group’s way is plain, reason or none by the held conditions', () => {
    expect(groupWay(DIRECTOR, 'health', TARGET)).toBe('plain');
    expect(groupWay(SYSTEM_ADMIN, 'health', TARGET)).toBe('reason');
    expect(groupWay(SYSTEM_ADMIN, 'notes', TARGET)).toBe('reason');
    expect(groupWay(TREASURER, 'health', TARGET)).toBe('none');
  });

  test('one’s own application gets no way for any group, and no form', () => {
    const detail = (own: boolean): Detail =>
      ({ own, season: { id: SEASON }, region: undefined }) as unknown as Detail;
    const mine = detailRights(DIRECTOR, detail(true));
    expect(Object.values(mine.ways)).toEqual(['none', 'none', 'none', 'none', 'none']);
    expect([mine.decide, mine.consent, mine.files]).toEqual([false, false, false]);
    const theirs = detailRights(DIRECTOR, detail(false));
    expect(Object.values(theirs.ways)).toEqual(['plain', 'plain', 'plain', 'plain', 'plain']);
    expect([theirs.decide, theirs.consent, theirs.files]).toEqual([true, true, true]);
  });
});

describe('the groups of the detail', () => {
  const where = { requestId: 'example-request', page: 'applications.detail' };
  const client = {};
  const ring = () => Promise.resolve({} as unknown as KeyRing);

  function pageOf(): DetailPage {
    return {
      detail: { id: APPLICATION, own: false, season: { id: SEASON }, region: undefined },
      reason: null,
    } as unknown as DetailPage;
  }

  beforeEach(() => {
    vi.mocked(withContext).mockReset();
    vi.mocked(withContext).mockImplementation(((
      _pool: unknown,
      _context: unknown,
      work: (c: unknown) => unknown,
    ) => Promise.resolve(work(client))) as never);
    vi.mocked(listNotes).mockReset();
    vi.mocked(listNotes).mockResolvedValue([]);
    vi.mocked(sensitiveOpens).mockReset();
    vi.mocked(sensitiveOpens).mockResolvedValue(false);
  });

  test('are read only when the address opens them, the notes as the others; one read each', async () => {
    const rights = detailRights(DIRECTOR, pageOf().detail);
    const states = await readGroups(POOL, DIRECTOR, {
      page: pageOf(),
      rights,
      opened: new Set(['health']),
      ring,
      where,
    });
    expect(states.health).toEqual({ state: 'shut' });
    for (const group of ['sensitive', 'guardian', 'pastor', 'notes'] as const) {
      expect(states[group]).toEqual({ state: 'closed' });
    }
    // One transaction for the health group, and none for the groups left closed.
    expect(withContext).toHaveBeenCalledTimes(1);
    expect(sensitiveOpens).toHaveBeenCalledTimes(1);
    expect(listNotes).not.toHaveBeenCalled();
  });

  test('the notes are read by a press on them, and nothing else with them', async () => {
    const states = await readGroups(POOL, DIRECTOR, {
      page: pageOf(),
      rights: detailRights(DIRECTOR, pageOf().detail),
      opened: new Set(['notes']),
      ring,
      where,
    });
    expect(states.notes).toEqual({ state: 'open', values: [] });
    expect(states.health).toEqual({ state: 'closed' });
    expect(withContext).toHaveBeenCalledTimes(1);
    expect(sensitiveOpens).not.toHaveBeenCalled();
  });

  test('draw failed in the group whose read failed only', async () => {
    vi.mocked(sensitiveOpens).mockRejectedValue(new Error('Example read failure'));
    const states = await readGroups(POOL, DIRECTOR, {
      page: pageOf(),
      rights: detailRights(DIRECTOR, pageOf().detail),
      opened: new Set(['health', 'pastor']),
      ring,
      where,
    });
    expect(states.health).toEqual({ state: 'failed' });
    expect(states.pastor).toEqual({ state: 'failed' });
    expect(states.notes).toEqual({ state: 'closed' });
    expect(states.guardian).toEqual({ state: 'closed' });
  });

  test('a group of way none is left out, and one that asks for a reason not given reads nothing', async () => {
    const admin = await readGroups(POOL, SYSTEM_ADMIN, {
      page: pageOf(),
      rights: detailRights(SYSTEM_ADMIN, pageOf().detail),
      opened: new Set(['health', 'notes']),
      ring,
      where,
    });
    expect(admin.health).toEqual({ state: 'reason' });
    expect(admin.notes).toEqual({ state: 'reason' });
    const none = await readGroups(POOL, TREASURER, {
      page: pageOf(),
      rights: detailRights(TREASURER, pageOf().detail),
      opened: new Set(['health', 'notes']),
      ring,
      where,
    });
    expect(none).toEqual({});
    expect(withContext).not.toHaveBeenCalled();
  });
});

describe('asStaffSensitive', () => {
  beforeEach(() => {
    vi.mocked(withContext).mockReset();
  });

  /** The context the database was given. */
  async function contextOf(actor: Actor, reason: string | undefined) {
    await asStaffSensitive(POOL, actor, 'applications.notes', { holds: [], reason }, () =>
      Promise.resolve(),
    );
    return actorOfLastCall();
  }

  /** The actor of the context the last call of `withContext` was given. */
  function actorOfLastCall(): ActorContext {
    const context: Context | undefined = vi.mocked(withContext).mock.lastCall?.[1];
    if (context === undefined || !('actor' in context))
      throw new Error('withContext was not given the context of an actor.');
    return context.actor;
  }

  test('opens nothing for someone with neither a plain way nor one through a reason', async () => {
    const none = await contextOf(TREASURER, REASON);
    expect(none.permissions).toEqual([]);
    expect(none.reason).toBeUndefined();
    const director = await contextOf(DIRECTOR, undefined);
    expect(director.permissions).toEqual(['applications.notes']);
  });

  test('opens nothing for a way whose conditions the caller does not hold, and opens it when they are held', async () => {
    const asked = async (holds: readonly Condition[]) => {
      await asStaffSensitive(POOL, DIRECTOR, 'applications.read_medical', { holds }, () =>
        Promise.resolve(),
      );
      return actorOfLastCall().permissions;
    };
    expect(await asked([])).toEqual([]);
    expect(await asked(['application_submitted', 'season_not_archived'])).toEqual([
      'applications.read_medical',
    ]);
  });

  // A System Admin who is also the season's Coordinator: with a reason given, the context that carries the
  // reason is the one taken (staff.ts asStaffSensitive), so the read is recorded under it.
  test('given a reason, takes the context that carries it before one without', async () => {
    const admin = actorOf('system_admin');
    const both: Actor = {
      ...admin,
      assignments: [
        ...admin.assignments,
        {
          role: 'coordinator',
          staff: ROLES.coordinator.staff,
          scope: { type: 'season', id: SEASON },
          grants: ROLE_GRANTS.coordinator,
        },
      ],
    };
    const context = await contextOf(both, REASON);
    expect(context.reason).toBe(REASON);
  });
});

describe('the answers of the detail', () => {
  test('list the core answers of a step, and neither a medical answer nor the emergency contact', () => {
    const detail = {
      id: APPLICATION,
      season: { id: SEASON },
      status: 'submitted',
      version: 1,
      minor: false,
      core: {
        givenName: 'Example',
        familyName: 'Person',
        emergency: { name: 'Example Contact' },
      },
      extra: {},
      dependents: [],
      submittedAt: new Date('2026-01-01T00:00:00Z'),
      email: 'person@example.org',
      guardian: { consentGiven: false },
    } as unknown as Detail;
    const t = translator('en');
    const health = staffRows(detail, 'health', 'en');
    const labels = health.map((row) => row.label);
    // The contact is a private part of the record, read by a press of its own.
    expect(labels).not.toContain(t('apply.field.emergency.name.label'));
    expect(labels).not.toContain(t('apply.field.medical.hasNeeds.label'));
    expect(labels).not.toContain(t('apply.field.medical.allergies.label'));
    // The control: the same function lists the answers of a step that holds none of them.
    expect(staffRows(detail, 'about', 'en').length).toBeGreaterThan(0);
  });
});

const FILED = '5eed0004-0000-4000-8000-0000000000a1';
const ASSET = '5eed0005-0000-4000-8000-0000000000a1';
const NOTE = '5eed0006-0000-4000-8000-0000000000a1';
const SETTINGS = {
  organisation: 'Example Mission',
  origin: 'https://app.example.org',
  webOrigin: 'https://example.org',
} as unknown as AppSettings;
const STORES = {} as MediaStores;
const WHERE = { requestId: 'example-request', page: 'applications.detail' };
const RING = { ring: () => Promise.resolve({}) } as unknown as KeyRingHolder;

let counter = 0;
function freshActor(): Actor {
  counter += 1;
  return {
    person: `5ca1e001-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    secondFactor: true,
    assignments: [
      {
        role: 'director',
        staff: ROLES.director.staff,
        scope: { type: 'org' },
        grants: ROLE_GRANTS.director,
      },
    ],
  };
}

function rowOf(index: number): { id: string; expected: number } {
  return { id: `5eed0004-0000-4000-8000-${String(index).padStart(12, '0')}`, expected: index };
}

beforeEach(() => {
  calls.standIn = false;
  calls.order = [];
  calls.slug = undefined;
  vi.mocked(changeStatus).mockReset();
  vi.mocked(addDocument).mockReset();
  vi.mocked(checkDocument).mockReset();
  vi.mocked(removeDocument).mockReset();
  vi.mocked(deleteNote).mockReset();
  vi.mocked(exportRows).mockReset();
  vi.mocked(acceptUpload).mockReset();
  vi.mocked(deleteAsset).mockReset();
  vi.mocked(exportRows).mockResolvedValue({
    columns: [{ header: 'Name', type: 'text' }],
    rows: [[{ type: 'text', value: 'Example' }]],
  } as never);
  vi.mocked(acceptUpload).mockResolvedValue({ id: ASSET } as never);
  vi.mocked(deleteAsset).mockImplementation((() => {
    calls.order.push('deleteAsset');
    return Promise.resolve();
  }) as never);
  vi.mocked(removeDocument).mockImplementation(() => {
    calls.order.push('removeDocument');
    return Promise.resolve({ asset: ASSET });
  });
});

describe('the change of a selection', () => {
  const change = (count: number) => ({
    rows: Array.from({ length: count }, (_, index) => rowOf(index + 1)),
    to: 'in_review' as const,
    email: false,
  });

  test('changes each application in its own transaction under applications.decide', async () => {
    const outcome = await changeSelection(POOL, freshActor(), SETTINGS, change(3));
    expect(outcome).toEqual({ changed: 3, refused: [] });
    expect(calls.order).toEqual(Array(3).fill('transaction applications.decide'));
    expect(vi.mocked(changeStatus).mock.calls.map(([, ask]) => ask.application)).toEqual(
      change(3).rows.map((row) => row.id),
    );
  });

  test.each([
    'stale',
    'move',
    'own',
    'consent',
    'address',
    'archived',
    'not_found',
  ] as StaffErrorReason[])(
    'collects a refusal of reason %s and goes on with the next',
    async (reason) => {
      vi.mocked(changeStatus)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new StaffError(reason))
        .mockResolvedValueOnce(undefined);
      const outcome = await changeSelection(POOL, freshActor(), SETTINGS, change(3));
      expect(outcome).toEqual({ changed: 2, refused: [{ id: rowOf(2).id, reason }] });
    },
  );

  test.each([
    ['a StaffError of another reason', new StaffError('limit')],
    ['an error of no known kind', new Error('Example failure')],
  ])('ends the run on %s, keeping the changes before it', async (_, error) => {
    vi.mocked(changeStatus).mockResolvedValueOnce(undefined).mockRejectedValueOnce(error);
    await expect(changeSelection(POOL, freshActor(), SETTINGS, change(3))).rejects.toBe(error);
    expect(changeStatus).toHaveBeenCalledTimes(2);
  });
});

describe('a remove of a note or a file', () => {
  beforeEach(() => {
    calls.standIn = true;
  });

  test('without confirm=yes is refused and touches nothing', async () => {
    const actor = freshActor();
    const note = actOnNote(POOL, actor, {
      application: FILED,
      action: { kind: 'remove', note: NOTE, confirmed: false },
      ring: RING,
      reason: undefined,
    });
    await expect(note).rejects.toBeInstanceOf(FieldFaults);
    const file = actOnDocument(POOL, actor, {
      application: FILED,
      action: { kind: 'remove', document: ASSET, confirmed: false },
      stores: STORES,
      where: WHERE,
    });
    await expect(file).rejects.toBeInstanceOf(FieldFaults);
    expect(calls.order).toEqual([]);
    expect(deleteNote).not.toHaveBeenCalled();
    expect(removeDocument).not.toHaveBeenCalled();
  });

  test('with confirm=yes removes the note and the file', async () => {
    const actor = freshActor();
    await actOnNote(POOL, actor, {
      application: FILED,
      action: { kind: 'remove', note: NOTE, confirmed: true },
      ring: RING,
      reason: undefined,
    });
    expect(deleteNote).toHaveBeenCalledTimes(1);
    await actOnDocument(POOL, actor, {
      application: FILED,
      action: { kind: 'remove', document: ASSET, confirmed: true },
      stores: STORES,
      where: WHERE,
    });
    expect(removeDocument).toHaveBeenCalledTimes(1);
  });
});

describe('the file of an application', () => {
  const adding = {
    application: FILED,
    action: {
      kind: 'add' as const,
      file: new File(['example'], 'letter.pdf', { type: 'application/pdf' }),
      name: 'Letter',
      expected: 2,
    },
    stores: STORES,
    where: WHERE,
  };

  test('stored for a row that could not be written is deleted again, and the error is thrown', async () => {
    const failure = new StaffError('stale');
    vi.mocked(addDocument).mockRejectedValue(failure);
    await expect(actOnDocument(POOL, freshActor(), adding)).rejects.toBe(failure);
    expect(acceptUpload).toHaveBeenCalledTimes(1);
    expect(deleteAsset).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deleteAsset).mock.calls[0]?.[0]).toMatchObject({ id: ASSET });
  });

  test('stored for a row that was written is kept', async () => {
    vi.mocked(addDocument).mockResolvedValue(undefined as never);
    await actOnDocument(POOL, freshActor(), adding);
    expect(addDocument).toHaveBeenCalledTimes(1);
    expect(deleteAsset).not.toHaveBeenCalled();
  });

  test('removed has its asset deleted after the row is gone, and not when the row stays', async () => {
    await actOnDocument(POOL, freshActor(), {
      application: FILED,
      action: { kind: 'remove', document: ASSET, confirmed: true },
      stores: STORES,
      where: WHERE,
    });
    expect(calls.order.slice(-2)).toEqual(['removeDocument', 'deleteAsset']);
    calls.order = [];
    vi.mocked(removeDocument).mockRejectedValue(new StaffError('not_found'));
    await expect(
      actOnDocument(POOL, freshActor(), {
        application: FILED,
        action: { kind: 'remove', document: ASSET, confirmed: true },
        stores: STORES,
        where: WHERE,
      }),
    ).rejects.toBeInstanceOf(StaffError);
    expect(calls.order).not.toContain('deleteAsset');
  });
});

describe('the name of an export file', () => {
  const post: ExportPost = { ids: undefined, columns: ['name'], format: 'csv', separator: ',' };
  const NOW = new Date('2026-07-04T10:00:00Z');

  async function nameFor(
    slug: string | undefined,
    format: 'csv' | 'xlsx' = 'csv',
  ): Promise<string> {
    calls.slug = slug;
    const file = await makeExport(POOL, freshActor(), {
      view: viewOf(new URLSearchParams()),
      post: { ...post, format },
      locale: 'en',
      now: NOW,
      sheetName: 'Applications',
    });
    return file.name;
  }

  test('carries the season’s slug when it is lower-case letters, digits and hyphens of 1 to 60', async () => {
    expect(await nameFor('summer-2026')).toBe('applications-summer-2026-2026-07-04.csv');
    expect(await nameFor('a'.repeat(60))).toBe(`applications-${'a'.repeat(60)}-2026-07-04.csv`);
    expect(await nameFor('summer-2026', 'xlsx')).toBe('applications-summer-2026-2026-07-04.xlsx');
  });

  test.each([
    ['no season', undefined],
    ['a slug with a capital', 'Summer-2026'],
    ['a slug with a quote', 'summer"2026'],
    ['a slug with a space', 'summer 2026'],
    ['a slug of 61 characters', 'a'.repeat(61)],
  ])('is named all for %s', async (_, slug) => {
    expect(await nameFor(slug)).toBe('applications-all-2026-07-04.csv');
  });
});

describe('the file route of an export', () => {
  const FILE_URL = 'https://app.example.org/admin/applications/export/file';

  function ask(actor: Actor, search = '', body = 'column=name&format=csv&separator=%2C') {
    const request = new Request(`${FILE_URL}${search}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(new TextEncoder().encode(body).byteLength),
      },
      body,
    });
    const context = {
      locals: {
        access: { actor },
        requestId: 'example-request',
        services: () => ({ pool: POOL }),
        seeOther: undefined as string | undefined,
      },
      url: new URL(request.url),
      request,
      cookies: { get: () => undefined },
    };
    return POST(context as never);
  }

  test('answers 400 for a view out of form, without taking from the person’s ten', async () => {
    const actor = freshActor();
    for (let turn = 0; turn < 12; turn += 1) {
      expect((await ask(actor, '?season=not-an-id')).status).toBe(400);
    }
    expect(exportRows).not.toHaveBeenCalled();
    // The control: the same person's exports in form still go through.
    expect((await ask(actor)).status).toBe(200);
  });

  test('answers 429 with Retry-After on the eleventh in ten minutes, before the form is read', async () => {
    const actor = freshActor();
    for (let turn = 0; turn < 10; turn += 1) expect((await ask(actor)).status).toBe(200);
    const refused = await ask(actor, '', 'nothing=at-all');
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    // Another person has a bucket of their own.
    expect((await ask(freshActor())).status).toBe(200);
  });

  test('sends too_many and a choice of columns that is none back to where it was asked, with ?error=', async () => {
    const actor = freshActor();
    vi.mocked(exportRows).mockRejectedValueOnce(new StaffError('too_many'));
    const many = await ask(actor);
    expect(many.status).toBe(303);
    // To the sheet of the list, for whoever reads it.
    expect(many.headers.get('Location')).toMatch(/^\/people\?.*\bexport=1&error=too_many/);
    const none = await ask(actor, '', 'format=csv&separator=%2C');
    expect(none.status).toBe(303);
    expect(none.headers.get('Location')).toMatch(/^\/people\?.*\bexport=1&error=columns/);
    const kept = await ask(actor, `?season=5eed0002-0000-4000-8000-0000000000a1`, 'format=csv');
    expect(kept.headers.get('Location')).toContain('season=5eed0002-0000-4000-8000-0000000000a1');
    // An export of ticked people comes back to a sheet for those, not for the whole list.
    const some = await ask(
      actor,
      '',
      'format=csv&id=5eed0002-0000-4000-8000-0000000000b1&id=5eed0002-0000-4000-8000-0000000000b2',
    );
    expect(some.headers.get('Location')).toMatch(
      /&error=columns&tick=5eed0002-0000-4000-8000-0000000000b1&tick=5eed0002-0000-4000-8000-0000000000b2$/,
    );
  });
});
