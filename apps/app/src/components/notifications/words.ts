/**
 * The words of the list of notifications (docs/slices/P2-12.md; docs/slices/P1-23.md, section 10): each row's icon, name
 * and second line, when it came, and the group it stands in.
 */
import type { ApplicationStatus } from '@platform/apply/application';
import type { NotifyKind } from '@platform/email/notify/kinds';
import type { NotificationRow } from '@platform/email/notify/store';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { STATUS } from '../application/words.ts';
import { rowTime } from '../messages/words.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { textIn, whenText } from '../staff/words.ts';

import type { Subject, SubjectText } from './subjects.ts';

/** The icon of each kind, the one the page it leads to has in the navigation. */
export const KIND_ICONS: Readonly<Record<NotifyKind, IconName>> = {
  announcement: 'flag',
  application_status: 'fileText',
  team_ready: 'users',
  chat_message: 'message',
  task_assigned: 'check',
  task_due: 'clock',
  event_reminder: 'calendar',
  event_changed: 'calendar',
  survey_open: 'poll',
  survey_reminder: 'poll',
};

/** The groups of the list, in their order. */
export const GROUPS = ['today', 'week', 'earlier'] as const;
export type Group = (typeof GROUPS)[number];

export const GROUP_WORDS: Readonly<Record<Group, MessageKey>> = {
  today: 'notifications.group.today',
  week: 'notifications.group.week',
  earlier: 'notifications.group.earlier',
};

const DAY = 86_400_000;

function dayIn(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
}

/** The group of an instant: the day of `now`, the seven days before it, or earlier. */
export function groupOf(at: Date, now: Date): Group {
  if (dayIn(at) === dayIn(now)) return 'today';
  return now.getTime() - at.getTime() < 7 * DAY ? 'week' : 'earlier';
}

const STATUSES: ReadonlySet<string> = new Set(Object.keys(STATUS));
function isStatus(value: string | null): value is ApplicationStatus {
  return value !== null && STATUSES.has(value);
}

function written(text: SubjectText, locale: Locale): string {
  return typeof text === 'string' ? text : textIn(text, locale);
}

/**
 * A row's name, the line under it, and when it came. The name is what the notification is about, and the line says its
 * kind; an application is said by what happened to it, with the season in the line, and a team that is ready by no name
 * at all (docs/slices/P1-24.md, section 5). An event says when it is and not when the reader was told: two hours in one
 * row were read as one.
 */
export function rowWords(
  t: Translate,
  locale: Locale,
  row: NotificationRow,
  subject: Subject | undefined,
  now: Date,
): { label: string; line?: string; time?: string } {
  const time = rowTime(locale, row.createdAt, now);
  if (row.kind === 'application_status') {
    return {
      label: isStatus(row.detail)
        ? t('notifications.kind.application_status', { status: t(STATUS[row.detail]) })
        : t('notifications.type.application_status'),
      ...(subject === undefined ? {} : { line: written(subject.text, locale) }),
      time,
    };
  }
  if (subject === undefined || row.kind === 'team_ready') {
    return { label: t(`notifications.kind.${row.kind}`), time };
  }
  const label = written(subject.text, locale);
  // An event somebody was told of at once is often one that does not take place.
  const kind =
    subject.cancelled === true ? t('events.cancelled') : t(`notifications.about.${row.kind}`);
  return subject.startsAt === undefined
    ? { label, line: kind, time }
    : { label, line: `${kind}, ${whenText(locale, subject.startsAt, subject.timeZone, now)}` };
}
