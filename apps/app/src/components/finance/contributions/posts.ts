/**
 * The posts of the contributions (docs/slices/P1-22.md, 3.6; docs/slices/P1-23.md, section 6), at the address they had,
 * under `contributions.set`:
 *
 * - `contribution.paid` marks paid whoever is named (`item`, an application with the version it was read with, once or
 *   as often as rows are ticked), and `contribution.unpaid` takes that back. Neither says anything of a sum: the
 *   amount staff set stays, and the database writes down what was paid (0098).
 * - `contribution.set` is the sheet of one person: the state and the sum.
 * - `contribution.remind` asks first, and with the answer sends. The rows that were ticked for it stay ticked under the
 *   question and after "Not now".
 *
 * Each person of a mark is a transaction of their own, so that one who changed meanwhile stops nobody else. The page
 * the press came from is led back to: the view, or Today when the post names it.
 */
import type { AskedReminders } from '@platform/apply/staff/remind';
import { readApplicationContribution, setContribution } from '@platform/apply/trip/contributions';
import { TripError } from '@platform/apply/trip/errors';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import type pg from 'pg';

import type { AppSettings } from '../../../settings.ts';
import { asStaff } from '../../../staff.ts';
import { paidTwice } from '../../applications/paid.ts';
import {
  cameFrom,
  FROM_FIELD,
  leftOfAsked,
  type NamedLeft,
  remindedAddress,
} from '../../applications/remind.ts';
import { answerOf, type Kept } from '../../panel/question.ts';
import { UnknownAction } from '../../staff/form.ts';
import { performContributionAction } from '../../trip/actions.ts';
import { itemsOf, type Named, remindedOf, tickedOf } from './items.ts';
import { CHANGED, PAID, rowAnchor, SAVED, UNPAID } from './paths.ts';
import { askOwed, remindOwed } from './remind.ts';

/** What a post is done with. */
export interface Posting {
  pool: pg.Pool;
  actor: Actor;
  settings: AppSettings;
  /** The season of the view, for reading again what somebody marked a moment ago. */
  season: string | undefined;
  /** The view the press came from, with `more` said in its address. */
  view: (more?: Readonly<Record<string, string>>) => string;
}

export type Posted =
  | { leads: string }
  /**
   * The question before a reminder, over the view, with the fields it posts and where "Not now" leads; it posts them back
   * where they are ticked rows.
   */
  | { asks: AskedReminders; fields: Kept[]; back: string | undefined }
  /** "Not now": the view as it was, with its rows ticked. */
  | { unasked: true }
  /** Nobody named can be reminded now, and why. */
  | { nobody: NamedLeft[] };

/** `address` with `more` said in it. */
function saying(address: string, more: Readonly<Record<string, string>>): string {
  const url = new URL(address, 'https://panel.invalid');
  for (const [name, value] of Object.entries(more)) url.searchParams.set(name, value);
  return url.pathname + url.search;
}

/**
 * Whether somebody who changed since the page was read was marked paid, or taken back, by the same press: of two quick
 * presses the first made the change, and the browser shows the answer to the second alone.
 */
async function doneAlready(
  posting: Posting,
  { application, expected }: Named,
  state: 'paid' | 'pending',
): Promise<boolean> {
  const { pool, actor, season } = posting;
  if (season === undefined) return false;
  const row = await asStaff(pool, actor, 'contributions.set', (client) =>
    readApplicationContribution(client, season, application),
  );
  if (state === 'paid') return paidTwice(row, expected);
  return row?.state === 'pending' && row.version === (expected ?? 0) + 1;
}

/** Marks each, and gives those marked and those left as they were; refused when it marked nobody. */
async function mark(
  posting: Posting,
  items: readonly Named[],
  state: 'paid' | 'pending',
): Promise<{ marked: string[]; changed: string[] }> {
  const marked: string[] = [];
  const changed: string[] = [];
  let refusal: TripError | undefined;
  for (const item of items) {
    try {
      await asStaff(posting.pool, posting.actor, 'contributions.set', (client) =>
        setContribution(client, { ...item, state }),
      );
      marked.push(item.application);
    } catch (error) {
      if (!(error instanceof TripError)) throw error;
      if (error.code === 'stale' && (await doneAlready(posting, item, state))) {
        marked.push(item.application);
        continue;
      }
      changed.push(item.application);
      refusal ??= error;
    }
  }
  if (refusal !== undefined && marked.length === 0) throw refusal;
  return { marked, changed };
}

export async function performPost(form: URLSearchParams, posting: Posting): Promise<Posted> {
  const { pool, actor, settings, view } = posting;
  const from = cameFrom(form);
  /** The page the press came from, with `more` said in its address. */
  const back = (more: Readonly<Record<string, string>> = {}): string =>
    from === undefined ? view(more) : saying(from, more);
  switch (form.get('action')) {
    case 'contribution.paid': {
      const { marked, changed } = await mark(posting, itemsOf(form), 'paid');
      return {
        leads: back({
          [PAID]: marked.join(','),
          ...(changed.length === 0 ? {} : { [CHANGED]: changed.join(',') }),
        }),
      };
    }
    case 'contribution.unpaid': {
      const { changed } = await mark(posting, itemsOf(form), 'pending');
      return {
        leads: back({
          done: UNPAID,
          ...(changed.length === 0 ? {} : { [CHANGED]: changed.join(',') }),
        }),
      };
    }
    case 'contribution.set': {
      // The list of currencies always posts one; without a sum it names nothing.
      const said = new URLSearchParams(form);
      if ((said.get('amount') ?? '').trim() === '') said.set('currency', '');
      await asStaff(pool, actor, 'contributions.set', (client) =>
        performContributionAction(client, said),
      );
      const application = normalId(form.get('application') ?? '') ?? '';
      return { leads: `${view({ done: SAVED })}#${rowAnchor(application)}` };
    }
    case 'contribution.remind': {
      const rows = remindedOf(form);
      const answer = answerOf(form);
      const ofTicked = from === undefined && tickedOf(form).length > 0;
      if (answer === 'no') return ofTicked ? { unasked: true } : { leads: back() };
      if (answer === 'yes') {
        const { sent } = await remindOwed(pool, actor, settings, rows);
        if (sent > 0) return { leads: remindedAddress(back(), sent) };
      }
      const asks = await askOwed(pool, actor, settings, rows);
      const reached = asks.people.filter(({ left }) => left === null);
      if (reached.length === 0) return { nobody: leftOfAsked(asks.people) };
      return {
        asks,
        back: ofTicked ? undefined : back(),
        fields: [
          ['action', 'contribution.remind'],
          ...(from === undefined ? [] : [[FROM_FIELD, from] as const]),
          ...form
            .getAll('item')
            .map((item, index): Kept => [
              asks.people[index]?.left === null ? 'item' : 'left',
              item,
            ]),
        ],
      };
    }
    default:
      throw new UnknownAction();
  }
}
