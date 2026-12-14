/**
 * The deletion of one season's personal data (docs/slices/P4-06.md, part 1; ADM-04; 04 §4.7; D-20), in a
 * context made for `seasons.delete_data` held for the organisation: the seasons with the day each one's
 * deletion opens (`season_erase_opens` of 0057_season_erasure.sql, 24 months after its last day), what a
 * season holds of people (`season_holdings`), its export as a ZIP (`season_export_rows`), and the decision,
 * which the worker's `erasure` lane carries out under `retention` (`season_erasure_carry_out`).
 *
 * Reading what a season holds is recorded as a read; making its export and each download as an export; the
 * export and the decision as changes.
 */
import type { Queryable } from '../context.ts';
import { recordAccess, recordChange } from '../records.ts';
import { LifecycleError } from './errors.ts';
import { EXPORT_MAX_BYTES, fileName, type ReadFile } from './export.ts';
import { idOf, iso, rowsOf } from './shared.ts';
import { type Holding, isHoldingGroup } from './subject.ts';
import { zipParts, type ZipPart } from './zip.ts';

/** The form the season's `data.json` declares. */
export const SEASON_EXPORT_FORMAT = 'mission-platform-season-export/1';

export type SeasonErasureState = 'scheduled' | 'done';

/** A season's deletion, once decided. */
export interface SeasonErasureRow {
  id: string;
  decidedByName: string | null;
  /** ISO 8601. */
  decidedAt: string;
  exportedAt: string;
  state: SeasonErasureState;
  doneAt: string | null;
  /** Rows removed by table, once done. */
  removed: Readonly<Record<string, number>>;
}

/** One export of a season, without its file. */
export interface SeasonExportRow {
  id: string;
  madeByName: string | null;
  /** ISO 8601. */
  createdAt: string;
  expiresAt: string;
  size: number;
  entries: number;
}

/** A season as the lifecycle's pages draw it. */
export interface LifecycleSeason {
  id: string;
  slug: string;
  name: Readonly<Record<string, string>>;
  /** The season's last day, `YYYY-MM-DD`, or none. */
  endsOn: string | null;
  /** The first day its deletion may be decided, `YYYY-MM-DD`, or none for a season without a last day. */
  opensOn: string | null;
  /** Whether the deletion is open today. */
  open: boolean;
  erasure: SeasonErasureRow | null;
}

interface SeasonDbRow {
  id: string;
  slug: string;
  name: Record<string, string>;
  ends_on: string | null;
  opens_on: string | null;
  open: boolean;
  erasure: string | null;
  decided_by_name: string | null;
  decided_at: Date | string | null;
  exported_at: Date | string | null;
  state: SeasonErasureState | null;
  done_at: Date | string | null;
  removed: Record<string, number> | null;
}

const SEASON_COLUMNS = `s.id::text as id, s.slug, s.name, s.ends_on::text as ends_on,
       season_erase_opens(s.id)::text as opens_on,
       coalesce(current_date >= season_erase_opens(s.id), false) as open,
       e.id::text as erasure, d.given_name || ' ' || d.family_name as decided_by_name,
       e.decided_at, e.exported_at, e.state, e.done_at, e.removed`;

const SEASON_FROM = `season s
       left join season_erasure e on e.season_id = s.id
       left join person d on d.id = e.decided_by`;

function seasonOf(row: SeasonDbRow): LifecycleSeason {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    endsOn: row.ends_on,
    opensOn: row.opens_on,
    open: row.open,
    erasure:
      row.erasure === null ||
      row.state === null ||
      row.decided_at === null ||
      row.exported_at === null
        ? null
        : {
            id: row.erasure,
            decidedByName: row.decided_by_name,
            decidedAt: iso(row.decided_at),
            exportedAt: iso(row.exported_at),
            state: row.state,
            doneAt: row.done_at === null ? null : iso(row.done_at),
            removed: row.removed ?? {},
          },
  };
}

/** Every season with its deletion's day and state, the one that ended first first; a season without a last day last. */
export async function listLifecycleSeasons(client: Queryable): Promise<LifecycleSeason[]> {
  const rows = rowsOf<SeasonDbRow>(
    await client.query(
      `select ${SEASON_COLUMNS} from ${SEASON_FROM} order by s.ends_on nulls last, s.slug`,
    ),
  );
  return rows.map(seasonOf);
}

