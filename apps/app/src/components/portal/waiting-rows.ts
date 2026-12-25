/**
 * The rows of "Waiting for you" on the dashboard, in the order of their urgency (docs/slices/P2-15.md): the second
 * sign-in step a role waits for, a guardian's consent not given, a task past its day, what is due today, what a
 * device wrote and could not be saved, money that waits for the leader, travel not given, the contribution not given
 * (the amount, and the page that says it: nothing is paid here), surveys by their closing day, the rules not read, a checklist not finished, then the tasks ahead by their day. What waits is
 * read by ./waiting.ts; here it becomes the words, the address and the mark of each row, and nothing is read.
 *
 * Each row has the words of its button too: the first of the things to do is drawn large with it, and it is the one
 * orange thing of the page (docs/slices/P1-22.md, 3.0 and 3.11). A date of the calendar asks nothing of anybody, so it is
 * no row of these but one of `eventRows`. What is late is amber with its word, as everywhere in 3.0.
 *
 * What the season asks of a person follows their application: the rules from the day it is sent, the packing list
 * from the day it is accepted. Before that the list stays on its own page, which My trip leads to.
 */
import { seasonText } from '@platform/apply/application';
import type { DashboardSeason } from '@platform/apply/portal/dashboard';
import { siteDateLocale } from '@platform/content/dates';
import { textIn } from '@platform/forms/definition';
import type { OwnEvent } from '@platform/season/events/portal';
import { type Locale, plural, type Translate } from '@platform/i18n';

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
import { TRAVEL_PATH, travelFormPath } from '../trip/paths.ts';
import { plainMoneyText } from '../trip/words.ts';

import { stepOpens } from './step.ts';
import type { Waiting } from './waiting.ts';
import { shortDay } from './words.ts';

/** The most rows drawn before "See all". */
export const ROWS_MOST = 4;

