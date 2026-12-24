/**
 * The rows of "Waiting for you" on the dashboard, in the order of their urgency (docs/slices/P2-15.md): what a
 * device wrote and the rules refused, a task past its day, what is due today, money that waits for the leader,
 * travel not given, surveys by their closing day, a checklist not finished, then the tasks and the events ahead
 * by their day. What waits is read by ./waiting.ts; here it becomes the words, the address and the mark of
 * each row, and nothing is read.
 */
import { seasonText } from '@platform/apply/application';
import { siteDateLocale } from '@platform/content/dates';
import { textIn } from '@platform/forms/definition';
import type { Locale, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { seasonChecklistPath } from '../checklists/paths.ts';
import { CALENDAR_PATH } from '../events/paths.ts';
import { teamMoneyPath } from '../finance/paths.ts';
import { withQuery } from '../staff/paths.ts';
import { ownSurveyPath } from '../surveys/paths.ts';
import { SYNC_PATH } from '../sync/paths.ts';
import { MY_TASKS_PATH, portalTaskPath } from '../tasks/paths.ts';
import { travelFormPath } from '../trip/paths.ts';

import type { Waiting } from './waiting.ts';
import { shortDay } from './words.ts';

/** The most rows drawn before "See all". */
export const ROWS_MOST = 4;

/** One row of the list. */
export interface WaitingRow {
  label: string;
  href: string;
  icon: IconName;
  description?: string | undefined;
  /** A day at the row's end that asks for nothing yet. */
  detail?: string | undefined;
  /** What is late or due, as a word of state at the row's end. */
  badge?: { text: string; tone: 'danger' | 'warn' } | undefined;
  /** How much of it is done. */
  progress?: { done: number; all: number } | undefined;
}

/** The calendar day of `at` in `zone`, as `YYYY-MM-DD`. */
function dayIn(at: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: zone,
  }).format(at);
}

/** An event's day, short, in the event's own zone: "Sat, 16 Jan". */
function eventDay(at: Date, zone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: zone,
  }).format(at);
}

/** The rows of what waits, the most urgent first. */
export function waitingRows(
  waiting: Waiting,
  a: { t: Translate; locale: Locale; url: URL; now: Date },
): WaitingRow[] {
  const { t, locale, url, now } = a;
  const rows: WaitingRow[] = [];
  const task = (card: Waiting['tasks'][number]): WaitingRow => ({
    label: card.title,
    description: card.teamName,
    href: withQuery(portalTaskPath(card.id), url),
    icon: 'check',
  });

  if (waiting.refused > 0) {
    rows.push({
      label: t('portal.waiting.refused'),
      description: t('portal.waiting.refused.text'),
      href: withQuery(SYNC_PATH, url),
      icon: 'alert',
    });
  }
  for (const card of waiting.tasks.filter((each) => each.overdue)) {
    rows.push({ ...task(card), badge: { text: t('portal.waiting.overdue'), tone: 'danger' } });
  }

  const events = waiting.events.map((event) => ({
    event,
    today: dayIn(event.startsAt, event.timeZone) <= dayIn(now, event.timeZone),
  }));
  const eventRow = ({ event, today }: (typeof events)[number]): WaitingRow => ({
    label: textIn(event.title, locale),
    description: event.place ?? undefined,
    ...(today
      ? { badge: { text: t('portal.waiting.today'), tone: 'warn' as const } }
      : { detail: eventDay(event.startsAt, event.timeZone, locale) }),
    href: `${withQuery(CALENDAR_PATH, url)}#event-${event.id}`,
    icon: 'calendar',
  });
  for (const card of waiting.tasks.filter((each) => each.dueToday && !each.overdue)) {
    rows.push({ ...task(card), badge: { text: t('tasks.due.today'), tone: 'warn' } });
  }
  rows.push(...events.filter((each) => each.today).map(eventRow));

  // Money is listed only when it asks something of the reader: cash handed to them, or their own expense queried.
  for (const { team, asks } of waiting.money) {
    const href = withQuery(teamMoneyPath(team.id), url);
    if (asks.confirm > 0) {
      rows.push({
        label: t('portal.waiting.confirmCash'),
        description: team.name,
        href,
        icon: 'tag',
      });
    }
    if (asks.answer > 0) {
      rows.push({ label: t('portal.waiting.queried'), description: team.name, href, icon: 'tag' });
    }
  }
  for (const trip of waiting.travel) {
    rows.push({
      label: t('portal.waiting.travel'),
      description: seasonText(trip.seasonName, locale),
      href: withQuery(travelFormPath(trip.seasonSlug), url),
      icon: 'globe',
    });
  }
  const surveys = [...waiting.surveys].sort((one, other) =>
    (one.survey.closesOn ?? '9').localeCompare(other.survey.closesOn ?? '9'),
  );
  for (const { survey } of surveys) {
    rows.push({
      label: textIn(survey.title, locale),
      description:
        survey.closesOn === null
          ? t('portal.waiting.survey')
          : t('portal.waiting.surveyUntil', { date: shortDay(survey.closesOn, locale) }),
      href: withQuery(ownSurveyPath(survey.id), url),
      icon: 'poll',
    });
  }
  for (const season of waiting.checklists.filter((each) => each.ticked < each.items)) {
    rows.push({
      label: t('checklists.season.title'),
      progress: { done: season.ticked, all: season.items },
      href: withQuery(seasonChecklistPath(season.id), url),
      icon: 'checklist',
    });
  }
  const ahead = [
    ...waiting.tasks
      .filter((each) => !each.overdue && !each.dueToday)
      .map((card) => ({
        day: card.dueOn ?? '9',
        row: {
          ...task(card),
          detail: card.dueOn === null ? undefined : shortDay(card.dueOn, locale, 'short'),
        },
      })),
    ...events
      .filter((each) => !each.today)
      .map((each) => ({
        day: dayIn(each.event.startsAt, each.event.timeZone),
        row: eventRow(each),
      })),
  ].sort((one, other) => one.day.localeCompare(other.day));
  rows.push(...ahead.map((each) => each.row));
  if (waiting.moreTasks) {
    rows.push({
      label: t('portal.waiting.allTasks'),
      href: withQuery(MY_TASKS_PATH, url),
      icon: 'list',
    });
  }
  return rows;
}
