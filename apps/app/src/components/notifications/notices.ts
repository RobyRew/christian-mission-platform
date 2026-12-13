/**
 * A person's own choice of notices (docs/slices/P1-14.md, decisions 15 and 25): the kinds their roles bring
 * them (`noticesOf` of packages/email, the rule the two jobs follow), whether each is on, and the switch of
 * one kind. Both run inside the page's transaction under the person's own context, where the policy of
 * `notification_pref` gives the person their own rows alone and the person's actor is read from their own
 * assignments. A post names a kind and the state it asks for; a kind the person does not receive, or a
 * value of another form, is a post the page does not take (`UnknownAction`, 400).
 */
import { readActor } from '@platform/db/actor';
import {
  isNotificationKind,
  type NotificationKind,
  noticesOf,
  notificationsOf,
  setNotification,
} from '@platform/email/notifications';
import type pg from 'pg';

import { UnknownAction } from '../staff/form.ts';

/** The path of the page. */
export const NOTIFICATIONS_PATH = '/settings/notifications';

/** What the page draws: each kind the person receives, in the order of the catalogue, and its state. */
export interface NoticesPage {
  kinds: { kind: NotificationKind; enabled: boolean }[];
}

/** The kinds the person's roles bring them, as the jobs read the roles: with a second factor. */
async function kindsOf(client: pg.PoolClient, person: string): Promise<NotificationKind[]> {
  const actor = await readActor(client, person, { secondFactor: true });
  return actor === undefined ? [] : noticesOf(actor);
}

/** The person's notices and whether each is on. */
export async function loadNotices(client: pg.PoolClient, person: string): Promise<NoticesPage> {
  const kinds = await kindsOf(client, person);
  if (kinds.length === 0) return { kinds: [] };
  const choices = await notificationsOf(client, person);
  return { kinds: kinds.map((kind) => ({ kind, enabled: choices[kind] })) };
}

/** A post of the page: the kind and the state asked for. */
export interface NoticeChoice {
  kind: NotificationKind;
  enabled: boolean;
}

/** The choice a form posts: `kind`, and `enabled` as `true` or `false`. */
export function choiceOf(form: URLSearchParams): NoticeChoice {
  const kind = form.get('kind');
  const enabled = form.get('enabled');
  if (!isNotificationKind(kind) || (enabled !== 'true' && enabled !== 'false')) {
    throw new UnknownAction();
  }
  return { kind, enabled: enabled === 'true' };
}

/** Switches one of the person's notices on or off, and gives the choice made. */
export async function switchNotice(
  client: pg.PoolClient,
  person: string,
  form: URLSearchParams,
): Promise<NoticeChoice> {
  const choice = choiceOf(form);
  if (!(await kindsOf(client, person)).includes(choice.kind)) throw new UnknownAction();
  await setNotification(client, person, choice.kind, choice.enabled);
  return choice;
}
