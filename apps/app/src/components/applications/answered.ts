/**
 * What follows an answer (docs/slices/P1-22.md, 3.1): the next application that waits for one, which opens by itself,
 * and the line that says what was just done, with its Undo. The address of the page that opens names the application
 * that was changed (`?changed=`), and what the line says is read again from the database: an address that is opened
 * later, or by somebody else, says nothing.
 */
import { type Undoable, undoable } from '@platform/apply/staff/decide';
import { APPLICATIONS, Bindings, conditionsOf, orderOf, reachOf } from '@platform/apply/staff/list';
import type { Status, View } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { type Locale, plural, type Translate } from '@platform/i18n';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { asStaff } from '../../staff.ts';
import { countText } from './words.ts';

const log = createLogger({ service: 'app' });

/** The parameter that names the application just changed. */
export const CHANGED = 'changed';

interface Place {
  requestId: string;
  page: string;
}

/**
 * The application that waits for an answer after `id` in the list of `view`, going round to its beginning; null when
 * none is left there. It waits when it was sent or is being read; after one of the waiting list the next is of the
 * waiting list too, as whoever goes through that list answers it. Nobody answers their own, nor one of an archived
 * season, so neither is opened. It is asked before the change, while `id` still stands in the list.
 *
 * The list is the reader's own (`applications.read`), and of it the first they may answer (`applications.decide`):
 * the two may reach differently, as for whoever was given the answers alone by a delegation. One they could not open
 * would be a page that says "not found", without the line and its Undo. Ids alone are read: the page that opens
 * records its reading.
 *
 * Undefined when it could not be read: the change is made all the same, and nothing is said of what is left. `from`
 * is the status `id` had, for a list that is read after its answer (`pressedTwice`).
 */
export async function nextWaiting(
  pool: pg.Pool,
  actor: Actor,
  a: { id: string; view: View; locale: Locale; where: Place; from?: Status },
): Promise<string | null | undefined> {
  const listed = new Bindings();
  const where = conditionsOf(a.view, 'applications.read', listed);
  const order = orderOf(a.view, a.locale, listed);
  const id = listed.bind(a.id.toLowerCase());
  const from = listed.bind(a.from ?? null);
  try {
    const waiting = await asStaff(pool, actor, 'applications.read', (client) =>
      client.query<{ id: string }>(
        `with listed as (
           select a.id::text as id, a.status, row_number() over (order by ${order}) as place,
                  a.person_id <> ctx_person() and s.state <> 'archived' as open
             from ${APPLICATIONS}
            where ${where})
         select other.id
           from listed other
           left join listed here on here.id = ${id}
          where other.id <> ${id} and other.open
            and case when coalesce(${from}::text, here.status) = 'waitlisted' then other.status = 'waitlisted'
                     else other.status in ('submitted', 'in_review') end
          order by other.place > coalesce(here.place, 0) desc, other.place`,
        listed.values,
      ),
    );
    const ids = waiting.rows.map((row) => row.id);
    if (ids.length === 0) return null;
    const answered = new Bindings();
    const among = answered.bind(ids);
    const { rows } = await asStaff(pool, actor, 'applications.decide', (client) =>
      client.query<{ id: string }>(
        `select a.id::text as id from application a
          where a.id = any (${among}::uuid[]) and ${reachOf('applications.decide', answered)}
          order by array_position(${among}::uuid[], a.id)
          limit 1`,
        answered.values,
      ),
    );
    return rows[0]?.id ?? null;
  } catch (error) {
    log.warn('applications next not read', { ...failureFields(error), ...a.where });
    return undefined;
  }
}

/** The change the line speaks of, with the application it is of. */
export interface Changed extends Undoable {
  application: string;
}

/**
 * The reader's own latest change of the application the address names, for as long as it can be taken back; undefined
 * for any other address, once the 30 seconds are over, and when anything else changed the application since.
 */
export async function readChanged(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  where: Place,
): Promise<Changed | undefined> {
  const application = normalId(url.searchParams.get(CHANGED) ?? '');
  if (application === undefined) return undefined;
  const change = await ownChange(pool, actor, application, where);
  return change === undefined ? undefined : { ...change, application };
}

/** The reader's own latest change of `application` while it can be taken back; undefined also when it cannot be read. */
async function ownChange(
  pool: pg.Pool,
  actor: Actor,
  application: string,
  where: Place,
): Promise<Undoable | undefined> {
  try {
    return await asStaff(pool, actor, 'applications.decide', (client) =>
      undoable(client, application),
    );
  } catch (error) {
    log.warn('applications change not read', { ...failureFields(error), ...where });
    return undefined;
  }
}

/**
 * The reader's own change that this one repeats, when a change is refused as stale: the same status from the version the
 * page was drawn with, made a moment ago by the first of two quick presses. The browser shows the answer to the second
 * alone, which would be a refusal, without the line and its Undo.
 */
export async function pressedTwice(
  pool: pg.Pool,
  actor: Actor,
  a: { id: string; expected: number; to: Status; where: Place },
): Promise<Undoable | undefined> {
  const made = await ownChange(pool, actor, a.id, a.where);
  return made?.to === a.to && made.version === a.expected + 1 ? made : undefined;
}

/** Who and what, in one sentence: "Nadia is accepted." */
export function changedText(t: Translate, change: Undoable): string {
  // Nothing moves an application to `submitted`, so no sentence of the line says it.
  const to = change.to === 'submitted' ? 'in_review' : change.to;
  return t(`applications.changed.${to}`, { name: change.givenName });
}

/**
 * How many seconds are left to take the change back, rounded up to fives: thirty right after the answer, and about as
 * many as are left on a page that is opened again.
 */
export function secondsLeft(change: Undoable, now: Date = new Date()): number {
  return Math.max(1, Math.ceil((change.until.getTime() - now.getTime()) / 5000)) * 5;
}

/**
 * When the email leaves, or that none does. Without one the answer is still told, on the page of the person, once it can no
 * longer be taken back; that somebody opened the application is told nowhere (docs/slices/P1-24.md, 2.3, rule 10).
 */
export function emailText(
  t: Translate,
  locale: Locale,
  change: Undoable,
  now: Date = new Date(),
): string {
  if (!change.mailed) {
    return change.to === 'in_review'
      ? t('applications.changed.noEmail')
      : t('applications.changed.onPage', { name: change.givenName });
  }
  const left = secondsLeft(change, now);
  return t(plural(locale, 'applications.changed.email', left), { count: countText(locale, left) });
}
