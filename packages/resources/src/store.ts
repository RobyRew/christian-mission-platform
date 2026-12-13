/**
 * The resources in the tables `resource`, `resource_season` and `resource_item` (docs/slices/P1-08.md,
 * decisions 2 to 7, 11, 16, 17 and 19; migration 0017_resources.sql): reading them, creating and editing a
 * resource, its season tags and its place in its kind.
 *
 * Every function runs inside its caller's `withContext`, made for `content.manage` for the organisation, on
 * the connection of that transaction, and sends raw SQL with bound values only. The items and the
 * publication change files of the media library, whose functions begin their own transactions: they are
 * in `publish.ts`.
 *
 * A write names the version the caller read (`expected`): the row is locked and compared first
 * (`not_found` when it is gone, `stale` when its version is another; a write that changes the order takes
 * the lock of the order before it, `ORDER_LOCK`), and the write raises the version by
 * one and sets `updated_at` in the same statement. Each write records one change naming the fields it
 * changed, never a value. A refusal of a check of the tables becomes `invalid` with the field its
 * constraint names; the driver's message is never passed on (P-185).
 */
import { normalId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';

import { ResourceError } from './errors.ts';
import {
  type AccessLevel,
  fieldsOf,
  isResourceKind,
  RESOURCE_KINDS,
  RESOURCE_LOCALES,
  resourceInput,
  type ResourceInput,
  type ResourceKind,
  type ResourceLocale,
  type ResourceValues,
  seasonsInput,
} from './input.ts';

export type { ResourceInput } from './input.ts';

export interface ResourceItem {
  locale: ResourceLocale;
  /** The PDF of the item, as the media library holds it; null for a link. */
  file: {
    asset: string;
    state: 'pending' | 'ready' | 'failed';
    byteSize: number;
    visibility: 'private' | 'public';
  } | null;
  /** The address of a link; null for a PDF. */
  url: string | null;
}

export interface Resource {
  id: string;
  kind: ResourceKind;
  title: Translated;
  description: Translated | null;
  /** The place among the resources of its kind, from 1 (decision 11). */
  position: number;
  /** Who may read it (docs/slices/P2-05.md, choice 1). */
  access: AccessLevel;
  /** Whether a reader's device keeps it for reading offline (OFF-02). */
  offline: boolean;
  /** Raised by one by every write of the resource, its tags or its items (decision 17). */
  version: number;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** The seasons it is tagged with, the newest start first, a season without a start last, then by slug. */
  seasons: { id: string; slug: string; name: Translated; state: SeasonState }[];
  /** At most one per language, in the order English, Romanian, Spanish. */
  items: ResourceItem[];
}

// ---------------------------------------------------------------------------------------------------------
// Rows and refusals
// ---------------------------------------------------------------------------------------------------------

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function rowCountOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** An id in the one spelling the database gives, or `null` for a value that is no id. */
export function idOf(value: unknown): string | null {
  return typeof value === 'string' ? (normalId(value) ?? null) : null;
}

export function isVersion(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647
  );
}

/** The field each constraint of the tables names, as a refusal gives it. */
const CONSTRAINT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  resource_kind_check: ['kind'],
  resource_title_check: ['title'],
  resource_description_check: ['description'],
  resource_position_check: ['position'],
  resource_kind_position: ['position'],
  resource_version_check: ['version'],
  resource_season_pkey: ['seasons'],
  resource_season_season_id_fkey: ['seasons'],
  resource_item_locale_check: ['locale'],
  resource_item_url_check: ['url'],
  resource_item_one_target: ['file', 'url'],
  resource_item_pkey: ['locale'],
  resource_item_asset_id_fkey: ['file'],
  resource_item_guard: ['file'],
  resource_visible: ['items'],
  // docs/slices/P2-05.md (0036_portal_resources.sql).
  resource_access_level_check: ['access'],
  resource_song_kind: ['kind'],
  song_guard: ['kind'],
  song_audio: ['audio'],
  song_video_url_check: ['video'],
  song_lyrics_locale_check: ['locale'],
  song_lyrics_lyrics_check: ['lyrics'],
  song_lyrics_chords_check: ['chords'],
  season_setlist_position_check: ['setlist'],
  season_setlist_position: ['setlist'],
  season_setlist_pkey: ['setlist'],
  season_setlist_season_id_fkey: ['season'],
  season_setlist_resource_id_fkey: ['resource'],
};

/** Codes of the checks whose refusal is `invalid`: a check, a unique key, a foreign key. */
const CHECK_CODES: ReadonlySet<string> = new Set(['23514', '23505', '23503']);
/** The class of SQLSTATE of a value the database cannot read (a data exception). */
const DATA_EXCEPTION_CLASS = '22';

