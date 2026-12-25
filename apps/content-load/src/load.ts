/**
 * `load` (docs/slices/P1-15.md, decisions 7 to 11, "src/load.ts"): a bundle `readBundle` read, written
 * through the store functions of the slices that own the tables, connected as `app_rw`, under the contexts
 * of the person named by `--as`.
 *
 * Before anything is written, the person's actor is read with a second factor counted as held (decision 8:
 * the run is the person's, as a job is the person's who queued it) and every permission the bundle's
 * sections need is asked for the organisation, plainly: `seasons.manage` (regions, seasons and their
 * questions), `content.manage` (pages, resources, redirects), `inbox.manage` (contact routes). A person who
 * lacks one is refused, section by section, and nothing is written.
 *
 * One run, in the order of decision 9: regions; seasons, created as drafts, then their costs, words and
 * questions; the seasons the bundle marks `archived` moved there by `changeState`; resources, created or
 * updated, tagged, their items set, published when the bundle says so; pictures uploaded and page drafts
 * saved; the wait for the worker; pages published; heroes set; contact routes; redirects. The ledger
 * (`content_load`) records each item as soon as it is whole, in the transaction that makes it where the
 * store takes the run's own writes (a region, a page's publication, a route, a redirect), otherwise right
 * after (the review's ruling 22). At the end one audit entry of the run's own (`content.load`) names the
 * bundle's digest and the counts by section.
 *
 * A page whose current published revision already holds the bundle's blocks, each picture an asset with the
 * bytes of the file the bundle names, is not published again: it is recorded and nothing else (ruling 22).
 * A page's publication writes its audit entry, `page.publish`, as the person, and a season's questions
 * `form_definition.publish` (ruling 20; docs/slices/P1-11.md, decision 16).
 *
 * A file is uploaded by the person, unless an asset with its bytes is used by a row the ledger names (a
 * season's hero, a resource's item, a page's revision the tool wrote) or was uploaded earlier in the run: an
 * asset with the same bytes that someone else uploaded, an editor's picture or an applicant's document, is
 * never taken (ruling 21).
 *
 * An item whose digest the ledger holds is left alone (`unchanged`); one whose digest changed is written
 * again through the same functions (`updated`); one the ledger does not hold is made (`created`); one the
 * ledger holds and the bundle no longer does is left as it is (`absent`). Nothing is deleted. A store's
 * refusal is a finding with its code and the item's key, and stops only what depends on that item: a page
 * whose picture failed is not published, a resource whose season was refused is not written. `--dry-run`
 * reads and compares and writes nothing.
 *
 * No finding holds a value of the bundle: each names the section, the item's key, the field and a code.
 */
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { assetsOf, PAGE_KEYS, type PageKey, parseBlocks } from '@platform/content/blocks';
import { publishPage } from '@platform/content/publish';
import { currentRevision, openDraft, saveDraft } from '@platform/content/store';
import { type Actor, contextsFor, ownContext } from '@platform/core/access/authorize';
import { createLogger, type Logger } from '@platform/core/log';
import { isRedirectTarget, redirectSource } from '@platform/core/redirects';
import { PUBLIC_STATES } from '@platform/core/season/states';
import { saveRoute, listRoutes } from '@platform/contact/routes';
import { loadActor } from '@platform/db/actor';
import { type Context, type Pool, withContext } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { definitionSchema } from '@platform/forms/definition';
import {
  currentPublished,
  openDraft as openQuestions,
  publishDraft as publishQuestions,
  saveDraft as saveQuestions,
} from '@platform/forms/store';
import type { MediaClient } from '@platform/media/assets';
import { KINDS, type Kind } from '@platform/media/kinds';
import type { MediaStores } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';
import { ResourceError } from '@platform/resources/errors';
import { linkInput, RESOURCE_LOCALES, resourceInput } from '@platform/resources/input';
import { publishResource, setItem, unpublishResource } from '@platform/resources/publish';
import { createResource, getResource, setSeasons, updateResource } from '@platform/resources/store';
import { changeState } from '@platform/season/change';
import { SeasonError } from '@platform/season/errors';
import {
  createSeason,
  getSeason,
  type Season,
  saveRegion,
  SeasonInput,
  setCost,
  setHeroAsset,
  setWords,
  updateSeason,
} from '@platform/season/store';

import {
  type Bundle,
  type BundleContactRoute,
  type BundleFiles,
  type BundlePage,
  type BundleRedirect,
  type BundleRegion,
  type BundleResource,
  type BundleSeason,
  type BundleSection,
  digestOf,
  namedFiles,
  readRegularFile,
  SECTIONS,
  type TranslatedInput,
} from './bundle.ts';
import type { Finding } from './finding.ts';
import {
  INCOMPLETE_DIGEST,
  itemName,
  type LedgerEntity,
  type LedgerEntry,
  readLedger,
  recordItem,
} from './ledger.ts';

export interface LoadOptions {
  pool: Pool<MediaClient>;
  stores: MediaStores;
  /** The bundle's directory, where each file named is read. */
  dir: string;
  bundle: Bundle;
  files: BundleFiles;
  /** The id of the person the run acts as. */
  as: string;
  /** How long to wait for the worker to process the pictures uploaded, in seconds. */
  waitSeconds: number;
  dryRun: boolean;
  /** The tests' stand-in for the worker, between the uploads and the wait (decision 10). */
  process?: () => Promise<void>;
}

/** How often the wait asks whether the worker has processed the pictures, in milliseconds (decision 9). */
const POLL_MILLISECONDS = 5000;

/** The permissions of decision 8, each held for the organisation plainly. */
type Permission = 'seasons.manage' | 'content.manage' | 'inbox.manage';

