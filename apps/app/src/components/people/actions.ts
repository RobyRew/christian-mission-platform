/**
 * What the pages of the people directory and of the churches do (docs/slices/P2-01.md), each in one
 * transaction under the context of its route's permission: a merge under `applications.decide`, a suspension
 * under `system.manage`, a change of the list of churches under `seasons.manage`. A function here reads the
 * posted form, acts, and gives the outcome a page draws or redirects with: `done` and the action, or the
 * refusal's reason. A failure that is no refusal is logged by its name and code and thrown on.
 */
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import {
  addChurch,
  churchNamed,
  mergeChurch,
  renameChurch,
  unmergeChurch,
} from '@platform/apply/people/churches';
import {
  isLowerId,
  isPeopleError,
  lineText,
  PeopleError,
  type PeopleErrorReason,
} from '@platform/apply/people/errors';
import { mergePerson } from '@platform/apply/people/merge';
import { PEOPLE_SEARCH_LONGEST } from '@platform/apply/people/directory';
import { setSuspension } from '@platform/apply/people/suspend';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { asStaff } from '../../staff.ts';

const log = createLogger({ service: 'app' });

/** What an action came to: done, or refused with a reason the page has a sentence for. */
export type Outcome<D extends string> = { done: D } | { refused: PeopleErrorReason };

/** A refusal of this slice is an outcome; anything else is logged and thrown on. */
function refusedOr(error: unknown, page: string): { refused: PeopleErrorReason } {
  if (isPeopleError(error)) return { refused: error.reason };
  log.error('people action failed', { page, ...failureFields(error) });
  throw error;
}

/** The text of a search posted to the directory, or `invalid`. */
export function searchOf(form: URLSearchParams): string {
  return lineText('q', form.get('q') ?? '', 1, PEOPLE_SEARCH_LONGEST);
}

/**
 * A merge posted from the page of `person`, with the box that says the two were checked to be one person:
 * `target` is the record that stands, `source` the one folded into it, or, where the form does not name it, the
 * other of the two of `pair`. One of them is `person`. Gives the person whose page to come back to: the one that
 * stands after a merge, the page's own after a refusal.
 */
export async function performMerge(
  pool: pg.Pool,
  actor: Actor,
  a: { person: string; form: URLSearchParams },
): Promise<{ outcome: Outcome<'merge' | 'mergeAlumni'>; back: string }> {
  const target = a.form.get('target') ?? '';
  const source =
    a.form.get('source') ?? a.form.getAll('pair').find((each) => each !== target) ?? '';
  if (!isLowerId(source) || !isLowerId(target) || (source !== a.person && target !== a.person)) {
    return { outcome: { refused: 'not_found' }, back: a.person };
  }
  if (a.form.get('confirm') !== 'yes') {
    return {
      outcome: { refused: 'invalid' },
      back: a.person,
    };
  }
  try {
    const { alumni } = await asStaff(pool, actor, 'applications.decide', (client) =>
      mergePerson(client, { person: source, into: target }),
    );
    // The line names the Alumni role when the merge gave one (docs/slices/P4-08.md).
    return { outcome: { done: alumni > 0 ? 'mergeAlumni' : 'merge' }, back: target };
  } catch (error) {
    return { outcome: refusedOr(error, 'people.merge'), back: a.person };
  }
}

/**
 * A suspension (`suspend=yes`) or its lifting (`suspend=no`) posted from the page of `person`, with the box
 * that confirms it. After a suspension the sessions of the account, when the person has one, are dropped
 * through `revoke`; a failure there is logged, and the suspension stands, as no person is found for the
 * account any more.
 *
 * The chat's roster is not asked for here: the `chat-provisioning` job builds every season's roster each
 * round (60 seconds) and sends the one whose digest changed, and since 0076 a roster leaves a suspended person
 * out, so the job's next round sends it without them, and with them again once the suspension is lifted.
 */