/**
 * The error of this package for a refusal of the database, or `null` for any other error: `resource_guard`
 * is `published`; `resource_visible` is `invalid` with `items`, or `visible` when the caller names the code
 * it means for it; another check is `invalid` with the fields its constraint names; a data exception
 * (class 22) is `invalid` without a field. Neither the driver's message nor its detail is carried.
 */
export function resourceRefusal(
  error: unknown,
  visible: 'invalid' | 'not_visible' = 'invalid',
): ResourceError | null {
  if (typeof error !== 'object' || error === null || error instanceof ResourceError) return null;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  if (typeof code === 'string' && code.length === 5 && code.startsWith(DATA_EXCEPTION_CLASS)) {
    return new ResourceError('invalid');
  }
  if (typeof code !== 'string' || !CHECK_CODES.has(code)) return null;
  if (constraint === 'resource_guard') return new ResourceError('published');
  if (constraint === 'resource_visible' && visible === 'not_visible') {
    return new ResourceError('not_visible', ['seasons']);
  }
  const fields = typeof constraint === 'string' ? CONSTRAINT_FIELDS[constraint] : undefined;
  return fields === undefined ? new ResourceError('invalid') : new ResourceError('invalid', fields);
}

/** Runs `work` and turns a refusal of the database into this package's error. */
export async function refused<T>(
  work: () => Promise<T>,
  visible: 'invalid' | 'not_visible' = 'invalid',
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const refusal = resourceRefusal(error, visible);
    if (refusal !== null) throw refusal;
    throw error;
  }
}

/**
 * Checks now, inside the transaction, the deferred rule that a published resource is visible (decision 7),
 * so that its refusal comes back from the function that broke it, named, and not from the caller's commit.
 * The constraint triggers are made immediate, which runs the checks waiting, and deferred again.
 */
export async function checkVisibleNow(client: Queryable): Promise<void> {
  await client.query(
    `set constraints resource_visible, resource_season_visible, resource_item_visible,
       song_lyrics_visible immediate`,
  );
  await client.query(
    `set constraints resource_visible, resource_season_visible, resource_item_visible,
       song_lyrics_visible deferred`,
  );
}

/**
 * The lock of the order of the resources, for the transaction (decision 11). Ruling 8 as narrowed after the
 * review (ruling 14): a write that changes the order (`createResource`, `moveResource`, and
 * `updateResource`, which takes it on every call since it reads the kind only from the locked row) takes
 * this lock before any row. A write that changes no place takes its own resource's row alone and never asks
 * for this lock after it: a write of the order may wait for such a row, but the transaction holding the row
 * never waits for the lock, so the two cannot wait on each other.
 */
const ORDER_LOCK = `select pg_advisory_xact_lock(hashtextextended('resource/order', 0))`;

/** The kinds in the order of decision 2, as a parameter of `array_position`. */
const KIND_ORDER = [...RESOURCE_KINDS];
const LOCALE_ORDER = [...RESOURCE_LOCALES];

/** A translated text in one spelling, its keys in order, so that two readings of one value compare equal. */
function translatedText(value: Translated | null): string {
  if (value === null) return '';
  return JSON.stringify([value.en, value.ro ?? null, value.es ?? null]);
}

/** The input checked by `resourceInput`, or `invalid` with the fields that failed. */
function resourceValues(input: unknown): ResourceValues {
  const parsed = resourceInput.safeParse(input);
  if (!parsed.success) throw new ResourceError('invalid', fieldsOf(parsed.error));
  return parsed.data;
}

// ---------------------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------------------

/** The columns of a resource, in the order `resourceOf` reads them; `r` is `resource`. */
const RESOURCE_COLUMNS = `r.id, r.kind, r.title, r.description, r.position, r.access_level, r.offline,
  r.version, r.published_at, r.created_at, r.updated_at`;

