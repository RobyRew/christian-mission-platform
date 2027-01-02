/**
 * The posts of the regions (docs/slices/P1-23.md, section 5; docs/slices/P1-01.md, part 2, rulings 40 and 41), each in
 * one transaction under `seasons.manage` for the organisation. A new region is given its key and its place in the list
 * here: nobody is asked for either. A region's own form saves the names of the region it names and adds the country chosen
 * there, and moves it up or down when that button was pressed. Its place and the countries it has are taken from the
 * store and never from the form: a page opened an hour ago would bring back a country that went to another region since.
 */
import { SeasonError } from '@platform/season/errors';
import { REGION_POSITION_MAX } from '@platform/season/input';
import { addRegion, listRegions, type Region, saveRegion } from '@platform/season/store';
import type { Queryable } from '@platform/db/context';
import { foldText } from '@platform/db/search';

import { askedFor } from '../lists/posts.ts';
import { keyOf } from '../lists/key.ts';
import { type FaultCode } from '../season-editor/form.ts';
import { movedRegions, NEW_REGION, parseRegion, regionFormOf } from '../season-editor/region.ts';
import type { Refusal } from '../season-editor/refusal.ts';
import { FieldFaults, type Values } from '../staff/form.ts';

/** The most characters of a key of a region (`REGION_KEY` of packages/season/src/input.ts). */
const KEY_MOST = 30;
/** How far two regions stand from each other in the order, so that one goes between them. */
const STEP = 10;

/** What a post did, and to which region, by its key. */
export interface RegionDone {
  done: 'region.add' | 'region.save';
  region: string;
  /** Its row stays open: it was moved, or was given a country, and the next change is likely the same. */
  again: boolean;
}

/** A post that was refused: its form, `NEW_REGION` or the key of its region, what was typed there, and why. */
export interface RegionPosted {
  form: string;
  values: Values;
  refusal: Refusal;
}

/** Where the button pressed moves the region; nothing for a save alone. */
function moveIn(form: URLSearchParams): 'up' | 'down' | undefined {
  const asked = askedFor(form);
  if (asked === 'region.up') return 'up';
  return asked === 'region.down' ? 'down' : undefined;
}

/**
 * What a region's form says of the names it was read with, in the field `expected`: a region has no version, and names
 * somebody else gave it in the meantime are not written over.
 */
export function namesRead({ name }: Pick<Region, 'name'>): string {
  return JSON.stringify([name.en, name.ro ?? '', name.es ?? '']);
}

export async function performRegion(client: Queryable, form: URLSearchParams): Promise<RegionDone> {
  const target = regionFormOf(form);
  // One post after the other, so that the second reads what the first wrote. In one order, as a move writes two of them.
  await client.query('select 1 from region order by key for update');
  const regions = await listRegions(client);
  if (target === NEW_REGION) {
    const english = foldText(form.get('name.en') ?? '');
    if (english !== '' && regions.some(({ name }) => foldText(name.en) === english)) {
      throw new FieldFaults(new Map<string, FaultCode>([['name.en', 'taken']]));
    }
    const keys = regions.map(({ key }) => key);
    form.set('key', keyOf(english, keys, { between: '-', longest: KEY_MOST }));
    const last = Math.max(0, ...regions.map(({ position }) => position));
    form.set('position', String(Math.min(REGION_POSITION_MAX, last + STEP)));
    const { key } = await addRegion(client, parseRegion(form));
    return { done: 'region.add', region: key, again: false };
  }
  // A region's own form names a region that is there, or nothing of it is read. Regions are not deleted (0025 grants no
  // delete), so the one found here is there for the save below.
  const region = regions.find(({ key }) => key === target);
  if (region === undefined) throw new SeasonError('not_found');
  if (form.get('expected') !== namesRead(region)) throw new SeasonError('stale');
  form.set('position', String(region.position));
  // The store adds the countries it is given and takes none away: the one that was chosen is all it has to know.
  form.delete('countries');
  await saveRegion(client, parseRegion(form, target));
  const move = moveIn(form);
  if (move !== undefined) {
    for (const each of movedRegions(await listRegions(client), target, move)) {
      await saveRegion(client, each);
    }
  }
  return {
    done: 'region.save',
    region: target,
    again: move !== undefined || (form.get('country') ?? '') !== '',
  };
}
