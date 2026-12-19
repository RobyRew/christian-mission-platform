// Hardening review H2, P3-04.2 and P3-04.3 (docs/slices/P3-04.md, choice 9): the file of the money export and
// the pack of its photographs are made only for a season the reader reaches under `exports.money`, and an
// asked season out of that reach gives nothing (the route answers 404).
//
// They were made for a season chosen among those reached under `money.view`, which takes in the seasons of
// a team the reader leads: someone who exports season A and leads a team in season B was given B's file.
// And a season out of reach was answered with the featured season's file, recorded as its export.
//
// The transactions and the reads are stand-ins: each list of seasons answers by the permission it is read
// for. Every id and name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { AccessContext, Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { getAsset } from '@platform/media/assets';
import { listCategories } from '@platform/season/finance/categories';
import {
  listMoneySeasons,
  listMoneyTeams,
  type MoneySeason,
  moneyNames,
} from '@platform/season/finance/money';
import { askPack } from '@platform/season/finance/packs';
import { readReport, recordExport, type ReportData } from '@platform/season/finance/report';
import type pg from 'pg';

import {
  askPackFor,
  exportAskOf,
  type FileAsk,
  isFileAsk,
  makeExport,
} from '../src/components/finance/closing/export.ts';
import { loadExportForm } from '../src/components/finance/closing/load.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/season/finance/money', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listMoneySeasons: vi.fn(), listMoneyTeams: vi.fn(), moneyNames: vi.fn() };
});
vi.mock('@platform/season/finance/categories', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listCategories: vi.fn() };
});
vi.mock('@platform/season/finance/report', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readReport: vi.fn(), recordExport: vi.fn() };
});
vi.mock('@platform/season/finance/packs', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, askPack: vi.fn() };
});
vi.mock('@platform/media/assets', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getAsset: vi.fn() };
});

const POOL = {} as unknown as pg.Pool;
const CLIENT = { name: 'stand-in client' };

/** The season the reader exports. */
const EXPORTED: MoneySeason = {
  id: '5eed0304-0000-4000-8000-0000000000a1',
  slug: 'season-exported',
  name: { en: 'Exported season' },
  state: 'in_mission',
  featured: false,
};
/** A season whose money the reader views through a team they lead, and does not export; featured. */
const VIEWED_ONLY: MoneySeason = {
  id: '5eed0304-0000-4000-8000-0000000000b1',
  slug: 'season-viewed',
  name: { en: 'Viewed season' },
  state: 'in_mission',
  featured: true,
};
/** A season the reader reaches by neither. */
const OUT_OF_REACH = '5eed0304-0000-4000-8000-0000000000c1';

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

const READER = persona('treasurer of season A');

function reportOf(season: string): ReportData {
  return { season, ledger: [], photos: [], names: new Map() } as unknown as ReportData;
}

function fileAsk(season: string | null): FileAsk {
  const parameters = new URLSearchParams({ format: 'csv' });
  if (season !== null) parameters.set('season', season);
  const ask = exportAskOf(parameters);
  if (ask === undefined || !isFileAsk(ask)) throw new Error('the ask is no file');
  return ask;
}

beforeEach(() => {
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: { actor: AccessContext },
    work: (client: unknown) => Promise<unknown>,
  ) => work(CLIENT)) as unknown as typeof withContext);
  vi.mocked(listMoneySeasons).mockReset();
  vi.mocked(listMoneySeasons).mockImplementation((_client, permission) =>
    Promise.resolve(permission === 'exports.money' ? [EXPORTED] : [EXPORTED, VIEWED_ONLY]),
  );
  vi.mocked(listMoneyTeams).mockReset();
  vi.mocked(listMoneyTeams).mockResolvedValue([]);
  vi.mocked(moneyNames).mockReset();
  vi.mocked(moneyNames).mockResolvedValue(new Map());
  vi.mocked(listCategories).mockReset();
  vi.mocked(listCategories).mockResolvedValue([]);
  vi.mocked(readReport).mockReset();
  vi.mocked(readReport).mockImplementation((_client, season) => Promise.resolve(reportOf(season)));
  vi.mocked(recordExport).mockReset();
  vi.mocked(recordExport).mockResolvedValue(undefined);
  vi.mocked(askPack).mockReset();
  vi.mocked(askPack).mockResolvedValue('5eed0304-0000-4000-8000-0000000000f1');
  vi.mocked(getAsset).mockReset();
  vi.mocked(getAsset).mockResolvedValue(null);
});

describe('makeExport', () => {
  test('makes the file of a season the reader exports', async () => {
    const file = await makeExport(POOL, READER, fileAsk(EXPORTED.id), 'en');
    expect(file?.name).toMatch(/^money-season-exported-/);
    expect(readReport).toHaveBeenCalledWith(CLIENT, EXPORTED.id, expect.anything());
    expect(recordExport).toHaveBeenCalledTimes(1);
  });

  test('makes no file of a season the reader views under money.view and does not export', async () => {
    expect(await makeExport(POOL, READER, fileAsk(VIEWED_ONLY.id), 'en')).toBeUndefined();
    expect(readReport).not.toHaveBeenCalled();
    expect(recordExport).not.toHaveBeenCalled();
  });

  test('answers a season out of reach with nothing, not with another season’s file', async () => {
    expect(await makeExport(POOL, READER, fileAsk(OUT_OF_REACH), 'en')).toBeUndefined();
    expect(readReport).not.toHaveBeenCalled();
    expect(recordExport).not.toHaveBeenCalled();
  });

  test('an address with no season falls back among the seasons the reader exports', async () => {
    const file = await makeExport(POOL, READER, fileAsk(null), 'en');
    expect(file?.name).toMatch(/^money-season-exported-/);
  });
});

describe('askPackFor', () => {
  function packAsk(season: string): NonNullable<ReturnType<typeof exportAskOf>> {
    const ask = exportAskOf(new URLSearchParams({ format: 'zip', season }));
    if (ask === undefined) throw new Error('the ask is none');
    return ask;
  }

  test('asks a pack of a season the reader exports', async () => {
    expect(await askPackFor(POOL, READER, packAsk(EXPORTED.id), 'en')).toEqual({
      season: EXPORTED.id,
      pack: '5eed0304-0000-4000-8000-0000000000f1',
    });
  });

  test('asks no pack of a season the reader does not export, nor of one out of reach', async () => {
    expect(await askPackFor(POOL, READER, packAsk(VIEWED_ONLY.id), 'en')).toBeUndefined();
    expect(await askPackFor(POOL, READER, packAsk(OUT_OF_REACH), 'en')).toBeUndefined();
    expect(readReport).not.toHaveBeenCalled();
    expect(recordExport).not.toHaveBeenCalled();
    expect(askPack).not.toHaveBeenCalled();
  });
});

// The form of /admin/money/export offered the seasons reached under `money.view`, whose file is answered 404
// when the reader does not export them.
describe('loadExportForm', () => {
  test('offers the seasons the reader exports, not those they only view', async () => {
    const page = await loadExportForm(POOL, READER, null);
    expect(page.seasons.map((season) => season.id)).toEqual([EXPORTED.id]);
    expect(page.season?.id).toBe(EXPORTED.id);
    expect(listMoneyTeams).toHaveBeenCalledWith(CLIENT, EXPORTED.id);
  });

  test('a season the reader only views is not shown when the address names it', async () => {
    const page = await loadExportForm(POOL, READER, VIEWED_ONLY.id);
    expect(page.season?.id).toBe(EXPORTED.id);
    expect(listMoneyTeams).not.toHaveBeenCalledWith(CLIENT, VIEWED_ONLY.id);
  });
});
