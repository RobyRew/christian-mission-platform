/**
 * A person's own checklists and their acknowledgement of the rules (docs/slices/P2-06.md; POR-04, PUB-05).
 * Every function runs in its caller's transaction, in a context made for `checklists.use`, and sends raw SQL
 * with bound values only. The tables' policies hold the same whoever wrote the statements
 * (0037_checklists.sql): a person reads and writes their own rows, ticks only in a season the context reaches,
 * and acknowledges only the current rules; these functions name the refusals.
 *
 * Every read of a person's rows is recorded with its count, every change by its action and the names of its
 * fields.
 */
import { ITEM_KEY } from '@platform/content/blocks';
import { isId, normalId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';
import type { Locale } from '@platform/i18n';

import { ChecklistError, refusing } from './errors.ts';
import {
  type Card,
  CHECKLIST_TONES,
  cardsOf,
  checklistKeys,
  readRules,
  type Rules,
  seasonValuesOf,
} from './rules.ts';

/** A season whose checklists the person may use. */
export interface OwnSeason {
  id: string;
  slug: string;
  name: Translated;
  state: SeasonState;
  /** `YYYY-MM-DD`, or null before the season has a first day. */
  startsOn: string | null;
}

/** A season of the list, with how many of its items the person ticked. */
export interface OwnSeasonSummary extends OwnSeason {
  items: number;
  ticked: number;
}

/** The current rules and where the person stands with them. */
export interface OwnRules {
  /** `null` while the Rules page has no published revision. */
  rules: Rules | null;
  /** When the person acknowledged the current rules; null when they have not. */
  acknowledgedAt: Date | null;
  /** When the person last acknowledged an earlier revision; null when they never did. */
  earlierAt: Date | null;
}

/** The checklists of one season as the person sees them. */
export interface OwnChecklist {
  season: OwnSeason;
  own: OwnRules;
  /** The preparation and packing cards of the current rules, resolved in the page's language. */
  cards: Card[];
  /** The keys of the drawn items the person ticked. */
  ticked: string[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

interface SeasonRow {
  id: string;
  slug: string;
  name: Translated;
  state: SeasonState;
  starts_on: string | null;
}

/**
 * The seasons the context reaches for `checklists.use`, drafts left out (choice 9), the archived last; with
 * `only`, that season alone or none.
 */
async function seasonsInReach(client: Queryable, only?: string): Promise<OwnSeason[]> {
  const result = await client.query(
    `select s.id::text as id, s.slug, s.name, s.state, s.starts_on::text as starts_on
       from season s
      where s.state <> 'draft'
        and season_in_reach('checklists.use', s.id)
        and ($1::uuid is null or s.id = $1::uuid)
      order by (s.state = 'archived'), s.starts_on desc nulls last, s.id`,
    [only ?? null],
  );
  return rowsOf<SeasonRow>(result).map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    state: row.state,
    startsOn: row.starts_on,
  }));
}

/** The season of an input, in reach, or a refusal: `invalid` for no id, `not_found` for none in reach. */
async function seasonOf(client: Queryable, value: unknown): Promise<OwnSeason> {
  const id = typeof value === 'string' ? normalId(value) : undefined;
  if (id === undefined) throw new ChecklistError('invalid');
  const [season] = await seasonsInReach(client, id);
  if (season === undefined) throw new ChecklistError('not_found');
  return season;
}

/** The current rules and the person's acknowledgements of them and of earlier revisions. */
export async function readOwnRules(client: Queryable, person: string): Promise<OwnRules> {
  const rules = await readRules(client);
  if (!isId(person)) return { rules, acknowledgedAt: null, earlierAt: null };
  const acks = rowsOf<{ revision: string; at: Date | string }>(
    await client.query(
      `select k.revision_id::text as revision, k.acknowledged_at as at
         from rules_ack k
        where k.person_id = $1
        order by k.acknowledged_at desc`,
      [person],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'rules_ack',
    filter: { person_id: person },
    rowCount: acks.length,
  });
  const current = acks.find((ack) => rules !== null && ack.revision === rules.id);
  const earlier = acks.find((ack) => ack.revision !== rules?.id);
  return {
    rules,
    acknowledgedAt: current === undefined ? null : dateOf(current.at),
    earlierAt: earlier === undefined ? null : dateOf(earlier.at),
  };
}

/** The person's ticks in each season, or in one, by season. */
async function ticksOf(
  client: Queryable,
  person: string,
  season?: string,
): Promise<Map<string, Set<string>>> {
  const rows = rowsOf<{ season: string; item: string }>(
    await client.query(
      `select c.season_id::text as season, c.item_key as item
         from checklist_state c
        where c.person_id = $1 and ($2::uuid is null or c.season_id = $2::uuid)`,
      [person, season ?? null],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'checklist_state',
    filter: season === undefined ? { person_id: person } : { person_id: person, season_id: season },
    rowCount: rows.length,
  });
  const ticks = new Map<string, Set<string>>();
  for (const row of rows) {
    const set = ticks.get(row.season) ?? new Set<string>();
    set.add(row.item);
    ticks.set(row.season, set);
  }
  return ticks;
}

/**
 * The rules and every season the person may use, each with the number of its items and of those the person
 * ticked, counted against the current rules.
 */
