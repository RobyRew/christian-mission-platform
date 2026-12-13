/**
 * What the person's pages of the checklists do on a post (docs/slices/P2-06.md), each in one transaction
 * under a context made for `checklists.use`. A post names what it asks (`action`); a form the page does not
 * take is `UnknownAction` (400), and a refusal of the rules is a `ChecklistError` the page draws as a sentence.
 */
import type { Actor } from '@platform/core/access/authorize';
import { acknowledgeRules, setItem } from '@platform/season/checklists/own';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { UnknownAction } from '../staff/form.ts';

/** Acknowledges the rules of the revision the form names (`action=acknowledge`, `revision`). */
export async function acknowledge(
  pool: pg.Pool,
  actor: Actor,
  form: URLSearchParams,
): Promise<{ acknowledgedAt: Date }> {
  if (form.get('action') !== 'acknowledge') throw new UnknownAction();
  return asStaff(pool, actor, 'checklists.use', (client) =>
    acknowledgeRules(client, actor.person, { revision: form.get('revision') }),
  );
}

/** Ticks or clears the item the form names (`action=item`, `item`, `done` of `1` or `0`) in `season`. */
export async function tick(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  form: URLSearchParams,
): Promise<{ item: string; done: boolean }> {
  if (form.get('action') !== 'item') throw new UnknownAction();
  return asStaff(pool, actor, 'checklists.use', (client) =>
    setItem(client, actor.person, season, { item: form.get('item'), done: form.get('done') }),
  );
}
