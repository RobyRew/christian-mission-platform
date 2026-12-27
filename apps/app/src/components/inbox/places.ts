/**
 * An offer of a place and the list of places (docs/slices/P1-22.md, 3.7): what "Add this place" fills in from the
 * message, and whether the list has a place of that name already. For whoever keeps the places alone, by the guard of
 * their page; the place is added in a transaction of `teams.manage`, as that page adds one.
 */
import type { MessageDetail } from '@platform/contact/inbox';
import type { Actor } from '@platform/core/access/authorize';
import type { Translate } from '@platform/i18n';
import type { Location } from '@platform/season/teams/locations';
import type pg from 'pg';

import { sees } from '../../panel/nav.ts';
import { asStaff } from '../../staff.ts';
import { failure } from '../staff/refusal.ts';
import { performLocationAction } from '../teams/actions.ts';
import { loadLocations } from '../teams/load.ts';
import { LOCATIONS_PATH } from '../teams/paths.ts';
import { placeName } from './words.ts';

/** What the page of a message knows of the places. */
export interface PlacesOf {
  /** The id of the place of the same name, when the list has one. */
  known: string | undefined;
}

/** The longest a place's name, whereabouts and note are (packages/season/src/teams/input.ts). */
const LONGEST = { name: 120, place: 200, note: 1000 } as const;

const cut = (text: string, longest: number): string => Array.from(text).slice(0, longest).join('');
const folded = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** Whether the person may add a place, as the page of the places asks. */
export function keepsPlaces(actor: Actor): boolean {
  return sees(actor, LOCATIONS_PATH, {});
}

/** The fields of the new place, from the offer. The sender's name, number and address are not among them. */
export function placeFields(
  t: Translate,
  proposal: NonNullable<MessageDetail['proposal']>,
): { name: string; place: string; note: string } {
  const { place, region, aim } = proposal;
  return {
    name: cut(placeName(t, proposal), LONGEST.name),
    place: cut([place, ...(region === null ? [] : [region])].join(', '), LONGEST.place),
    note: cut(aim, LONGEST.note),
  };
}

/** The places as an offer needs them; `undefined` without an offer, for whoever keeps none, and when they cannot be read. */
export async function readPlaces(
  pool: pg.Pool,
  actor: Actor,
  message: MessageDetail,
  t: Translate,
  where: { requestId: string; page: string },
): Promise<PlacesOf | undefined> {
  if (message.proposal === null || message.spam || !keepsPlaces(actor)) return undefined;
  const { name } = placeFields(t, message.proposal);
  let locations: Location[];
  try {
    locations = await loadLocations(pool, actor);
  } catch (error) {
    failure(error, 'places of an offer failed', where);
    return undefined;
  }
  return { known: locations.find((each) => folded(each.name) === folded(name))?.id };
}

/** Adds the place of a posted form. */
export async function addPlace(pool: pg.Pool, actor: Actor, form: URLSearchParams): Promise<void> {
  const fields = new URLSearchParams({ action: 'location.add' });
  for (const name of ['name', 'place', 'note']) fields.set(name, form.get(name) ?? '');
  await asStaff(pool, actor, 'teams.manage', (client) => performLocationAction(client, fields));
}