interface ResourceRow {
  id: string;
  kind: ResourceKind;
  title: Translated;
  description: Translated | null;
  position: number;
  access_level: AccessLevel;
  offline: boolean;
  version: number;
  published_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface SeasonTagRow {
  resource_id: string;
  id: string;
  slug: string;
  name: Translated;
  state: SeasonState;
}

interface ItemRow {
  resource_id: string;
  locale: ResourceLocale;
  url: string | null;
  asset_id: string | null;
  state: 'pending' | 'ready' | 'failed' | null;
  byte_size: string | number | null;
  visibility: 'private' | 'public' | null;
}

/** The resources of these rows, each with its tags and its items, in the order of the rows. */
async function assemble(client: Queryable, rows: readonly ResourceRow[]): Promise<Resource[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const tags = rowsOf<SeasonTagRow>(
    await client.query(
      `select t.resource_id, s.id, s.slug, s.name, s.state
         from resource_season t
         join season s on s.id = t.season_id
        where t.resource_id = any($1::uuid[])
        order by s.starts_on desc nulls last, s.slug`,
      [ids],
    ),
  );
  const items = rowsOf<ItemRow>(
    await client.query(
      `select i.resource_id, i.locale, i.url, i.asset_id, a.state, a.byte_size, a.visibility
         from resource_item i
         left join media_asset a on a.id = i.asset_id
        where i.resource_id = any($1::uuid[])
        order by array_position($2::text[], i.locale)`,
      [ids, LOCALE_ORDER],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    description: row.description ?? null,
    position: row.position,
    access: row.access_level,
    offline: row.offline,
    version: row.version,
    publishedAt: row.published_at === null ? null : dateOf(row.published_at),
    createdAt: dateOf(row.created_at),
    updatedAt: dateOf(row.updated_at),
    seasons: tags
      .filter((tag) => tag.resource_id === row.id)
      .map((tag) => ({ id: tag.id, slug: tag.slug, name: tag.name, state: tag.state })),
    items: items
      .filter((item) => item.resource_id === row.id)
      .map((item) => ({
        locale: item.locale,
        file:
          item.asset_id === null
            ? null
            : {
                asset: item.asset_id,
                state: item.state ?? 'pending',
                // A bigint comes from the driver as text; a PDF of a few MiB is far inside a number.
                byteSize: Number(item.byte_size ?? 0),
                visibility: item.visibility ?? 'private',
              },
        url: item.url,
      })),
  }));
}

/**
 * The resources, by kind in the order of decision 2, then by position. `season`: a season's id or slug,
 * or `none` for the resources without a tag; `kind`: one kind; `published`: only the published ones, or
 * only the others. A filter value out of form matches nothing.
 */
export async function listResources(
  client: Queryable,
  filter: { season?: string; kind?: ResourceKind; published?: boolean } = {},
): Promise<Resource[]> {
  const conditions: string[] = [];
  const values: unknown[] = [KIND_ORDER];
  const { season, kind, published } = filter;
  if (kind !== undefined) {
    if (!isResourceKind(kind)) return [];
    values.push(kind);
    conditions.push(`r.kind = $${String(values.length)}`);
  }
  if (published !== undefined) {
    conditions.push(published ? `r.published_at is not null` : `r.published_at is null`);
  }
  if (season !== undefined) {
    if (season === 'none') {
      conditions.push(`not exists (select from resource_season t where t.resource_id = r.id)`);
    } else {
      const id = idOf(season);
      if (id === null && (typeof season !== 'string' || season === '')) return [];
      values.push(id ?? season);
      conditions.push(
        `exists (select from resource_season t join season s on s.id = t.season_id
                  where t.resource_id = r.id and ${id === null ? 's.slug' : 's.id::text'} = $${String(values.length)})`,
      );
    }
  }
  const where = conditions.length === 0 ? '' : `where ${conditions.join(' and ')}`;
  const rows = rowsOf<ResourceRow>(
    await client.query(
      `select ${RESOURCE_COLUMNS} from resource r ${where}
        order by array_position($1::text[], r.kind), r.position, r.id`,
      values,
    ),
  );
  return assemble(client, rows);
}

/** The resource with this id, or `null` when there is none; an id out of form is answered without a query. */
export async function getResource(client: Queryable, id: string): Promise<Resource | null> {
  const resourceId = idOf(id);
  if (resourceId === null) return null;
  const rows = rowsOf<ResourceRow>(
    await client.query(`select ${RESOURCE_COLUMNS} from resource r where r.id = $1`, [resourceId]),
  );
  const [resource] = await assemble(client, rows);
  return resource ?? null;
}

/**
 * The resource locked for the rest of the transaction when its version is `expected`: `not_found` when the
 * id is out of form or names no resource, `stale` when its version is another.
 */
export async function lockedResource(
  client: Queryable,
  id: unknown,
  expected: unknown,
): Promise<ResourceRow & { published: boolean }> {
  const resourceId = idOf(id);
  if (resourceId === null) throw new ResourceError('not_found');
  const [row] = rowsOf<ResourceRow>(
    await client.query(`select ${RESOURCE_COLUMNS} from resource r where r.id = $1 for update`, [
      resourceId,
    ]),
  );
  if (row === undefined) throw new ResourceError('not_found');
  if (!isVersion(expected) || row.version !== expected) throw new ResourceError('stale');
  return { ...row, published: row.published_at !== null };
}

