/**
 * The export of one person's data as a file (docs/slices/P4-02.md, part 1; ADM-04 "individual export";
 * 04 §4.6 and §4.7): a ZIP of `data.json` (every row `lifecycle_export` of 0055_data_lifecycle.sql gives,
 * by table), a `README.txt` in the person's language, and the files the person gave under `files/`. Made
 * in a context made for `exports.people` held for the organisation, never of the actor's own data; the
 * database keeps it for the days of the setting `export_file`, then the retention job removes it.
 *
 * Making one is recorded as an export, with its number of rows, and as a change; each download of the file
 * is recorded as an export too, by staff or by the person.
 */
import type { Queryable } from '../context.ts';
import { recordAccess, recordChange } from '../records.ts';
import { LifecycleError } from './errors.ts';
import { idOf, iso, optionalIdOf, rowsOf } from './shared.ts';
import { zipParts, type ZipPart } from './zip.ts';

/** The most bytes a file of `data_export` holds (choice 6; the table's check). */
export const EXPORT_MAX_BYTES = 52_428_800;

/** The form `data.json` declares, so that a reader of the file knows what it reads. */
export const EXPORT_FORMAT = 'mission-platform-export/1';

/** Reads the original of an asset from the private store; `null` when the store holds none. */
export type ReadFile = (asset: string) => Promise<Uint8Array | null>;

/** The text of `README.txt` in a language of the platform (`en`, `ro`, `es`). */
export type ReadmeText = (locale: string) => string;

export interface ExportRow {
  id: string;
  person: string;
  request: string | null;
  madeByName: string;
  /** ISO 8601. */
  createdAt: string;
  expiresAt: string;
  size: number;
  entries: number;
}

interface ExportDbRow {
  id: string;
  person: string;
  request: string | null;
  made_by_name: string;
  created_at: Date | string;
  expires_at: Date | string;
  size: number;
  entries: number;
}

const EXPORT_COLUMNS = `e.id::text as id, e.person_id::text as person, e.request_id::text as request,
       m.given_name || ' ' || m.family_name as made_by_name, e.created_at, e.expires_at,
       octet_length(e.file) as size, e.entries`;

function exportOf(row: ExportDbRow): ExportRow {
  return {
    id: row.id,
    person: row.person,
    request: row.request,
    madeByName: row.made_by_name,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    size: row.size,
    entries: row.entries,
  };
}

/** A name a ZIP and every system can hold: letters, digits, dots, hyphens and underscores, 80 at most. */
export function fileName(asset: string, name: string | null): string {
  const kept = (name ?? '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .slice(0, 80);
  const tidy = kept.replace(/^[-.]+|[-.]+$/g, '');
  return tidy === '' ? `files/${asset}` : `files/${asset}-${tidy}`;
}

interface ExportItem {
  entity: string;
  item: Record<string, unknown>;
}

/**
 * What a row says of somebody else by their id, left out of the file: the person reads who fetches them by a name
 * alone (0091_arrivals_figures.sql), and two files side by side would say who has the same driver.
 */
const OTHERS: Readonly<Record<string, readonly string[]>> = {
  travel_details: ['fetcher_id', 'fetch_set_by'],
};

/** The columns that say who did something, or whom a message was for: `decided_by`, `author_id`, `assignee`. */
const WHO =
  /(?:^|_)(?:by|by_person|author|author_id|actor|actor_id|actor_person|addressed_person|assignee|owner_id|leader_id)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OFFICE = 'the office';

/**
 * A row with everybody else who did something in it written as the office. The same code in two rows said who wrote a
 * note about the person to whoever knew who had made the other row, from a telephone call for instance
 * (docs/slices/P1-24.md, 2.3, rule 10). The days stay.
 */
function withoutOthers(
  item: Record<string, unknown>,
  themselves: ReadonlySet<unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(item).map(([column, value]) => [
      column,
      WHO.test(column) && typeof value === 'string' && UUID.test(value) && !themselves.has(value)
        ? OFFICE
        : value,
    ]),
  );
}

/** The column that says when a row was made, in the tables that have one: the first of these that a row holds. */
const MADE = [
  'created_at',
  'requested_at',
  'decided_at',
  'acknowledged_at',
  'checked_at',
  'made_at',
  'updated_at',
];