/** The season `input.season`. Refused: `invalid` for a text that is no id, `not_found` for none. */
export async function readLifecycleSeason(
  client: Queryable,
  input: { season: unknown },
): Promise<LifecycleSeason> {
  const id = idOf(input.season);
  const [row] = rowsOf<SeasonDbRow>(
    await client.query(`select ${SEASON_COLUMNS} from ${SEASON_FROM} where s.id = $1`, [id]),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  return seasonOf(row);
}

/** What the season holds of people, by table, as the deletion would remove it. Recorded as a read. */
export async function readSeasonHoldings(client: Queryable, season: string): Promise<Holding[]> {
  const rows = rowsOf<{ entity: string; holding: string; rows: number }>(
    await client.query(`select entity, holding, rows from season_holdings($1)`, [season]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'season_holdings',
    filter: { season_id: season },
    rowCount: rows.reduce((sum, row) => sum + row.rows, 0),
  });
  return rows.map((row) => ({
    entity: row.entity,
    group: isHoldingGroup(row.holding) ? row.holding : 'portal',
    rows: row.rows,
    kept: false,
  }));
}

interface ExportDbRow {
  id: string;
  made_by_name: string | null;
  created_at: Date | string;
  expires_at: Date | string;
  size: number;
  entries: number;
}

function exportOf(row: ExportDbRow): SeasonExportRow {
  return {
    id: row.id,
    madeByName: row.made_by_name,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    size: row.size,
    entries: row.entries,
  };
}

/** The season's exports still kept, newest first, without their files. */
export async function listSeasonExports(
  client: Queryable,
  season: string,
): Promise<SeasonExportRow[]> {
  const rows = rowsOf<ExportDbRow>(
    await client.query(
      `select x.id::text as id, m.given_name || ' ' || m.family_name as made_by_name, x.created_at,
              x.expires_at, octet_length(x.file) as size, x.entries
         from season_export x left join person m on m.id = x.made_by
        where x.season_id = $1 and x.expires_at > now()
        order by x.created_at desc, x.id`,
      [season],
    ),
  );
  return rows.map(exportOf);
}

interface ExportItem {
  entity: string;
  item: Record<string, unknown>;
}

/**
 * The parts of the season's file: `README.txt`, `data.json` (the rows by table, the people they name, and
 * the files the store did not hold) and each file the store holds under `files/`.
 */
export async function seasonExportParts(
  season: string,
  items: readonly ExportItem[],
  options: { readFile: ReadFile; readme: string; now: Date },
): Promise<ZipPart[]> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  const files: { asset: string; name: string | null }[] = [];
  for (const { entity, item } of items) {
    if (entity === 'file') {
      const asset = typeof item['asset'] === 'string' ? item['asset'] : undefined;
      if (asset !== undefined) {
        files.push({ asset, name: typeof item['name'] === 'string' ? item['name'] : null });
      }
      continue;
    }
    (tables[entity] ??= []).push(item);
  }
  const parts: ZipPart[] = [];
  const missing: string[] = [];
  for (const file of files) {
    const bytes = await options.readFile(file.asset);
    if (bytes === null) missing.push(file.asset);
    else parts.push({ name: fileName(file.asset, file.name), content: bytes });
  }
  const data = {
    format: SEASON_EXPORT_FORMAT,
    season,
    made_at: options.now.toISOString(),
    tables,
    missing_files: missing,
  };
  const encoder = new TextEncoder();
  return [
    { name: 'README.txt', content: encoder.encode(options.readme) },
    { name: 'data.json', content: encoder.encode(JSON.stringify(data, null, 2)) },
    ...parts,
  ];
}

/**
 * Makes the export of `input.season`'s personal data and gives it. Refused: `invalid` for a text that is no
 * id, `not_found` for a season the context does not reach, `early` before its deletion opens, `erased` once
 * its deletion is done, `too_large` for a file past `EXPORT_MAX_BYTES`.
 */
