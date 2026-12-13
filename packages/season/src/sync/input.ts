/**
 * What a device adds to a write it sends (docs/slices/P3-06.md, choices 2 and 8), read into typed values: the
 * key the service worker made, the moment the person wrote it, the line the page gave the form, and the person
 * the form was drawn for. A form without a key was not carried by the worker and is run as before.
 */
import { isId } from '@platform/core/access/scopes';
import { charCount, normaliseText } from '@platform/forms/text';

import { SyncError } from './errors.ts';

/** The kinds of writes a device keeps (choice 3), each run in the context its rules ask. */
export const SYNC_KINDS = ['expense', 'task', 'checklist'] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** The longest label, in code points, as 0054_offline_sync.sql holds it. */
export const SYNC_LABEL_MOST = 200;

/** How far back a moment written on the device is taken as it is; an earlier or later one is the arrival's. */
export const SYNC_MADE_WITHIN_MS = 90 * 24 * 60 * 60 * 1000;

/** How far ahead of the server's clock a device's clock is believed. */
export const SYNC_AHEAD_MS = 24 * 60 * 60 * 1000;

/** The names of the fields a form or the worker adds. */
export const SYNC_FIELDS = {
  key: 'sync_key',
  at: 'sync_at',
  label: 'sync_label',
  owner: 'sync_owner',
} as const;

export interface SyncFields {
  key: string;
  /** When the person wrote it on the device, held within the bounds above. */
  madeAt: Date;
  label: string | null;
  /** Sent from the device's queue rather than at once. */
  queued: boolean;
}

/** A label of a form: one line of plain text cut, between two letters, to its longest; or none. */
function labelOf(value: unknown): string | null {
  const normalised = normaliseText(typeof value === 'string' ? value : '', false);
  if ('error' in normalised || normalised.text === '') return null;
  if (charCount(normalised.text) <= SYNC_LABEL_MOST) return normalised.text;
  let cut = '';
  for (const { segment } of new Intl.Segmenter().segment(normalised.text)) {
    if (charCount(cut + segment) > SYNC_LABEL_MOST) break;
    cut += segment;
  }
  return cut;
}

/** The moment a device wrote, or the arrival's when it is missing, unreadable or out of the bounds. */
function madeAtOf(value: unknown, now: Date): Date {
  const parsed = typeof value === 'string' && value.length <= 40 ? new Date(value) : undefined;
  if (parsed === undefined || Number.isNaN(parsed.getTime())) return now;
  const gap = now.getTime() - parsed.getTime();
  return gap > SYNC_MADE_WITHIN_MS || gap < -SYNC_AHEAD_MS ? now : parsed;
}

/**
 * The fields a device added, or none when the form carries no key. `invalid` for a key that is not a UUID,
 * `owner` when the form names a person other than `person`, who sends it.
 */
export function readSyncFields(
  form: { key: unknown; at: unknown; label: unknown; owner: unknown },
  options: { person: string; queued: boolean; now?: Date },
): SyncFields | null {
  if (form.key === null || form.key === undefined || form.key === '') return null;
  const key = typeof form.key === 'string' ? form.key.toLowerCase() : '';
  if (!isId(key)) throw new SyncError('invalid');
  const owner = typeof form.owner === 'string' ? form.owner.toLowerCase() : '';
  if (owner !== '' && owner !== options.person) throw new SyncError('owner');
  const now = options.now ?? new Date();
  return {
    key,
    madeAt: madeAtOf(form.at, now),
    label: labelOf(form.label),
    queued: options.queued,
  };
}
