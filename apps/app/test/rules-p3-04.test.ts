// The rules of P3-04 that live in the control panel and in the sheet package (docs/hardening.md, "The rules
// their builders named", P3-04): what the posts of the review queue and of the reconciliations ask of the
// reader, which forms a reconciliation draws, the names of the photographs of the export, the answers of the
// export file's route, and the writers of workbooks, ZIPs and PDFs. The sheet rules sit here, beside the
// export that calls them. The database and the reads of the season package are stand-ins; every id and name
// is invented.
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { Actor } from '@platform/core/access/authorize';
import { withContext } from '@platform/db/context';
import { getAsset } from '@platform/media/assets';
import { listCategories } from '@platform/season/finance/categories';
import { reviewExpense } from '@platform/season/finance/expenses';
import {
  listMoneySeasons,
  listMoneyTeams,
  type MoneySeason,
  moneyNames,
} from '@platform/season/finance/money';
import { askPack } from '@platform/season/finance/packs';
import {
  closeReconciliation,
  returnReconciliation,
  reviewReconciliation,
  type TeamLedger,
} from '@platform/season/finance/reconciliation';
import { readReport, recordExport, type ReportData } from '@platform/season/finance/report';
import { SheetError } from '@platform/sheet/formula';
import { glyphsOf, PAGE_HEIGHT, PAGE_WIDTH, writePdf } from '@platform/sheet/pdf';
import { type Sheet } from '@platform/sheet/sheet';
import { writeWorkbook, writeXlsx, writeZip } from '@platform/sheet/xlsx';
import type pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  performReconciliationAction,
  performReviewDecision,
} from '../src/components/finance/closing/actions.ts';
import { askPackFor, exportAskOf } from '../src/components/finance/closing/export.ts';
import { reconciliationChoices } from '../src/components/finance/closing/load.ts';
import { GET } from '../src/pages/admin/money/export/file.ts';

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
vi.mock('@platform/season/finance/expenses', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, reviewExpense: vi.fn() };
});
vi.mock('@platform/season/finance/reconciliation', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    reviewReconciliation: vi.fn(),
    closeReconciliation: vi.fn(),
    returnReconciliation: vi.fn(),
  };
});

const POOL = {} as unknown as pg.Pool;
const CLIENT = { name: 'stand-in client', query: () => Promise.resolve({ rows: [] }) };
const SEASON = '5eed0304-0000-4000-8000-0000000000a1';
const TEAM = '5eed0304-0000-4000-8000-0000000000c1';
const EXPENSE = '5eed0304-0000-4000-8000-0000000000e1';

const EXPORTED: MoneySeason = {
  id: SEASON,
  slug: 'season-exported',
  name: { en: 'Exported season' },
  state: 'in_mission',
  featured: true,
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

/** The permissions the contexts of the stand-in `withContext` were made for, in order. */
let purposes: (string | undefined)[];

beforeEach(() => {
  purposes = [];
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: { actor?: { purpose?: string } },
    work: (client: unknown) => Promise<unknown>,
  ) => {
    purposes.push(context.actor?.purpose);
    return work(CLIENT);
  }) as unknown as typeof withContext);
  vi.mocked(listMoneySeasons).mockReset();
  vi.mocked(listMoneySeasons).mockResolvedValue([EXPORTED]);
  vi.mocked(listMoneyTeams).mockReset();
  vi.mocked(listMoneyTeams).mockResolvedValue([]);
  vi.mocked(moneyNames).mockReset();
  vi.mocked(moneyNames).mockResolvedValue(new Map());
  vi.mocked(listCategories).mockReset();
  vi.mocked(listCategories).mockResolvedValue([]);
  vi.mocked(readReport).mockReset();
  vi.mocked(recordExport).mockReset();
  vi.mocked(recordExport).mockResolvedValue(undefined);
  vi.mocked(askPack).mockReset();
  vi.mocked(askPack).mockResolvedValue('5eed0304-0000-4000-8000-0000000000f1');
  vi.mocked(getAsset).mockReset();
  vi.mocked(getAsset).mockResolvedValue(null);
  vi.mocked(reviewExpense).mockReset();
  vi.mocked(reviewExpense).mockResolvedValue(undefined);
  for (const stand of [reviewReconciliation, closeReconciliation, returnReconciliation]) {
    vi.mocked(stand).mockReset();
    vi.mocked(stand).mockResolvedValue(undefined);
  }
});

