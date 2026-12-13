/**
 * What the builder's pages read, each inside the page's transaction (docs/slices/P1-11.md, part 2, rulings
 * 32, 36 and 37). The season of the address is read first: one that the context does not reach or that does
 * not exist gives `null`, which the page answers 404. A version is found among the season's own by its
 * number, never by an id of the address.
 */
import type { FormKind } from '@platform/forms/definition';
import {
  currentPublished,
  getDefinition,
  listVersions,
  type StoredDefinition,
  type VersionSummary,
} from '@platform/forms/store';
import { getSeason, type Season } from '@platform/season/store';
import type pg from 'pg';

import { KIND } from './actions.ts';

/** What the page of a season's questions draws. */
export interface QuestionsPage {
  season: Season;
  /** The questions of an archived season are read only (ruling 36). */
  archived: boolean;
  /** Every version, highest first, the draft among them. */
  versions: readonly VersionSummary[];
  draft: StoredDefinition | null;
  current: StoredDefinition | null;
  /** Whether the draft's questions differ from the published ones, or from none before the first version. */
  changed: boolean;
}

export async function loadQuestions(
  client: pg.PoolClient,
  id: string,
  kind: FormKind = KIND,
): Promise<QuestionsPage | null> {
  const season = await getSeason(client, id);
  if (season === null) return null;
  const versions = await listVersions(client, id, kind);
  const current = await currentPublished(client, id, kind);
  const drafted = versions.find((version) => version.status === 'draft');
  const draft = drafted === undefined ? null : await getDefinition(client, drafted.id);
  const published = JSON.stringify(current?.definition ?? { questions: [] });
  return {
    season,
    archived: season.state === 'archived',
    versions,
    draft,
    current,
    changed: draft !== null && JSON.stringify(draft.definition) !== published,
  };
}

/** One version of a season's questions, by its number. */
export interface VersionPage {
  season: Season;
  version: StoredDefinition;
}

export async function loadVersion(
  client: pg.PoolClient,
  id: string,
  number: number,
): Promise<VersionPage | null> {
  const season = await getSeason(client, id);
  if (season === null) return null;
  const versions = await listVersions(client, id, KIND);
  const named = versions.find((version) => version.version === number);
  const version = named === undefined ? null : await getDefinition(client, named.id);
  return version === null ? null : { season, version };
}
