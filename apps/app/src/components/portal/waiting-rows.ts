/**
 * The rows of "Waiting for you" on the dashboard, in the order of their urgency (docs/slices/P2-15.md): the second
 * sign-in step a role waits for, a guardian's consent not given, a task past its day, what is due today, what a
 * device wrote and could not be saved, money that waits for the leader, travel not given, surveys by their closing
 * day, the rules not read, a checklist not finished, then the tasks and the events ahead by their day. What waits is
 * read by ./waiting.ts; here it becomes the words, the address and the mark of each row, and nothing is read.
 *
 * What the season asks of a person follows their application: the rules from the day it is sent, the packing list
 * from the day it is accepted. Before that the list stays on its own page, which My trip leads to.
 */
import { seasonText } from '@platform/apply/application';
import type { DashboardSeason } from '@platform/apply/portal/dashboard';
import { siteDateLocale } from '@platform/content/dates';
import { textIn } from '@platform/forms/definition';
import { type Locale, plural, type Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { seasonPath } from '../application/paths.ts';
import { CHECKLISTS_PATH, RULES_PATH } from '../checklists/paths.ts';
import { CALENDAR_PATH } from '../events/paths.ts';
import { teamMoneyPath } from '../finance/paths.ts';
import { RETURN_PARAMETER, SECOND_FACTOR_PATH } from '../second-factor/words.ts';
import { withQuery } from '../staff/paths.ts';
import { ownSurveyPath } from '../surveys/paths.ts';
import { SYNC_PATH } from '../sync/paths.ts';
import { reasonKey, writeName } from '../sync/words.ts';
import { MY_TASKS_PATH, portalTaskPath } from '../tasks/paths.ts';
import { travelFormPath } from '../trip/paths.ts';

import { stepOpens } from './step.ts';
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

/** The steps of an application the season's rules are to be read in: sent, and neither ended nor given up. */
const RULES_IN: ReadonlySet<DashboardSeason['next']> = new Set([
  'sent',
  'review',
  'waitlisted',
  'accepted',
]);

/** Whether the season has not started: what is asked for its sake is late once it has. */
function isAhead(season: DashboardSeason): boolean {
  return season.startsAt === null || season.daysLeft !== null;
}

/** Whether the rules are asked of the person: they sent an application to a season that has not started. */
function rulesAsked(seasons: readonly DashboardSeason[]): boolean {
  return seasons.some((season) => RULES_IN.has(season.next) && isAhead(season));
}

/** Whether the season's checklist waits for the person: accepted there, or of staff, with no application. */
function packs(season: string, seasons: readonly DashboardSeason[]): boolean {
  const own = seasons.find((each) => each.season === season);
  return own === undefined || own.next === 'accepted';
}

/** The rows of what waits, the most urgent first, for a person whose applications are of `seasons`. */
export function waitingRows(
  waiting: Waiting,
  a: {
    t: Translate;
    locale: Locale;
    url: URL;
    now: Date;
    seasons: readonly DashboardSeason[];
  },
): WaitingRow[] {
  const { t, locale, url, now, seasons } = a;
  const rows: WaitingRow[] = [];
  const task = (card: Waiting['tasks'][number]): WaitingRow => ({
    label: card.title,
    description: card.teamName,
    href: withQuery(portalTaskPath(card.id), url),
    icon: 'check',
  });

  const opens = stepOpens(waiting.roles);
  if (opens !== undefined) {
    rows.push({
      label: t('portal.waiting.step'),
      description: t(opens.text),
      href: withQuery(SECOND_FACTOR_PATH, url, { [RETURN_PARAMETER]: withQuery(opens.path, url) }),
      icon: 'shield',
    });
  }
  for (const season of seasons.filter((each) => each.guardian !== null && isAhead(each))) {
    rows.push({
      label: t('portal.waiting.guardian'),
      // Said only while the application's page has the button.
      description: season.guardian === 'again' ? t('applicationPage.guardian.ask') : undefined,
      href: `${withQuery(seasonPath(season.seasonSlug), url)}#guardian`,
      icon: 'users',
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

  // One write not saved is named with its reason and leads to where it is written again; several to their list.
  const [unsaved, ...others] = waiting.refused;
  if (unsaved !== undefined && others.length === 0) {
    const { write, path } = unsaved;
    rows.push({
      label: writeName(t, write),
      description: write.reason === null ? undefined : t(reasonKey(write.reason)),
      badge: { text: t('portal.waiting.unsaved'), tone: 'danger' },
      href: withQuery(path, url),
      icon: 'alert',
    });
  } else if (unsaved !== undefined) {
    const count = waiting.refused.length;
    rows.push({
      label: t(plural(locale, 'portal.waiting.unsaved.count', count), { count: String(count) }),
      href: withQuery(SYNC_PATH, url),
      icon: 'alert',
    });
  }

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
  if (waiting.rules !== null && rulesAsked(seasons)) {
    rows.push({
      label: t('checklists.rules.open'),
      description: waiting.rules === 'changed' ? t('checklists.rules.state.changed') : undefined,
      href: withQuery(RULES_PATH, url),
      icon: 'shield',
    });
  }
  const lists = waiting.checklists.filter(
    (each) => each.ticked < each.items && packs(each.id, seasons),
  );
  for (const season of lists) {
    rows.push({
      label: t('checklists.title'),
      // Two lists of one name are told apart by their seasons.
      description: lists.length > 1 ? seasonText(season.name, locale) : undefined,
      progress: { done: season.ticked, all: season.items },
      href: withQuery(CHECKLISTS_PATH, url, { season: season.id }),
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