/** The code and fields of the refusal `work` ends in, or null when it goes through. */
async function refusalOf(
  work: Promise<unknown>,
): Promise<{ code: string; fields: unknown } | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, fields } = error as { code?: string; fields?: unknown };
    return { code: String(code), fields };
  }
}

// ---------------------------------------------------------------------------------------------------------
// The posts
// ---------------------------------------------------------------------------------------------------------

describe('decisionOf/expectedOf refuse an unknown decision (invalid) and a missing version (stale)', () => {
  const form = (entries: Record<string, string>): URLSearchParams => new URLSearchParams(entries);

  test('a decision that is none is invalid on decision, and nothing is decided', async () => {
    for (const decision of ['approve', '', 'ACCEPTED']) {
      const refusal = await refusalOf(
        performReviewDecision(CLIENT, EXPENSE, form({ decision, expected: '2' })),
      );
      expect(refusal).toEqual({ code: 'invalid', fields: ['decision'] });
    }
    expect(reviewExpense).not.toHaveBeenCalled();
    const missing = await refusalOf(
      performReviewDecision(CLIENT, EXPENSE, form({ expected: '2' })),
    );
    expect(missing).toEqual({ code: 'invalid', fields: ['decision'] });
  });

  test.each([
    ['none', {}],
    ['blank', { expected: '' }],
    ['zero', { expected: '0' }],
    ['negative', { expected: '-1' }],
    ['a fraction', { expected: '1.5' }],
    ['a word', { expected: 'two' }],
  ])('a version that is %s is stale, and nothing is decided', async (_, entries) => {
    const refusal = await refusalOf(
      performReviewDecision(CLIENT, EXPENSE, form({ decision: 'accepted', ...entries })),
    );
    expect(refusal?.code).toBe('stale');
    expect(reviewExpense).not.toHaveBeenCalled();
  });

  test('a known decision with the version read is made, as the version and the note given', async () => {
    const done = await performReviewDecision(
      CLIENT,
      EXPENSE,
      form({ decision: 'queried', expected: '3', note: 'Example: which day?' }),
    );
    expect(done).toBe('review.queried');
    expect(reviewExpense).toHaveBeenCalledWith(CLIENT, {
      expense: EXPENSE,
      expected: 3,
      decision: 'queried',
      note: 'Example: which day?',
    });
  });
});

