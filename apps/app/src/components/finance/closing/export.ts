/**
 * The file of the export pack (docs/slices/P3-04.md; FIN-13): the season and the filter of the expense list
 * (the slice's choice 10), the ledger's columns and the format, all in the address, read under `money.view`
 * (choice 9) and recorded as an export in the same transaction. The season is one the reader reaches under
 * `exports.money` (`exportedSeason`); a season asked out of that reach gives nothing, which the route answers
 * 404. The words are the reader's language; the cells are neutralised by `packages/sheet`.
 *
 * - `xlsx`: a workbook of six sheets: Summary, Ledger, By team, By category, Rates, Receipt index.
 * - `csv`: the ledger, separated by `,` or, with `?separator=semicolon`, by `;`.
 * - `pdf`: a cover, the season summary, and one reconciliation page per team with signature lines.
 * - `zip`: the photographs of the ledger's expenses, each image as its largest WebP copy (no metadata) and a
 *   PDF as itself (choice 12), with the receipt index as CSV. Since docs/slices/P4-09.md it is a pack the
 *   worker makes: `askPackFor` reads the same scope under `money.view`, records the export and writes the
 *   pack's list of files under `exports.money`; the request holds no photograph.
 */
import type { Actor } from '@platform/core/access/authorize';
import { getAsset, type MediaAsset, originalKey, variantKey } from '@platform/media/assets';
import { type Category, categoryName } from '@platform/season/finance/categories';
import {
  expenseFilterOf,
  expenseFilterParameters,
  type ExpenseFilter,
} from '@platform/season/finance/expenses';
import {
  askedMoneySeason,
  listMoneySeasons,
  type Money,
  type MoneySeason,
} from '@platform/season/finance/money';
import { balancesOf, incomeOf } from '@platform/season/finance/reconciliation';
import {
  columnsOf,
  isExportFormat,
  type ExportFormat,
  type LedgerColumn,
  type LedgerRow,
  photoName,
  readReport,
  recordExport,
  type ReportData,
  spendingByCategory,
} from '@platform/season/finance/report';
import { askPack, type PackManifest } from '@platform/season/finance/packs';
import { type Figures, leftOf, spentInBase } from '@platform/season/finance/summary';
import { type Locale, type Translate, translator } from '@platform/i18n';
import { writeCsv } from '@platform/sheet/csv';
import {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  type PdfItem,
  type PdfPage,
  textWidth,
  writePdf,
} from '@platform/sheet/pdf';
import type { Cell, Sheet } from '@platform/sheet/sheet';
import { writeWorkbook } from '@platform/sheet/xlsx';
import type pg from 'pg';

import { asStaff } from '../../../staff.ts';
import { nameIn } from '../../teams/words.ts';
import { countIn } from '../overview.ts';
import { dayText, documentText, moneyText, paidText, personText, stateText } from '../words.ts';

import { balanceLines, columnText, rateSourceText, reconciliationStateText } from './words.ts';

/** What the address of a file asks. */
export interface ExportAsk {
  season: string | null;
  filter: ExpenseFilter;
  format: ExportFormat;
  columns: LedgerColumn[];
  separator: ',' | ';';
}

/** The ask of an address, or nothing for a format that is none. */
export function exportAskOf(parameters: URLSearchParams): ExportAsk | undefined {
  const format = parameters.get('format') ?? 'xlsx';
  if (!isExportFormat(format)) return undefined;
  return {
    season: parameters.get('season'),
    filter: expenseFilterOf(parameters),
    format,
    columns: columnsOf(parameters),
    separator: parameters.get('separator') === 'semicolon' ? ';' : ',',
  };
}

/** The formats made in the request; the photographs are a pack the worker makes (docs/slices/P4-09.md). */
export type FileFormat = Exclude<ExportFormat, 'zip'>;

/** The ask of a file the request makes. */
export type FileAsk = ExportAsk & { format: FileFormat };

/** Whether an ask is of a file the request makes, not of a pack. */
export function isFileAsk(ask: ExportAsk): ask is FileAsk {
  return ask.format !== 'zip';
}

/** A file made for an ask: its bytes, its type and its name. */
export interface ExportFile {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  name: string;
}

const CONTENT_TYPES: Readonly<Record<FileFormat, string>> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  pdf: 'application/pdf',
};

