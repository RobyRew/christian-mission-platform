import { describe, expect, test } from 'vitest';

import { ChecklistError } from '../src/checklists/errors.ts';
import { FinanceError } from '../src/finance/errors.ts';
import { SyncError } from '../src/sync/errors.ts';
import { readSyncFields, SYNC_LABEL_MOST } from '../src/sync/input.ts';
import { reasonOf, refusalOf } from '../src/sync/writes.ts';
import { TaskError } from '../src/tasks/errors.ts';

// docs/hardening.md, "P3-06 — offline writing": the rules of packages/season/src/sync that need no database,
// each written from its sentence. A refusal is read beside an input that goes through.

const PERSON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const KEY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const NOW = new Date('2026-06-15T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function fieldsOf(form: { key?: unknown; at?: unknown; label?: unknown; owner?: unknown }) {
  return readSyncFields(
    {
      key: form.key ?? null,
      at: form.at ?? null,
      label: form.label ?? null,
      owner: form.owner ?? null,
    },
    { person: PERSON, queued: true, now: NOW },
  );
}

function codeOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    if (error instanceof SyncError) return error.code;
    throw error;
  }
  throw new Error('The call was not refused');
}

describe('refusalOf maps a database error and a domain error to the error of the write’s kind', () => {
  const noRow = { code: '23503' };

  test('a database refusal becomes the error of the kind that asked', () => {
    expect(refusalOf('expense', noRow)).toBeInstanceOf(FinanceError);
    expect(refusalOf('task', noRow)).toBeInstanceOf(TaskError);
    expect(refusalOf('checklist', noRow)).toBeInstanceOf(ChecklistError);
    expect(refusalOf('task', noRow)?.code).toBe('not_found');
  });

  test('a domain error of the kind is kept as it is', () => {
    const finance = new FinanceError('stale');
    const task = new TaskError('archived');
    const checklist = new ChecklistError('not_on_list');
    expect(refusalOf('expense', finance)).toBe(finance);
    expect(refusalOf('task', task)).toBe(task);
    expect(refusalOf('checklist', checklist)).toBe(checklist);
  });

  test('a domain error of another kind, and an error that is no refusal, map to nothing', () => {
    expect(refusalOf('task', new FinanceError('stale'))).toBeUndefined();
    expect(refusalOf('expense', new TaskError('stale'))).toBeUndefined();
    expect(refusalOf('checklist', new TaskError('stale'))).toBeUndefined();
    expect(refusalOf('task', new Error('The connection was lost'))).toBeUndefined();
    expect(refusalOf('expense', { code: '57P01' })).toBeUndefined();
  });

  test('the reason is <subject>.<code> of the kind', () => {
    expect(reasonOf(new FinanceError('stale'))).toBe('finance.stale');
    expect(reasonOf(new TaskError('archived'))).toBe('tasks.archived');
    expect(reasonOf(new ChecklistError('not_on_list'))).toBe('checklists.not_on_list');
  });
});

describe('readSyncFields reads the key, the owner, the moment and the label a device added', () => {
  test('no key gives null, whatever else is sent', () => {
    expect(fieldsOf({})).toBeNull();
    expect(fieldsOf({ key: '', label: 'A line' })).toBeNull();
    expect(fieldsOf({ key: KEY })?.key).toBe(KEY);
  });

  test('a key that is not a UUID is invalid', () => {
    expect(codeOf(() => fieldsOf({ key: 'not-a-key' }))).toBe('invalid');
    expect(codeOf(() => fieldsOf({ key: 12 }))).toBe('invalid');
  });

  test('a form drawn for another person is owner; the person’s own, or none, goes through', () => {
    expect(codeOf(() => fieldsOf({ key: KEY, owner: OTHER }))).toBe('owner');
    expect(fieldsOf({ key: KEY, owner: PERSON })?.key).toBe(KEY);
    expect(fieldsOf({ key: KEY })?.key).toBe(KEY);
  });

  test('a device moment within 90 days back and 1 day ahead is kept, one outside is the arrival', () => {
    const within = new Date(NOW.getTime() - 89 * DAY).toISOString();
    const ahead = new Date(NOW.getTime() + DAY - 1000).toISOString();
    const tooOld = new Date(NOW.getTime() - 91 * DAY).toISOString();
    const tooFar = new Date(NOW.getTime() + DAY + 1000).toISOString();
    expect(fieldsOf({ key: KEY, at: within })?.madeAt.toISOString()).toBe(within);
    expect(fieldsOf({ key: KEY, at: ahead })?.madeAt.toISOString()).toBe(ahead);
    expect(fieldsOf({ key: KEY, at: tooOld })?.madeAt).toEqual(NOW);
    expect(fieldsOf({ key: KEY, at: tooFar })?.madeAt).toEqual(NOW);
    expect(fieldsOf({ key: KEY, at: 'not a moment' })?.madeAt).toEqual(NOW);
  });

  test('a label is cut to 200 code points, between graphemes, and a short one is kept', () => {
    const family = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    const text = `${'a'.repeat(SYNC_LABEL_MOST - 2)}${family}`;
    expect(Array.from(text).length).toBeGreaterThan(SYNC_LABEL_MOST);
    const cut = fieldsOf({ key: KEY, label: text })?.label ?? '';
    expect(cut).toBe('a'.repeat(SYNC_LABEL_MOST - 2));
    const long = fieldsOf({ key: KEY, label: 'b'.repeat(500) })?.label ?? '';
    expect(Array.from(long)).toHaveLength(SYNC_LABEL_MOST);
    expect(fieldsOf({ key: KEY, label: 'A short line' })?.label).toBe('A short line');
  });
});
