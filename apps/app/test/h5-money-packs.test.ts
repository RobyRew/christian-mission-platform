// Hardening review H5, P4-09.1 (docs/slices/P4-09.md, choice 4): the list of a season's packs of receipt
// photographs, who asked each, and the download of a ready one are given only to a reader who both exports
// the season's money (`exports.money` in reach) and views it (`money.view` in reach), as `makeExport` and
// `askPackFor` ask before a file or a pack. Anyone else is answered as for a season they do not reach.
//
// They asked `exports.money` alone: a Treasurer's delegate given that one permission for a season, who may
// neither ask a pack nor make the file, listed who asked each pack and downloaded every ready ZIP of it.
//
// The actors are built as the access code builds them, a delegation keeping only its one permission of the
// role. The transactions and the reads are stand-ins: each transaction runs at once, and each list of
// seasons answers by the context the transaction was opened with, as the database's reach does. Every id
// and name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { AccessContext, Actor } from '@platform/core/access/authorize';
import { ROLES } from '@platform/core/access/catalogue';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { withContext } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import { FinanceError } from '@platform/season/finance/errors';
import { listMoneySeasons, type MoneySeason } from '@platform/season/finance/money';
import {
  listPacks,
  packAskers,
  type PackRow,
  packSeason,
  packToDownload,
} from '@platform/season/finance/packs';
import type pg from 'pg';

import { loadPacks, packDownload } from '../src/components/finance/closing/packs.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/db/records', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, recordAccess: vi.fn() };
});
vi.mock('@platform/season/finance/money', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listMoneySeasons: vi.fn() };
});
vi.mock('@platform/season/finance/packs', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listPacks: vi.fn(),
    packAskers: vi.fn(),
    packSeason: vi.fn(),
    packToDownload: vi.fn(),
  };
});

const POOL = {} as unknown as pg.Pool;
const CLIENT = { name: 'stand-in client' };

const SEASON_A: MoneySeason = {
  id: PLACES.seasonA,
  slug: 'season-a',
  name: { en: 'Season A' },
  state: 'in_mission',
  featured: true,
};

const PACK: PackRow & { file: string } = {
  id: '5eed0409-0000-4000-8000-0000000000a1',
  season: SEASON_A.id,
  askedBy: '5ca1e001-0000-4000-8000-000000000008',
  askedAt: new Date('2026-12-01T10:00:00Z'),
  expiresAt: new Date('2026-12-08T10:00:00Z'),
  state: 'ready',
  filter: {},
  name: 'money-season-a-2026-12-01.zip',
  photos: 3,
  startedAt: new Date('2026-12-01T10:00:01Z'),
  madeAt: new Date('2026-12-01T10:00:05Z'),
  size: 2048,
  missing: 0,
  file: 'exports/money/5eed0409-0000-4000-8000-0000000000a1.zip',
};

/** The Treasurer of season A, who holds both permissions there. */
const TREASURER = ((): Actor => {
  const who = PERSONAS.find((each) => each.name === 'treasurer of season A');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no treasurer of season A');
  return actor;
})();

/** A delegate of the Treasurer given `exports.money` alone for season A. */
const DELEGATE: Actor = {
  person: '5ca1e0ff-0000-4000-8000-0000000000d1',
  secondFactor: true,
  assignments: [
    {
      role: 'treasurer',
      staff: ROLES.treasurer.staff,
      scope: { type: 'season', id: PLACES.seasonA },
      grants: ROLE_GRANTS.treasurer.filter((grant) => grant.permission === 'exports.money'),
      delegated: 'exports.money',
    },
  ],
};

/** The context of the transaction the stand-in runs now. */
let current: AccessContext | undefined;

beforeEach(() => {
  current = undefined;
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: { actor: AccessContext },
    work: (client: unknown) => Promise<unknown>,
  ) => {
    current = context.actor;
    return work(CLIENT);
  }) as unknown as typeof withContext);
  // Season A is listed for a permission when the context was made for it and reaches the season.
  vi.mocked(listMoneySeasons).mockReset();
  vi.mocked(listMoneySeasons).mockImplementation((_client, permission) =>
    Promise.resolve(
      current?.purpose === permission &&
        (current.permissions.includes(permission) || current.seasons.includes(SEASON_A.id))
        ? [SEASON_A]
        : [],
    ),
  );
  vi.mocked(listPacks).mockReset();
  vi.mocked(listPacks).mockResolvedValue([PACK]);
  vi.mocked(packAskers).mockReset();
  vi.mocked(packAskers).mockResolvedValue(
    new Map([[PACK.askedBy, { givenName: 'Avery', familyName: 'Example' }]]),
  );
  vi.mocked(packSeason).mockReset();
  vi.mocked(packSeason).mockResolvedValue(SEASON_A.id);
  vi.mocked(packToDownload).mockReset();
  vi.mocked(packToDownload).mockResolvedValue(PACK);
  vi.mocked(recordAccess).mockReset();
  vi.mocked(recordAccess).mockResolvedValue(undefined);
});

describe('loadPacks', () => {
  test('gives the Treasurer of the season its packs and who asked them', async () => {
    const page = await loadPacks(POOL, TREASURER, SEASON_A.id);
    expect(page.season?.id).toBe(SEASON_A.id);
    expect(page.packs).toEqual([PACK]);
    expect(page.askers.size).toBe(1);
  });

  test('gives a delegate who holds exports.money alone for the season no season, pack or asker', async () => {
    const page = await loadPacks(POOL, DELEGATE, SEASON_A.id);
    expect(page.season).toBeUndefined();
    expect(page.seasons).toEqual([]);
    expect(page.packs).toEqual([]);
    expect(page.askers.size).toBe(0);
    expect(listPacks).not.toHaveBeenCalled();
    expect(packAskers).not.toHaveBeenCalled();
  });
});

describe('packDownload', () => {
  test('gives the Treasurer of the season a ready pack, recorded as an export', async () => {
    await expect(packDownload(POOL, TREASURER, PACK.id)).resolves.toEqual(PACK);
    expect(recordAccess).toHaveBeenCalledTimes(1);
  });

  test('refuses a delegate who holds exports.money alone for the season as an unknown pack', async () => {
    const download = packDownload(POOL, DELEGATE, PACK.id);
    await expect(download).rejects.toBeInstanceOf(FinanceError);
    await expect(download).rejects.toMatchObject({ code: 'not_found' });
    expect(packToDownload).not.toHaveBeenCalled();
    expect(recordAccess).not.toHaveBeenCalled();
  });

  test('refuses the delegate a pack that is not ready as an unknown one, not as one not ready', async () => {
    vi.mocked(packToDownload).mockRejectedValue(new FinanceError('state'));
    await expect(packDownload(POOL, DELEGATE, PACK.id)).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