export async function listOwnChecklists(
  client: Queryable,
  person: string,
): Promise<{ own: OwnRules; seasons: OwnSeasonSummary[] }> {
  const own = await readOwnRules(client, person);
  if (!isId(person)) return { own, seasons: [] };
  const seasons = await seasonsInReach(client);
  const ticks = await ticksOf(client, person);
  const summaries: OwnSeasonSummary[] = [];
  for (const season of seasons) {
    const values = await seasonValuesOf(client, season.id, 'en');
    const keys = own.rules === null ? [] : checklistKeys(own.rules.blocks, values ?? undefined);
    const ticked = ticks.get(season.id) ?? new Set<string>();
    summaries.push({
      ...season,
      items: keys.length,
      ticked: keys.filter((key) => ticked.has(key)).length,
    });
  }
  return { own, seasons: summaries };
}

/** The checklists of a season the person may use; `invalid` or `not_found` for a season they may not. */
export async function readOwnChecklist(
  client: Queryable,
  person: string,
  season: unknown,
  locale: Locale,
): Promise<OwnChecklist> {
  const found = await seasonOf(client, season);
  const own = await readOwnRules(client, person);
  const values = await seasonValuesOf(client, found.id, locale);
  const cards =
    own.rules === null
      ? []
      : cardsOf(own.rules.blocks, CHECKLIST_TONES, locale, values ?? undefined);
  const ticks = isId(person)
    ? await ticksOf(client, person, found.id)
    : new Map<string, Set<string>>();
  const ticked = ticks.get(found.id) ?? new Set<string>();
  const drawn = cards.flatMap((card) => card.items.map((item) => item.key));
  return { season: found, own, cards, ticked: drawn.filter((key) => ticked.has(key)) };
}

/** What a tick or a clear asks: the item's key, and whether it is done (`1`) or not (`0`). */
export interface ItemInput {
  item: unknown;
  done: unknown;
}

function doneOf(value: unknown): boolean {
  if (value === true || value === '1') return true;
  if (value === false || value === '0') return false;
  throw new ChecklistError('invalid');
}

/**
 * Ticks or clears an item of a season's checklists for the person (choice 8): the state the input names, so
 * that the same press twice changes nothing. `invalid` for an input out of form, `not_found` for a season out
 * of reach, `archived` for an archived one, `no_rules` without published rules, `not_on_list` for an item
 * that is not on its checklists.
 */
export async function setItem(
  client: Queryable,
  person: string,
  season: unknown,
  input: ItemInput,
): Promise<{ item: string; done: boolean }> {
  const item = typeof input.item === 'string' ? input.item : '';
  if (!ITEM_KEY.test(item)) throw new ChecklistError('invalid');
  const done = doneOf(input.done);
  if (!isId(person)) throw new ChecklistError('not_found');
  const found = await seasonOf(client, season);
  if (found.state === 'archived') throw new ChecklistError('archived');
  const rules = await readRules(client);
  if (rules === null) throw new ChecklistError('no_rules');
  const values = await seasonValuesOf(client, found.id, 'en');
  if (!checklistKeys(rules.blocks, values ?? undefined).includes(item)) {
    throw new ChecklistError('not_on_list');
  }
  // The state the press names: a tick already there, or a clear of one that is not, changes nothing and
  // records nothing.
  const changed = await refusing(async () => {
    const result = done
      ? await client.query(
          `insert into checklist_state (season_id, item_key) values ($1, $2)
           on conflict (person_id, season_id, item_key) do nothing`,
          [found.id, item],
        )
      : await client.query(
          `delete from checklist_state where person_id = $1 and season_id = $2 and item_key = $3`,
          [person, found.id, item],
        );
    return ((result as { rowCount?: number | null }).rowCount ?? 0) > 0;
  });
  if (changed) {
    await recordChange(client, {
      action: done ? 'checklist.tick' : 'checklist.clear',
      entity: 'checklist_state',
      fields: ['item_key'],
    });
  }
  return { item, done };
}

/**
 * Records that the person read the current rules (choice 3), once a revision: the revision the page was drawn
 * with, which has to be the current one (`stale` otherwise). A second press gives the first acknowledgement
 * back and records nothing. `invalid` for a revision out of form, `no_rules` without published rules.
 */
export async function acknowledgeRules(
  client: Queryable,
  person: string,
  input: { revision: unknown },
): Promise<{ id: string; acknowledgedAt: Date }> {
  const revision = typeof input.revision === 'string' ? normalId(input.revision) : undefined;
  if (revision === undefined) throw new ChecklistError('invalid');
  if (!isId(person)) throw new ChecklistError('not_found');
  const rules = await readRules(client);
  if (rules === null) throw new ChecklistError('no_rules');
  if (rules.id !== revision) throw new ChecklistError('stale');
  const [made] = await refusing(async () =>
    rowsOf<{ id: string; at: Date | string }>(
      await client.query(
        `insert into rules_ack (revision_id) values ($1)
         on conflict (person_id, revision_id) do nothing
         returning id::text as id, acknowledged_at as at`,
        [revision],
      ),
    ),
  );
  if (made !== undefined) {
    await recordChange(client, {
      action: 'rules.acknowledge',
      entity: 'rules_ack',
      entityId: made.id,
      fields: ['revision_id'],
    });
    return { id: made.id, acknowledgedAt: dateOf(made.at) };
  }
  const [kept] = rowsOf<{ id: string; at: Date | string }>(
    await client.query(
      `select k.id::text as id, k.acknowledged_at as at
         from rules_ack k
        where k.person_id = $1 and k.revision_id = $2`,
      [person, revision],
    ),
  );
  if (kept === undefined) throw new ChecklistError('not_found');
  return { id: kept.id, acknowledgedAt: dateOf(kept.at) };
}