const NEEDED: Readonly<Record<BundleSection, Permission>> = {
  regions: 'seasons.manage',
  seasons: 'seasons.manage',
  pages: 'content.manage',
  resources: 'content.manage',
  contactRoutes: 'inbox.manage',
  redirects: 'content.manage',
};

const ENTITY_OF: Readonly<Record<BundleSection, LedgerEntity>> = {
  regions: 'region',
  seasons: 'season',
  pages: 'page',
  resources: 'resource',
  contactRoutes: 'contact_route',
  redirects: 'redirect',
};

/** The kind of the questions a season's applicants answer (P1-11). */
const QUESTIONS_KIND = 'application';

/** An item of the bundle the run writes: made, or written again because its digest changed. */
interface Work<T> {
  section: BundleSection;
  key: string;
  item: T;
  digest: string;
  level: 'created' | 'updated';
  /** The row the item made, as the ledger names it; known once it is made or read from the ledger. */
  entityId: string | null;
  /** A store refused one of its writes, or something it depends on: the ledger does not record it. */
  refused: boolean;
  /** Every write of the item has been made, and the ledger records it. */
  done: boolean;
}

/** What one run carries from step to step. */
interface Run {
  client: MediaClient;
  stores: MediaStores;
  dir: string;
  files: BundleFiles;
  person: string;
  contexts: ReadonlyMap<Permission, Context>;
  /** The seasons' ids by slug: from the ledger, then from what this run made. */
  seasonIds: Map<string, string>;
  /** The context of the person's own, under which the ledger is written outside an item's transaction. */
  own: Context;
  /** Each file uploaded or found, by its name in the bundle. */
  uploads: Map<string, Promise<Upload>>;
  /**
   * The assets the run may take for a file, by `assetKey`: the ones the rows the ledger names use, and the
   * ones this run uploaded (ruling 21).
   */
  known: Map<string, string>;
  findings: Finding[];
  log: Logger;
}

/** A file in the media library, or the code of what stopped its upload. */
type Upload = { asset: string } | { code: string; field?: string };

/** What a store's refusal is reported as: its code and the field it names, if any. */
interface Refusal {
  code: string;
  field?: string;
}

const REFUSED = Symbol('refused');

/** The error kinds of the store functions this tool calls, each of which carries a code or a reason. */
const STORE_ERRORS: ReadonlySet<string> = new Set([
  'SeasonError',
  'ContentError',
  'ResourceError',
  'RouteError',
  'FormError',
  'UploadError',
  'AssetError',
  'RecordError',
  'ContextError',
]);

/** A SQLSTATE; its classes 08, 53, 57, 58 and XX are of the connection or the server, not a refusal. */
const SQLSTATE = /^[0-9A-Z]{5}$/;
const NOT_A_REFUSAL = /^(08|53|57|58|XX)/;

/** A field an error names: names, indices and block keys, never a text. */
const FIELD_PATH = /^[A-Za-z0-9._-]{1,200}$/;

function fieldOfError(error: Record<string, unknown>): string | undefined {
  const { fields, field, errors, paths } = error;
  let candidate: unknown;
  if (Array.isArray(fields)) candidate = fields[0];
  else if (typeof field === 'string') candidate = field;
  else if (Array.isArray(errors)) {
    const first: unknown = errors[0];
    if (typeof first === 'object' && first !== null) {
      const { block, field: inner } = first as { block?: unknown; field?: unknown };
      candidate = [block, inner]
        .filter((part) => typeof part === 'string' && part !== '')
        .join('.');
    }
  } else if (Array.isArray(paths)) candidate = paths[0];
  return typeof candidate === 'string' && FIELD_PATH.test(candidate) ? candidate : undefined;
}

/**
 * A store's refusal as it is reported, or `null` for an error that is none (the connection lost, a fault
 * of the code), which the caller throws on. A publication whose undo left files public is reported by the
 * refusal that stopped it. The message of an error is never read: it may hold a value.
 */
export function refusalOf(error: unknown): Refusal | null {
  if (typeof error !== 'object' || error === null) return null;
  const record = error as Record<string, unknown>;
  if (record['name'] === 'NotWithdrawnError') return refusalOf(record['cause']);
  const name = record['name'];
  const code = typeof record['code'] === 'string' ? record['code'] : record['reason'];
  if (typeof code !== 'string') return null;
  const known = typeof name === 'string' && STORE_ERRORS.has(name);
  if (!known && !(SQLSTATE.test(code) && !NOT_A_REFUSAL.test(code))) return null;
  const field = fieldOfError(record);
  return field === undefined ? { code } : { code, field };
}

function joined(...parts: (string | undefined)[]): string | undefined {
  const kept = parts.filter((part): part is string => part !== undefined && part !== '');
  return kept.length === 0 ? undefined : kept.join('.');
}

function finding(
  level: Finding['level'],
  section: Finding['section'],
  key: string | undefined,
  field: string | undefined,
  code: string | undefined,
): Finding {
  const made: Finding = { level, section };
  if (key !== undefined) made.key = key;
  if (field !== undefined) made.field = field;
  if (code !== undefined) made.code = code;
  return made;
}

/** Marks the item refused and reports it at `field` with the refusal's code. */
function refuse<T>(run: Run, work: Work<T>, field: string | undefined, refusal: Refusal): void {
  work.refused = true;
  run.findings.push(
    finding('refused', work.section, work.key, joined(field, refusal.field), refusal.code),
  );
}

/**
 * Runs one write of an item; a store's refusal is reported at `field` and gives `REFUSED`, any other error
 * is thrown on.
 */
async function attempt<T, R>(
  run: Run,
  work: Work<T>,
  field: string | undefined,
  action: () => Promise<R>,
): Promise<R | typeof REFUSED> {
  try {
    return await action();
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal === null) throw error;
    refuse(run, work, field, refusal);
    return REFUSED;
  }
}