/** A text cell, or an empty one for an empty text. */
function text(value: string | null | undefined): Cell {
  return value === null || value === undefined || value === '' ? null : { type: 'text', value };
}

/** An amount in minor units as a number of units. */
function units(minor: number | null | undefined): Cell {
  return minor === null || minor === undefined ? null : { type: 'number', value: minor / 100 };
}

/** Everything the words of a file need. */
interface Words {
  t: Translate;
  locale: Locale;
  report: ReportData;
  season: MoneySeason;
}

function teamName(words: Words, team: string | null): string {
  if (team === null) return words.t('finance.pot');
  return (
    words.report.teams.find((each) => each.id === team)?.name ?? words.t('finance.team.unknown')
  );
}

function categoryOf(words: Words, id: string): string {
  const found: Category | undefined = words.report.categories.find((each) => each.id === id);
  return found === undefined ? '—' : categoryName(found, words.locale);
}

function ledgerCell(words: Words, row: LedgerRow, column: LedgerColumn): Cell {
  const { expense, rate } = row;
  const { t } = words;
  switch (column) {
    case 'day':
      return { type: 'date', value: expense.current.spentOn };
    case 'team':
      return text(teamName(words, expense.team));
    case 'category':
      return text(categoryOf(words, expense.current.category));
    case 'merchant':
      return text(expense.current.merchant);
    case 'amount':
      return units(expense.current.money.amountMinor);
    case 'currency':
      return text(expense.current.money.currency);
    case 'baseAmount':
      return units(rate?.baseMinor ?? null);
    case 'baseCurrency':
      return text(rate?.baseCurrency ?? null);
    case 'rate':
      return rate?.rate === null || rate?.rate === undefined
        ? null
        : { type: 'number', value: Number(rate.rate) };
    case 'rateDay':
      return rate?.rateOn === null || rate?.rateOn === undefined
        ? null
        : { type: 'date', value: rate.rateOn };
    case 'rateSource':
      return text(rate === null ? null : rateSourceText(t, rate.source));
    case 'state':
      return text(stateText(t, expense.state));
    case 'document':
      return text(documentText(t, expense.current.document));
    case 'paidFrom':
      return text(paidText(t, expense.current.paidFrom));
    case 'author':
      return text(personText(t, words.report.names, expense.author));
    case 'note':
      return text(expense.current.note);
    case 'corrects':
      return text(expense.corrects);
    case 'id':
      return text(expense.id);
  }
}

function ledgerSheet(words: Words, columns: readonly LedgerColumn[]): Sheet {
  return {
    name: words.t('finance.export.sheet.ledger'),
    columns: columns.map((column) => ({
      header: columnText(words.t, column),
      width: column === 'note' ? 40 : column === 'id' || column === 'corrects' ? 38 : 16,
    })),
    rows: words.report.ledger.map((row) => columns.map((column) => ledgerCell(words, row, column))),
  };
}

/** The sum by currency of what `of` gives for every part, in the order of the currencies' codes. */
function summed(parts: readonly Money[][]): Money[] {
  const sums = new Map<string, Money>();
  for (const monies of parts) {
    for (const money of monies) {
      const known = sums.get(money.currency);
      if (known === undefined) sums.set(money.currency, { ...money });
      else known.amountMinor += money.amountMinor;
    }
  }
  return [...sums.values()].sort((one, other) => one.currency.localeCompare(other.currency));
}

/** The season's key figures, each a label with amounts by currency. */
function keyFigures(words: Words): { label: string; monies: Money[] }[] {
  const { t, report } = words;
  const all = [...report.figures.teams, report.figures.pot];
  const budget = report.budget.budget;
  const income = incomeOf(report.income).map((each) => ({
    amountMinor: each.amountMinor,
    currency: each.currency as Money['currency'],
  }));
  return [
    {
      label: t('finance.stat.budget'),
      monies:
        budget === null ? [] : [{ amountMinor: budget.totalMinor, currency: budget.currency }],
    },
    {
      label: t('finance.stat.allocated'),
      monies:
        budget === null
          ? []
          : [{ amountMinor: report.budget.allocatedMinor, currency: budget.currency }],
    },
    { label: t('finance.summary.income'), monies: income },
    { label: t('finance.stat.advances'), monies: summed(all.map((each) => each.advances)) },
    {
      label: t('finance.stat.accepted'),
      monies: summed(all.map((each) => spentInBase(each, ['accepted']))),
    },
    ...(['submitted', 'queried'] as const).map((state) => ({
      label: stateText(t, state),
      monies: summed(all.map((each) => spentInBase(each, [state]))),
    })),
  ];
}

