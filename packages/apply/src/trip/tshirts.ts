/**
 * The T-shirt order of a season (docs/slices/P2-04.md, TEA-07): the accepted people by the size and the cut
 * each answered for the season, and the children who travel with them (APL-09) by size: one of 15 or more wears
 * an adult size, counted among those without a cut, and one under 2 none. Counts only, read
 * through `tshirt_order` (0035) in a context made for `teams.read` that reaches the season; nothing names a
 * person, so the reading and the file record nothing (the slice's choice 7).
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import type { Cell, Sheet } from '@platform/sheet/sheet';

import {
  CHILD_SIZES,
  type ChildSize,
  TSHIRT_FITS,
  TSHIRT_SIZES,
  type TshirtFit,
  type TshirtSize,
} from '../options.ts';

/** The counts of one adult size: by cut, those who gave no cut, and all of them. */
export interface SizeLine {
  /** Null for the answers that gave no size the form knows. */
  size: TshirtSize | null;
  byFit: Record<TshirtFit, number>;
  noFit: number;
  total: number;
}

export interface TshirtOrder {
  /** Every size of the form in its order, then a line for no size when there are such answers. */
  adults: SizeLine[];
  /** Each child size in its order. */
  children: { size: ChildSize; count: number }[];
  /** All adults by cut, and those without one. */
  fits: Record<TshirtFit, number>;
  noFit: number;
  /** The shirts of the adult sizes, those of the older children with them. */
  totalAdults: number;
  totalChildren: number;
}

interface OrderRow {
  kind: 'adult' | 'child';
  size: string | null;
  fit: string | null;
  count: number;
}

function isOf<T extends string>(list: readonly T[], value: string | null): value is T {
  return value !== null && (list as readonly string[]).includes(value);
}

function emptyLine(size: TshirtSize | null): SizeLine {
  return { size, byFit: { fitted: 0, straight: 0 }, noFit: 0, total: 0 };
}

/** The order of a season from the rows of `tshirt_order`. */
export function orderOf(rows: readonly OrderRow[]): TshirtOrder {
  const lines = new Map<TshirtSize | null, SizeLine>(
    TSHIRT_SIZES.map((size) => [size, emptyLine(size)]),
  );
  const children = new Map<ChildSize, number>(CHILD_SIZES.map((size) => [size, 0]));
  const fits: Record<TshirtFit, number> = { fitted: 0, straight: 0 };
  let noFit = 0;
  let totalAdults = 0;
  let totalChildren = 0;
  for (const row of rows) {
    if (row.kind === 'child') {
      if (isOf(CHILD_SIZES, row.size)) {
        children.set(row.size, (children.get(row.size) ?? 0) + row.count);
        totalChildren += row.count;
      }
      if (!isOf(TSHIRT_SIZES, row.size)) continue;
    }
    const size = isOf(TSHIRT_SIZES, row.size) ? row.size : null;
    const line = lines.get(size) ?? emptyLine(size);
    if (isOf(TSHIRT_FITS, row.fit)) {
      line.byFit[row.fit] += row.count;
      fits[row.fit] += row.count;
    } else {
      line.noFit += row.count;
      noFit += row.count;
    }
    line.total += row.count;
    totalAdults += row.count;
    lines.set(size, line);
  }
  return {
    adults: [...lines.values()].filter((line) => line.size !== null || line.total > 0),
    children: CHILD_SIZES.map((size) => ({ size, count: children.get(size) ?? 0 })),
    fits,
    noFit,
    totalAdults,
    totalChildren,
  };
}

/** The T-shirt order of the season, under a context made for `teams.read`; empty out of its reach. */
export async function readTshirtOrder(client: Queryable, season: string): Promise<TshirtOrder> {
  if (!isId(season)) return orderOf([]);
  const { rows } = (await client.query(`select kind, size, fit, count from tshirt_order($1)`, [
    season,
  ])) as { rows: OrderRow[] };
  return orderOf(rows);
}

/** The words of the order's sheet, in the reader's language. */
export interface OrderWords {
  sheet: string;
  size: string;
  /** The name of each size, adult and child. */
  sizeName: (size: TshirtSize | ChildSize) => string;
  fit: Record<TshirtFit, string>;
  noFit: string;
  noSize: string;
  total: string;
  /** The column of the children's sizes, and the label of their part. */
  children: string;
}

/**
 * The order as one sheet: a row for each adult size with its counts by cut, those without a cut and all,
 * a row of the totals, then a row for each child size, its count under "total". Numbers are numbers.
 */
export function orderSheet(order: TshirtOrder, words: OrderWords): Sheet {
  const count = (value: number): Cell => ({ type: 'number', value });
  const text = (value: string): Cell => ({ type: 'text', value });
  const rows: Cell[][] = order.adults.map((line) => [
    text(line.size === null ? words.noSize : words.sizeName(line.size)),
    count(line.byFit.fitted),
    count(line.byFit.straight),
    count(line.noFit),
    count(line.total),
  ]);
  rows.push([
    text(words.total),
    count(order.fits.fitted),
    count(order.fits.straight),
    count(order.noFit),
    count(order.totalAdults),
  ]);
  rows.push([text(words.children), null, null, null, null]);
  for (const child of order.children) {
    rows.push([text(words.sizeName(child.size)), null, null, null, count(child.count)]);
  }
  rows.push([text(words.total), null, null, null, count(order.totalChildren)]);
  return {
    name: words.sheet,
    columns: [
      { header: words.size, width: 18 },
      { header: words.fit.fitted, width: 14 },
      { header: words.fit.straight, width: 14 },
      { header: words.noFit, width: 14 },
      { header: words.total, width: 10 },
    ],
    rows,
  };
}
