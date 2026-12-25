/**
 * What a season's page reads to draw itself (docs/slices/P1-01.md, part 2): the season, the regions with
 * the season's cost and contact in each and the people who may be chosen there, the words of each public
 * state, the hero's asset, and, on a public season opened with `?asset=`, the picture that person uploaded
 * and has not yet used (ruling 27). Everything is read in the page's one transaction, under the context of
 * `seasons.manage`; the contacts and the candidates are personal data, and the store records each reading.
 *
 * The state page reads the season, the states a person may move it into with the readiness items before
 * each, and its history (decision 9), with the titles of the blocks and resources its items name (ruling 48).
 */
import {
  needsReadiness,
  personMay,
  SEASON_STATES,
  type SeasonState,
} from '@platform/core/season/states';
import { currentRevision } from '@platform/content/store';
import type { Queryable } from '@platform/db/context';
import { type Locale, translator } from '@platform/i18n';
import { getAsset, type MediaAsset, type MediaClient } from '@platform/media/assets';
import { readiness, type ReadinessItem } from '@platform/season/readiness';
import {
  type ContactCandidate,
  contactCandidates,
  getSeason,
  history,
  listContacts,
  listCosts,
  listRegions,
  listSeasons,
  listWords,
  readLowestAge,
  type Region,
  type Season,
  type SeasonContact,
  type SeasonCost,
  type SeasonTransition,
  type SeasonWords,
} from '@platform/season/store';

import { typeName } from '../page-editor/words.ts';
import { textIn } from '../staff/words.ts';

import { type Due, dueOf } from './due.ts';
import { blockId, type ItemNames, regionsOnly } from './words.ts';

export interface RegionRow {
  region: Region;
  cost: SeasonCost | undefined;
  contact: SeasonContact | undefined;
  candidates: readonly ContactCandidate[];
}

export interface SeasonPage {
  season: Season;
  /**
   * The lowest age the season takes (docs/slices/P1-22.md, P-297), read under `seasons.manage` for the one field
   * that sets it; null when it refuses nobody.
   */
  lowestAge: number | null;
  regions: readonly RegionRow[];
  words: readonly SeasonWords[];
  /** The asset of the hero, when the season has one and the asset is still there. */
  hero: MediaAsset | null;
  /** The picture named by `?asset=`: shown only to the person who uploaded it, and only as an image. */
  stored: MediaAsset | null;
}

/**
 * The page of season `id`, or `null` when there is no such season. `asset` is the value of `?asset=`;
 * `person` the person of the session, whose upload alone it may name.
 */
export async function loadSeasonPage(
  client: MediaClient,
  options: { id: string; person: string; asset: string | null },
): Promise<SeasonPage | null> {
  const season = await getSeason(client, options.id);
  if (season === null) return null;
  // One connection answers one query at a time: the reads go one after the other.
  const lowestAge = await readLowestAge(client, season.id);
  const regions = await listRegions(client);
  const costs = await listCosts(client, season.id);
  const contacts = await listContacts(client, season.id);
  const words = await listWords(client, season.id);
  const rows: RegionRow[] = [];
  for (const region of regions) {
    rows.push({
      region,
      cost: costs.find((cost) => cost.region === region.key),
      contact: contacts.find((contact) => contact.region === region.key),
      candidates: await contactCandidates(client, { season: season.id, region: region.key }),
    });
  }
  const hero = season.hero === null ? null : await getAsset(client, season.hero.asset);
  const named = options.asset === null ? null : await getAsset(client, options.asset.toLowerCase());
  const stored =
    named !== null &&
    named.kind === 'image' &&
    named.uploadedBy === options.person &&
    named.id !== season.hero?.asset
      ? named
      : null;
  return { season, lowestAge, regions: rows, words, hero, stored };
}

/** One state a person may move the season into, and the items of the readiness check before it. */
export interface NextStep {
  target: SeasonState;
  /** Blocking first, as `readiness` gives them; none before a state that runs no check. */
  items: readonly ReadinessItem[];
  blocked: boolean;
}