function summarySheet(words: Words): Sheet {
  const { t, report, season, locale } = words;
  const rows: Cell[][] = [
    [text(t('finance.filter.season')), null, text(nameIn(season.name, locale))],
  ];
  for (const figure of keyFigures(words)) {
    if (figure.monies.length === 0) rows.push([text(figure.label), null, null]);
    for (const money of figure.monies) {
      rows.push([text(figure.label), units(money.amountMinor), text(money.currency)]);
    }
  }
  rows.push([
    text(t('finance.export.rows')),
    { type: 'number', value: report.ledger.length },
    null,
  ]);
  rows.push([
    text(t('finance.export.madeOn')),
    null,
    { type: 'date', value: new Date().toISOString().slice(0, 10) },
  ]);
  return {
    name: t('finance.export.sheet.summary'),
    columns: [
      { header: columnText(t, 'item'), width: 32 },
      { header: columnText(t, 'amount'), width: 16 },
      { header: columnText(t, 'currency'), width: 22 },
    ],
    rows,
  };
}

function byTeamSheet(words: Words): Sheet {
  const { t, report } = words;
  const currency = report.budget.budget?.currency ?? null;
  const spent = (figures: Figures | undefined): Cell[] =>
    (['accepted', 'submitted', 'queried'] as const).map((state) =>
      units(
        figures === undefined
          ? 0
          : (spentInBase(figures, [state]).find((each) => each.currency === currency)
              ?.amountMinor ?? 0),
      ),
    );
  const rows: Cell[][] = report.teams.map((team, index) => {
    const figures = report.figures.teams[index];
    const ledger = report.ledgers[index];
    const left = figures === undefined || currency === null ? null : leftOf(figures, currency);
    // A balance while something waits would be read as a verdict: the cell is empty. The state beside it says how
    // many wait, or that the reconciliation was sent back.
    const settled =
      ledger === undefined ? [] : balancesOf(ledger).filter((each) => each.waiting === null);
    return [
      text(team.name),
      units(figures?.allocationMinor ?? null),
      text(currency),
      ...spent(figures),
      units(left),
      text(reconciliationStateText(t, ledger)),
      text(
        settled
          .map((each) =>
            moneyText(words.locale, { amountMinor: each.balance, currency: each.currency }),
          )
          .join(' · '),
      ),
    ];
  });
  const pot = report.figures.pot;
  rows.push([
    text(t('finance.pot')),
    units(pot.allocationMinor),
    text(currency),
    ...spent(pot),
    units(currency === null ? null : leftOf(pot, currency)),
    null,
    null,
  ]);
  return {
    name: t('finance.export.sheet.byTeam'),
    columns: [
      { header: t('finance.col.team'), width: 24 },
      { header: t('finance.col.allocation'), width: 14 },
      { header: columnText(t, 'currency'), width: 10 },
      { header: t('finance.col.accepted'), width: 14 },
      { header: stateText(t, 'submitted'), width: 14 },
      { header: stateText(t, 'queried'), width: 16 },
      { header: t('finance.col.left'), width: 14 },
      { header: t('finance.reconcile.state'), width: 24 },
      { header: t('finance.reconcile.balance'), width: 28 },
    ],
    rows,
  };
}

function byCategorySheet(words: Words): Sheet {
  const { t, report, locale } = words;
  const sums = spendingByCategory(report.ledger);
  const lines = new Map(report.budget.lines.map((line) => [line.category, line.amountMinor]));
  const currency = report.budget.budget?.currency ?? null;
  const rows: Cell[][] = [];
  for (const category of report.categories) {
    const spent = sums.get(category.id) ?? [];
    const line = lines.get(category.id) ?? null;
    if (spent.length === 0 && line === null) continue;
    const parts = spent.length === 0 ? [null] : spent;
    for (const part of parts) {
      rows.push([
        text(categoryName(category, locale)),
        units(line),
        text(currency),
        units(part?.amountMinor ?? 0),
        text(part?.currency ?? currency),
        { type: 'number', value: part?.count ?? 0 },
      ]);
    }
  }
  return {
    name: t('finance.export.sheet.byCategory'),
    columns: [
      { header: t('finance.col.category'), width: 28 },
      { header: t('finance.col.line'), width: 14 },
      { header: columnText(t, 'currency'), width: 10 },
      { header: t('finance.col.accepted'), width: 14 },
      { header: columnText(t, 'baseCurrency'), width: 12 },
      { header: columnText(t, 'count'), width: 10 },
    ],
    rows,
  };
}

