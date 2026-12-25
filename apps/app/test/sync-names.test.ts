// What a write of a device is called and why it was refused (apps/app/src/components/sync; docs/slices/P1-22.md, step 2,
// parcel 2H; docs/slices/P3-06.md): a line is the name of the thing alone, one written before 25 December 2026 is read
// without its kind and its dots, an expense takes its shop and its amount, and a refusal says a sentence that is still
// true when it is read days after. Every name is invented.
import { describe, expect, test } from 'vitest';

import { LOCALES, translator } from '@platform/i18n';
import type { SyncWrite } from '@platform/season/sync/writes';
import type { KeptTask } from '@platform/season/sync/kept';

import { expenseName, nameOnSend } from '../src/components/sync/expense-name.ts';
import { partWrites, unsentText } from '../src/components/sync/refused.ts';
import {
  checklistLabel,
  expenseLabel,
  nameOf,
  reasonKey,
  taskItemLabel,
  taskLabel,
  writeName,
} from '../src/components/sync/words.ts';

const en = translator('en');

const write = (over: Partial<SyncWrite> = {}): SyncWrite => ({
  key: 'dddddddd-dddd-4ddd-8ddd-000000000001',
  kind: 'task',
  label: 'Buy bread',
  madeAt: new Date('2027-06-09T12:00:00Z'),
  sentAt: new Date('2027-06-09T12:00:00Z'),
  outcome: 'refused',
  reason: 'tasks.stale',
  link: null,
  ...over,
});

describe('the line of a write', () => {
  test('is the name of the thing, the same in every language, with no dot in it', () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      expect(taskLabel(t, 'Buy bread')).toBe('Buy bread');
      expect(taskItemLabel(t, 'Buy bread', 'Ten loaves')).toBe('Buy bread: Ten loaves');
      expect(checklistLabel(t, 'A sleeping bag')).toBe('A sleeping bag');
      expect(expenseLabel(t, 'Example Village')).toBe('Example Village');
    }
  });

  test('of an older write is read without its kind, in the language it was written in', () => {
    expect(nameOf('task', 'Sarcină · Buy bread')).toBe('Buy bread');
    expect(nameOf('task', 'Tarea · Buy bread · Ten loaves')).toBe('Buy bread: Ten loaves');
    expect(nameOf('checklist', 'Listă de verificare · A sleeping bag')).toBe('A sleeping bag');
    expect(nameOf('expense', 'New expense · Example Village')).toBe('Example Village');
  });

  test('keeps a dot somebody typed, and the word of another kind', () => {
    expect(nameOf('task', 'Bread · milk')).toBe('Bread · milk');
    expect(nameOf('task', 'New expense · Example Village')).toBe('New expense · Example Village');
  });

  test('says its kind only where nothing else would: an expense, and a write without a line', () => {
    expect(writeName(en, write())).toBe('Buy bread');
    expect(writeName(en, write({ kind: 'expense', label: 'Example Market, 312 MDL' }))).toBe(
      'New expense, Example Market, 312 MDL',
    );
    expect(writeName(en, write({ kind: 'expense', label: 'Cheltuială nouă · Example' }))).toBe(
      'New expense, Example',
    );
    expect(writeName(en, write({ kind: 'checklist', label: null }))).toBe('Checklist');
  });
});