export interface StatePage {
  season: Season;
  steps: readonly NextStep[];
  /** The warnings of a change into the state the season is in, drawn after a change (ruling 26). */
  warnings: readonly ReadinessItem[];
  history: readonly SeasonTransition[];
  /** The names in the page's language of the regions, blocks and resources the items name. */
  names: ItemNames;
}

/** The states a person may move a season in `state` into (decision 7): one forward, or a draft archived. */
export function targetsOf(state: SeasonState): SeasonState[] {
  return SEASON_STATES.filter((target) => personMay(state, target));
}

/** A text in the three languages as a row of the content or the resources gives it. */
type StoredText = Readonly<{ en: string; ro?: string; es?: string }>;

/**
 * The title of each block the items name, by `blockId`, from the current published revision of its page:
 * the block's heading, or a hero's headline; a block with neither is named by its kind, since its key says
 * nothing to a reader. Each page is read once.
 */
async function blockTitles(
  client: MediaClient,
  items: readonly ReadinessItem[],
  locale: Locale,
): Promise<Map<string, string>> {
  const t = translator(locale);
  const titles = new Map<string, string>();
  const pages = new Set(
    items.flatMap((item) =>
      item.page !== undefined && item.block !== undefined ? [item.page] : [],
    ),
  );
  for (const page of pages) {
    const revision = await currentRevision(client, page);
    for (const block of revision?.blocks ?? []) {
      const title: StoredText | undefined =
        block.type === 'hero' ? block.headline : 'heading' in block ? block.heading : undefined;
      const text = title === undefined ? '' : textIn(title, locale).trim();
      titles.set(blockId(page, block.key), text === '' ? typeName(t, block.type) : text);
    }
  }
  return titles;
}

/**
 * The title of each resource the items name, by its id, in one read of the table: the store of resources
 * is not a dependency of `app`, and its title is all the page needs.
 */
async function resourceTitles(
  client: MediaClient,
  items: readonly ReadinessItem[],
  locale: Locale,
): Promise<Map<string, string>> {
  const ids = [...new Set(items.flatMap((item) => item.resource ?? []))];
  if (ids.length === 0) return new Map();
  const { rows } = await client.query<{ id: string; title: StoredText }>(
    'select id, title from resource where id = any($1::uuid[])',
    [ids],
  );
  return new Map(rows.map((row) => [row.id, textIn(row.title, locale)]));
}

/**
 * The state page of season `id`, or `null` when there is no such season. `changed`: the page is drawn
 * after a change, and lists the warnings of a change into the state the season is now in.
 */
export async function loadStatePage(
  client: MediaClient,
  options: { id: string; locale: Locale; changed: boolean },
): Promise<StatePage | null> {
  const season = await getSeason(client, options.id);
  if (season === null) return null;
  const steps: NextStep[] = [];
  for (const target of targetsOf(season.state)) {
    const items = needsReadiness(target) ? await readiness(client, season, target) : [];
    steps.push({ target, items, blocked: items.some((item) => item.weight === 'blocking') });
  }
  const warnings =
    options.changed && needsReadiness(season.state)
      ? await readiness(client, season, season.state, { only: 'warning' })
      : [];
  const regions = await listRegions(client);
  const items = [...steps.flatMap((step) => step.items), ...warnings];
  return {
    season,
    steps,
    warnings,
    history: await history(client, season.id),
    names: {
      regions: new Map(regions.map((region) => [region.key, textIn(region.name, options.locale)])),
      blocks: await blockTitles(client, items, options.locale),
      resources: await resourceTitles(client, items, options.locale),
    },
  };
}

export interface ListPage {
  seasons: readonly Season[];
  due: ReadonlyMap<string, Due>;
  /** The regions' names for the items; the blocking items the list shows name no block or resource. */
  names: ItemNames;
}

/** The list of seasons, where each stands against its dates, and the regions' names for the items. */
export async function loadListPage(client: Queryable, locale: Locale): Promise<ListPage> {
  const seasons = await listSeasons(client);
  const due = await dueOf(client, seasons);
  const regions = await listRegions(client);
  return {
    seasons,
    due,
    names: regionsOnly(new Map(regions.map((region) => [region.key, textIn(region.name, locale)]))),
  };
}
