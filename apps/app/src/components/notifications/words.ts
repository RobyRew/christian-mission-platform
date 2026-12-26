/**
 * The words of the list of notifications (docs/slices/P2-12.md): each row's icon, name and second line, how long
 * ago it came, and the group it stands in.
 */
import type { ApplicationStatus } from '@platform/apply/application';
import type { NotifyKind } from '@platform/email/notify/kinds';
import type { NotificationRow } from '@platform/email/notify/store';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { STATUS } from '../application/words.ts';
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

/** "5 min ago", "2h ago" on the day itself, then "Yesterday, 18:05" and "2 Dec, 09:20". */
export function agoText(locale: Locale, at: Date, now: Date): string {
  if (groupOf(at, now) !== 'today') return whenText(locale, at, DEFAULT_TIME_ZONE, now);
  const minutes = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000));
  // The narrow form of Romanian is "-2 h", which says nothing.
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: 'auto',
    style: locale === 'en' ? 'narrow' : 'short',
  });
  if (minutes === 0) return format.format(0, 'second');
  return minutes < 60
    ? format.format(-minutes, 'minute')
    : format.format(-Math.round(minutes / 60), 'hour');
}

const STATUSES: ReadonlySet<string> = new Set(Object.keys(STATUS));
function isStatus(value: string | null): value is ApplicationStatus {
  return value !== null && STATUSES.has(value);
}

function written(text: SubjectText, locale: Locale): string {
  return typeof text === 'string' ? text : textIn(text, locale);
}

/**
 * A row's name and the line under it. The name is what the notification is about, and the line says its kind; an
 * application and a team are said by what happened to them, with the season or the team in the line.
 */
export function rowWords(
  t: Translate,
  locale: Locale,
  row: NotificationRow,
  subject: Subject | undefined,
  now: Date,
): { label: string; description: string } {
  const ago = agoText(locale, row.createdAt, now);
  const line = (...parts: (string | undefined)[]): string =>
    parts.filter((part) => part !== undefined && part !== '').join(' · ');
  if (row.kind === 'application_status') {
    const label = isStatus(row.detail)
      ? t('notifications.kind.application_status', { status: t(STATUS[row.detail]) })
      : t('notifications.type.application_status');
    return {
      label,
      description: line(subject === undefined ? undefined : written(subject.text, locale), ago),
    };
  }
  if (subject === undefined || row.kind === 'team_ready')
    return { label: t(`notifications.kind.${row.kind}`), description: ago };
  // An event somebody was told of at once is often one that does not take place.
  const kind =
    subject.cancelled === true ? t('events.cancelled') : t(`notifications.about.${row.kind}`);
  // An event says when it is, not how long ago the reader was told: two hours on one line read as one.
  const when =
    subject.startsAt === undefined
      ? ago
      : whenText(locale, subject.startsAt, subject.timeZone, now);
  return { label: written(subject.text, locale), description: line(kind, when) };
}