describe('performReconciliationAction acts under expenses.review / reconciliation.close per action', () => {
  const act = (actor: Actor, action: string, expected = '4'): Promise<string> =>
    performReconciliationAction(
      POOL,
      actor,
      TEAM,
      SEASON,
      new URLSearchParams({ action, expected, note: 'Example: count again' }),
    );

  test('review is made under expenses.review', async () => {
    expect(await act(persona('treasurer of the organisation'), 'reconcile.review')).toBe(
      'reconcile.review',
    );
    expect(purposes).toEqual(['expenses.review']);
    expect(reviewReconciliation).toHaveBeenCalledWith(CLIENT, {
      team: TEAM,
      expected: 4,
      note: 'Example: count again',
    });
  });

  test('close is made under reconciliation.close', async () => {
    expect(await act(persona('director'), 'reconcile.close')).toBe('reconcile.close');
    expect(purposes).toEqual(['reconciliation.close']);
    expect(closeReconciliation).toHaveBeenCalledWith(CLIENT, {
      team: TEAM,
      expected: 4,
      cash: null,
    });
  });

  // Migration 0097: the sheet that closes a team which gives cash back asks both, or neither where none comes back.
  test('close passes who received the cash that came back, and when, and refuses the half of it', async () => {
    const close = (fields: Record<string, string>): Promise<string> =>
      performReconciliationAction(
        POOL,
        persona('director'),
        TEAM,
        SEASON,
        new URLSearchParams({ action: 'reconcile.close', expected: '4', ...fields }),
      );
    const receiver = '5eed0304-0000-4000-8000-0000000000e1';
    await close({ receivedBy: receiver, receivedOn: '2027-08-20' });
    expect(closeReconciliation).toHaveBeenLastCalledWith(CLIENT, {
      team: TEAM,
      expected: 4,
      cash: { by: receiver, on: '2027-08-20' },
    });
    vi.mocked(closeReconciliation).mockClear();
    for (const [fields, wanted] of [
      [{ receivedBy: '', receivedOn: '' }, ['receivedBy', 'receivedOn']],
      [{ receivedBy: receiver, receivedOn: '' }, ['receivedOn']],
      [{ receivedBy: 'nobody', receivedOn: '2027-08-20' }, ['receivedBy']],
      [{ receivedOn: '2027-02-30', receivedBy: receiver }, ['receivedOn']],
    ] as const) {
      expect(await refusalOf(close(fields))).toEqual({ code: 'invalid', fields: wanted });
    }
    expect(closeReconciliation).not.toHaveBeenCalled();
  });

  test('send back is made under expenses.review for one who holds it plainly, else under reconciliation.close', async () => {
    await act(persona('treasurer of the organisation'), 'reconcile.return');
    await act(persona('director'), 'reconcile.return');
    expect(purposes).toEqual(['expenses.review', 'reconciliation.close']);
    expect(returnReconciliation).toHaveBeenCalledTimes(2);
  });

  test('an action that is none is invalid on action, and a missing version is stale', async () => {
    expect(await refusalOf(act(persona('director'), 'reconcile.erase'))).toEqual({
      code: 'invalid',
      fields: ['action'],
    });
    expect((await refusalOf(act(persona('director'), 'reconcile.close', '')))?.code).toBe('stale');
    expect(closeReconciliation).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// The forms drawn
// ---------------------------------------------------------------------------------------------------------

describe('reconciliationChoices draws review/close/return only in the right state and never for the confirmer', () => {
  const CONFIRMER = '5eed0304-0000-4000-8000-0000000000d1';
  const READER = '5eed0304-0000-4000-8000-0000000000d2';

  function ledger(state: 'confirmed' | 'reviewed' | 'returned' | 'closed' | null): TeamLedger {
    return {
      team: TEAM,
      live: [],
      pending: 0,
      waiting: [],
      reconciliation:
        state === null
          ? null
          : {
              team: TEAM,
              season: SEASON,
              state,
              figures: [],
              confirmedBy: CONFIRMER,
              confirmedAt: new Date('2026-07-20T10:00:00Z'),
              reviewedBy: null,
              reviewedAt: null,
              returnedBy: null,
              returnedAt: null,
              closedBy: null,
              closedAt: null,
              cashReceivedBy: null,
              cashReceivedOn: null,
              note: null,
              version: 1,
            },
    };
  }

  const both = { review: true, close: true, open: true };

  test.each([
    ['confirmed', { canReview: true, canClose: false, canReturn: true }],
    ['reviewed', { canReview: false, canClose: true, canReturn: true }],
    ['returned', { canReview: false, canClose: false, canReturn: false }],
    ['closed', { canReview: false, canClose: false, canReturn: false }],
    [null, { canReview: false, canClose: false, canReturn: false }],
  ] as const)('in the state %s, for a reader who reviews and closes', (state, wanted) => {
    expect(reconciliationChoices(ledger(state), READER, both)).toEqual(wanted);
  });

  test('never for the person who confirmed it', () => {
    for (const state of ['confirmed', 'reviewed'] as const) {
      expect(reconciliationChoices(ledger(state), CONFIRMER, both)).toEqual({
        canReview: false,
        canClose: false,
        canReturn: false,
      });
    }
  });

  test('each form follows the reader’s own way, and none when the season is not open', () => {
    expect(
      reconciliationChoices(ledger('confirmed'), READER, {
        review: false,
        close: true,
        open: true,
      }),
    ).toEqual({
      canReview: false,
      canClose: false,
      canReturn: true,
    });
    expect(
      reconciliationChoices(ledger('reviewed'), READER, { review: true, close: false, open: true }),
    ).toEqual({
      canReview: false,
      canClose: false,
      canReturn: true,
    });
    expect(
      reconciliationChoices(ledger('reviewed'), READER, {
        review: false,
        close: false,
        open: true,
      }),
    ).toEqual({
      canReview: false,
      canClose: false,
      canReturn: false,
    });
    expect(reconciliationChoices(ledger('confirmed'), READER, { ...both, open: false })).toEqual({
      canReview: false,
      canClose: false,
      canReturn: false,
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The export: names of photographs, the ask, the file's route
// ---------------------------------------------------------------------------------------------------------

/** A ledger row of an expense of Example Hill, as the names of photographs read it. */
function rowOf(id: string, merchant: string | null): unknown {
  return {
    expense: {
      id,
      team: null,
      current: { spentOn: '2026-07-10', merchant, money: { amountMinor: 1250, currency: 'EUR' } },
    },
    rate: null,
    photos: 0,
  };
}

describe('namedPhotos makes names unique', () => {
  test('two expenses that give one name, and two photographs of one expense, get four names', async () => {
    vi.mocked(readReport).mockResolvedValue({
      season: SEASON,
      filter: {},
      teams: [],
      categories: [],
      names: new Map(),
      ledger: [rowOf('e-one', 'Example Shop'), rowOf('e-two', 'Example Shop')],
      photos: [
        { id: 'p1', expense: 'e-one', asset: 'a1', kind: 'image' },
        { id: 'p2', expense: 'e-two', asset: 'a2', kind: 'image' },
        { id: 'p3', expense: 'e-one', asset: 'a3', kind: 'pdf' },
        { id: 'p4', expense: 'e-two', asset: 'a4', kind: 'image' },
        { id: 'p5', expense: 'e-unknown', asset: 'a5', kind: 'image' },
      ],
    } as unknown as ReportData);
    const ask = exportAskOf(new URLSearchParams({ format: 'zip', season: SEASON }));
    if (ask === undefined) throw new Error('the ask is none');
    expect(await askPackFor(POOL, persona('treasurer of the organisation'), ask, 'en')).toEqual({
      season: SEASON,
      pack: '5eed0304-0000-4000-8000-0000000000f1',
    });
    const [, given] = vi.mocked(askPack).mock.calls[0] ?? [];
    const names = given?.manifest.entries.map((entry) => entry.name) ?? [];
    // The pot's name is the folder of the season's own; a photograph of an expense no row has is left out.
    // The second expense's first photograph is named as the first expense's is, so it takes the next number.
    expect(names).toEqual([
      'season/2026-07-10_Example-Shop_12.50-EUR_1.webp',
      'season/2026-07-10_Example-Shop_12.50-EUR_2.webp',
      'season/2026-07-10_Example-Shop_12.50-EUR_2.pdf',
      'season/2026-07-10_Example-Shop_12.50-EUR_3.webp',
    ]);
    expect(new Set(names).size).toBe(4);
    for (const name of names) expect(name).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe('exportAskOf refuses an unknown format (400); a season out of reach gives 404', () => {
  test('a format that is none gives no ask; the formats of the export, and none named, give one', () => {
    expect(exportAskOf(new URLSearchParams({ format: 'docx' }))).toBeUndefined();
    expect(exportAskOf(new URLSearchParams({ format: '' }))).toBeUndefined();
    for (const format of ['xlsx', 'csv', 'pdf', 'zip']) {
      expect(exportAskOf(new URLSearchParams({ format }))?.format).toBe(format);
    }
    expect(exportAskOf(new URLSearchParams())?.format).toBe('xlsx');
  });

  function ask(search: string) {
    const url = new URL(`https://app.example.org/admin/money/export/file${search}`);
    const context = {
      locals: {
        access: { actor: persona('treasurer of the organisation') },
        requestId: 'example-request',
        services: () => ({ pool: POOL }),
      },
      url,
      request: new Request(url),
      cookies: { get: () => undefined },
    };
    return GET(context as never);
  }

  test('the route answers 400 for a format that is none, with no read of the money', async () => {
    expect((await ask('?format=docx')).status).toBe(400);
    expect(readReport).not.toHaveBeenCalled();
  });

  test('the route answers 404 for a season out of reach, 200 and an attachment for one in reach', async () => {
    vi.mocked(readReport).mockImplementation((_client, season) =>
      Promise.resolve({
        season,
        filter: {},
        ledger: [],
        photos: [],
        names: new Map(),
      } as unknown as ReportData),
    );
    const out = await ask('?format=csv&season=5eed0304-0000-4000-8000-0000000000ff');
    expect(out.status).toBe(404);
    expect(readReport).not.toHaveBeenCalled();
    const inReach = await ask(`?format=csv&season=${SEASON}`);
    expect(inReach.status).toBe(200);
    expect(inReach.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="money-season-exported-/,
    );
  });

  test('a pack is asked on the packs page, not made in the request', async () => {
    const out = await ask(`?format=zip&season=${SEASON}`);
    expect(out.status).toBe(303);
    expect(out.headers.get('Location')).toMatch(/^\/admin\/money\/export\/packs\?/);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The sheet package
// ---------------------------------------------------------------------------------------------------------

const SHEET: Sheet = {
  name: 'Example',
  columns: [{ header: 'Item', width: 12 }],
  rows: [[{ type: 'text', value: 'One' }]],
};

function reasonOf(work: () => unknown): string | null {
  try {
    work();
    return null;
  } catch (error) {
    if (error instanceof SheetError) return error.reason;
    throw error;
  }
}

describe('writeWorkbook([sheet]) is the bytes of writeXlsx; it refuses no sheets and duplicate names', () => {
  test('one sheet is written as writeXlsx writes it, and two sheets are written in their order', () => {
    expect(Buffer.from(writeWorkbook([SHEET])).equals(Buffer.from(writeXlsx(SHEET)))).toBe(true);
    const two = writeWorkbook([SHEET, { ...SHEET, name: 'Second' }]);
    expect(Buffer.from(two).includes(Buffer.from('xl/worksheets/sheet2.xml'))).toBe(true);
    expect(Buffer.from(writeXlsx(SHEET)).includes(Buffer.from('xl/worksheets/sheet2.xml'))).toBe(
      false,
    );
  });

  test('no sheet is refused, and so are two of one name, however the letters are cased', () => {
    expect(reasonOf(() => writeWorkbook([]))).toBe('name');
    expect(reasonOf(() => writeWorkbook([SHEET, { ...SHEET }]))).toBe('name');
    expect(reasonOf(() => writeWorkbook([SHEET, { ...SHEET, name: 'EXAMPLE' }]))).toBe('name');
    expect(reasonOf(() => writeWorkbook([SHEET, { ...SHEET, name: 'Other' }]))).toBeNull();
  });
});

describe('writeZip refuses non-ASCII, absolute and .. names', () => {
  const bytes = new Uint8Array([1, 2, 3]);

  test('a plain name, one in a folder, and one with a space go in', () => {
    for (const name of ['a.txt', 'team/day_shop_1.50-EUR_1.webp', 'a b.txt']) {
      expect(reasonOf(() => writeZip([[name, bytes]]))).toBeNull();
    }
    expect(
      Buffer.from(writeZip([['a.txt', bytes]]))
        .subarray(0, 2)
        .toString('latin1'),
    ).toBe('PK');
  });

  test.each([
    ['non-ASCII', 'Săptămâna/a.txt'],
    ['absolute', '/etc/a.txt'],
    ['with a .. part', 'team/../a.txt'],
    ['a name that is only ..', '../a.txt'],
    ['with a backslash', 'team\\a.txt'],
    ['empty', ''],
  ])('refuses a name that is %s, and writes nothing of the others', (_, name) => {
    expect(
      reasonOf(() =>
        writeZip([
          ['fine.txt', bytes],
          [name, bytes],
        ]),
      ),
    ).toBe('name');
  });
});

describe('writePdf’s xref offsets point at each object', () => {
  const bytes = Buffer.from(
    writePdf(
      [
        { items: [{ kind: 'text', x: 56, y: 72, text: 'Example 1 234,50', size: 11 }] },
        { items: [{ kind: 'text', x: 56, y: 72, text: 'Second page', size: 11, bold: true }] },
      ],
      { title: 'Example' },
    ),
  );
  const text = bytes.toString('latin1');

  test('startxref points at the table, and each entry at the head of its object', () => {
    const start = Number(/startxref\n(\d+)\n%%EOF/.exec(text)?.[1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    const [, count] = /xref\n0 (\d+)\n/.exec(text.slice(start)) ?? [];
    const entries = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) =>
      Number(match[1]),
    );
    expect(entries).toHaveLength(Number(count) - 1);
    // Catalogue, pages, information, five objects for each of the two fonts, two for each of the two pages.
    expect(entries).toHaveLength(3 + 10 + 4);
    for (const [index, at] of entries.entries()) {
      expect(text.slice(at, at + `${String(index + 1)} 0 obj\n`.length)).toBe(
        `${String(index + 1)} 0 obj\n`,
      );
    }
  });

  test('the page is A4', () => {
    expect(text).toContain(`/MediaBox [0 0 ${String(PAGE_WIDTH)} ${String(PAGE_HEIGHT)}]`);
  });
});

describe('text is drawn with the marks it has, folded where the font has none, and number-format spaces kept', () => {
  test('a letter the font lacks is drawn as its bare letter, and one with no bare letter as ?', () => {
    expect(glyphsOf('Ǻ').map((glyph) => glyph.text)).toEqual(['A']);
    expect(glyphsOf('日').map((glyph) => glyph.text)).toEqual(['?']);
  });

  test('the no-break and narrow no-break spaces of a number format are drawn as spaces, not as ?', () => {
    const drawn = glyphsOf('1 234 567').map((glyph) => glyph.text);
    expect(drawn).not.toContain('?');
    expect(drawn).toHaveLength(9);
  });
});
