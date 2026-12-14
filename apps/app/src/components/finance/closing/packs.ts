/**
 * What the page of the packs of receipt photographs reads and does (docs/slices/P4-09.md), behind
 * `exports.money`: the season's packs with who asked each, the ask of a new pack from the scope of the export
 * form, and the ZIP of a ready pack, each download recorded as an export (choice 4).
 */
import type { Actor } from '@platform/core/access/authorize';
import { recordAccess } from '@platform/db/records';
import type { Locale } from '@platform/i18n';
import { FinanceError } from '@platform/season/finance/errors';
import { listMoneySeasons, chosenMoneySeason } from '@platform/season/finance/money';
import {
  listPacks,
  packAskers,
  packToDownload,
  type PackRow,
} from '@platform/season/finance/packs';
import type pg from 'pg';

import { asStaff } from '../../../staff.ts';

import type { SeasonChoice } from './load.ts';
import { askPackFor, exportAskOf } from './export.ts';

export interface PacksPage extends SeasonChoice {
  packs: PackRow[];
  /** Who asked each pack, by id. */
  askers: Map<string, { givenName: string; familyName: string }>;
}

/** The packs of the season `asked` names, among those whose money the reader exports. */
export async function loadPacks(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<PacksPage> {
  return asStaff(pool, actor, 'exports.money', async (client) => {
    const seasons = await listMoneySeasons(client, 'exports.money');
    const season = chosenMoneySeason(seasons, asked);
    if (season === undefined) return { seasons, season, packs: [], askers: new Map() };
    return {
      seasons,
      season,
      packs: await listPacks(client, season.id),
      askers: await packAskers(client, season.id),
    };
  });
}

/**
 * Asks a pack from the scope a form posted (the season, the filters of the expense list and the separator of
 * the index); gives the season it was asked of. Refuses `invalid` for a body that is no scope, `not_found`
 * for a season out of reach, `waiting` when the reader's pack of the season is still waiting.
 */
export async function performAskPack(
  pool: pg.Pool,
  actor: Actor,
  body: URLSearchParams,
  locale: Locale,
): Promise<string> {
  const scope = new URLSearchParams(body);
  scope.set('format', 'zip');
  const ask = exportAskOf(scope);
  if (ask === undefined) throw new FinanceError('invalid');
  const asked = await askPackFor(pool, actor, ask, locale);
  if (asked === undefined) throw new FinanceError('not_found');
  return asked.season;
}

/**
 * A ready pack the reader reaches, its download recorded as an export of the season's expenses (choice 4).
 * Refuses `not_found` and `state` as `packToDownload` does.
 */
export async function packDownload(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<PackRow & { file: string }> {
  return asStaff(pool, actor, 'exports.money', async (client) => {
    const pack = await packToDownload(client, id);
    await recordAccess(client, {
      kind: 'export',
      subject: 'expense',
      filter: { season_id: pack.season, format: 'zip', pack_id: pack.id },
      rowCount: pack.photos,
    });
    return pack;
  });
}
