// P4-09, the app's side of the export pack (docs/hardening.md, "The rules their builders named"): the file
// route answers format=zip with a 303 to the packs page and the same query; `askPackFor` records the zip
// export under money.view and writes the pack under exports.money, and a season out of reach is refused
// as not_found; a download is recorded as an export naming the season, the format and the pack.
//
// The transactions and the reads are stand-ins: each transaction runs at once and notes the purpose it was
// opened for, and each list of seasons answers by that purpose, as the database's reach does. Every id and
// name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { AccessContext, Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import { getAsset } from '@platform/media/assets';
import { listMoneySeasons, type MoneySeason } from '@platform/season/finance/money';
import { askPack, type PackRow, packSeason, packToDownload } from '@platform/season/finance/packs';
import { readReport, recordExport, type ReportData } from '@platform/season/finance/report';
import type pg from 'pg';

import { performAskPack, packDownload } from '../src/components/finance/closing/packs.ts';
import { GET } from '../src/pages/admin/money/export/file.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/db/records', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, recordAccess: vi.fn() };
});
vi.mock('@platform/media/assets', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getAsset: vi.fn() };
});
vi.mock('@platform/season/finance/money', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listMoneySeasons: vi.fn() };
});
vi.mock('@platform/season/finance/report', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readReport: vi.fn(), recordExport: vi.fn() };
});
vi.mock('@platform/season/finance/packs', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, askPack: vi.fn(), packSeason: vi.fn(), packToDownload: vi.fn() };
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
const OUT_OF_REACH = '5eed0409-0000-4000-8000-0000000000c1';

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

const TREASURER = ((): Actor => {
  const who = PERSONAS.find((each) => each.name === 'treasurer of season A');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no treasurer of season A');
  return { ...actor, secondFactor: true };
})();

/** The purpose of the transaction the stand-in runs now, and what each call under it noted. */
let current: AccessContext | undefined;
let log: string[];

beforeEach(() => {
  current = undefined;
  log = [];
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: { actor: AccessContext },
    work: (client: unknown) => Promise<unknown>,
  ) => {
    current = context.actor;
    return work(CLIENT);
  }) as unknown as typeof withContext);
  vi.mocked(listMoneySeasons).mockReset();
  vi.mocked(listMoneySeasons).mockImplementation((_client, permission) =>
    Promise.resolve(
      current?.purpose === permission &&
        (current.permissions.includes(permission) || current.seasons.includes(SEASON_A.id))
        ? [SEASON_A]
        : [],
    ),
  );
  vi.mocked(readReport).mockReset();
  vi.mocked(readReport).mockImplementation((_client, season) =>
    Promise.resolve({ season, ledger: [], photos: [], names: new Map() } as unknown as ReportData),
  );
  vi.mocked(recordExport).mockReset();
  vi.mocked(recordExport).mockImplementation((_client, _report, format) => {
    log.push(`${current?.purpose ?? ''}:record:${format}`);
    return Promise.resolve();
  });
  vi.mocked(askPack).mockReset();
  vi.mocked(askPack).mockImplementation((_client, input) => {
    log.push(`${current?.purpose ?? ''}:ask:${input.season}`);
    return Promise.resolve('5eed0409-0000-4000-8000-0000000000f1');
  });
  vi.mocked(getAsset).mockReset();
  vi.mocked(getAsset).mockResolvedValue(null);
  vi.mocked(packSeason).mockReset();
  vi.mocked(packSeason).mockResolvedValue(SEASON_A.id);
  vi.mocked(packToDownload).mockReset();
  vi.mocked(packToDownload).mockResolvedValue(PACK);
  vi.mocked(recordAccess).mockReset();
  vi.mocked(recordAccess).mockImplementation(() => {
    log.push(`${current?.purpose ?? ''}:access`);
    return Promise.resolve();
  });
});

type RouteContext = Parameters<typeof GET>[0];

function request(query: string): RouteContext {
  const url = new URL(`https://app.example.org/admin/money/export/file?${query}`);
  return {
    locals: { access: { actor: TREASURER }, services: () => ({ pool: POOL }), requestId: 'r1' },
    url,
    cookies: { get: () => undefined },
    request: new Request(url),
  } as unknown as RouteContext;
}

describe('the file route', () => {
  test('answers format=zip with a 303 to the packs page with the same query, and reads nothing', async () => {
    const query = `format=zip&season=${SEASON_A.id}&separator=semicolon`;
    const response = await GET(request(query));
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(`/admin/money/export/packs?${query}`);
    expect(listMoneySeasons).not.toHaveBeenCalled();
    // The controls: another format is not sent to the packs, and a format that is none is 400.
    const file = await GET(request(`format=csv&season=${OUT_OF_REACH}`));
    expect(file.status).toBe(404);
    expect(file.headers.get('Location')).toBeNull();
    expect((await GET(request('format=exe'))).status).toBe(400);
  });
});

describe('asking a pack', () => {
  test('records the zip export under money.view and writes the pack under exports.money, and refuses a season out of reach as not_found', async () => {
    const asked = await performAskPack(
      POOL,
      TREASURER,
      new URLSearchParams({ season: SEASON_A.id }),
      'en',
    );
    expect(asked).toBe(SEASON_A.id);
    expect(log).toEqual(['money.view:record:zip', `exports.money:ask:${SEASON_A.id}`]);

    log.length = 0;
    await expect(
      performAskPack(POOL, TREASURER, new URLSearchParams({ season: OUT_OF_REACH }), 'en'),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(log).toEqual([]);
    expect(askPack).toHaveBeenCalledTimes(1);
  });
});

describe('downloading a pack', () => {
  test('records an export of the season’s expenses naming the season, the format zip and the pack', async () => {
    await expect(packDownload(POOL, TREASURER, PACK.id)).resolves.toEqual(PACK);
    expect(recordAccess).toHaveBeenCalledWith(CLIENT, {
      kind: 'export',
      subject: 'expense',
      filter: { season_id: SEASON_A.id, format: 'zip', pack_id: PACK.id },
      rowCount: PACK.photos,
    });
    expect(log).toEqual(['exports.money:access']);
  });
});
