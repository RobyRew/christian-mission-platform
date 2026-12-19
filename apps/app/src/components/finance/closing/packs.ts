/**
 * What the page of the packs of receipt photographs reads and does (docs/slices/P4-09.md), behind
 * `exports.money`: the season's packs with who asked each, the ask of a new pack from the scope of the export
 * form, and the ZIP of a ready pack, each download recorded as an export (choice 4).
 *
 * The packs, their askers and the download are given only of a season the reader both exports
 * (`exports.money` in reach) and whose money they view (`money.view` in reach), the two checks `makeExport`
 * and `askPackFor` make before a file or a pack (`exportedSeason`, `viewedSeason` of export.ts). Any other
 * season is answered as one the reader does not reach. They asked `exports.money` alone, so a delegate given
 * that one permission of a season, who may neither ask a pack nor make the file, listed who asked each pack
 * and downloaded every ready ZIP of it (hardening review H5, P4-09.1).
 */
import type { Actor } from '@platform/core/access/authorize';
import { recordAccess } from '@platform/db/records';
import type { Locale } from '@platform/i18n';
import { FinanceError } from '@platform/season/finance/errors';
import {
  chosenMoneySeason,
  listMoneySeasons,
  type MoneySeason,
} from '@platform/season/finance/money';
import {
  listPacks,
  packAskers,
  packSeason,
  packToDownload,
  type PackRow,
} from '@platform/season/finance/packs';
import type pg from 'pg';

import { asStaff } from '../../../staff.ts';

import type { SeasonChoice } from './load.ts';
import { askPackFor, exportAskOf, exportedSeason, viewedSeason } from './export.ts';

export interface PacksPage extends SeasonChoice {
  packs: PackRow[];
  /** Who asked each pack, by id. */
  askers: Map<string, { givenName: string; familyName: string }>;
}

/**
 * The seasons whose packs the reader is given: those whose money they export, read under `exports.money`,
 * that the list read under `money.view` also holds, which is how `viewedSeason` finds the season of a file
 * or a pack.
 */
async function packSeasons(pool: pg.Pool, actor: Actor): Promise<MoneySeason[]> {
  const exported = await asStaff(pool, actor, 'exports.money', (client) =>
    listMoneySeasons(client, 'exports.money'),
  );
  if (exported.length === 0) return [];
  const viewed = await asStaff(pool, actor, 'money.view', (client) =>
    listMoneySeasons(client, 'money.view'),
  );
  return exported.filter((season) => viewed.some((each) => each.id === season.id));
}

/**
 * The packs of the season `asked` names, among those whose money the reader both exports and views
 * (`packSeasons`); a season out of those is answered as an address naming none.
 */
export async function loadPacks(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<PacksPage> {
  const seasons = await packSeasons(pool, actor);
  const season = chosenMoneySeason(seasons, asked);
  if (season === undefined) return { seasons, season, packs: [], askers: new Map() };
  return asStaff(pool, actor, 'exports.money', async (client) => ({
    seasons,
    season,
    packs: await listPacks(client, season.id),
    askers: await packAskers(client, season.id),
  }));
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
 * Refuses `not_found` for a pack of a season the reader does not both export and view (`exportedSeason`,
 * then `viewedSeason`), before anything of the pack is told, and `not_found` and `state` as `packToDownload`
 * does.
 */
export async function packDownload(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<PackRow & { file: string }> {
  const season = await asStaff(pool, actor, 'exports.money', (client) => packSeason(client, id));
  const exported = season === undefined ? undefined : await exportedSeason(pool, actor, season);
  const viewed =
    exported === undefined
      ? undefined
      : await asStaff(pool, actor, 'money.view', (client) => viewedSeason(client, exported));
  if (viewed === undefined) throw new FinanceError('not_found');
  return asStaff(pool, actor, 'exports.money', async (client) => {
    const pack = await packToDownload(client, id);
    if (pack.season !== viewed.id) throw new FinanceError('not_found');
    await recordAccess(client, {
      kind: 'export',
      subject: 'expense',
      filter: { season_id: pack.season, format: 'zip', pack_id: pack.id },
      rowCount: pack.photos,
    });
    return pack;
  });
}