/**
 * The rows of a table in the order they were made, and those of one moment by what they say. The database gives them as
 * they lie on its disk, where a row that was written again moves behind the others: two people with the same rows had
 * files that differed, and two files of one person could differ with nothing changed.
 */
function inOrder(rows: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  const words = (row: Record<string, unknown>) =>
    JSON.stringify(Object.values(row).filter((value) => !UUID.test(String(value))));
  const keyed = rows.map((row) => ({
    row,
    at:
      Date.parse(String(MADE.map((column) => row[column]).find((at) => typeof at === 'string'))) ||
      0,
    words: words(row),
  }));
  return keyed
    .sort((a, b) => a.at - b.at || (a.words < b.words ? -1 : a.words > b.words ? 1 : 0))
    .map(({ row }) => row);
}

/**
 * The parts of the file: `data.json`, `README.txt` and each file the store holds. A file the store does not
 * hold is named in `data.json` under `missing_files`.
 */
export async function exportParts(
  person: string,
  items: readonly ExportItem[],
  options: { readFile: ReadFile; readme: ReadmeText; now: Date },
): Promise<ZipPart[]> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  const files: { asset: string; name: string | null }[] = [];
  // The person, and the records merged into theirs.
  const themselves = new Set<unknown>([
    person,
    ...items.filter(({ entity }) => entity === 'person').map(({ item }) => item['id']),
  ]);
  for (const { entity, item } of items) {
    if (entity === 'file') {
      const asset = typeof item['asset'] === 'string' ? item['asset'] : undefined;
      if (asset !== undefined) {
        files.push({ asset, name: typeof item['name'] === 'string' ? item['name'] : null });
      }
      continue;
    }
    const others = OTHERS[entity] ?? [];
    (tables[entity] ??= []).push(
      withoutOthers(
        Object.fromEntries(Object.entries(item).filter(([column]) => !others.includes(column))),
        themselves,
      ),
    );
  }
  const parts: ZipPart[] = [];
  const missing: string[] = [];
  for (const file of files) {
    const bytes = await options.readFile(file.asset);
    if (bytes === null) missing.push(file.asset);
    else parts.push({ name: fileName(file.asset, file.name), content: bytes });
  }
  // `person` holds the records merged into the person too (0063_person_erasure.sql): the language is the one
  // of the row of the person's own id.
  const own = (tables['person'] ?? []).find((row) => row['id'] === person);
  const locale = typeof own?.['locale'] === 'string' ? own['locale'] : 'en';
  const data = {
    format: EXPORT_FORMAT,
    person,
    made_at: options.now.toISOString(),
    tables: Object.fromEntries(
      Object.entries(tables).map(([entity, rows]) => [entity, inOrder(rows)]),
    ),
    missing_files: missing,
  };
  const encoder = new TextEncoder();
  return [
    { name: 'README.txt', content: encoder.encode(options.readme(locale)) },
    { name: 'data.json', content: encoder.encode(JSON.stringify(data, null, 2)) },
    ...parts,
  ];
}

/**
 * Makes the export of `input.person`'s data, answering `input.request` when one is named, and gives it.
 * Refused: `invalid` for an id that is none, `own` for the actor's own data, `not_found` for a person or a
 * request the context does not reach, `mismatch` for a request that is not this person's request to
 * export, `erased` for a person whose data was erased, `too_large` for a file past `EXPORT_MAX_BYTES`.
 */
