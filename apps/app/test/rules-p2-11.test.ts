// Rules of P2-11 (docs/hardening.md, "The rules their builders named") for the screens of the staff
// application: the delegation page refuses a post without a recent sign-in, its field `what` and its first
// day are read as the sentences say, and the notices page offers the digest of one season only where the
// person plainly reads applications and the season is not archived. The reads of the database are
// stand-ins; every id and name is invented.
import type { Actor } from '@platform/core/access/authorize';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { delegate, DelegationError, readDelegationSources } from '@platform/db/delegations';
import { readActor } from '@platform/db/actor';
import { digestSeasonsOf } from '@platform/email/notifications';
import { translator } from '@platform/i18n';
import type pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  actOnDelegation,
  delegationRefusalOf,
  DelegationFaults,
  NotRecent,
} from '../src/components/delegations/delegations.ts';
import { loadNotices, switchNotice } from '../src/components/notifications/notices.ts';
import { withSessionFactor } from '../src/components/portal/load.ts';
import { UnknownAction } from '../src/components/staff/form.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    withContext: (_target: unknown, _context: unknown, work: (client: unknown) => unknown) =>
      work(CLIENT),
  };
});

vi.mock('@platform/db/delegations', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readDelegationSources: vi.fn(), delegate: vi.fn() };
});

vi.mock('@platform/db/actor', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readActor: vi.fn() };
});

vi.mock('../src/components/roles/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readPlaces: () => Promise.resolve({ zones: new Map() }) };
});

vi.mock('@platform/email/campaigns/choice', () => ({
  campaignsOn: () => Promise.resolve(true),
  remindersOn: () => Promise.resolve(true),
  setCampaigns: () => Promise.resolve(),
}));

vi.mock('@platform/email/notifications', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    notificationsOf: () => Promise.resolve({ application_digest: true, contact_alert: true }),
    seasonDigestsOf: () => Promise.resolve(new Map()),
    setNotification: vi.fn(() => Promise.resolve()),
    setSeasonDigest: vi.fn(() => Promise.resolve()),
  };
});

const ME = '5ca1e001-0000-4000-8000-000000000001';
const THEM = '5ca1e001-0000-4000-8000-000000000002';
const SOURCE = '5ca1e002-0000-4000-8000-000000000001';
const SEASON_A = '5ca1e000-0000-4000-8000-0000000000a1';
const SEASON_B = '5ca1e000-0000-4000-8000-0000000000b1';
const SEASON_OLD = '5ca1e000-0000-4000-8000-0000000000c1';
const PAGES = { requestId: 'example-request', page: '/admin/delegations' };

const SEASONS = [
  { id: SEASON_A, name: { en: 'Season A' }, state: 'preparation' },
  { id: SEASON_B, name: { en: 'Season B' }, state: 'preparation' },
  { id: SEASON_OLD, name: { en: 'Season Old' }, state: 'archived' },
];

/**
 * The transaction: `person_of_account` answers the delegate; a query that leaves archived seasons out
 * (as the notices page's does) answers without them.
 */
const CLIENT = {
  query: (text: string) => {
    if (text.includes('person_of_account')) return Promise.resolve({ rows: [{ id: THEM }] });
    const rows = text.includes("state <> 'archived'")
      ? SEASONS.filter((season) => season.state !== 'archived')
      : SEASONS;
    return Promise.resolve({ rows });
  },
} as unknown as pg.PoolClient;

function actor(): Actor {
  return {
    person: ME,
    secondFactor: true,
    assignments: [
      { role: 'coordinator', staff: true, scope: { type: 'org' }, grants: ROLE_GRANTS.coordinator },
    ],
  };
}

/** A pool the posts that are refused never reach. */
const NO_POOL: unknown = {};

function input(recent: boolean, overrides: { account?: boolean } = {}) {
  return {
    actor: actor(),
    pool: NO_POOL as pg.Pool,
    recent,
    findAccount: () =>
      Promise.resolve(
        overrides.account === false ? null : { sub: 'example-sub', secondFactor: true },
      ),
    takeToken: () => ({ allowed: true, retryAfterSeconds: 0 }),
  };
}

beforeEach(() => {
  vi.mocked(readDelegationSources).mockResolvedValue([
    {
      id: SOURCE,
      role: 'coordinator',
      scope: { type: 'org' },
      endsAt: null,
      permissions: ['money.view', 'tasks.manage'],
    },
  ]);
  vi.mocked(delegate).mockResolvedValue({
    id: SOURCE,
    active: true,
    startsAt: new Date(),
    endsAt: null,
  });
});

function form(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams({ action: 'delegate', email: 'person@example.org', ...fields });
}

describe('the delegation page refuses a post without a recent sign-in (actOnDelegation)', () => {
  test.each([
    ['delegate', form({ what: SOURCE })],
    ['revoke', new URLSearchParams({ action: 'revoke', id: SOURCE })],
  ])('a %s post with no recent sign-in is NotRecent and reaches nothing', async (_name, body) => {
    await expect(actOnDelegation(body, input(false))).rejects.toBeInstanceOf(NotRecent);
    expect(delegate).not.toHaveBeenCalled();
    expect(delegationRefusalOf(new NotRecent(), PAGES)).toEqual({
      kind: 'sentence',
      status: 403,
      key: 'delegations.refused.recent',
    });
  });

  test('the same posts with a recent sign-in are read (the control)', async () => {
    await expect(actOnDelegation(form({ what: SOURCE }), input(true))).resolves.toBe('delegate');
    const revoke = actOnDelegation(new URLSearchParams({ action: 'revoke', id: '' }), input(true));
    await expect(revoke).rejects.toBeInstanceOf(DelegationError);
  });
});

