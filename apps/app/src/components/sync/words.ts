/**
 * The words of offline writing (docs/slices/P3-06.md): the line each form gives the write it sends, which the
 * device and the history show, and the sentence of a remembered refusal: one word for one thing.
 *
 * A line is the name of the thing and nothing else (docs/slices/P1-22.md, 3.1: no facts joined by dots), the same in
 * every language. What kind of thing it is stands beside it, in the language of whoever reads. The forms still hand
 * over their translator with it, which no line asks.
 */
import { MESSAGES, type MessageKey, type Translate } from '@platform/i18n';
import type { SyncKind } from '@platform/season/sync/input';
import type { SyncWrite } from '@platform/season/sync/writes';

import { REFUSAL_WORDS } from '../checklists/words.ts';

/** The line of a tick of a checklist's item: the item. */
export function checklistLabel(_t: Translate, item: string): string {
  return item;
}

/** The line of a change of a task's state: its title. */
export function taskLabel(_t: Translate, title: string): string {
  return title;
}

/** An item of a task with its task, since two tasks may have an item of one name. */
export const itemLine = (title: string, item: string): string => `${title}: ${item}`;

/** The line of a tick of an item of a task. */
export function taskItemLabel(_t: Translate, title: string, item: string): string {
  return itemLine(title, item);
}

/** The line of a new expense: its team, until the shop and the amount are typed (./expense-name.ts). */
export function expenseLabel(_t: Translate, team: string): string {
  return team;
}

/** The name of a write's kind. */
export const KIND_WORDS: Readonly<Record<SyncKind, MessageKey>> = {
  expense: 'sync.kind.expense',
  task: 'sync.kind.task',
  checklist: 'sync.kind.checklist',
};

/**
 * What a line began with until 25 December 2026, in the language of the page that made it: the kind and a dot. A line
 * is remembered 30 days and kept as it was written, so those are read here without it.
 */
const BEGAN_WITH: Readonly<Record<SyncKind, readonly string[]>> = {
  expense: ['New expense', 'Cheltuială nouă', 'Nuevo gasto'],
  task: ['Task', 'Sarcină', 'Tarea'],
  checklist: ['Checklist', 'Listă de verificare', 'Lista de comprobación'],
};
const DOT = ' · ';

/** The name of the thing a line is of. */
export function nameOf(kind: SyncKind, label: string): string {
  const began = BEGAN_WITH[kind].find((words) => label.startsWith(words + DOT));
  return began === undefined ? label : label.slice(began.length + DOT.length).replaceAll(DOT, ': ');
}

/**
 * What a write is called where nothing beside it says its kind: its name, or its kind when it has none. An expense says
 * that it is one, since its name is a shop or a team.
 */
export function writeName(t: Translate, write: Pick<SyncWrite, 'kind' | 'label'>): string {
  if (write.label === null) return t(KIND_WORDS[write.kind]);
  const name = nameOf(write.kind, write.label);
  return write.kind === 'expense' ? t('sync.label.expense', { name }) : name;
}

function isMessageKey(value: string): value is MessageKey {
  return Object.hasOwn(MESSAGES.en, value);
}

/** What a write that arrived after somebody else's is refused with, whatever it is of. */
const STALE: ReadonlySet<string> = new Set(['finance.stale', 'tasks.stale', 'checklists.stale']);

/**
 * The sentence of a remembered reason (`finance.stale`, `tasks.archived`, `checklists.not_on_list`): the one
 * its page draws online, or a plain one for a reason no page names. What was changed meanwhile has a sentence of its
 * own: the page's says "a moment ago", and this one is read hours or days after.
 */
export function reasonKey(reason: string): MessageKey {
  if (STALE.has(reason)) return 'sync.refused.stale';
  const [subject, code] = reason.split('.', 2);
  if (code === undefined) return 'sync.refused.other';
  // The page's own sentence points at the list drawn under it, which the history has not.
  if (subject === 'checklists' && code === 'not_on_list') return 'sync.refused.notOnList';
  if (subject === 'checklists' && Object.hasOwn(REFUSAL_WORDS, code)) {
    return REFUSAL_WORDS[code as keyof typeof REFUSAL_WORDS];
  }
  const key = subject === 'finance' ? `finance.refused.${code}` : `tasks.refused.${code}`;
  return (subject === 'finance' || subject === 'tasks') && isMessageKey(key)
    ? key
    : 'sync.refused.other';
}
