/**
 * What the pages of notifications read (docs/slices/P2-12.md): the list, the count of the bell, the settings
 * (the kinds and whether each is muted, the devices, whether push is set up), and where one notification
 * leads. Every read runs under the person's own context (`asOwn`), where the database gives a person their own
 * rows alone; the rules themselves are in packages/email/src/notify.
 */
import { type Device, listDevices } from '@platform/email/notify/devices';
import { type NotifyKind, WRITTEN_KINDS } from '@platform/email/notify/kinds';
import { pushPublicKeyOf } from '@platform/email/notify/settings';
import {
  listNotifications,
  mutedKinds,
  type NotificationRow,
  unreadCount,
} from '@platform/email/notify/store';
import type { Environment } from '@platform/core/settings';
import type { Queryable } from '@platform/db/context';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';

/** The list's address. */
export const NOTIFICATIONS_LIST_PATH = '/notifications';
/** The settings' address. */
export const NOTIFICATION_SETTINGS_PATH = '/notifications/settings';

/** The address that marks one notification read and leads to what it is about. */
export function openPath(id: string): string {
  return `${NOTIFICATIONS_LIST_PATH}/${id}`;
}

/**
 * Where a notification leads (choice 5): the dashboard for an announcement (it shows them), the person's
 * applications for a decision, their team for its publication, the calendar for a reminder, their tasks
 * across teams for a task given or due (docs/slices/P3-05.md), the person's surveys for one opened or
 * reminded (docs/slices/P4-07.md). Chat leads to the dashboard until its slice gives it a page.
 */
export const TARGETS: Readonly<Record<NotifyKind, string>> = {
  announcement: '/home',
  application_status: '/applications',
  team_published: '/portal/team',
  chat_message: '/home',
  task_assigned: '/portal/tasks',
  task_due: '/portal/tasks',
  event_reminder: '/calendar',
  survey_open: '/surveys',
  survey_reminder: '/surveys',
};

/** The list of the page. */
export function loadList(client: Queryable): Promise<NotificationRow[]> {
  return listNotifications(client);
}

/**
 * The count the bell draws for the person, or nothing when it cannot be read: the bell is drawn on every
 * page, and a page does not fail for it.
 */
export async function bellCount(
  pool: pg.Pool | undefined,
  person: string | undefined,
): Promise<number | undefined> {
  if (pool === undefined || person === undefined) return undefined;
  try {
    const count = await asOwn(pool, person, unreadCount);
    return typeof count === 'number' ? count : undefined;
  } catch {
    return undefined;
  }
}

/** The public key of web push the browser subscribes with, or nothing when push is off on this server. */
export function pushKey(env: Environment = process.env): string | undefined {
  return pushPublicKeyOf(env);
}

/** What the settings draw. */
export interface SettingsPage {
  /** Each kind something writes, and whether the person muted it. */
  kinds: { kind: NotifyKind; muted: boolean }[];
  devices: Device[];
}

export async function loadSettings(client: Queryable, person: string): Promise<SettingsPage> {
  const muted = await mutedKinds(client, person);
  const devices = await listDevices(client);
  return { kinds: WRITTEN_KINDS.map((kind) => ({ kind, muted: muted.has(kind) })), devices };
}