// docs/hardening.md, review H6, second round: the database's refusal of a delegation to a suspended person
// (0076) was drawn as a failure of the server.
describe('a delegation to a suspended person (delegationRefusalOf)', () => {
  test('is a conflict with its own sentence, not a failure', async () => {
    vi.mocked(delegate).mockRejectedValue(new DelegationError('suspended'));
    const refused = await actOnDelegation(form({ what: SOURCE }), input(true)).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(delegationRefusalOf(refused, PAGES)).toEqual({
      kind: 'sentence',
      status: 409,
      key: 'delegations.refused.suspended',
    });
  });

  test.each([
    ['en', 'suspended'],
    ['ro', 'suspendată'],
    ['es', 'suspendida'],
  ] as const)('has its sentence in %s', (locale, word) => {
    const sentence = translator(locale)('delegations.refused.suspended');
    expect(sentence).toContain(word);
    if (locale !== 'en') {
      expect(sentence).not.toBe(translator('en')('delegations.refused.suspended'));
    }
  });
});

describe("the field 'what' and the first day of a delegation (readDelegate)", () => {
  async function faultsOf(fields: Record<string, string>): Promise<string[]> {
    try {
      await actOnDelegation(form(fields), input(true));
    } catch (error) {
      if (error instanceof DelegationFaults) return [...error.faults.keys()];
      throw error;
    }
    return [];
  }

  test('a source id alone, and a source id with a permission of that source, are taken', async () => {
    expect(await faultsOf({ what: SOURCE })).toEqual([]);
    expect(await faultsOf({ what: `${SOURCE}:money.view` })).toEqual([]);
    expect(vi.mocked(delegate).mock.calls.map((call) => call[2].permission)).toEqual([
      null,
      'money.view',
    ]);
  });

  test('another id, an unknown permission and an empty field are faults of what', async () => {
    expect(await faultsOf({ what: SEASON_A })).toEqual(['what']);
    expect(await faultsOf({ what: `${SOURCE}:roles.define` })).toEqual(['what']);
    expect(await faultsOf({ what: `${SEASON_A}:money.view` })).toEqual(['what']);
    expect(await faultsOf({ what: '' })).toEqual(['what']);
    expect(delegate).not.toHaveBeenCalled();
  });

  test('a first day that has begun starts the delegation now; a later day starts at its beginning; a past day is a fault', async () => {
    const day = (offset: number): string =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    expect(await faultsOf({ what: SOURCE, start: day(0) })).toEqual([]);
    expect(vi.mocked(delegate).mock.calls[0]?.[2].startsAt).toBeNull();

    expect(await faultsOf({ what: SOURCE, start: day(2) })).toEqual([]);
    const later = vi.mocked(delegate).mock.calls[1]?.[2].startsAt;
    expect(later?.toISOString()).toBe(`${day(2)}T00:00:00.000Z`);

    expect(await faultsOf({ what: SOURCE, start: day(-1) })).toEqual(['start']);
    expect(delegate).toHaveBeenCalledTimes(2);
  });
});

describe('the seasons of the digest on the notices page (digestSeasons, choiceOf, switchNotice)', () => {
  const asSeasonACoordinator: Actor = {
    person: ME,
    secondFactor: true,
    assignments: [
      {
        role: 'coordinator',
        staff: true,
        scope: { type: 'season', id: SEASON_A },
        grants: ROLE_GRANTS.coordinator,
      },
    ],
  };

  beforeEach(() => {
    vi.mocked(readActor).mockResolvedValue(asSeasonACoordinator);
  });

  const withFactor = <T>(work: () => Promise<T>): Promise<T> =>
    withSessionFactor(() => Promise.resolve(true), work);

  test('lists the season the person reads applications in, and no archived season or season of others', async () => {
    const page = await withFactor(() => loadNotices(CLIENT, ME));
    expect(page.seasons.map((each) => each.id)).toEqual([SEASON_A]);
  });

  test('a person who reads every season is offered the open ones and not the archived one (the control)', async () => {
    vi.mocked(readActor).mockResolvedValue(actor());
    const page = await withFactor(() => loadNotices(CLIENT, ME));
    expect(page.seasons.map((each) => each.id)).toEqual([SEASON_A, SEASON_B]);
  });

  test('a post for another season, or an archived one, is UnknownAction; for the offered one it is taken', async () => {
    const post = (season: string) =>
      withFactor(() =>
        switchNotice(
          CLIENT,
          ME,
          new URLSearchParams({ kind: 'application_digest', enabled: 'false', season }),
        ),
      );
    await expect(post(SEASON_B)).rejects.toBeInstanceOf(UnknownAction);
    await expect(post(SEASON_OLD)).rejects.toBeInstanceOf(UnknownAction);
    await expect(post(SEASON_A)).resolves.toMatchObject({ season: SEASON_A, enabled: false });
  });

  test('a holder of applications.read only under a condition has no season of the digest', () => {
    const conditional: Actor = {
      ...asSeasonACoordinator,
      assignments: [
        {
          role: 'coordinator',
          staff: true,
          scope: { type: 'season', id: SEASON_A },
          grants: ROLE_GRANTS.coordinator.map((grant) =>
            grant.permission === 'applications.read'
              ? { ...grant, conditions: ['reason' as const] }
              : grant,
          ),
        },
      ],
    };
    expect(digestSeasonsOf(conditional, [SEASON_A, SEASON_B])).toEqual([]);
    expect(digestSeasonsOf(asSeasonACoordinator, [SEASON_A, SEASON_B])).toEqual([SEASON_A]);
  });
});