/**
 * Raises the resource's version by one and sets its `updated_at`, for a write of its tags or its items.
 * The update names the version the caller read, which the lock taken before still holds.
 */
export async function raiseVersion(client: Queryable, id: string, version: number): Promise<void> {
  const result = await client.query(
    `update resource set version = version + 1, updated_at = now() where id = $1 and version = $2`,
    [id, version],
  );
  if (rowCountOf(result) !== 1) throw new ResourceError('stale');
}

/** Whether a song has lyrics in one language at least: what makes it visible without an item (P2-05). */
export async function hasLyrics(client: Queryable, id: string): Promise<boolean> {
  const [row] = rowsOf<{ found: boolean }>(
    await client.query(`select exists (select from song_lyrics where resource_id = $1) as found`, [
      id,
    ]),
  );
  return row?.found === true;
}

/** The resource read again after a write of this transaction. */
export async function reread(client: Queryable, id: string): Promise<Resource> {
  const resource = await getResource(client, id);
  if (resource === null) throw new ResourceError('not_found');
  return resource;
}

// ---------------------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------------------

/**
 * A new resource from `input`: unpublished, last in its kind (decision 11), under the lock of the order.
 * `invalid` with the fields when the input fails its schema. One `resource.create` names the columns
 * written.
 */
export async function createResource(client: Queryable, input: ResourceInput): Promise<Resource> {
  const values = resourceValues(input);
  await client.query(ORDER_LOCK);
  const result = await refused(() =>
    client.query(
      `insert into resource (kind, title, description, position)
       select $1, $2::jsonb, $3::jsonb, coalesce(max(position), 0) + 1 from resource where kind = $1
       returning id`,
      [
        values.kind,
        JSON.stringify(values.title),
        values.description === null ? null : JSON.stringify(values.description),
      ],
    ),
  );
  const [row] = rowsOf<{ id: string }>(result);
  if (row === undefined) throw new ResourceError('not_found');
  await recordChange(client, {
    action: 'resource.create',
    entity: 'resource',
    entityId: row.id,
    fields: ['kind', 'title', ...(values.description === null ? [] : ['description']), 'position'],
  });
  return reread(client, row.id);
}

/**
 * Writes `input` over the resource's kind, title and description, against the version the caller read. A
 * change of kind puts it last in its new kind, under the lock of the order, which is taken before the row
 * as every change of the order takes it. One `resource.update` names the columns that changed.
 */