function ratesSheet(words: Words): Sheet {
  const { t, report } = words;
  return {
    name: t('finance.export.sheet.rates'),
    columns: [
      { header: columnText(t, 'day'), width: 12 },
      { header: columnText(t, 'currency'), width: 10 },
      { header: columnText(t, 'mdlPerUnit'), width: 14 },
      { header: columnText(t, 'rateSource'), width: 20 },
      { header: columnText(t, 'replaced'), width: 12 },
    ],
    rows: report.rates.map((rate) => [
      { type: 'date', value: rate.day },
      text(rate.currency),
      { type: 'number', value: Number(rate.mdlPerUnit) },
      text(rateSourceText(t, rate.source)),
      text(rate.replaced ? t('finance.export.yes') : ''),
    ]),
  };
}

/** One photograph as the ZIP and the receipt index name it. */
interface NamedPhoto {
  id: string;
  asset: string;
  kind: 'image' | 'pdf';
  name: string;
  row: LedgerRow;
}

/** The photographs of the ledger, each with its name in the ZIP, unique (choice 12). */
function namedPhotos(words: Words): NamedPhoto[] {
  const byExpense = new Map(words.report.ledger.map((row) => [row.expense.id, row]));
  const counts = new Map<string, number>();
  const taken = new Set<string>();
  const named: NamedPhoto[] = [];
  for (const photo of words.report.photos) {
    const row = byExpense.get(photo.expense);
    if (row === undefined) continue;
    const number = (counts.get(photo.expense) ?? 0) + 1;
    counts.set(photo.expense, number);
    const base = {
      team: row.expense.team === null ? 'season' : teamName(words, row.expense.team),
      day: row.expense.current.spentOn,
      merchant: row.expense.current.merchant,
      amountMinor: row.expense.current.money.amountMinor,
      currency: row.expense.current.money.currency,
      extension: photo.kind === 'pdf' ? 'pdf' : 'webp',
    };
    let tried = number;
    let name = photoName({ ...base, number: tried });
    while (taken.has(name)) {
      tried += 1;
      name = photoName({ ...base, number: tried });
    }
    taken.add(name);
    named.push({ id: photo.id, asset: photo.asset, kind: photo.kind, name, row });
  }
  return named;
}

function receiptIndexSheet(
  words: Words,
  photos: readonly NamedPhoto[],
  missing: ReadonlySet<string>,
): Sheet {
  const { t } = words;
  return {
    name: t('finance.export.sheet.receipts'),
    columns: [
      { header: columnText(t, 'file'), width: 60 },
      { header: columnText(t, 'team'), width: 20 },
      { header: columnText(t, 'day'), width: 12 },
      { header: columnText(t, 'merchant'), width: 24 },
      { header: columnText(t, 'amount'), width: 12 },
      { header: columnText(t, 'currency'), width: 10 },
      { header: columnText(t, 'id'), width: 38 },
      { header: columnText(t, 'inZip'), width: 12 },
    ],
    rows: photos.map((photo) => [
      text(photo.name),
      text(teamName(words, photo.row.expense.team)),
      { type: 'date', value: photo.row.expense.current.spentOn },
      text(photo.row.expense.current.merchant),
      units(photo.row.expense.current.money.amountMinor),
      text(photo.row.expense.current.money.currency),
      text(photo.row.expense.id),
      text(missing.has(photo.id) ? t('finance.export.missing') : t('finance.export.yes')),
    ]),
  };
}

// ---------------------------------------------------------------------------------------------------------
// The report as PDF
// ---------------------------------------------------------------------------------------------------------

const LEFT = 56;
const RIGHT = PAGE_WIDTH - 56;
const TOP = 72;
const BOTTOM = PAGE_HEIGHT - 64;

