/**
 * The one sheet of the export (docs/slices/P1-22.md, 3.6 "Export"; FIN-13): what it offers, what it was opened with, and what
 * its post asks: a file the request makes, or, with the receipts, a pack the worker makes (docs/slices/P4-09.md).
 */
import type { Actor } from '@platform/core/access/authorize';
import { expenseFilterParameters } from '@platform/season/finance/expenses';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import { sees } from '../../../panel/nav.ts';
import { withQuery } from '../../staff/paths.ts';
import { boardAskOf } from '../expenses/board.ts';
import { EXPENSES_PATH } from '../paths.ts';
import { type Refusal, refusalOf } from '../refusal.ts';
import { loadPacks, type PacksPage } from './packs.ts';
import { EXPORT_FIELDS, EXPORT_FILE_PATH, EXPORT_PARAMETER, EXPORT_PATH } from './paths.ts';

/** The files made in the request, the first of them unasked. */
export const FILE_KINDS = ['xlsx', 'pdf', 'csv'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** What the sheet draws. */
export interface ExportRead {
  /** What the reader may export, with the packs of the chosen season; nothing when it could not be read. */
  page: PacksPage | undefined;
  /** What was chosen before: the address says it, or the post that is drawn again. */
  chosen: URLSearchParams;
  /** Why the post was refused. */
  refusal: Refusal | undefined;
}

/** Reads the sheet for a page of Money; a reading that fails is logged, and the page under the sheet stays. */
export async function loadExportSheet(
  pool: pg.Pool,
  actor: Actor,
  season: string | null,
  chosen: URLSearchParams,
  where: { requestId: string; page: string },
  refusal?: Refusal,
): Promise<ExportRead> {
  try {
    return { page: await loadPacks(pool, actor, season), chosen, refusal };
  } catch (error) {
    refusalOf(error, where);
    return { page: undefined, chosen, refusal };
  }
}

/** Whether a page of Money draws the sheet: its address says so, and the reader exports money. */
export function exportOpen(actor: Actor, url: URL): boolean {
  return url.searchParams.get(EXPORT_PARAMETER) === '1' && sees(actor, EXPORT_PATH, {});
}

/** The filters the sheet was opened over, as its form sends them. A chip is no filter: it narrows no export. */
export function narrowedBy(chosen: URLSearchParams): Record<string, string> {
  return expenseFilterParameters(boardAskOf(chosen).filter);
}

/** What the post asks: the filters hold for the season they were chosen in, and only while their box is ticked. */
export function scopeOf(form: URLSearchParams, locale: Locale): URLSearchParams {
  const season = form.get('season') ?? '';
  const scope = new URLSearchParams({ season });
  if (form.get('narrowed') === season) {
    for (const [name, value] of Object.entries(narrowedBy(form))) scope.set(name, value);
  }
  // A program in Romanian or in Spanish writes its decimals with a comma, and parts its columns with a semicolon.
  if (locale !== 'en') scope.set('separator', 'semicolon');
  return scope;
}

export const withReceipts = (form: URLSearchParams): boolean => form.get('receipts') === 'yes';

/** The file the post asks, at the address that makes it. */
export function fileAddress(form: URLSearchParams, url: URL, locale: Locale): string {
  const format = FILE_KINDS.find((kind) => kind === form.get('format')) ?? FILE_KINDS[0];
  return withQuery(EXPORT_FILE_PATH, url, {
    ...Object.fromEntries(scopeOf(form, locale)),
    format,
  });
}

/** The sheet itself, over the expenses, with what was chosen in it. */
export function sheetAddress(chosen: URLSearchParams, url: URL, more = {}): string {
  const fields = Object.fromEntries(
    [...chosen].filter(
      ([name, value]) => value !== '' && (EXPORT_FIELDS as readonly string[]).includes(name),
    ),
  );
  return withQuery(EXPENSES_PATH, url, { ...fields, [EXPORT_PARAMETER]: '1', ...more });
}
