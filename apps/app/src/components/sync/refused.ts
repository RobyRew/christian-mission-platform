/**
 * Which of the writes the rules refused still ask something of the person (docs/slices/P3-06.md, choice 10). The
 * history remembers each for 30 days and is not changed; /portal/sync drew every one of them first on the page,
 * under an alert and "Open to fix", though the task had been done since or the item was no longer on any list.
 *
 * One stays to be put right for the days the home page counts it, unless the same thing was written again and taken,
 * its task or its item is done, or its reason is one nobody can put right. An expense is always one to write
 * again: the money was spent, whatever the reason. The rest are lines of the history.
 */
import { type Locale, LOCALES, type Translate, translator } from '@platform/i18n';
import type { KeptTask } from '@platform/season/sync/kept';
import { REFUSED_NOTICE_DAYS, type SyncWrite } from '@platform/season/sync/writes';

import { whenText } from '../staff/words.ts';
import { portalTaskPath } from '../tasks/paths.ts';

import { FIX_PATHS } from './paths.ts';
import { reasonKey, taskItemLabel, taskLabel } from './words.ts';

/** The reasons a person puts right by opening the page again. */
const FIXABLE: ReadonlySet<string> = new Set(['stale', 'invalid']);

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a write was about, told by its line: a refused write names no record of its own. */
export interface Subject {
  task: string;
  done: boolean;
}

/** A task and its items by the line a write of each carries, in every language a page is drawn in. */
export function subjectsOf(tasks: readonly KeptTask[]): Map<string, Subject> {
  const subjects = new Map<string, Subject>();
  /** Two tasks of one title are done when both are: the line does not say which of them it is. */
  const add = (line: string, subject: Subject): void => {
    const other = subjects.get(line);
    subjects.set(
      line,
      other === undefined ? subject : { ...other, done: other.done && subject.done },
    );
  };
  for (const locale of LOCALES) {
    const t = translator(locale);
    for (const task of tasks) {
      const done = task.state === 'done';
      add(taskLabel(t, task.title), { task: task.id, done });
      for (const item of task.items) {
        add(taskItemLabel(t, task.title, item.label), {
          task: task.id,
          done: done || item.done,
        });
      }
    }
  }
  return subjects;
}

/** Whether a refused write is one a person may put right: by its reason, or as money that was spent. */
export function mayFix(write: SyncWrite): boolean {
  return write.kind === 'expense' || FIXABLE.has(write.reason?.split('.', 2)[1] ?? '');
}

/** A refused write to put right, and the page it is put right on: its task, when the person has it. */
export interface ToFix {
  write: SyncWrite;
  path: string;
}

/**
 * The refused writes to put right, and the history: the writes sent and the refusals nobody has to answer, the
 * newest first. `again` holds the keys of the refused writes the same line was taken for later.
 */
export function partWrites(
  writes: readonly SyncWrite[],
  options: { tasks: readonly KeptTask[]; again: ReadonlySet<string>; now: Date },
): { toFix: ToFix[]; history: SyncWrite[] } {
  const subjects = subjectsOf(options.tasks);
  const since = options.now.getTime() - REFUSED_NOTICE_DAYS * DAY_MS;
  const toFix: ToFix[] = [];
  const history: SyncWrite[] = [];
  for (const write of writes) {
    const subject =
      write.kind === 'task' && write.label !== null ? subjects.get(write.label) : undefined;
    const open =
      write.outcome === 'refused' &&
      write.sentAt.getTime() > since &&
      mayFix(write) &&
      !options.again.has(write.key) &&
      subject?.done !== true;
    if (open) {
      toFix.push({
        write,
        path: subject === undefined ? FIX_PATHS[write.kind] : portalTaskPath(subject.task),
      });
    } else history.push(write);
  }
  history.sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
  return { toFix, history };
}

/**
 * The second line of a refused write in the history: that it was not sent, and why when nobody can put it right;
 * else when, since the "look at it again" of its reason is past.
 */
export function unsentText(t: Translate, locale: Locale, write: SyncWrite): string {
  const more =
    write.reason === null || mayFix(write)
      ? whenText(locale, write.sentAt)
      : t(reasonKey(write.reason));
  return `${t('sync.history.unsent')} · ${more}`;
}
