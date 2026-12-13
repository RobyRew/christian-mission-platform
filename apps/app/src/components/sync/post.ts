/**
 * What a page reads of a write a device sent (docs/slices/P3-06.md, choices 2, 4 and 8), and how it answers
 * the outcome. The rules are `@platform/season/sync/*`; a field that does not pass is a form the page does
 * not read (400), as any other.
 */
import { SyncError } from '@platform/season/sync/errors';
import { readSyncFields, SYNC_FIELDS, type SyncFields } from '@platform/season/sync/input';
import type { Synced } from '@platform/season/sync/writes';

import { FormRefusal } from '../../staff.ts';
import { SYNC_RECORDED_HEADER, SYNC_REPLAY_HEADER } from './paths.ts';

/** A field of a form, whichever way it was posted; a file is no text. */
function textOf(form: URLSearchParams | FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === 'string' ? value : null;
}

/**
 * The fields the worker and the page added to a write of `person`, or none for a form posted without the
 * worker. A key out of form, or a form drawn for another person, is refused as a form not read (400).
 */
export function syncFieldsOf(
  form: URLSearchParams | FormData,
  request: Request,
  person: string,
): SyncFields | null {
  try {
    return readSyncFields(
      {
        key: textOf(form, SYNC_FIELDS.key),
        at: textOf(form, SYNC_FIELDS.at),
        label: textOf(form, SYNC_FIELDS.label),
        owner: textOf(form, SYNC_FIELDS.owner),
      },
      { person, queued: request.headers.get(SYNC_REPLAY_HEADER) === '1' },
    );
  } catch (error) {
    if (error instanceof SyncError) throw new FormRefusal(400);
    throw error;
  }
}

/**
 * The value of a write that ran, or nothing for a key already remembered, which the page answers by leading
 * to /portal/sync. A refusal of the rules is marked remembered on `response` and thrown, for the page to draw
 * as it draws one online.
 */
export function settle<T>(result: Synced<T>, response: { headers: Headers }): T | undefined {
  switch (result.state) {
    case 'done':
      return result.value;
    case 'seen':
      response.headers.set(SYNC_RECORDED_HEADER, 'seen');
      return undefined;
    case 'refused':
      response.headers.set(SYNC_RECORDED_HEADER, 'refused');
      throw result.error;
  }
}