export async function performSuspension(
  pool: pg.Pool,
  actor: Actor,
  a: { person: string; form: URLSearchParams; revoke: (sub: string) => Promise<void> },
): Promise<Outcome<'suspend' | 'suspendPerson' | 'reinstate'>> {
  const wanted = a.form.get('suspend');
  if (wanted !== 'yes' && wanted !== 'no') return { refused: 'invalid' };
  if (a.form.get('confirm') !== 'yes') return { refused: 'invalid' };
  const suspended = wanted === 'yes';
  let sub: string | null;
  try {
    ({ sub } = await asStaff(pool, actor, 'system.manage', (client) =>
      setSuspension(client, { person: a.person, actor: actor.person, suspended }),
    ));
  } catch (error) {
    return refusedOr(error, 'people.suspension');
  }
  if (!suspended) return { done: 'reinstate' };
  if (sub === null) return { done: 'suspendPerson' };
  try {
    await a.revoke(sub);
  } catch (error) {
    log.error('sessions of a suspended account not dropped', failureFields(error));
  }
  return { done: 'suspend' };
}

/** The actions of the list of churches. */
export type ChurchAction = 'add' | 'rename' | 'merge' | 'unmerge';

/** The form of a new church, among those a refused post may have come from. */
export const NEW_CHURCH = 'new';

/** What a post to the list of churches came to, with what was typed into the form that was refused. */
export interface ChurchOutcome {
  action: ChurchAction | undefined;
  outcome: Outcome<ChurchAction>;
  /**
   * What the line after it names, by ids: the church it was about, and, after a merge, the spelling the name became with
   * those that moved along, by which it is taken back.
   */
  about?: { church: string; alias?: string; moved?: string };
  /** The form that was refused, `NEW_CHURCH` or the id of its church, and what was typed there. */
  typed?: { church: string; name?: string; version?: string; into?: string };
}

/** The ids of a field that holds several, with commas between them. */
const idsOf = (text: string): string[] => text.split(',').filter((id) => id !== '');

/**
 * Adds a church, renames one, merges one into another, or takes a merge back, by the form's `action`. The church another
 * is merged into is named as people write it, by its own name or a spelling of it: the field completes the names of the
 * list, and a name the list does not have is refused beside it.
 */
export async function performChurch(
  pool: pg.Pool,
  actor: Actor,
  form: URLSearchParams,
): Promise<ChurchOutcome> {
  const action = form.get('action');
  const church = form.get('church') ?? '';
  const change = <T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
    asStaff(pool, actor, 'seasons.manage', work);
  switch (action) {
    case 'add': {
      const name = form.get('name') ?? '';
      try {
        const added = await change((client) => addChurch(client, { name }));
        return { action, outcome: { done: action }, about: { church: added } };
      } catch (error) {
        return {
          action,
          outcome: refusedOr(error, 'churches'),
          typed: { church: NEW_CHURCH, name },
        };
      }
    }
    case 'rename': {
      const name = form.get('name') ?? '';
      const version = Number(form.get('version'));
      try {
        if (!Number.isInteger(version) || version < 1) throw new PeopleError('stale');
        await change((client) => renameChurch(client, { church, version, name }));
        return { action, outcome: { done: action }, about: { church } };
      } catch (error) {
        const outcome = refusedOr(error, 'churches');
        // A name at fault is sent again at the version it was read at; one refused as stale at the one it has now.
        const read = outcome.refused === 'stale' ? {} : { version: String(version) };
        return { action, outcome, typed: { church, name, ...read } };
      }
    }
    case 'merge': {
      const typed = form.get('into') ?? '';
      try {
        const { into, alias, moved } = await change(async (client) => {
          const other = await churchNamed(client, typed);
          return { into: other, ...(await mergeChurch(client, { church, into: other })) };
        });
        return {
          action,
          outcome: { done: action },
          about: { church: into, alias, moved: moved.join(',') },
        };
      } catch (error) {
        return { action, outcome: refusedOr(error, 'churches'), typed: { church, into: typed } };
      }
    }
    case 'unmerge': {
      try {
        const again = await change((client) =>
          unmergeChurch(client, {
            alias: form.get('alias') ?? '',
            moved: idsOf(form.get('moved') ?? ''),
          }),
        );
        return { action, outcome: { done: action }, about: { church: again } };
      } catch (error) {
        return { action, outcome: refusedOr(error, 'churches') };
      }
    }
    default:
      return { action: undefined, outcome: { refused: 'not_found' } };
  }
}