/** Runs `work` in a transaction of its own under the context made for `permission`. */
function inContext<T>(
  run: Run,
  permission: Permission,
  work: (client: MediaClient) => Promise<T>,
): Promise<T> {
  const context = run.contexts.get(permission);
  if (context === undefined) throw new Error(`No context was made for ${permission}`);
  return withContext(run.client, context, work);
}

/**
 * Records a whole item in the ledger (ruling 22): on `client`, inside the transaction that made the item's
 * last write, or in a transaction of the person's own right after it. An item a store refused, wholly or in
 * part, is not recorded, so that the next run writes it again.
 */
async function record<T>(run: Run, work: Work<T>, client?: MediaClient): Promise<boolean> {
  const id = work.entityId;
  if (work.refused || id === null) return false;
  const entry = {
    item: itemName(work.section, work.key),
    entity: ENTITY_OF[work.section],
    entityId: id,
    digest: work.digest,
  };
  if (client === undefined)
    await withContext(run.client, run.own, (inner) => recordItem(inner, entry));
  else await recordItem(client, entry);
  return true;
}

/**
 * The context of a transaction that uses `permission` for the whole organisation with no condition, or
 * `null` when the actor does not hold it so: a Coordinator holds `seasons.manage` for a season only, a
 * Treasurer `inbox.manage` for the messages addressed to them only.
 */
export function organisationContext(actor: Actor, permission: string): Context | null {
  const plain = contextsFor(actor, permission).find(
    (context) => context.conditions.length === 0 && context.permissions.includes(permission),
  );
  return plain === undefined ? null : { actor: plain };
}

// --- Files ---------------------------------------------------------------------------------------------