export async function makeExport(
  client: Queryable,
  actor: string,
  input: { person: unknown; request?: unknown },
  options: { readFile: ReadFile; readme: ReadmeText; now?: Date | undefined },
): Promise<ExportRow> {
  const person = idOf(input.person);
  const request = optionalIdOf(input.request);
  if (person === actor) throw new LifecycleError('own');
  if (request !== undefined) {
    const [found] = rowsOf<{ person: string; kind: string }>(
      await client.query(`select person_id::text as person, kind from data_request where id = $1`, [
        request,
      ]),
    );
    if (found === undefined) throw new LifecycleError('not_found');
    if (found.person !== person || found.kind !== 'export') throw new LifecycleError('mismatch');
  }
  const erased = rowsOf<{ state: string }>(
    await client.query(`select state from erasure where person_id = $1`, [person]),
  );
  if (erased.some((row) => row.state === 'done')) throw new LifecycleError('erased');
  const items = rowsOf<ExportItem>(
    await client.query(`select entity, item from lifecycle_export($1)`, [person]),
  );
  if (!items.some((row) => row.entity === 'person')) throw new LifecycleError('not_found');
  const parts = await exportParts(person, items, { ...options, now: options.now ?? new Date() });
  const file = zipParts(parts);
  if (file.length > EXPORT_MAX_BYTES) throw new LifecycleError('too_large');
  const [made] = rowsOf<{ id: string }>(
    await client.query(
      `insert into data_export (person_id, request_id, file, entries) values ($1, $2, $3, $4)
       returning id::text as id`,
      [person, request ?? null, Buffer.from(file), parts.length],
    ),
  );
  if (made === undefined) throw new LifecycleError('not_found');
  await recordAccess(client, {
    kind: 'export',
    subject: 'person',
    filter: { person_id: person },
    rowCount: items.length,
  });
  await recordChange(client, {
    action: 'data_export.make',
    entity: 'data_export',
    entityId: made.id,
    fields: request === undefined ? ['person_id', 'file'] : ['person_id', 'request_id', 'file'],
  });
  const [row] = rowsOf<ExportDbRow>(
    await client.query(
      `select ${EXPORT_COLUMNS} from data_export e join person m on m.id = e.made_by where e.id = $1`,
      [made.id],
    ),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  return exportOf(row);
}

/** The exports of `person` the context reaches, newest first, without their files. */
export async function listExports(client: Queryable, person: string): Promise<ExportRow[]> {
  const rows = rowsOf<ExportDbRow>(
    await client.query(
      `select ${EXPORT_COLUMNS}
         from data_export e join person m on m.id = e.made_by
        where e.person_id = $1
        order by e.created_at desc, e.id`,
      [person],
    ),
  );
  return rows.map(exportOf);
}

/** The person's own exports, in their own context: those that answer their requests. */
export async function listOwnExports(client: Queryable, person: string): Promise<ExportRow[]> {
  const rows = rowsOf<Omit<ExportDbRow, 'made_by_name'>>(
    await client.query(
      `select e.id::text as id, e.person_id::text as person, e.request_id::text as request,
              e.created_at, e.expires_at, octet_length(e.file) as size, e.entries
         from data_export e
        where e.person_id = $1
        order by e.created_at desc, e.id`,
      [person],
    ),
  );
  return rows.map((row) => exportOf({ ...row, made_by_name: '' }));
}

/** Until when the newest export of each of these requests is kept, by the request: ISO 8601. Those it is gone of are not. */
export async function liveExports(
  client: Queryable,
  requests: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const rows = rowsOf<{ request: string; until: Date | string }>(
    await client.query(
      `select e.request_id::text as request, max(e.expires_at) as until
         from data_export e
        where e.request_id = any ($1::uuid[]) and e.expires_at > now()
        group by e.request_id`,
      [requests],
    ),
  );
  return new Map(rows.map((row) => [row.request, iso(row.until)]));
}

/**
 * Whether a copy of `person`'s data made now leaves out a team that is still a secret (0090), for the office's own
 * screen: the copy itself says the same to everybody.
 */
export async function exportWaits(client: Queryable, person: string): Promise<boolean> {
  const [row] = rowsOf<{ waits: boolean | null }>(
    await client.query('select lifecycle_export_waits($1) as waits', [person]),
  );
  return row?.waits === true;
}

export interface ExportFile {
  id: string;
  person: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** ISO 8601. */
  createdAt: string;
}

/**
 * The file of the export `input.id`, as the context reaches it (staff, or its person in their own context).
 * Refused: `invalid` for a text that is no id, `not_found` for an export the context does not reach.
 * Recorded as an export of one row.
 */
export async function readExportFile(
  client: Queryable,
  input: { id: unknown },
): Promise<ExportFile> {
  const id = idOf(input.id);
  const [row] = rowsOf<{ id: string; person: string; file: Uint8Array; created_at: Date | string }>(
    await client.query(
      `select id::text as id, person_id::text as person, file, created_at
         from data_export where id = $1 and expires_at > now()`,
      [id],
    ),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  await recordAccess(client, {
    kind: 'export',
    subject: 'data_export',
    filter: { id },
    rowCount: 1,
  });
  return {
    id: row.id,
    person: row.person,
    bytes: Uint8Array.from(row.file),
    createdAt: iso(row.created_at),
  };
}
