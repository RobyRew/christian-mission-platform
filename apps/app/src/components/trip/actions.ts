/**
 * The posts of the pages of contributions and travel (docs/slices/P2-04.md), each run inside the page's
 * transaction through `@platform/apply/trip/*`, which refuses with a `TripError`. Each gives the word of the
 * line `?done=` shows after it. A post that names no action of its page is `UnknownAction` (400).
 */
import {
  isContributionState,
  readAmount,
  setContribution,
} from '@platform/apply/trip/contributions';
import { TripError } from '@platform/apply/trip/errors';
import {
  readTravel,
  saveTravel,
  TRAVEL_FIELDS,
  type TravelDetails,
  type TravelField,
} from '@platform/apply/trip/travel';
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { UnknownAction, type Values, versionOf } from '../staff/form.ts';

/** The box of the travel form that says one leaves from where one arrived. */
export const SAME_PLACE = 'samePlace';

/**
 * A post of the contributions' page, under `contributions.set`: `contribution.set` gives an application, a
 * state, an amount and its currency (both empty to follow the season's cost) and the version read.
 */
export async function performContributionAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<string> {
  switch (form.get('action')) {
    case 'contribution.set': {
      const application = normalId(form.get('application') ?? '');
      if (application === undefined) throw new TripError('not_found');
      const state = form.get('state');
      if (!isContributionState(state)) throw new TripError('invalid', ['state']);
      await setContribution(client, {
        application,
        state,
        amount: readAmount(form.get('amount'), form.get('currency')),
        expected: versionOf(form),
      });
      return 'contribution.set';
    }
    default:
      throw new UnknownAction();
  }
}

/**
 * The fields of a posted travel form, as `readTravel` takes them. A day is a chip or, for "Another day", the
 * date typed under the chips: both post the same name, the chip first and empty for another day, so the first
 * value that is not empty is the day. With "Same place as arrival" ticked the place of the departure is that of
 * the arrival, whatever its own hidden field still holds.
 */
export function travelFieldsOf(form: URLSearchParams): Record<TravelField, string> {
  const given = (field: TravelField): string =>
    form.getAll(field).find((value) => value.trim() !== '') ?? '';
  const fields = Object.fromEntries(TRAVEL_FIELDS.map((field) => [field, given(field)])) as Record<
    TravelField,
    string
  >;
  if (form.get(SAME_PLACE) === 'yes') fields.departurePlace = fields.arrivalPlace;
  return fields;
}

/** What a refused travel form is drawn again with: its fields as read, and whether the box was ticked. */
export function travelValuesOf(form: URLSearchParams): Values {
  return {
    ...travelFieldsOf(form),
    [SAME_PLACE]: form.get(SAME_PLACE) === 'yes' ? 'yes' : '',
  };
}

/**
 * What the form is first drawn with: what was given before, the box ticked while one leaves from the place one
 * arrived at; or nothing. The box is never ticked for the person: a place of departure they did not give would
 * read as theirs on the staff's list, from which the pickups are planned.
 */
export function savedValues(travel: TravelDetails | null): Values {
  if (travel === null) return {};
  return {
    ...Object.fromEntries(TRAVEL_FIELDS.map((field) => [field, travel[field] ?? ''])),
    [SAME_PLACE]:
      travel.departurePlace !== null && travel.departurePlace === travel.arrivalPlace ? 'yes' : '',
  };
}

/** The person's post of their travel form for the season of `slug`, in their own context. */
export async function saveOwnTravel(
  client: Queryable,
  person: string,
  slug: string,
  form: URLSearchParams,
): Promise<string> {
  if (form.get('action') !== 'travel.save') throw new UnknownAction();
  const values = readTravel(travelFieldsOf(form));
  await saveTravel(client, person, { slug, expected: versionOf(form), values });
  return 'travel.save';
}