/** How the assets the run may take are found: by their kind and the SHA-256 of their bytes. */
function assetKey(kind: string, sha256: string): string {
  return `${kind}:${sha256}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The assets the rows the ledger names use, by `assetKey`, none `failed` (ruling 21): the hero of each
 * season, the files of each resource, and for each page the pictures of the revision the tool wrote last:
 * its draft while the ledger holds the page as unfinished, its current published revision once it holds
 * the page whole. An asset that only someone else's row uses (an editor's picture, an applicant's
 * document) is not among them. The oldest asset is kept for each key.
 */
async function ledgerAssets(
  client: MediaClient,
  ledger: ReadonlyMap<string, LedgerEntry>,
): Promise<Map<string, string>> {
  const ids = (section: BundleSection): string[] =>
    [...ledger.values()]
      .filter((entry) => entry.section === section && UUID.test(entry.entityId))
      .map((entry) => entry.entityId);
  const pages = (unfinished: boolean): string[] =>
    [...ledger.values()]
      .filter(
        (entry) => entry.section === 'pages' && (entry.digest === INCOMPLETE_DIGEST) === unfinished,
      )
      .map((entry) => entry.entityId);
  const { rows } = await client.query<{ id: string; kind: string; hash: string }>(
    `with named as (
       select s.hero_asset_id as asset_id from season s
        where s.id = any($1::uuid[]) and s.hero_asset_id is not null
       union
       select i.asset_id from resource_item i
        where i.resource_id = any($2::uuid[]) and i.asset_id is not null
       union
       select m.asset_id from page_revision_media m
         join page_revision r on r.id = m.revision_id
         join page p on p.id = r.page_id
        where (p.key = any($3::text[]) and r.status = 'draft')
           or (p.key = any($4::text[]) and r.id = (
                select c.id from page_revision c
                 where c.page_id = p.id and c.status = 'published'
                 order by c.number desc limit 1))
     )
     select a.id, a.kind, a.hash from media_asset a join named n on n.asset_id = a.id
      where a.state <> 'failed'
      order by a.created_at desc, a.id desc`,
    [ids('seasons'), ids('resources'), pages(true), pages(false)],
  );
  return new Map(rows.map((row) => [assetKey(row.kind, row.hash), row.id.toLowerCase()] as const));
}

/**
 * The media library's asset for a file of the bundle: one the run may take with the same bytes and kind
 * (`Run.known`, ruling 21), or a new one through `acceptUpload` (decision 10), uploaded by the person, named
 * by the file's name. Each name is read once per run. A file whose bytes are not the ones the bundle was read
 * with is refused (`file_changed`), so that the ledger's digest is the digest of what was loaded.
 */
function upload(run: Run, name: string, kind: Kind): Promise<Upload> {
  const known = run.uploads.get(name);
  if (known !== undefined) return known;
  const made = (async (): Promise<Upload> => {
    const file = run.files.get(name);
    if (file === undefined) return { code: 'file_missing' };
    const read = await readRegularFile(run.dir, name, KINDS[kind].maxBytes);
    if ('code' in read) return { code: read.code };
    const sha256 = createHash('sha256').update(read.bytes).digest('hex');
    if (sha256 !== file.sha256) return { code: 'file_changed' };
    const taken = run.known.get(assetKey(kind, sha256));
    if (taken !== undefined) {
      // The asset is read again: a store may have deleted it since the run began (`setItem` deletes the
      // file an item replaced and no row names), or the worker marked it failed.
      const { rows } = await run.client.query<{ id: string }>(
        `select id from media_asset where id = $1 and kind = $2 and hash = $3 and state <> 'failed'`,
        [taken, kind, sha256],
      );
      if (rows.length > 0) return { asset: taken };
      run.known.delete(assetKey(kind, sha256));
    }
    try {
      const accepted = await acceptUpload({
        client: run.client,
        store: run.stores.private,
        body: read.bytes,
        kinds: [kind],
        name,
        uploadedBy: run.person,
      });
      run.known.set(assetKey(kind, sha256), accepted.id.toLowerCase());
      return { asset: accepted.id };
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal === null) throw error;
      return refusal;
    }
  })();
  run.uploads.set(name, made);
  return made;
}

/**
 * Waits until the worker has processed every one of `assets` that is an image still pending, or until
 * `waitSeconds` have passed, asking every five seconds (decision 9); `process`, when given, runs first.
 * Gives each asset's state as last read.
 */
async function waitForWorker(
  run: Run,
  assets: readonly string[],
  waitSeconds: number,
  process: (() => Promise<void>) | undefined,
): Promise<Map<string, string>> {
  if (assets.length === 0) return new Map();
  if (process !== undefined) {
    try {
      await process();
    } catch {
      // A round of the worker that threw leaves its images pending, which the wait below reports.
    }
  }
  const deadline = Date.now() + waitSeconds * 1000;
  for (;;) {
    const { rows } = await run.client.query<{ id: string; state: string }>(
      `select id, state from media_asset where id = any($1::uuid[])`,
      [assets],
    );
    const states = new Map(rows.map((row) => [row.id.toLowerCase(), row.state] as const));
    const remaining = deadline - Date.now();
    if (!rows.some((row) => row.state === 'pending') || remaining <= 0) return states;
    await sleep(Math.min(POLL_MILLISECONDS, remaining));
  }
}

// --- Regions ---------------------------------------------------------------------------------------------

async function loadRegions(run: Run, works: readonly Work<BundleRegion>[]): Promise<void> {
  for (const work of works) {
    const { key, name, position, countries } = work.item;
    const saved = await attempt(run, work, undefined, () =>
      inContext(run, 'seasons.manage', async (client) => {
        const region = await saveRegion(client, { key, name, position, countries });
        work.entityId = region.id;
        return record(run, work, client);
      }),
    );
    if (saved === REFUSED) {
      work.entityId = null;
      continue;
    }
    work.done = saved;
  }
}

// --- Seasons ---------------------------------------------------------------------------------------------

/** The fields of `SeasonInput` from a season of the bundle: its key is the slug. */
function seasonInputOf(season: BundleSeason): Record<string, unknown> {
  return {
    slug: season.key,
    name: season.name,
    place: season.place,
    kind: season.kind,
    timeZone: season.timeZone,
    registrationOpensOn: season.registrationOpensOn,
    registrationClosesOn: season.registrationClosesOn,
    trainingDay: season.trainingDay,
    startsOn: season.startsOn,
    endsOn: season.endsOn,
    evaluationDay: season.evaluationDay,
    startHour: season.startHour,
    trainingVenue: season.trainingVenue,
    trainingAddress: season.trainingAddress,
    trainingHour: season.trainingHour,
  };
}

/** The season read in the transaction, for the version a write names; `not_found` when it is gone. */
async function currentSeason(client: MediaClient, id: string): Promise<Season> {
  const season = await getSeason(client, id);
  if (season === null) throw new SeasonError('not_found');
  return season;
}

/** Publishes the bundle's questions as the season's next version, unless they are the current one. */
async function writeQuestions(
  client: MediaClient,
  season: string,
  questions: unknown,
  person: string,
): Promise<void> {
  const parsed = definitionSchema.safeParse(questions);
  const current = await currentPublished(client, season, QUESTIONS_KIND);
  if (
    parsed.success &&
    current !== null &&
    JSON.stringify(current.definition) === JSON.stringify(parsed.data)
  ) {
    return;
  }
  const draft = await openQuestions(client, {
    seasonId: season,
    kind: QUESTIONS_KIND,
    personId: person,
  });
  await saveQuestions(client, { id: draft.id, definition: questions });
  await publishQuestions(client, { id: draft.id, personId: person });
  // docs/slices/P1-11.md, decision 16: in the transaction that publishes, no field's value.
  await recordChange(client, {
    action: 'form_definition.publish',
    entity: 'form_definition',
    entityId: draft.id,
    fields: ['status', 'published_at', 'published_by'],
  });
}

async function loadSeasons(
  run: Run,
  works: readonly Work<BundleSeason>[],
  refusedRegions: ReadonlySet<string>,
): Promise<void> {
  for (const work of works) {
    const season = work.item;
    const parsed = SeasonInput.safeParse(seasonInputOf(season));
    if (!parsed.success) {
      const [first] = parsed.error.issues;
      const step = first?.path[0];
      const field = step === 'slug' ? 'key' : typeof step === 'string' ? step : undefined;
      refuse(run, work, field, { code: 'invalid' });
      continue;
    }
    const values = parsed.data;
    const known = work.entityId;
    const id = await attempt(run, work, undefined, () =>
      inContext(run, 'seasons.manage', async (client) => {
        if (known === null) {
          const made = await createSeason(client, values);
          // The row is in the ledger with the transaction that made it, so that a run stopped before the
          // season is whole finishes it next time instead of making a second one.
          await recordItem(client, {
            item: itemName('seasons', work.key),
            entity: 'season',
            entityId: made.id,
            digest: INCOMPLETE_DIGEST,
          });
          return made.id;
        }
        const before = await currentSeason(client, known);
        // `updateSeason` writes every column: a bundle that does not name the place passes on the one the season
        // has, which a person may have typed in the editor (docs/slices/P1-21.md, "The season's place"). The days a
        // season promises are typed there alone (docs/slices/P1-22.md, P-297), so those it has stay as they are.
        const input = {
          ...values,
          place: season.place === undefined ? before.place : values.place,
          answersOn: before.answersOn,
          contributionDueOn: before.contributionDueOn,
          travelDueOn: before.travelDueOn,
        };
        await updateSeason(client, { id: known, input, expected: before.version });
        return known;
      }),
    );
    if (id === REFUSED) continue;
    work.entityId = id;
    run.seasonIds.set(work.key, id);

    for (const [region, cost] of Object.entries(season.costs ?? {})) {
      const field = `costs.${region}`;
      if (refusedRegions.has(region)) {
        refuse(run, work, field, { code: 'dependency' });
        continue;
      }
      await attempt(run, work, field, () =>
        inContext(run, 'seasons.manage', async (client) => {
          const before = await currentSeason(client, id);
          await setCost(client, {
            season: id,
            region,
            amountMinor: cost.amountMinor ?? null,
            currency: cost.currency ?? null,
            note: cost.note ?? null,
            expected: before.version,
          });
        }),
      );
    }

    for (const [state, words] of Object.entries(season.words ?? {})) {
      const field = `words.${state}`;
      const publicState = PUBLIC_STATES.find((candidate) => candidate === state);
      if (publicState === undefined) {
        refuse(run, work, field, { code: 'invalid', field: 'state' });
        continue;
      }
      await attempt(run, work, field, () =>
        inContext(run, 'seasons.manage', async (client) => {
          const before = await currentSeason(client, id);
          await setWords(client, {
            season: id,
            state: publicState,
            headline: words.headline,
            sentence: words.sentence ?? null,
            expected: before.version,
          });
        }),
      );
    }

    if (season.questions !== undefined) {
      const { questions } = season;
      await attempt(run, work, 'questions', () =>
        inContext(run, 'seasons.manage', (client) =>
          writeQuestions(client, id, questions, run.person),
        ),
      );
    }
  }
}

/**
 * Moves each season the bundle marks `archived` there, from draft, through `changeState` (P-193). A season
 * without a hero is whole after this step and is recorded.
 */
async function archiveSeasons(run: Run, works: readonly Work<BundleSeason>[]): Promise<void> {
  const context = run.contexts.get('seasons.manage');
  if (context === undefined) return;
  for (const work of works) {
    await archiveSeason(run, work, context);
    if (work.item.hero === undefined) work.done = await record(run, work);
  }
}

async function archiveSeason(run: Run, work: Work<BundleSeason>, context: Context): Promise<void> {
  const id = work.entityId;
  if (work.item.state !== 'archived' || id === null) return;
  await attempt(run, work, 'state', async () => {
    const season = await inContext(run, 'seasons.manage', (client) => getSeason(client, id));
    if (season === null) throw new SeasonError('not_found');
    if (season.state !== 'draft') return;
    await changeState({
      client: run.client,
      stores: run.stores,
      context,
      season: id,
      target: 'archived',
      expected: season.version,
    });
  });
}

/**
 * Sets each season's hero once its picture is processed; a season with a hero is whole after this step, and
 * is recorded in the transaction that sets it.
 */
async function setHeroes(
  run: Run,
  works: readonly Work<BundleSeason>[],
  states: ReadonlyMap<string, string>,
): Promise<void> {
  for (const work of works) {
    const id = work.entityId;
    const { hero } = work.item;
    if (id === null || hero === undefined) continue;
    const uploaded = await upload(run, hero.file, 'image');
    if ('code' in uploaded) {
      refuse(run, work, 'hero.file', uploaded);
      continue;
    }
    const state = states.get(uploaded.asset.toLowerCase());
    if (state !== 'ready') {
      refuse(run, work, 'hero.file', { code: state ?? 'pending' });
      continue;
    }
    const recorded = await attempt(run, work, 'hero', () =>
      inContext(run, 'seasons.manage', async (client) => {
        const before = await currentSeason(client, id);
        await setHeroAsset(client, {
          season: id,
          asset: uploaded.asset,
          alt: hero.alt,
          expected: before.version,
        });
        return record(run, work, client);
      }),
    );
    if (recorded !== REFUSED) work.done = recorded;
  }
}

// --- Resources -------------------------------------------------------------------------------------------

async function loadResource(run: Run, work: Work<BundleResource>, context: Context): Promise<void> {
  const resource = work.item;
  const seasons: string[] = [];
  for (const [index, slug] of resource.seasons.entries()) {
    const season = run.seasonIds.get(slug);
    if (season === undefined) {
      refuse(run, work, `seasons.${String(index)}`, { code: 'dependency' });
      return;
    }
    seasons.push(season);
  }
  const input = resourceInput.safeParse({
    kind: resource.kind,
    title: resource.title,
    description: resource.description ?? null,
  });
  if (!input.success) {
    const step = input.error.issues[0]?.path[0];
    refuse(run, work, typeof step === 'string' ? step : undefined, { code: 'invalid' });
    return;
  }
  const values = input.data;

  const known = work.entityId;
  const id = await attempt(run, work, undefined, () =>
    inContext(run, 'content.manage', async (client) => {
      if (known === null) {
        const made = await createResource(client, values);
        await recordItem(client, {
          item: itemName('resources', work.key),
          entity: 'resource',
          entityId: made.id,
          digest: INCOMPLETE_DIGEST,
        });
        await setSeasons(client, { id: made.id, seasons, expected: made.version });
        return made.id;
      }
      const before = await getResource(client, known);
      if (before === null) throw new ResourceError('not_found');
      const updated = await updateResource(client, {
        id: known,
        input: values,
        expected: before.version,
      });
      await setSeasons(client, { id: known, seasons, expected: updated.version });
      return known;
    }),
  );
  if (id === REFUSED) return;
  work.entityId = id;

  for (const locale of RESOURCE_LOCALES) {
    const wanted = resource.items[locale];
    if (wanted === undefined) continue;
    const field = `items.${locale}`;
    let value: { asset: string } | { url: string };
    if ('file' in wanted) {
      const uploaded = await upload(run, wanted.file, 'pdf');
      if ('code' in uploaded) {
        refuse(run, work, `${field}.file`, uploaded);
        continue;
      }
      value = uploaded;
    } else {
      const link = linkInput.safeParse(wanted.url);
      if (!link.success) {
        refuse(run, work, `${field}.url`, { code: 'invalid' });
        continue;
      }
      value = { url: link.data };
    }
    await attempt(run, work, field, async () => {
      const current = await inContext(run, 'content.manage', (client) => getResource(client, id));
      if (current === null) throw new ResourceError('not_found');
      const item = current.items.find((candidate) => candidate.locale === locale);
      // An item that already holds this file or this address is left as it is.
      if ('asset' in value ? item?.file?.asset === value.asset : item?.url === value.url) return;
      await setItem({
        client: run.client,
        stores: run.stores,
        context,
        id,
        expected: current.version,
        locale,
        value,
        log: run.log,
      });
    });
  }
  // A resource missing an item it should have is not published: the publication depends on its items.
  if (work.refused) return;

  const published = await attempt(run, work, 'published', async () => {
    const current = await inContext(run, 'content.manage', (client) => getResource(client, id));
    if (current === null) throw new ResourceError('not_found');
    const base = {
      client: run.client,
      stores: run.stores,
      context,
      id,
      expected: current.version,
      log: run.log,
    };
    if (resource.published && current.publishedAt === null) await publishResource(base);
    if (!resource.published && current.publishedAt !== null) await unpublishResource(base);
  });
  // The publication's functions begin their own transactions: the resource is recorded right after.
  if (published !== REFUSED) work.done = await record(run, work);
}

async function loadResources(run: Run, works: readonly Work<BundleResource>[]): Promise<void> {
  const context = run.contexts.get('content.manage');
  if (context === undefined) return;
  for (const work of works) await loadResource(run, work, context);
}

// --- Pages -----------------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The blocks with each picture written `{ file, … }` stored as `{ asset, … }`, its file's asset. */
function withAssets(blocks: readonly unknown[], assets: ReadonlyMap<string, string>): unknown[] {
  const replace = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(replace);
    if (!isRecord(node)) return node;
    const entries = Object.entries(node).map(([name, child]) => [name, replace(child)] as const);
    const file = node['file'];
    if (typeof file !== 'string') return Object.fromEntries(entries);
    return Object.fromEntries([
      ...entries.filter(([name]) => name !== 'file'),
      ['asset', assets.get(file) ?? ''] as const,
    ]);
  };
  return blocks.map(replace);
}

/** Where a page names a file: the block's key (or its index), then the path inside the block. */
function pictureField(page: BundlePage, path: readonly (string | number)[]): string {
  const [index, ...rest] = path;
  const block: unknown = typeof index === 'number' ? page.blocks[index] : undefined;
  const key = isRecord(block) && typeof block['key'] === 'string' ? block['key'] : index;
  return [key, ...rest].map(String).join('.');
}

function pageKeyOf(key: string): PageKey | undefined {
  return PAGE_KEYS.find((candidate) => candidate === key);
}

/**
 * Whether the current published revision of the page already holds the bundle's blocks (ruling 22): each
 * picture of the bundle matched with an asset of that revision whose bytes are the file's, the blocks then
 * read as a publication reads them and compared with the revision's. A revision with a block the library
 * left out holds something else.
 */
async function publishedAsBundled(
  run: Run,
  client: MediaClient,
  key: PageKey,
  page: BundlePage,
): Promise<boolean> {
  const current = await currentRevision(client, key);
  if (current === null || current.leftOut.length > 0) return false;
  const ids = assetsOf(current.blocks);
  const { rows } =
    ids.length === 0
      ? { rows: [] }
      : await client.query<{ id: string; kind: string; hash: string }>(
          `select id, kind, hash from media_asset where id = any($1::uuid[]) order by id`,
          [ids],
        );
  const assets = new Map<string, string>();
  for (const named of namedFiles(page.blocks)) {
    const file = run.files.get(named.name);
    const match = rows.find((row) => row.kind === 'image' && row.hash === file?.sha256);
    if (match === undefined) return false;
    assets.set(named.name, ids.find((id) => id.toLowerCase() === match.id.toLowerCase()) ?? '');
  }
  const bundled = parseBlocks(withAssets(page.blocks, assets), 'publish');
  if ('errors' in bundled) return false;
  return JSON.stringify(bundled.blocks) === JSON.stringify(current.blocks);
}

/**
 * Uploads each page's pictures and saves its draft; gives the version of each draft saved, by page key. A
 * page already published as the bundle has it is recorded instead, and nothing of it is written (ruling
 * 22). A draft saved is recorded as unfinished in its transaction, so that a run stopped before the
 * publication takes the draft's pictures up again next time instead of uploading them a second time.
 */
async function savePageDrafts(
  run: Run,
  works: readonly Work<BundlePage>[],
): Promise<Map<string, number>> {
  const drafts = new Map<string, number>();
  for (const work of works) {
    const page = work.item;
    const key = pageKeyOf(page.key);
    if (key === undefined) {
      refuse(run, work, 'key', { code: 'not_found' });
      continue;
    }
    const same = await attempt(run, work, undefined, () =>
      inContext(
        run,
        'content.manage',
        async (client) =>
          (await publishedAsBundled(run, client, key, page)) && record(run, work, client),
      ),
    );
    if (same === REFUSED) continue;
    if (same) {
      work.done = true;
      continue;
    }
    const assets = new Map<string, string>();
    for (const named of namedFiles(page.blocks)) {
      const uploaded = await upload(run, named.name, 'image');
      if ('code' in uploaded) refuse(run, work, pictureField(page, named.path), uploaded);
      else assets.set(named.name, uploaded.asset);
    }
    if (work.refused) continue;
    const blocks = withAssets(page.blocks, assets);
    const version = await attempt(run, work, undefined, () =>
      inContext(run, 'content.manage', async (client) => {
        const draft = await openDraft(client, { key, personId: run.person });
        const saved = await saveDraft(client, {
          key,
          blocks,
          expected: draft.version,
          personId: run.person,
        });
        await recordItem(client, {
          item: itemName('pages', work.key),
          entity: 'page',
          entityId: key,
          digest: INCOMPLETE_DIGEST,
        });
        return saved.version;
      }),
    );
    if (version !== REFUSED) drafts.set(work.key, version);
  }
  return drafts;
}

/** Publishes each page whose draft was saved and whose every picture the worker made ready. */
async function publishPages(
  run: Run,
  works: readonly Work<BundlePage>[],
  drafts: ReadonlyMap<string, number>,
  states: ReadonlyMap<string, string>,
): Promise<void> {
  for (const work of works) {
    const page = work.item;
    const key = pageKeyOf(page.key);
    const expected = drafts.get(work.key);
    if (key === undefined || expected === undefined) continue;
    for (const named of namedFiles(page.blocks)) {
      const uploaded = await upload(run, named.name, 'image');
      const state = 'asset' in uploaded ? states.get(uploaded.asset.toLowerCase()) : undefined;
      if (state !== 'ready') {
        refuse(run, work, pictureField(page, named.path), { code: state ?? 'pending' });
      }
    }
    if (work.refused) continue;
    // The marking transaction acts for the person (P1-04's `record`, ruling 20): the audit entry names
    // them, and the ledger records the page with the mark.
    const published = await attempt(run, work, undefined, () =>
      publishPage({
        client: run.client,
        stores: run.stores,
        key,
        expected,
        personId: run.person,
        record: async (client, revision) => {
          await recordChange(client, {
            action: 'page.publish',
            entity: 'page_revision',
            entityId: revision.id,
            fields: ['status', 'published_at', 'published_by'],
          });
          await record(run, work, client);
        },
      }),
    );
    if (published !== REFUSED) work.done = true;
  }
}

// --- Contact routes and redirects ------------------------------------------------------------------------

/** A text of the bundle with the languages it leaves out absent, not `undefined`, as the stores type it. */
function textsOf(value: TranslatedInput): { en: string; ro?: string; es?: string } {
  return {
    en: value.en,
    ...(value.ro === undefined ? {} : { ro: value.ro }),
    ...(value.es === undefined ? {} : { es: value.es }),
  };
}

async function loadRoutes(run: Run, works: readonly Work<BundleContactRoute>[]): Promise<void> {
  for (const work of works) {
    const route = work.item;
    const saved = await attempt(run, work, undefined, () =>
      inContext(run, 'inbox.manage', async (client) => {
        const existing = (await listRoutes(client)).find(
          (candidate) => candidate.key === route.key,
        );
        const written = await saveRoute(client, {
          key: route.key,
          label: textsOf(route.label),
          addressedPerson: null,
          addressedRole: route.role,
          listed: true,
          position: route.position,
          ...(existing === undefined ? {} : { expected: existing.version }),
        });
        work.entityId = written.key;
        return record(run, work, client);
      }),
    );
    if (saved === REFUSED) {
      work.entityId = null;
      continue;
    }
    work.done = saved;
  }
}

/** An old address of the bundle reduced as the map keys it, or `null` when it is no path of a site. */
function sourceOf(from: string): string | null {
  if (!from.startsWith('/') || from.startsWith('//')) return null;
  let url: URL;
  try {
    url = new URL(from, 'https://bundle.invalid');
  } catch {
    return null;
  }
  return redirectSource(url.pathname, url.searchParams);
}

async function loadRedirects(run: Run, works: readonly Work<BundleRedirect>[]): Promise<void> {
  for (const work of works) {
    const source = sourceOf(work.item.from);
    if (source === null) {
      refuse(run, work, 'from', { code: 'source' });
      continue;
    }
    const target = work.item.to;
    if (!isRedirectTarget(target)) {
      refuse(run, work, 'to', { code: 'target' });
      continue;
    }
    // The map has no store of its own: the tool is its one writer (decision 12), as app_rw.
    const written = await attempt(run, work, undefined, () =>
      inContext(run, 'content.manage', async (client) => {
        await client.query(
          `insert into redirect (source, target) values ($1, $2)
           on conflict (source) do update set target = excluded.target
             where redirect.target is distinct from excluded.target`,
          [source, target],
        );
        work.entityId = source;
        return record(run, work, client);
      }),
    );
    if (written === REFUSED) {
      work.entityId = null;
      continue;
    }
    work.done = written;
  }
}

// --- The run ---------------------------------------------------------------------------------------------

/** The items of one section the run writes, and the findings of the ones it leaves alone. */
interface Plan {
  regions: Work<BundleRegion>[];
  seasons: Work<BundleSeason>[];
  pages: Work<BundlePage>[];
  resources: Work<BundleResource>[];
  contactRoutes: Work<BundleContactRoute>[];
  redirects: Work<BundleRedirect>[];
}

function plan<T extends { key: string }>(
  section: BundleSection,
  items: readonly T[] | undefined,
  files: BundleFiles,
  ledger: ReadonlyMap<string, LedgerEntry>,
  findings: Finding[],
): Work<T>[] {
  const works: Work<T>[] = [];
  for (const item of items ?? []) {
    const digest = digestOf(item, files);
    const entry = ledger.get(itemName(section, item.key));
    if (entry?.digest === digest) {
      findings.push(finding('unchanged', section, item.key, undefined, undefined));
      continue;
    }
    works.push({
      section,
      key: item.key,
      item,
      digest,
      level: entry === undefined ? 'created' : 'updated',
      entityId: entry?.entityId ?? (section === 'pages' ? item.key : null),
      refused: false,
      done: false,
    });
  }
  return works;
}

function allWorks(planned: Plan): Work<unknown>[] {
  return [
    ...planned.regions,
    ...planned.seasons,
    ...planned.pages,
    ...planned.resources,
    ...planned.contactRoutes,
    ...planned.redirects,
  ];
}

/** `bundle_<digest>`: the bundle's digest written as the key the audit trail takes as an entity's id. */
function bundleKey(bundle: Bundle, files: BundleFiles): string {
  return `bundle_${digestOf(bundle, files)}`;
}

/** The counts by section and outcome, as the names the audit trail takes for fields. */
function countFields(findings: readonly Finding[]): string[] {
  const counts = new Map<string, number>();
  for (const found of findings) {
    if (found.key === undefined || found.section === 'bundle') continue;
    const name = `${found.section === 'contactRoutes' ? 'contact_routes' : found.section}_${found.level}`;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => `${name}_${String(count)}`).sort();
}

/**
 * Loads a bundle as the person `as`, in the order of decision 9; gives a finding for every item (`created`,
 * `updated`, `unchanged`, `absent`) and for every refusal. Nothing is written when the person lacks a
 * permission the bundle needs, or with `dryRun`.
 */
export async function loadBundle(options: LoadOptions): Promise<Finding[]> {
  const { pool, stores, dir, bundle, files, as, waitSeconds, dryRun } = options;
  const connection = await pool.connect();
  try {
    const client: MediaClient = connection;
    const actor = await loadActor(client, as, { secondFactor: true });
    if (actor === undefined) {
      return [finding('refused', 'bundle', undefined, undefined, 'no_person')];
    }

    // Decision 8: every permission the bundle's sections need, held for the organisation plainly, before
    // anything is written.
    const findings: Finding[] = [];
    const contexts = new Map<Permission, Context>();
    for (const section of SECTIONS) {
      if ((bundle[section]?.length ?? 0) === 0) continue;
      const permission = NEEDED[section];
      const context = organisationContext(actor, permission);
      if (context === null)
        findings.push(finding('refused', section, undefined, undefined, 'not_allowed'));
      else contexts.set(permission, context);
    }
    if (findings.length > 0) return findings;

    const own: Context = { actor: ownContext(actor) };
    const ledger = await withContext(client, own, (inner) => readLedger(inner));

    const planned: Plan = {
      regions: plan('regions', bundle.regions, files, ledger, findings),
      seasons: plan('seasons', bundle.seasons, files, ledger, findings),
      pages: plan('pages', bundle.pages, files, ledger, findings),
      resources: plan('resources', bundle.resources, files, ledger, findings),
      contactRoutes: plan('contactRoutes', bundle.contactRoutes, files, ledger, findings),
      redirects: plan('redirects', bundle.redirects, files, ledger, findings),
    };
    const inBundle = new Set(
      SECTIONS.flatMap((section) =>
        (bundle[section] ?? []).map((item) => itemName(section, item.key)),
      ),
    );
    const absent = [...ledger.values()]
      .filter((entry) => !inBundle.has(entry.item))
      .map((entry) => finding('absent', entry.section, entry.key, undefined, undefined));
    const works = allWorks(planned);

    if (dryRun) {
      return [
        ...findings,
        ...works.map((work) => finding(work.level, work.section, work.key, undefined, undefined)),
        ...absent,
      ];
    }

    const run: Run = {
      client,
      stores,
      dir,
      files,
      person: actor.person,
      contexts,
      seasonIds: new Map(
        [...ledger.values()]
          .filter((entry) => entry.section === 'seasons')
          .map((entry) => [entry.key, entry.entityId] as const),
      ),
      own,
      uploads: new Map(),
      known: await withContext(client, own, (inner) => ledgerAssets(inner, ledger)),
      findings,
      log: createLogger({
        service: 'content-load',
        write: (line) => process.stderr.write(`${line}\n`),
      }),
    };

    try {
      await loadRegions(run, planned.regions);
      const refusedRegions = new Set(
        planned.regions.filter((work) => work.refused).map((work) => work.key),
      );
      await loadSeasons(run, planned.seasons, refusedRegions);
      await archiveSeasons(run, planned.seasons);
      await loadResources(run, planned.resources);

      const drafts = await savePageDrafts(run, planned.pages);
      // The heroes' pictures go up with the pages', before the one wait for the worker.
      for (const work of planned.seasons) {
        if (work.entityId !== null && work.item.hero !== undefined) {
          await upload(run, work.item.hero.file, 'image');
        }
      }
      const images: string[] = [];
      for (const pending of run.uploads.values()) {
        const uploaded = await pending;
        if ('asset' in uploaded) images.push(uploaded.asset);
      }
      const states = await waitForWorker(run, images, waitSeconds, options.process);
      await publishPages(run, planned.pages, drafts, states);
      await setHeroes(run, planned.seasons, states);

      await loadRoutes(run, planned.contactRoutes);
      await loadRedirects(run, planned.redirects);
    } finally {
      // Each item written whole is in the ledger already (ruling 22); the run's own entry is written even
      // when a later step stopped the run.
      const whole = works.filter((work) => work.done && !work.refused);
      for (const work of whole) {
        findings.push(finding(work.level, work.section, work.key, undefined, undefined));
      }
      findings.push(...absent);
      await withContext(client, own, async (inner) => {
        await recordChange(inner, {
          action: 'content.load',
          entity: 'content_load',
          entityId: bundleKey(bundle, files),
          fields: countFields(findings),
        });
      });
    }
    return findings;
  } finally {
    connection.release();
  }
}
