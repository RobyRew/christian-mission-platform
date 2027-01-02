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
  markSeen,
  mutedKinds,
  type NotificationRow,
  unreadCount,
} from '@platform/email/notify/store';
import type { Environment } from '@platform/core/settings';
import type { Queryable } from '@platform/db/context';
import type pg from 'pg';
import { createHash } from 'node:crypto';

import { asOwn } from '../../applicant.ts';

import { APPLICATIONS_PATH, OWN_APPLICATIONS, SEASON_PARAMETER } from '../application/paths.ts';
import { DOOR_PATH } from '../door/paths.ts';
import { ownSurveyPath } from '../surveys/paths.ts';
import { portalTaskPath, TEAM_TASKS_PATH } from '../tasks/paths.ts';
import { PORTAL_TEAM_PATH } from '../teams/paths.ts';

import { type Subject, subjectsOf } from './subjects.ts';

/**
 * The address the list had before "For me" of Messages (docs/slices/P1-23.md, section 4), which leads on to it; under it
 * each notification opens, and its post marks every one read. The menu knows the page by this pattern.
 */
export const NOTIFICATIONS_LIST_PATH = '/notifications';
/** The settings' address. */
export const NOTIFICATION_SETTINGS_PATH = '/notifications/settings';

/** The address that marks one notification read and leads to what it is about. */
export function openPath(id: string): string {
  return `${NOTIFICATIONS_LIST_PATH}/${id}`;
}

/**
 * The page a notification leads to (choice 5) when what it is about is not there any more; else its own place on
 * it (`placeOf`): Today, at the door, for an announcement (it shows them), the person's
 * applications for a decision, their team once it is ready, the calendar for an event, their tasks
 * across teams for a task given or due (docs/slices/P3-05.md), Today, which names the surveys to answer, for one opened or
 * reminded (docs/slices/P4-07.md). Chat leads to Today until its slice gives it a page.
 */
export const TARGETS: Readonly<Record<NotifyKind, string>> = {
  announcement: DOOR_PATH,
  application_status: OWN_APPLICATIONS,
  team_ready: PORTAL_TEAM_PATH,
  chat_message: DOOR_PATH,
  task_assigned: TEAM_TASKS_PATH,
  task_due: TEAM_TASKS_PATH,
  event_reminder: '/calendar',
  event_changed: '/calendar',
  survey_open: DOOR_PATH,
  survey_reminder: DOOR_PATH,
};

/**
 * The place of one thing on the page its notification leads to: the task, the survey, the event's day in the
 * calendar, the announcement on the dashboard, and for a decision the application of its season (`about`), which the
 * email of the same decision names too.
 */
export function placeOf(kind: NotifyKind, subject: string, about?: Subject): string {
  switch (kind) {
    case 'application_status':
      return about?.season === undefined
        ? TARGETS[kind]
        : `${APPLICATIONS_PATH}?${SEASON_PARAMETER}=${encodeURIComponent(about.season)}`;
    case 'announcement':
      return `${DOOR_PATH}#announcement-${subject}`;
    case 'task_assigned':
    case 'task_due':
      return portalTaskPath(subject);
    case 'event_reminder':
    case 'event_changed':
      return `/calendar#event-${subject}`;
    case 'survey_open':
    case 'survey_reminder':
      return ownSurveyPath(subject);
    default:
      return TARGETS[kind];
  }
}

/** The list of the page, and what each of its rows is about by the id it names (./subjects.ts). */
export interface ListPage {
  rows: NotificationRow[];
  subjects: Map<string, Subject>;
}

export async function loadList(client: Queryable): Promise<ListPage> {
  const rows = await listNotifications(client);
  return { rows, subjects: await subjectsOf(client, rows) };
}

/** The list as it is shown, with what was not read before, and marks it read: whoever sees it has read it. */
export async function loadSeen(client: Queryable): Promise<ListPage> {
  const page = await loadList(client);
  if (page.rows.some((row) => row.readAt === null)) await markSeen(client, page.rows);
  return page;
}

/** What an address of the list says beside its language: the line after a post. */
export function keptParameters(url: URL): Record<string, string> {
  const done = url.searchParams.get('done');
  return done === 'read' ? { done } : {};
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

/**
 * What the settings draw. `mark` is a digest of the device's address at its push service, by which the page's
 * script finds the device it runs on among them; the address itself is not written in the page.
 */
export interface SettingsPage {
  /** Each kind something writes, and whether the person muted it. */
  kinds: { kind: NotifyKind; muted: boolean }[];
  devices: (Device & { mark: string })[];
}

/** The digest of each of the person's devices, by its id. */
async function marksOf(client: Queryable): Promise<Map<string, string>> {
  const { rows } = (await client.query(
    `select id::text as id, endpoint from push_subscription where person_id = ctx_person()`,
  )) as { rows: { id: string; endpoint: string }[] };
  return new Map(
    rows.map((row) => [row.id, createHash('sha256').update(row.endpoint, 'utf8').digest('hex')]),
  );
}

export async function loadSettings(client: Queryable, person: string): Promise<SettingsPage> {
  const muted = await mutedKinds(client, person);
  const devices = await listDevices(client);
  const marks = devices.length === 0 ? new Map<string, string>() : await marksOf(client);
  return {
    kinds: WRITTEN_KINDS.map((kind) => ({ kind, muted: muted.has(kind) })),
    devices: devices.map((device) => ({ ...device, mark: marks.get(device.id) ?? '' })),
  };
}