/** A text cut to `width` points at `size`, with an ellipsis when cut. */
function fit(value: string, size: number, width: number, bold = false): string {
  if (textWidth(value, size, bold) <= width) return value;
  let cut = value;
  while (cut.length > 1 && textWidth(`${cut}…`, size, bold) > width) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** Pages filled from the top: a cursor, a header on each page and a new page when one is full. */
class Pages {
  readonly pages: PdfItem[][] = [];
  y = TOP;
  private readonly header: string;

  constructor(header: string) {
    this.header = header;
  }

  open(): void {
    const items: PdfItem[] = [];
    this.pages.push(items);
    this.y = TOP;
    if (this.pages.length > 1) {
      items.push({ kind: 'text', x: LEFT, y: 40, text: this.header, size: 8, grey: 0.45 });
      items.push({
        kind: 'text',
        x: RIGHT,
        y: 40,
        text: String(this.pages.length),
        size: 8,
        grey: 0.45,
        align: 'right',
      });
    }
  }

  private get items(): PdfItem[] {
    const last = this.pages.at(-1);
    if (last !== undefined) return last;
    this.open();
    return this.pages.at(-1) ?? [];
  }

  /** Room for `height` points below the cursor, on a new page when this one has none. */
  need(height: number): void {
    if (this.pages.length === 0 || this.y + height > BOTTOM) this.open();
  }

  add(item: PdfItem): void {
    this.items.push(item);
  }

  heading(value: string, size = 16): void {
    this.need(size * 2.4);
    this.y += size * 1.4;
    this.add({ kind: 'text', x: LEFT, y: this.y, text: value, size, bold: true });
    this.y += size * 0.8;
  }

  line(value: string, size = 10, grey = 0): void {
    this.need(size * 1.6);
    this.y += size * 1.5;
    this.add({
      kind: 'text',
      x: LEFT,
      y: this.y,
      text: fit(value, size, RIGHT - LEFT),
      size,
      grey,
    });
  }

  /**
   * A row of cells at the given right edges (numbers) or left edges (texts), with a hairline under it. A
   * text is cut to the room before the next cell; an amount to the room after the cell before it.
   */
  row(
    cells: readonly { value: string; at: number; right?: boolean; bold?: boolean }[],
    size = 9,
  ): void {
    this.need(size * 2);
    this.y += size * 1.7;
    let edge = LEFT;
    for (const [index, cell] of cells.entries()) {
      const bold = cell.bold === true;
      const next = cells[index + 1];
      const room =
        cell.right === true
          ? cell.at - edge - 10
          : (next === undefined ? RIGHT : next.right === true ? next.at - 80 : next.at) -
            cell.at -
            8;
      const value = fit(cell.value, size, Math.max(room, 20), bold);
      edge = cell.right === true ? cell.at : cell.at + textWidth(value, size, bold);
      this.add({
        kind: 'text',
        x: cell.at,
        y: this.y,
        text: value,
        size,
        bold: cell.bold,
        align: cell.right === true ? 'right' : 'left',
      });
    }
    this.add({
      kind: 'line',
      x1: LEFT,
      y1: this.y + size * 0.6,
      x2: RIGHT,
      y2: this.y + size * 0.6,
      width: 0.3,
      grey: 0.8,
    });
  }

  gap(points: number): void {
    this.y += points;
  }
}

function pdfReport(words: Words): Uint8Array<ArrayBuffer> {
  const { t, locale, report, season } = words;
  const seasonName = nameIn(season.name, locale);
  const title = t('finance.export.pdf.title', { season: seasonName });
  const pages = new Pages(title);
  const money = (amountMinor: number, currency: string): string =>
    moneyText(locale, { amountMinor, currency: currency as Money['currency'] });
  const today = new Date().toISOString().slice(0, 10);

  // The cover.
  pages.open();
  pages.add({ kind: 'rect', x: 0, y: 0, width: PAGE_WIDTH, height: 300, grey: 0.94 });
  pages.add({
    kind: 'text',
    x: LEFT,
    y: 200,
    text: fit(title, 26, RIGHT - LEFT, true),
    size: 26,
    bold: true,
  });
  pages.add({
    kind: 'text',
    x: LEFT,
    y: 232,
    text: t('finance.export.pdf.subtitle', { day: dayText(locale, today) }),
    size: 12,
    grey: 0.35,
  });
  pages.y = 340;
  pages.line(t('finance.export.pdf.scope', { count: String(report.ledger.length) }), 11);
  pages.line(t('finance.export.pdf.contents', { count: String(report.teams.length) }), 11, 0.35);

  // The season summary.
  pages.open();
  pages.heading(t('finance.export.pdf.summary'));
  for (const figure of keyFigures(words)) {
    pages.row([
      { value: figure.label, at: LEFT },
      {
        value:
          figure.monies.length === 0
            ? '—'
            : figure.monies.map((each) => money(each.amountMinor, each.currency)).join(' · '),
        at: RIGHT,
        right: true,
      },
    ]);
  }
  pages.gap(12);
  pages.heading(t('finance.export.sheet.byTeam'), 12);
  const currency = report.budget.budget?.currency ?? null;
  // The questions have a column when the season has one open: the page is narrow, and most have none.
  const asks = countIn([...report.figures.teams, report.figures.pot], 'queried') > 0;
  const states = asks
    ? (['accepted', 'submitted', 'queried'] as const)
    : (['accepted', 'submitted'] as const);
  const headers = [
    t('finance.col.allocation'),
    ...states.map((state) =>
      state === 'accepted' ? t('finance.col.accepted') : stateText(t, state),
    ),
    t('finance.col.left'),
  ];
  /**
   * The right edge of each amount, the last at the page's own; closer together when there is one more. The rows are
   * in the size of their head: a size larger, "MDL 100,000.00" is wider than its column and was cut.
   */
  const step = asks ? 77 : 80;
  const edges = headers.map((_, index) => RIGHT - (headers.length - 1 - index) * step);
  pages.row(
    [
      { value: t('finance.col.team'), at: LEFT, bold: true },
      ...headers.map((value, index) => ({
        value,
        at: edges[index] ?? RIGHT,
        right: true,
        bold: true,
      })),
    ],
    8,
  );
  const teamRows = [
    ...report.teams.map((team, index) => ({
      name: team.name,
      figures: report.figures.teams[index],
    })),
    { name: t('finance.pot'), figures: report.figures.pot },
  ];
  for (const each of teamRows) {
    const figures = each.figures;
    if (figures === undefined) continue;
    const left = currency === null ? null : leftOf(figures, currency);
    const amounts = [
      figures.allocationMinor === null || currency === null
        ? '—'
        : money(figures.allocationMinor, currency),
      ...states.map(
        (state) =>
          spentInBase(figures, [state])
            .map((part) => money(part.amountMinor, part.currency))
            .join(' · ') || '—',
      ),
      left === null || currency === null ? '—' : money(left, currency),
    ];
    pages.row(
      [
        { value: each.name, at: LEFT },
        ...amounts.map((value, index) => ({ value, at: edges[index] ?? RIGHT, right: true })),
      ],
      8,
    );
  }
  const sums = spendingByCategory(report.ledger);
  if (sums.size > 0) {
    pages.gap(12);
    pages.heading(t('finance.export.sheet.byCategory'), 12);
    for (const category of report.categories) {
      const spent = sums.get(category.id);
      if (spent === undefined) continue;
      pages.row([
        { value: categoryName(category, locale), at: LEFT },
        {
          value: spent.map((part) => money(part.amountMinor, part.currency)).join(' · '),
          at: RIGHT,
          right: true,
        },
      ]);
    }
  }

  // One reconciliation page per team.
  for (const [index, team] of report.teams.entries()) {
    const ledger = report.ledgers[index];
    if (ledger === undefined) continue;
    pages.open();
    pages.heading(t('finance.export.pdf.team', { team: team.name }));
    const leaders = [...report.names.values()]
      .filter((person) => person.leads === team.id)
      .map((person) => `${person.givenName} ${person.familyName}`);
    pages.line(
      t('finance.export.pdf.leaders', { names: leaders.length === 0 ? '—' : leaders.join(', ') }),
    );
    pages.line(
      t('finance.export.pdf.state', {
        state: reconciliationStateText(t, ledger),
      }),
      10,
      0.35,
    );
    pages.gap(8);
    const at = [LEFT, 260, 350, 440, RIGHT];
    pages.row(
      [
        { value: columnText(t, 'currency'), at: at[0] ?? LEFT, bold: true },
        { value: t('finance.reconcile.handed'), at: at[1] ?? 0, right: true, bold: true },
        { value: t('finance.reconcile.fromAdvance'), at: at[2] ?? 0, right: true, bold: true },
        { value: t('finance.reconcile.fromOwn'), at: at[3] ?? 0, right: true, bold: true },
        { value: t('finance.reconcile.balance'), at: at[4] ?? RIGHT, right: true, bold: true },
      ],
      8,
    );
    const balances = balancesOf(ledger);
    for (const { line, waiting } of balances) {
      pages.row([
        { value: line.currency, at: at[0] ?? LEFT },
        { value: money(line.handed, line.currency), at: at[1] ?? 0, right: true },
        { value: money(line.advance, line.currency), at: at[2] ?? 0, right: true },
        { value: money(line.own, line.currency), at: at[3] ?? 0, right: true },
        {
          value: waiting === null ? money(line.balance, line.currency) : '—',
          at: at[4] ?? RIGHT,
          right: true,
          bold: true,
        },
      ]);
    }
    if (balances.length === 0) pages.line(t('finance.reconcile.empty'), 10, 0.35);
    pages.gap(6);
    for (const balance of balances) {
      for (const line of balanceLines(t, locale, balance)) pages.line(line, 10);
    }

    const accepted = report.ledger.filter(
      (row) => row.expense.team === team.id && row.expense.state === 'accepted',
    );
    if (accepted.length > 0) {
      pages.gap(10);
      pages.heading(t('finance.export.pdf.accepted'), 11);
      for (const row of accepted) {
        pages.row([
          { value: dayText(locale, row.expense.current.spentOn), at: LEFT },
          {
            value: row.expense.current.merchant ?? t('finance.expense.noMerchant'),
            at: LEFT + 90,
          },
          { value: categoryOf(words, row.expense.current.category), at: LEFT + 270 },
          {
            value: moneyText(locale, row.expense.current.money),
            at: RIGHT,
            right: true,
          },
        ]);
      }
    }

    // The signature lines, at the foot of the page, or of a new one when the list took the room.
    pages.need(120);
    const y = Math.max(pages.y + 60, BOTTOM - 70);
    const width = (RIGHT - LEFT - 40) / 3;
    const signers = [
      t('finance.export.pdf.signLeader'),
      t('finance.export.pdf.signTreasurer'),
      t('finance.export.pdf.signCoordinator'),
    ];
    for (const [place, signer] of signers.entries()) {
      const x = LEFT + place * (width + 20);
      pages.add({ kind: 'line', x1: x, y1: y, x2: x + width, y2: y, width: 0.6 });
      pages.add({ kind: 'text', x, y: y + 14, text: signer, size: 9, bold: true });
      pages.add({
        kind: 'text',
        x,
        y: y + 26,
        text: t('finance.export.pdf.signHint'),
        size: 8,
        grey: 0.45,
      });
    }
    pages.y = y + 30;
  }
  const drawn: PdfPage[] = pages.pages.map((items) => ({ items }));
  return writePdf(drawn, { title });
}

// ---------------------------------------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------------------------------------

/** The key of what the ZIP holds of an asset: an image's largest WebP copy, a PDF's original. */
function keyOf(asset: MediaAsset | null): string | null {
  if (asset === null) return null;
  if (asset.kind === 'pdf') return originalKey(asset.id);
  if (asset.kind !== 'image') return null;
  const widest = asset.variants
    .filter((variant) => variant.format === 'webp')
    .sort((one, other) => other.width - one.width)[0];
  return widest === undefined ? null : variantKey(asset.id, widest.width, widest.format);
}

/**
 * The season an ask names among those whose money the reader exports, read under `exports.money` in a
 * transaction of its own, before the rows are read; nothing when it is not listed. An address with no season
 * gives the season a page would show of that list. The read under `money.view` then finds it again among the
 * seasons it reaches (`viewedSeason`).
 *
 * The season used to be chosen among those the reader reaches under `money.view` alone, which takes in the
 * seasons of a team they lead: someone who exports one season's money and leads a team in another was given
 * the other season's file (hardening review H2, P3-04.2). And an asked season out of reach was answered with
 * the featured one (P3-04.3).
 */
export async function exportedSeason(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<MoneySeason | undefined> {
  const exported = await asStaff(pool, actor, 'exports.money', (client) =>
    listMoneySeasons(client, 'exports.money'),
  );
  return askedMoneySeason(exported, asked);
}

/** `season` as the context of `money.view` lists it; nothing when it reaches no money of it. */
export async function viewedSeason(
  client: pg.PoolClient,
  season: MoneySeason,
): Promise<MoneySeason | undefined> {
  return (await listMoneySeasons(client, 'money.view')).find((each) => each.id === season.id);
}

/**
 * The file an ask gives the actor, read under `money.view` and recorded as an export; nothing when the
 * season is not one whose money the reader exports (`exportedSeason`).
 */
export async function makeExport(
  pool: pg.Pool,
  actor: Actor,
  ask: FileAsk,
  locale: Locale,
): Promise<ExportFile | undefined> {
  const t = translator(locale);
  const exported = await exportedSeason(pool, actor, ask.season);
  if (exported === undefined) return undefined;
  const read = await asStaff(pool, actor, 'money.view', async (client) => {
    const season = await viewedSeason(client, exported);
    if (season === undefined) return undefined;
    const report = await readReport(client, season.id, ask.filter);
    await recordExport(client, report, ask.format);
    const assets =
      ask.format === 'xlsx'
        ? new Map(
            await Promise.all(
              report.photos.map(
                async (photo) => [photo.id, await getAsset(client, photo.asset)] as const,
              ),
            ),
          )
        : new Map<string, MediaAsset | null>();
    return { season, report, assets };
  });
  if (read === undefined) return undefined;
  const words: Words = { t, locale, report: read.report, season: read.season };
  const stem = `money-${read.season.slug}-${new Date().toISOString().slice(0, 10)}`;
  const photos = namedPhotos(words);
  const missing = new Set(
    photos
      .filter((photo) => keyOf(read.assets.get(photo.id) ?? null) === null)
      .map((photo) => photo.id),
  );
  switch (ask.format) {
    case 'xlsx':
      return {
        bytes: writeWorkbook([
          summarySheet(words),
          ledgerSheet(words, ask.columns),
          byTeamSheet(words),
          byCategorySheet(words),
          ratesSheet(words),
          receiptIndexSheet(words, photos, missing),
        ]),
        contentType: CONTENT_TYPES.xlsx,
        name: `${stem}.xlsx`,
      };
    case 'csv':
      return {
        bytes: writeCsv(ledgerSheet(words, ask.columns), { separator: ask.separator }),
        contentType: CONTENT_TYPES.csv,
        name: `${stem}.csv`,
      };
    case 'pdf':
      return { bytes: pdfReport(words), contentType: CONTENT_TYPES.pdf, name: `${stem}.pdf` };
  }
}

/** The column of the receipt index that says whether a file is in the ZIP. */
const IN_ZIP_COLUMN = 7;

/**
 * Asks a pack of the photographs an ask names (docs/slices/P4-09.md): the scope read under `money.view` in
 * the reader's reach and recorded as an export of the format `zip`, then the pack, with its files' names and
 * keys and the receipt index in the reader's language, written under `exports.money` with its job. Gives the
 * season and the pack; nothing when the season is not one whose money the reader exports
 * (`exportedSeason`). A pack still waiting of the same season and person is refused (`waiting`).
 */
export async function askPackFor(
  pool: pg.Pool,
  actor: Actor,
  ask: ExportAsk,
  locale: Locale,
): Promise<{ season: string; pack: string } | undefined> {
  const t = translator(locale);
  const exported = await exportedSeason(pool, actor, ask.season);
  if (exported === undefined) return undefined;
  const read = await asStaff(pool, actor, 'money.view', async (client) => {
    const season = await viewedSeason(client, exported);
    if (season === undefined) return undefined;
    const report = await readReport(client, season.id, ask.filter);
    const words: Words = { t, locale, report, season };
    const photos = namedPhotos(words);
    const keys = new Map<string, string | null>();
    for (const photo of photos) keys.set(photo.id, keyOf(await getAsset(client, photo.asset)));
    await recordExport(client, report, 'zip');
    const entries = photos.map((photo) => ({ name: photo.name, key: keys.get(photo.id) ?? null }));
    const missing = new Set(photos.filter((photo) => keys.get(photo.id) === null).map((p) => p.id));
    const manifest: PackManifest = {
      entries,
      index: receiptIndexSheet(words, photos, missing),
      inZip: IN_ZIP_COLUMN,
      yes: t('finance.export.yes'),
      missing: t('finance.export.missing'),
      separator: ask.separator,
    };
    return {
      season: season.id,
      filter: expenseFilterParameters(ask.filter),
      name: `money-${season.slug}-${new Date().toISOString().slice(0, 10)}.zip`,
      manifest,
    };
  });
  if (read === undefined) return undefined;
  const pack = await asStaff(pool, actor, 'exports.money', (client) => askPack(client, read));
  return { season: read.season, pack };
}