export async function makeSeasonExport(
  client: Queryable,
  input: { season: unknown },
  options: { readFile: ReadFile; readme: string; now?: Date | undefined },
): Promise<SeasonExportRow> {
  const season = await readLifecycleSeason(client, input);
  if (!season.open) throw new LifecycleError('early');
  if (season.erasure?.state === 'done') throw new LifecycleError('erased');
  const items = rowsOf<ExportItem>(
    await client.query(`select entity, item from season_export_rows($1)`, [season.id]),
  );
  const parts = await seasonExportParts(season.id, items, {
    readFile: options.readFile,
    readme: options.readme,
    now: options.now ?? new Date(),
  });
  const file = zipParts(parts);
  if (file.length > EXPORT_MAX_BYTES) throw new LifecycleError('too_large');
  const [made] = rowsOf<{ id: string }>(
    await client.query(
      `insert into season_export (season_id, file, entries) values ($1, $2, $3)
       returning id::text as id`,
      [season.id, Buffer.from(file), parts.length],
    ),
  );
  if (made === undefined) throw new LifecycleError('not_found');
  await recordAccess(client, {
    kind: 'export',
    subject: 'season',
    filter: { season_id: season.id },
    rowCount: items.length,
  });
  await recordChange(client, {
    action: 'season_export.make',
    entity: 'season_export',
    entityId: made.id,
    fields: ['season_id', 'file'],
  });
  const [newest] = await listSeasonExports(client, season.id);
  if (newest === undefined) throw new LifecycleError('not_found');
  return newest;
}

export interface SeasonExportFile {
  id: string;
  season: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** ISO 8601. */
  createdAt: string;
}

/**
 * The newest export of `input.season` still kept. Refused: `invalid` for a text that is no id, `not_found`
 * for none. Recorded as an export of one row.
 */
export async function readSeasonExportFile(
  client: Queryable,
  input: { season: unknown },
): Promise<SeasonExportFile> {
  const season = idOf(input.season);
  const [row] = rowsOf<{ id: string; file: Uint8Array; created_at: Date | string }>(
    await client.query(
      `select id::text as id, file, created_at from season_export
        where season_id = $1 and expires_at > now()
        order by created_at desc, id limit 1`,
      [season],
    ),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  await recordAccess(client, {
    kind: 'export',
    subject: 'season_export',
    filter: { id: row.id },
    rowCount: 1,
  });
  return { id: row.id, season, bytes: Uint8Array.from(row.file), createdAt: iso(row.created_at) };
}

/**
 * Decides the deletion of `input.season`'s personal data; the `erasure` lane carries it out. Refused:
 * `invalid`, `not_found`, `early` before its deletion opens, `exists` once decided, `no_export` without an
 * export of it still kept.
 */
export async function decideSeasonErasure(
  client: Queryable,
  input: { season: unknown },
): Promise<LifecycleSeason> {
  const season = await readLifecycleSeason(client, input);
  if (!season.open) throw new LifecycleError('early');
  if (season.erasure !== null) throw new LifecycleError('exists');
  const [kept] = await listSeasonExports(client, season.id);
  if (kept === undefined) throw new LifecycleError('no_export');
  const [made] = rowsOf<{ id: string }>(
    await client.query(
      `insert into season_erasure (season_id) values ($1)
         on conflict (season_id) do nothing
       returning id::text as id`,
      [season.id],
    ),
  );
  if (made === undefined) throw new LifecycleError('exists');
  await recordChange(client, {
    action: 'season_erasure.decide',
    entity: 'season_erasure',
    entityId: made.id,
    fields: ['season_id'],
  });
  return readLifecycleSeason(client, { season: season.id });
}

/** One season's deletion carried out: its id, its season, and the keys of the files it freed. */
export interface SeasonCarriedOut {
  erasure: string;
  season: string;
  files: string[];
}

/**
 * Carries out every scheduled deletion of a season, in a transaction of the system context `retention` (the
 * function does nothing in any other); the function writes their number beside the daily rules.
 */
export async function carryOutSeasonErasures(client: Queryable): Promise<SeasonCarriedOut[]> {
  const rows = rowsOf<{ erasure: string; of_season: string; files: string[] | null }>(
    await client.query(
      `select erasure::text as erasure, of_season::text as of_season, files
         from season_erasure_carry_out()`,
    ),
  );
  return rows.map((row) => ({
    erasure: row.erasure,
    season: row.of_season,
    files: row.files ?? [],
  }));
}