describe('the name of an expense', () => {
  const form = (fields: Record<string, string>): FormData => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };

  test('is its shop and its amount as they were typed, or the one of them there is', () => {
    expect(
      expenseName(form({ merchant: ' Example Market ', amount: '312', currency: 'MDL' })),
    ).toBe('Example Market, 312\u00a0MDL');
    expect(expenseName(form({ merchant: '', amount: '312,50', currency: 'MDL' }))).toBe(
      '312,50\u00a0MDL',
    );
    expect(expenseName(form({ merchant: '', amount: '312,50' }))).toBe('312,50');
    expect(expenseName(form({ merchant: 'Example Market', amount: '', currency: 'MDL' }))).toBe(
      'Example Market',
    );
  });

  test('is nothing while neither is typed: a currency alone names nothing', () => {
    expect(expenseName(form({ merchant: ' ', amount: '', currency: 'MDL' }))).toBeUndefined();
  });

  test('is written into the line as the form is sent, and the team stays where nothing is typed', () => {
    let send: (() => void) | undefined;
    const fields = form({ merchant: 'Example Market', amount: '', currency: 'MDL' });
    const line = {
      value: 'Example Village',
      form: { addEventListener: (_type: string, done: () => void) => (send = done) },
    };
    const Real = globalThis.FormData;
    // The browser reads the form's fields; here they are these.
    globalThis.FormData = function () {
      return fields;
    } as unknown as typeof FormData;
    try {
      nameOnSend(line as unknown as HTMLInputElement);
      expect(line.value).toBe('Example Village');
      send?.();
      expect(line.value).toBe('Example Market');
      fields.set('merchant', '');
      send?.();
      expect(line.value).toBe('Example Village');
    } finally {
      globalThis.FormData = Real;
    }
  });
});

test('the words of the sheet’s buttons hold at most 18 characters', () => {
  for (const locale of LOCALES) {
    const t = translator(locale);
    for (const key of ['sync.takeBack', 'sync.fix', 'sync.send', 'sync.device.forget'] as const) {
      expect(t(key).length, `${locale} ${key}`).toBeLessThanOrEqual(18);
    }
  }
});

describe('why a write was refused', () => {
  test('what somebody changed meanwhile has one sentence, which does not say "a moment ago"', () => {
    for (const reason of ['finance.stale', 'tasks.stale', 'checklists.stale']) {
      expect(reasonKey(reason)).toBe('sync.refused.stale');
    }
    for (const locale of LOCALES) {
      expect(translator(locale)('sync.refused.stale')).not.toBe(
        translator(locale)('tasks.refused.stale'),
      );
    }
    expect(reasonKey('tasks.archived')).toBe('tasks.refused.archived');
  });

  test('stands in the history when nobody can put it right, and only there', () => {
    expect(unsentText(en, write())).toBe('Not sent');
    expect(unsentText(en, write({ reason: null }))).toBe('Not sent');
    expect(unsentText(en, write({ kind: 'checklist', reason: 'checklists.not_on_list' }))).toBe(
      'Not sent. That item is no longer on the list.',
    );
  });
});

describe('a refused write finds its task', () => {
  const ID = '5ca1e000-0000-4000-8000-000000000001';
  const kept = (over: Partial<KeptTask> = {}): KeptTask => ({
    id: ID,
    team: 'team',
    teamName: 'Example Village',
    title: 'Buy bread',
    dueOn: null,
    state: 'doing',
    version: 1,
    overdue: false,
    dueToday: false,
    items: [{ id: 'item-a', label: 'Ten loaves', done: false }],
    ...over,
  });
  const path = (label: string, tasks = [kept()]): string | undefined =>
    partWrites([write({ label })], {
      tasks,
      again: new Set(),
      now: new Date('2027-06-10T12:00:00Z'),
    }).toFix[0]?.path;

  test('by the line of the task or of its item, of today or of before', () => {
    for (const label of [
      'Buy bread',
      'Buy bread: Ten loaves',
      'Sarcină · Buy bread',
      'Task · Buy bread · Ten loaves',
    ]) {
      expect(path(label)).toBe(`/portal/team/tasks/${ID}`);
    }
    expect(path('Something else')).toBe('/portal/tasks');
  });

  test('and is no thing to do once every task of that name is done', () => {
    const done = kept({ state: 'done' });
    expect(path('Buy bread', [done])).toBeUndefined();
    expect(path('Buy bread', [done, kept({ id: ID.replace(/1$/, '2') })])).toBeDefined();
  });
});
