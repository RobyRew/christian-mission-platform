/**
 * What the page of a season's clone reads and does (docs/slices/P2-10.md; SEA-06), each inside the page's
 * transaction under `seasons.manage` for the organisation: the source season, how many rows of each part a
 * clone would copy, the seasons already cloned from it with their names, the values the form starts with;
 * the post read into a `CloneInput` with the faults the page finds before the store is called.
 */
import type { Translated } from '@platform/forms/definition';
import {
  CLONE_MOST_YEARS,
  type CloneInput,
  type CloneParts,
  cloneParts,
  clonesOf,
  cloneSeason,
  moveYears,
} from '@platform/season/clone';
import { SLUG, SLUG_MAX } from '@platform/season/input';
import { getSeason, type Season } from '@platform/season/store';
import { SeasonError } from '@platform/season/errors';
import type pg from 'pg';

import { FieldFaults } from '../staff/form.ts';

import type { FaultCode } from './form.ts';

/** A season cloned from the source, as the page lists it. */
export interface ClonedSeason {
  id: string;
  name: Translated;
  slug: string;
  state: Season['state'];
  years: number;
  clonedAt: Date;
}

/** What the page draws. */
export interface ClonePage {
  season: Season;
  parts: CloneParts;
  clones: ClonedSeason[];
}

/** The source season, its parts and its clones; `not_found` when there is no such season. */
export async function loadClone(client: pg.PoolClient, seasonId: string): Promise<ClonePage> {
  const season = await getSeason(client, seasonId);
  if (season === null) throw new SeasonError('not_found');
  const parts = await cloneParts(client, season.id);
  const clones: ClonedSeason[] = [];
  for (const record of await clonesOf(client, season.id)) {
    const clone = await getSeason(client, record.seasonId);
    if (clone === null) continue;
    clones.push({
      id: clone.id,
      name: clone.name,
      slug: clone.slug,
      state: clone.state,
      years: record.years,
      clonedAt: record.clonedAt,
    });
  }
  return { season, parts, clones };
}

/** The years a clone moves its dates by when the form is first drawn. */
export const DEFAULT_YEARS = 1;

/** The values the form starts with: the source's name and address with their years moved by one. */
export function cloneValues(season: Season): Record<string, string> {
  return {
    'name.en': moveYears(season.name.en, DEFAULT_YEARS),
    'name.ro': season.name.ro === undefined ? '' : moveYears(season.name.ro, DEFAULT_YEARS),
    'name.es': season.name.es === undefined ? '' : moveYears(season.name.es, DEFAULT_YEARS),
    slug: moveYears(season.slug, DEFAULT_YEARS),
    years: String(DEFAULT_YEARS),
  };
}

/** The choices of the years select, 0 to `CLONE_MOST_YEARS`. */
export const YEAR_CHOICES: readonly number[] = Array.from(
  { length: CLONE_MOST_YEARS + 1 },
  (_, index) => index,
);

const YEARS = /^(?:[0-9]|10)$/;

/**
 * The post read into what `cloneSeason` takes. Throws `FieldFaults` for a field the page refuses before the
 * store: an English name that is blank, an address out of its form, years that are not 0 to 10.
 */
export function cloneInputOf(form: URLSearchParams, source: string): CloneInput {
  const faults = new Map<string, FaultCode>();
  const text = (name: string): string => (form.get(name) ?? '').trim();
  const name: Translated = { en: text('name.en') };
  const ro = text('name.ro');
  const es = text('name.es');
  if (ro !== '') name.ro = ro;
  if (es !== '') name.es = es;
  if (name.en === '') faults.set('name.en', 'blank');
  const slug = text('slug');
  if (slug === '') faults.set('slug', 'blank');
  else if (slug.length > SLUG_MAX || !SLUG.test(slug)) faults.set('slug', 'format');
  const years = text('years');
  if (!YEARS.test(years)) faults.set('years', 'format');
  if (faults.size > 0) throw new FieldFaults(faults);
  return { source, slug, name, years: Number(years) };
}

/** Clones the season as `personId`; returns the new season's id. */
export async function performClone(
  client: pg.PoolClient,
  options: { input: CloneInput; personId: string },
): Promise<string> {
  const { season } = await cloneSeason(client, options);
  return season.id;
}