export async function updateResource(
  client: Queryable,
  options: { id: string; input: ResourceInput; expected: number },
): Promise<Resource> {
  const values = resourceValues(options.input);
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  await client.query(ORDER_LOCK);
  const row = await lockedResource(client, options.id, options.expected);
  const fields: string[] = [];
  if (row.kind !== values.kind) fields.push('kind');
  if (translatedText(row.title) !== translatedText(values.title)) fields.push('title');
  if (translatedText(row.description ?? null) !== translatedText(values.description)) {
    fields.push('description');
  }
  const kindChanged = row.kind !== values.kind;
  if (kindChanged) fields.push('position');
  const result = await refused(() =>
    client.query(
      `update resource
          set kind = $3, title = $4::jsonb, description = $5::jsonb,
              position = case when $6::boolean
                then (select coalesce(max(o.position), 0) + 1 from resource o where o.kind = $3)
                else position end,
              version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [
        row.id,
        row.version,
        values.kind,
        JSON.stringify(values.title),
        values.description === null ? null : JSON.stringify(values.description),
        kindChanged,
      ],
    ),
  );
  if (rowCountOf(result) !== 1) throw new ResourceError('stale');
  await recordChange(client, {
    action: 'resource.update',
    entity: 'resource',
    entityId: row.id,
    fields,
  });
  return reread(client, row.id);
}

/**
 * Replaces the season tags of the resource, against the version the caller read. `invalid` with `seasons`
 * when the list fails its schema or names a season that does not exist; `not_visible` when a published
 * resource would be left with tags of draft seasons only (decision 7), asked here and held by the
 * deferred trigger, which is checked before the function returns. One `resource.set_seasons` names
 * `seasons` when the tags changed.
 */
export async function setSeasons(
  client: Queryable,
  options: { id: string; seasons: string[]; expected: number },
): Promise<Resource> {
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  const parsed = seasonsInput.safeParse(options.seasons);
  if (!parsed.success) throw new ResourceError('invalid', ['seasons']);
  const seasons = parsed.data;
  const row = await lockedResource(client, options.id, options.expected);

  const known = rowsOf<{ id: string; state: SeasonState }>(
    await client.query(`select id, state from season where id = any($1::uuid[])`, [seasons]),
  );
  if (known.length !== seasons.length) throw new ResourceError('invalid', ['seasons']);
  if (row.published && known.length > 0 && known.every((season) => season.state === 'draft')) {
    throw new ResourceError('not_visible', ['seasons']);
  }

  const before = rowsOf<{ season_id: string }>(
    await client.query(`select season_id from resource_season where resource_id = $1`, [row.id]),
  ).map((tag) => tag.season_id);
  const removed = before.filter((id) => !seasons.includes(id));
  const added = seasons.filter((id) => !before.includes(id));

  await refused(async () => {
    if (removed.length > 0) {
      await client.query(
        `delete from resource_season where resource_id = $1 and season_id = any($2::uuid[])`,
        [row.id, removed],
      );
    }
    if (added.length > 0) {
      await client.query(
        `insert into resource_season (resource_id, season_id)
         select $1::uuid, season from unnest($2::uuid[]) as season`,
        [row.id, added],
      );
    }
    await raiseVersion(client, row.id, row.version);
    await checkVisibleNow(client);
  }, 'not_visible');

  await recordChange(client, {
    action: 'resource.set_seasons',
    entity: 'resource',
    entityId: row.id,
    fields: removed.length > 0 || added.length > 0 ? ['seasons'] : [],
  });
  return reread(client, row.id);
}

/**
 * Moves the resource one place up or down within its kind, against the version the caller read: it swaps
 * places with its neighbour, and both versions are raised, each with its own `resource.move`. At the first
 * place up, or the last down, nothing changes and no version is raised. Under the lock of the order, taken
 * before the rows, so that two moves never wait on each other's rows.
 */
export async function moveResource(
  client: Queryable,
  options: { id: string; direction: 'up' | 'down'; expected: number },
): Promise<Resource> {
  const direction: unknown = options.direction;
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  if (direction !== 'up' && direction !== 'down') {
    throw new ResourceError('invalid', ['direction']);
  }
  await client.query(ORDER_LOCK);
  const row = await lockedResource(client, options.id, options.expected);
  const [neighbour] = rowsOf<{ id: string; position: number }>(
    await client.query(
      direction === 'up'
        ? `select id, position from resource where kind = $1 and position < $2
            order by position desc limit 1 for update`
        : `select id, position from resource where kind = $1 and position > $2
            order by position limit 1 for update`,
      [row.kind, row.position],
    ),
  );
  if (neighbour === undefined) return reread(client, row.id);

  await refused(async () => {
    const moved = await client.query(
      `update resource set position = $3, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [row.id, row.version, neighbour.position],
    );
    if (rowCountOf(moved) !== 1) throw new ResourceError('stale');
    await client.query(
      `update resource set position = $2, version = version + 1, updated_at = now() where id = $1`,
      [neighbour.id, row.position],
    );
  });
  for (const id of [row.id, neighbour.id]) {
    await recordChange(client, {
      action: 'resource.move',
      entity: 'resource',
      entityId: id,
      fields: ['position'],
    });
  }
  return reread(client, row.id);
}

/**
 * Every season a resource may be tagged with, drafts included (decision 6): the newest start first, a
 * season without a start last, then by slug.
 */
export async function taggableSeasons(client: Queryable): Promise<
  {
    id: string;
    slug: string;
    name: Translated;
    state: SeasonState;
    startsOn: string | null;
  }[]
> {
  const rows = rowsOf<{
    id: string;
    slug: string;
    name: Translated;
    state: SeasonState;
    starts_on: string | null;
  }>(
    await client.query(
      `select id, slug, name, state, starts_on::text as starts_on from season
        order by starts_on desc nulls last, slug`,
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    state: row.state,
    startsOn: row.starts_on,
  }));
}

/**
 * The resources, published or not, that carry no season tag (decision 15), by kind in the order of
 * decision 2, then by position: what the readiness check lists.
 */
export async function untaggedResources(
  client: Queryable,
): Promise<{ id: string; kind: ResourceKind }[]> {
  const rows = rowsOf<{ id: string; kind: ResourceKind }>(
    await client.query(
      `select r.id, r.kind from resource r
        where not exists (select from resource_season t where t.resource_id = r.id)
        order by array_position($1::text[], r.kind), r.position, r.id`,
      [KIND_ORDER],
    ),
  );
  return rows.map((row) => ({ id: row.id, kind: row.kind }));
}