/** One row of the list. */
export interface WaitingRow {
  label: string;
  href: string;
  /** The words of the row's button, where the row is drawn large; none for a row that only leads to a list. */
  act?: string | undefined;
  description?: string | undefined;
  /** A day at the row's end that asks for nothing yet. */
  detail?: string | undefined;
  /** What is late or due, as a word of state at the row's end; `danger` for a write that was refused. */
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

/** The next dates of the calendar as rows, each with its day, or "Today" as a word of state. */
export function eventRows(
  events: readonly OwnEvent[],
  a: { t: Translate; locale: Locale; url: URL; now: Date },
): WaitingRow[] {
  const { t, locale, url, now } = a;
  return events.map((event) => ({
    label: textIn(event.title, locale),
    description: event.place ?? undefined,
    detail:
      dayIn(event.startsAt, event.timeZone) <= dayIn(now, event.timeZone)
        ? t('portal.waiting.today')
        : eventDay(event.startsAt, event.timeZone, locale),
    href: `${withQuery(CALENDAR_PATH, url)}#event-${event.id}`,
  }));
}

/** The rows of what waits, the most urgent first, for a person whose applications are of `seasons`. */
export function waitingRows(
  waiting: Waiting,
  a: {
    t: Translate;
    locale: Locale;
    url: URL;
    seasons: readonly DashboardSeason[];
    /** The day by which the travel of a season is asked, by the season's id, where it has one. */
    travelBy?: ReadonlyMap<string, string> | undefined;
    /** The same day of the contribution. */
    contributionBy?: ReadonlyMap<string, string> | undefined;
  },
): WaitingRow[] {
  const { t, locale, url, seasons, travelBy, contributionBy } = a;
  const rows: WaitingRow[] = [];
  const task = (card: Waiting['tasks'][number]): WaitingRow => ({
    label: card.title,
    description: card.teamName,
    href: withQuery(portalTaskPath(card.id), url),
    act: t('portal.today.act.task'),
  });

  const opens = stepOpens(waiting.roles);
  if (opens !== undefined) {
    rows.push({
      label: t('portal.waiting.step'),
      description: t(opens.text),
      href: withQuery(SECOND_FACTOR_PATH, url, { [RETURN_PARAMETER]: withQuery(opens.path, url) }),
      act: t('portal.today.act.step'),
    });
  }
  for (const season of seasons.filter((each) => each.guardian !== null && isAhead(each))) {
    rows.push({
      label: t('portal.waiting.guardian'),
      // Said only while the application's page has the button.
      description: season.guardian === 'again' ? t('applicationPage.guardian.ask') : undefined,
      href: `${withQuery(seasonPath(season.seasonSlug), url)}#guardian`,
      act: t(
        season.guardian === 'again' ? 'applicationPage.guardian.ask' : 'portal.today.act.open',
      ),
    });
  }
  for (const card of waiting.tasks.filter((each) => each.overdue)) {
    rows.push({ ...task(card), badge: { text: t('portal.waiting.overdue'), tone: 'warn' } });
  }

  for (const card of waiting.tasks.filter((each) => each.dueToday && !each.overdue)) {
    rows.push({ ...task(card), badge: { text: t('tasks.due.today'), tone: 'warn' } });
  }

  // One write not saved is named with its reason and leads to where it is written again; several to their list.
  const [unsaved, ...others] = waiting.refused;
  if (unsaved !== undefined && others.length === 0) {
    const { write, path } = unsaved;
    rows.push({
      label: writeName(t, write),
      description: write.reason === null ? undefined : t(reasonKey(write.reason)),
      badge: { text: t('portal.waiting.unsaved'), tone: 'danger' },
      href: withQuery(path, url),
      act: t('portal.today.act.unsaved'),
    });
  } else if (unsaved !== undefined) {
    const count = waiting.refused.length;
    rows.push({
      label: t(plural(locale, 'portal.waiting.unsaved.count', count), { count: String(count) }),
      href: withQuery(SYNC_PATH, url),
      act: t('portal.today.act.unsaved'),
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
        act: t('portal.today.act.confirm'),
      });
    }
    if (asks.answer > 0) {
      rows.push({
        label: t('portal.waiting.queried'),
        description: team.name,
        href,
        act: t('portal.trip.answerSurvey'),
      });
    }
  }
  for (const trip of waiting.travel) {
    const by = travelBy?.get(trip.season);
    // The season is named only where there are two; the page says already which one it is of.
    const name = waiting.travel.length > 1 ? seasonText(trip.seasonName, locale) : undefined;
    const until =
      by === undefined ? undefined : t('portal.today.by', { date: shortDay(by, locale) });
    const facts = [name, until].filter((each) => each !== undefined);
    rows.push({
      label: t('portal.waiting.travel'),
      description: facts.length === 0 ? undefined : facts.join('. '),
      href: withQuery(travelFormPath(trip.seasonSlug), url),
      act: t('portal.trip.addTravel'),
    });
  }
  for (const trip of waiting.contributions) {
    const { expected } = trip.contribution;
    if (expected === null) continue;
    const amount = plainMoneyText(locale, expected);
    const by = contributionBy?.get(trip.season);
    const name = waiting.contributions.length > 1 ? seasonText(trip.seasonName, locale) : undefined;
    const sum =
      by === undefined
        ? amount
        : t('portal.today.amountBy', { amount, date: shortDay(by, locale) });
    rows.push({
      label: t('portal.waiting.contribution'),
      description: name === undefined ? sum : `${name}. ${sum}`,
      href: `${withQuery(TRAVEL_PATH, url)}#trip-${trip.seasonSlug}-contribution`,
      act: t('portal.today.act.open'),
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
      act: t('portal.trip.answerSurvey'),
    });
  }
  if (waiting.rules !== null && rulesAsked(seasons)) {
    rows.push({
      label: t('checklists.rules.open'),
      description: waiting.rules === 'changed' ? t('checklists.rules.state.changed') : undefined,
      href: withQuery(RULES_PATH, url),
      act: t('portal.today.act.open'),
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
      act: t('portal.trip.openList'),
    });
  }
  for (const card of waiting.tasks.filter((each) => !each.overdue && !each.dueToday)) {
    rows.push({
      ...task(card),
      detail: card.dueOn === null ? undefined : shortDay(card.dueOn, locale, 'short'),
    });
  }
  if (waiting.moreTasks) {
    rows.push({
      label: t('portal.waiting.allTasks'),
      href: withQuery(MY_TASKS_PATH, url),
    });
  }
  return rows;
}

/** How many things wait: the rows, with the tasks that only "All your tasks" leads to in the place of that row. */
export function thingsToDo(rows: readonly WaitingRow[], waiting: Waiting): number {
  return waiting.moreTasks
    ? rows.length - 1 + waiting.tasksInAll - waiting.tasks.length
    : rows.length;
}
