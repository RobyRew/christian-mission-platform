/**
 * What the pages of notifications do (docs/slices/P2-12.md), each under the person's own context on the
 * client the page's transaction gives. A post names its action in `action`; a post of another form is
 * `UnknownAction` (400), and a refusal of the rules is a `NotifyError` the page draws as a sentence.
 *
 * - The list: `read-all` marks every notification read.
 * - The settings: `mute` (one `kind`, or the several of one row, and `muted` as `true` or `false`), `device` (the browser's subscription:
 *   `endpoint`, `p256dh`, `auth`), `remove` (a device's `id`).
 * - A notification opened (`openTarget`) is marked read and gives the address it leads to.
 */
import { addDevice, deviceOf, removeDevice } from '@platform/email/notify/devices';
import { isNotifyKind, WRITTEN_KINDS } from '@platform/email/notify/kinds';
import { markAllRead, openNotification, setMuted } from '@platform/email/notify/store';
import type { Queryable } from '@platform/db/context';
import type { Locale } from '@platform/i18n';

import { UnknownAction } from '../staff/form.ts';

import { placeOf, TARGETS } from './load.ts';
import { subjectsOf } from './subjects.ts';

/** The line the page draws after an action, by `?done=`. */
export type ListDone = 'read';
export type SettingsDone = 'saved' | 'device' | 'removed';

/** The post of the list. */
export async function listAction(client: Queryable, form: URLSearchParams): Promise<ListDone> {
  if (form.get('action') !== 'read-all') throw new UnknownAction();
  await markAllRead(client);
  return 'read';
}

/** The post of the settings; the device's payloads are written in `locale`. */
export async function settingsAction(
  client: Queryable,
  person: string,
  form: URLSearchParams,
  locale: Locale,
): Promise<SettingsDone> {
  const action = form.get('action');
  if (action === 'mute') {
    const kinds = [...new Set(form.getAll('kind'))].filter(isNotifyKind);
    const muted = form.get('muted');
    if (
      kinds.length === 0 ||
      kinds.length !== form.getAll('kind').length ||
      kinds.some((kind) => !WRITTEN_KINDS.includes(kind)) ||
      (muted !== 'true' && muted !== 'false')
    ) {
      throw new UnknownAction();
    }
    for (const kind of kinds) await setMuted(client, person, kind, muted === 'true');
    return 'saved';
  }
  if (action === 'device') {
    await addDevice(client, deviceOf(form), locale);
    return 'device';
  }
  if (action === 'remove') {
    await removeDevice(client, form.get('id') ?? '');
    return 'removed';
  }
  throw new UnknownAction();
}

/**
 * Marks one notification read and gives the address of what it is about: its own place while the person can read
 * it, else the page of its kind.
 */
export async function openTarget(client: Queryable, id: string): Promise<string> {
  const row = await openNotification(client, id);
  if (row.subjectId === null) return TARGETS[row.kind];
  const about = (await subjectsOf(client, [row])).get(row.subjectId);
  return about === undefined ? TARGETS[row.kind] : placeOf(row.kind, row.subjectId, about);
}
