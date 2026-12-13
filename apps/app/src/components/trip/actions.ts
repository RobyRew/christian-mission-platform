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
import { readTravel, saveTravel } from '@platform/apply/trip/travel';
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { UnknownAction, versionOf } from '../staff/form.ts';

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

/** The person's post of their travel form for the season of `slug`, in their own context. */
export async function saveOwnTravel(
  client: Queryable,
  person: string,
  slug: string,
  form: URLSearchParams,
): Promise<string> {
  if (form.get('action') !== 'travel.save') throw new UnknownAction();
  const values = readTravel({
    arrivalOn: form.get('arrivalOn'),
    arrivalTime: form.get('arrivalTime'),
    arrivalPlace: form.get('arrivalPlace'),
    departureOn: form.get('departureOn'),
    departureTime: form.get('departureTime'),
    departurePlace: form.get('departurePlace'),
    transport: form.get('transport'),
    meeting: form.get('meeting'),
    details: form.get('details'),
    special: form.get('special'),
  });
  await saveTravel(client, person, { slug, expected: versionOf(form), values });
  return 'travel.save';
}
