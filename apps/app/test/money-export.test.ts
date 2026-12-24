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
import type { LedgerLine, TeamLedger } from '@platform/season/finance/reconciliation';
import { readReport, recordExport, type ReportData } from '@platform/season/finance/report';
import type { Figures } from '@platform/season/finance/summary';
import { writePdf } from '@platform/sheet/pdf';
import { writeWorkbook } from '@platform/sheet/xlsx';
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
vi.mock('@platform/sheet/pdf', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, writePdf: vi.fn(() => new Uint8Array()) };
});
vi.mock('@platform/sheet/xlsx', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, writeWorkbook: vi.fn(() => new Uint8Array()) };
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

function fileAsk(season: string | null, format = 'csv'): FileAsk {
  const parameters = new URLSearchParams({ format });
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

describe('the figures of a season in which a team still waits', () => {
  const line: LedgerLine = {
    currency: 'MDL',
    handed: 0,
    advance: 125_050,
    own: 0,
    other: 0,
    balance: -125_050,
  };
  const ledger = (team: string, values: Partial<TeamLedger>): TeamLedger => ({
    team,
    live: [line],
    pending: 0,
    waiting: [],
    reconciliation: null,
    ...values,
  });
  const spent = (
    team: string | null,
    amounts: Record<string, number>,
    { currency, allocationMinor }: { currency: 'USD' | 'MDL'; allocationMinor: number } = {
      currency: 'USD',
      allocationMinor: 100_000,
    },
  ): Figures => ({
    team,
    allocationMinor,
    advances: [],
    unconfirmed: 0,
    flagged: 0,
    spending: Object.entries(amounts).map(([state, amountMinor]) => ({
      state: state as Figures['spending'][number]['state'],
      count: 1,
      unrated: 0,
      money: { amountMinor, currency },
      base: { amountMinor, currency },
    })),
  });
  /** What each page of the last PDF says, line by line. */
  const pagesSaid = (): string[][] =>
    (vi.mocked(writePdf).mock.calls.at(-1)?.[0] ?? []).map((page) =>
      page.items.flatMap((item) =>
        item.kind === 'text' ? [item.text.replaceAll('\u00a0', ' ')] : [],
      ),
    );
  let report: ReportData;

  beforeEach(() => {
    vi.mocked(writePdf).mockClear();
    vi.mocked(writeWorkbook).mockClear();
    report = {
      season: EXPORTED.id,
      filter: {},
      budget: {
        budget: { currency: 'USD', totalMinor: 1_200_000 },
        lines: [],
        allocations: [],
        allocatedMinor: 0,
        linedMinor: 0,
      },
      teams: [
        { id: 'north', name: 'Example North' },
        { id: 'south', name: 'Example South' },
      ],
      figures: {
        teams: [spent('north', { submitted: 9_124, queried: 1_829 }), spent('south', {})],
        pot: spent(null, {}),
      },
      categories: [],
      names: new Map(),
      ledger: [],
      photos: [],
      rates: [],
      ledgers: [
        ledger('north', {
          pending: 5,
          waiting: [{ currency: 'MDL', cash: 800_000, expenses: 125_150 }],
        }),
        ledger('south', {}),
      ],
      income: [],
    } as unknown as ReportData;
    vi.mocked(readReport).mockResolvedValue(report);
  });

  test('the table of the teams cuts no amount, with a question open and a hundred thousand lei', async () => {
    const lei = { currency: 'MDL', allocationMinor: 10_000_000 } as const;
    vi.mocked(readReport).mockResolvedValue({
      ...report,
      budget: { ...report.budget, budget: { currency: 'MDL', totalMinor: 20_000_000 } },
      figures: {
        teams: [
          spent('north', { queried: 100 }, lei),
          spent('south', { accepted: 20_000_000 }, lei),
        ],
        pot: spent(null, {}, lei),
      },
    } as unknown as ReportData);
    await makeExport(POOL, READER, fileAsk(EXPORTED.id, 'pdf'), 'en');
    const table = pagesSaid()[1] ?? [];
    expect(table).toEqual(
      expect.arrayContaining([
        'MDL 100,000.00',
        'MDL 200,000.00',
        '-MDL 100,000.00',
        'MDL 99,999.00',
      ]),
    );
    expect(table.filter((each) => each.endsWith('…'))).toEqual([]);
  });

  test('the page to sign says who owes whom only of the team with nothing waiting', async () => {
    await makeExport(POOL, READER, fileAsk(EXPORTED.id, 'pdf'), 'en');
    const said = pagesSaid();
    const [, , waits, decided] = said;
    expect(waits).toContain('Reconciliation of Example North');
    expect(waits).toContain('Handed, not yet confirmed: MDL 8,000.00');
    expect(waits).toContain('If confirmed and accepted: MDL 5,498.00 to return');
    expect(waits?.join(' ')).not.toMatch(/Owed to the leader|Cash to return|-MDL/);
    expect(decided).toContain('Owed to the leader: MDL 1,250.50');
    // The table of the teams, on the page before them, has the two states apart.
    expect(said[1]).toEqual(
      expect.arrayContaining(['To review', 'Question asked', '$91.24', '$18.29']),
    );
  });

  test('the workbook leaves the balance empty until then, and has a column for each state', async () => {
    await makeExport(POOL, READER, fileAsk(EXPORTED.id, 'xlsx'), 'en');
    const [sheets] = vi.mocked(writeWorkbook).mock.calls[0] ?? [];
    const teams = (sheets ?? []).find((sheet) => sheet.name === 'By team');
    expect(teams?.columns.map((column) => column.header)).toEqual([
      'Team',
      'Allocation',
      'Currency',
      'Accepted',
      'To review',
      'Question asked',
      'Left',
      'Reconciliation',
      'Balance',
    ]);
    const values = (teams?.rows ?? []).map((row) => row.map((cell) => cell?.value ?? null));
    expect(values[0]?.slice(3)).toEqual([0, 91.24, 18.29, 890.47, '5 still waiting', null]);
    expect(String(values[1]?.at(-1)).replaceAll('\u00a0', ' ')).toBe('-MDL 1,250.50');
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
