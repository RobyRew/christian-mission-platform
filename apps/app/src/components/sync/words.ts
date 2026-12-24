/**
 * The words of offline writing (docs/slices/P3-06.md): the line each form gives the write it sends, which the
 * device and the history show, and the sentence of a remembered refusal, which is the sentence its page draws
 * online: one word for one thing.
 */
import { MESSAGES, type MessageKey, type Translate } from '@platform/i18n';
import type { SyncKind } from '@platform/season/sync/input';
import type { SyncWrite } from '@platform/season/sync/writes';

import { REFUSAL_WORDS } from '../checklists/words.ts';

/** The line of a tick of a checklist's item. */
export function checklistLabel(t: Translate, item: string): string {
  return t('sync.label.checklist', { item });
}

/** The line of a change of a task's state. */
export function taskLabel(t: Translate, title: string): string {
  return t('sync.label.task', { title });
}

/** The line of a tick of an item of a task. */
export function taskItemLabel(t: Translate, title: string, item: string): string {
  return t('sync.label.taskItem', { title, item });
}

/** The line of a new expense of a team. */
export function expenseLabel(t: Translate, team: string): string {
  return t('sync.label.expense', { team });
}

/** The name of a write's kind, for a write without a line. */
export const KIND_WORDS: Readonly<Record<SyncKind, MessageKey>> = {
  expense: 'sync.kind.expense',
  task: 'sync.kind.task',
  checklist: 'sync.kind.checklist',
};

/** What a write is called wherever it is listed: its line, or its kind. */
export function writeName(t: Translate, write: Pick<SyncWrite, 'kind' | 'label'>): string {
  return write.label ?? t(KIND_WORDS[write.kind]);
}

function isMessageKey(value: string): value is MessageKey {
  return Object.hasOwn(MESSAGES.en, value);
}

/**
 * The sentence of a remembered reason (`finance.stale`, `tasks.archived`, `checklists.not_on_list`): the one
 * its page draws online, or a plain one for a reason no page names.
 */
export function reasonKey(reason: string): MessageKey {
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
