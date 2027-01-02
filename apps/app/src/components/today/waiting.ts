/**
 * What waits, as Today says it (docs/slices/P1-22.md, 3.3; the reading is src/panel/queue/queue.ts): for each kind its
 * first rows with the button that answers them, and the way to all of them when there are more. A kind that could not be
 * read is one row that says so and offers to try again. The names are in words here and nowhere else.
 *
 * A row's one link opens the thing itself. What stands in one row for all of its kind leads by its name to their list
 * and offers Remind to whoever may write to them.
 */
import { defaultColumns } from '@platform/apply/staff/columns';
import type { View } from '@platform/apply/staff/view';
import { PAGE_KEYS, type PageKey } from '@platform/content/blocks';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';

import type { Queue, QueueKind, QueueParts } from '../../panel/queue/queue.ts';
import type { PeopleRow } from '../../panel/queue/rows.ts';
import { CONSENT_MISSING, TO_DECIDE } from '../../panel/queue/counts.ts';
import { initialsOf } from '../../portal/person.ts';
import { PEOPLE_PATH, applicationPath, viewAddress } from '../applications/paths.ts';
import { FROM_FIELD } from '../applications/remind.ts';
import { countText, nameIn } from '../applications/words.ts';
import { dayOf } from '../audit/words.ts';
import { DOOR_PATH, OFFICE_TODAY } from '../door/paths.ts';
import { itemOf } from '../finance/contributions/items.ts';
import {
  CONTRIBUTIONS_PATH,
  CONTRIBUTIONS_POST,
  contributionsAddress,
  rowAnchor,
} from '../finance/contributions/paths.ts';
import { MONEY_PATH } from '../finance/paths.ts';
import type { ExpensesHome } from '../finance/reach.ts';
import { moneyText } from '../finance/words.ts';
import { INBOX_PATH, messagePath } from '../inbox/paths.ts';
import { routeText } from '../inbox/words.ts';
import { DATA_PLACE, requestAddress } from '../lifecycle/paths.ts';
import { WEBSITE_PATH, websitePath } from '../page-editor/paths.ts';
import { pageName } from '../page-editor/words.ts';
import type { FaceIcon } from '../panel/faces.ts';
import type { Kept } from '../panel/question.ts';
import { materialPath, MATERIALS_PATH } from '../portal-resources/paths.ts';
import type { MaterialsHome } from '../resource-editor/reach.ts';
import { TESTIMONIALS_PATH, testimonialPath } from '../showcase/paths.ts';
import { withQuery } from '../staff/paths.ts';
import { taskPath, TASKS_PATH } from '../tasks/paths.ts';
import { OPENING } from '../teams/opening-plan.ts';
import { TEAMS_PATH } from '../teams/paths.ts';
import { ARRIVALS_PATH } from '../trip/paths.ts';
import { plainMoneyText } from '../trip/words.ts';
import { FROM, FROM_TODAY } from './from.ts';
import { dayText, daysBetween, nameOf, namesText, sinceText } from './words.ts';

/** The kinds whose people one press reminds. */
export const REMINDED = ['parents', 'travel', 'contributions'] as const;
export type Reminded = (typeof REMINDED)[number];

export interface WaitingRow {
  /** The id of its name, which its button is described by. */
  id: string;
  name: string;
  detail?: string | undefined;
  end?: string | undefined;
  weight?: 'plain' | 'figure' | 'late';
  /** The initials of a person, or the drawing of a thing. */
  initials?: string | undefined;
  icon?: FaceIcon | undefined;
  /** What the button says, and where it leads or what it posts. */
  does: { label: string; href: string } | { label: string; post: Post };
  /** The list of everybody the row is about, when its button does something else than open it. */
  list?: string | undefined;
}

/** What a button does at once: the post of the page that answers the row. */
export interface Post {
  action: string;
  fields: readonly Kept[];
}

export interface WaitingKind {
  kind: QueueKind;
  label: string;
  rows: WaitingRow[];
  all?: { label: string; href: string } | undefined;
  /** What reminds everybody of the kind, whose rows are answered one by one. */
  reminds?: { label: string; href: string } | undefined;
}

/** What the rows are written with. */
export interface WaitingContext {
  t: Translate;
  locale: Locale;
  url: URL;
  /** The season in the frame; none when there is none, and then no row is of a season. */
  season: { id: string; carried: boolean } | undefined;
  /** Whether the person may write to the people of the season. */
  reminds: boolean;
  /** Where the person has the expenses they review. */
  expenses: ExpensesHome;
  /** Where the person has the materials they change; the place itself for a caller that names none. */
  materials?: MaterialsHome | undefined;
  now: Date;
}

/** The place Materials. */
const MATERIALS: MaterialsHome = { list: MATERIALS_PATH, of: materialPath };

const KIND_LABELS: Readonly<Record<QueueKind, MessageKey>> = {
  requests: 'panel.today.kind.requests',
  applications: 'panel.today.kind.applications',
  expenses: 'panel.today.kind.expenses',
  messages: 'panel.today.kind.messages',
  parents: 'panel.today.kind.parents',
  cash: 'panel.today.kind.cash',
  travel: 'panel.today.kind.travel',
  unplaced: 'panel.today.kind.unplaced',
  opening: 'panel.today.kind.opening',
  contributions: 'panel.today.kind.contributions',
  tasks: 'panel.today.kind.tasks',
  testimonials: 'panel.today.kind.testimonials',
  pages: 'panel.today.kind.pages',
  materials: 'panel.today.kind.materials',
  jobs: 'panel.today.kind.jobs',
};

const isPageKey = (key: string): key is PageKey => (PAGE_KEYS as readonly string[]).includes(key);

const initials = (name: string): string => {
  const [given = '', ...rest] = name.trim().split(/\s+/);
  return initialsOf({ given, family: rest.at(-1) ?? '' });
};

type Rows<Kind extends QueueKind> = (
  part: QueueParts[Kind],
  count: number,
  context: WaitingContext,
) => WaitingRow[];

const of = (context: WaitingContext): Record<string, string> =>
  context.season === undefined ? {} : { season: context.season.id };

/** The address of a page of the season, and that of a page of the organisation. */
const seasonal = (path: string, context: WaitingContext): string =>
  withQuery(path, context.url, of(context));
const whole = (path: string, context: WaitingContext): string =>
  withQuery(path, context.url, context.season?.carried === true ? of(context) : {});

/** The question of a reminder over this page: Today's own address with the kind it is for. */
export function remindAddress(kind: Reminded, url: URL, season: WaitingContext['season']): string {
  return withQuery(DOOR_PATH, url, {
    ...(season?.carried === true ? { season: season.id } : {}),
    remind: kind,
  });
}

/** Where a reminder comes back to, as its post takes it: the address of the office's Today that posts. */
export function remindedFrom(url: URL, season: WaitingContext['season']): string {
  return withQuery(OFFICE_TODAY, url, season?.carried === true ? { season: season.id } : {});
}

/** One row for the people of a kind: its button reminds them, or opens the list for whoever may not write. */
function peopleRow(
  kind: Reminded,
  name: string,
  detail: string | undefined,
  icon: FaceIcon,
  list: string,
  context: WaitingContext,
): WaitingRow {
  const { t, reminds } = context;
  return {
    id: `today-${kind}`,
    name,
    detail,
    icon,
    does: reminds
      ? {
          label: t('applications.remind.action'),
          href: remindAddress(kind, context.url, context.season),
        }
      : { label: t('panel.today.open'), href: list },
    list: reminds ? list : undefined,
  };
}

const asked = ({ askedOn }: PeopleRow, { t, locale }: WaitingContext): string | undefined =>
  askedOn === null ? undefined : t('panel.today.asked', { day: dayText(locale, dayOf(askedOn)) });

const ROWS: { [Kind in QueueKind]: Rows<Kind> } = {
  requests: (rows, _count, context) =>
    rows.map(({ id, kind, name, dueOn }) => {
      const { t, locale, now } = context;
      const days = daysBetween(dayOf(now), dueOn);
      return {
        id: `today-${id}`,
        name,
        detail: t(`panel.today.request.${kind}`),
        end: t('panel.today.by', { day: dayText(locale, dueOn) }),
        weight: days <= 7 ? 'late' : 'plain',
        initials: initials(name),
        does: {
          label: t('panel.today.answer'),
          href: requestAddress(
            context.url,
            id,
            context.season?.carried === true ? of(context) : {},
          ),
        },
      };
    }),
  applications: (rows, _count, context) =>
    rows.map((row) => {
      const { t, locale } = context;
      const name = nameOf(row);
      return {
        id: `today-${row.id}`,
        name,
        detail: [
          t('panel.today.applied'),
          ...(row.age === null
            ? []
            : [
                t(plural(locale, 'panel.today.age', row.age), {
                  count: countText(locale, row.age),
                }),
              ]),
          t(row.returning ? 'panel.today.back' : 'panel.today.first'),
        ].join(', '),
        end: sinceText(t, locale, row.sentOn, context.now),
        initials: initials(name),
        does: { label: t('panel.today.open'), href: recordAddress(row.id, context) },
      };
    }),
  expenses: (rows, _count, context) =>
    rows.map(({ id, merchant, category, team, amountMinor, currency }) => {
      const { t, locale } = context;
      const kind = nameIn(category, locale);
      return {
        id: `today-${id}`,
        name: merchant ?? kind,
        detail: [team ?? t('finance.pot'), ...(merchant === null ? [] : [kind])].join(', '),
        end: moneyText(locale, { amountMinor, currency }),
        weight: 'figure',
        icon: 'receipt',
        does: { label: t('panel.today.review'), href: expenseAddress(id, context) },
      };
    }),
  messages: (rows, _count, context) =>
    rows.map(({ id, name, kind, route, label, place, sentOn }) => {
      const { t, locale } = context;
      return {
        id: `today-${id}`,
        name,
        detail:
          kind === 'location' && place !== null
            ? t('inbox.offers', { place })
            : label === null
              ? routeText(t, locale, route, undefined)
              : nameIn(label, locale),
        end: sinceText(t, locale, sentOn, context.now),
        initials: initials(name),
        does: {
          label: t('panel.today.answer'),
          href: withQuery(messagePath(id), context.url, {
            ...(context.season?.carried === true ? of(context) : {}),
            [FROM]: FROM_TODAY,
          }),
        },
      };
    }),
  parents: (part, count, context) => {
    const { t, locale } = context;
    return [
      peopleRow(
        'parents',
        t(plural(locale, 'panel.today.parents', count), { count: countText(locale, count) }),
        t('panel.today.parentsOf', { names: namesText(t, locale, part.people, count) }),
        'contact',
        allOf('parents', context),
        context,
      ),
    ];
  },
  cash: ({ leaders, amounts }, _count, context) => {
    const { t, locale } = context;
    const [first] = leaders;
    const count = Math.max(leaders.length, 1);
    return [
      {
        id: 'today-cash',
        name: t(plural(locale, 'panel.today.cash', count), {
          name: first === undefined ? t('finance.person.unknown') : nameOf(first),
          count: countText(locale, count),
        }),
        detail: amounts.map((money) => moneyText(locale, money)).join(', '),
        icon: 'money',
        does: { label: t('panel.today.open'), href: allOf('cash', context) },
      },
    ];
  },
  travel: (part, count, context) => {
    const { t, locale } = context;
    return [
      peopleRow(
        'travel',
        t(plural(locale, 'panel.today.travel', count), { count: countText(locale, count) }),
        asked(part, context) ?? namesText(t, locale, part.people, count),
        'trip',
        allOf('travel', context),
        context,
      ),
    ];
  },
  unplaced: (people, count, context) => {
    const { t, locale } = context;
    return [
      {
        id: 'today-unplaced',
        name: t(plural(locale, 'panel.today.unplaced', count), { count: countText(locale, count) }),
        detail: namesText(t, locale, people, count),
        icon: 'users',
        does: { label: t('panel.today.place'), href: allOf('unplaced', context) },
      },
    ];
  },
  opening: ({ startsOn, begun }, _count, context) => {
    const { t, locale, url } = context;
    return [
      {
        id: 'today-opening',
        name: t('panel.today.opening'),
        detail: begun
          ? t('panel.today.openingBegun')
          : startsOn === null
            ? undefined
            : t('panel.today.openingDay', { day: dayText(locale, startsOn) }),
        icon: 'lock',
        does: {
          label: t('teams.open.button'),
          href: withQuery(TEAMS_PATH, url, {
            ...(context.season?.carried === true ? of(context) : {}),
            [OPENING]: 'open',
          }),
        },
      },
    ];
  },
  contributions: ({ people }, _count, context) =>
    people.map((person) => {
      const { t, locale, url, season } = context;
      return {
        id: `today-${person.id}`,
        name: nameOf(person),
        detail: t('trip.own.contribution'),
        end: plainMoneyText(locale, person.sum),
        weight: 'figure',
        // As the contributions draw them, also of a family name in several words.
        initials: initialsOf({ given: person.givenName, family: person.familyName }),
        does: {
          label: t('trip.contribution.markPaid'),
          post: {
            action: contributionsAddress(url, season, {}, {}, CONTRIBUTIONS_POST),
            fields: [
              ['action', 'contribution.paid'],
              ['item', itemOf({ application: person.id, version: person.version })],
              [FROM_FIELD, remindedFrom(url, season)],
            ],
          },
        },
        list: `${allOf('contributions', context)}#${rowAnchor(person.id)}`,
      };
    }),
  tasks: (rows, _count, context) =>
    rows.map(({ id, title, team, person, days }) => {
      const { t, locale } = context;
      return {
        id: `today-${id}`,
        name: title,
        detail: [team, ...(person === null ? [] : [nameOf(person)])].join(', '),
        end: t(plural(locale, 'panel.today.late', days), { count: countText(locale, days) }),
        weight: 'late',
        icon: 'checklist',
        does: {
          label: t('panel.today.open'),
          href: whole(taskPath(id), context),
        },
      };
    }),
  testimonials: (rows, _count, context) =>
    rows.map(({ id, name, season, sentOn }) => {
      const { t, locale } = context;
      return {
        id: `today-${id}`,
        name,
        detail: [
          t('panel.today.testimonial'),
          ...(season === null ? [] : [nameIn(season, locale)]),
        ].join(', '),
        end: sinceText(t, locale, sentOn, context.now),
        initials: initials(name),
        does: {
          label: t('panel.today.open'),
          href: withQuery(testimonialPath(id), context.url, {
            ...(context.season?.carried === true ? of(context) : {}),
            [FROM]: FROM_TODAY,
          }),
        },
      };
    }),
  pages: (rows, _count, context) =>
    rows.flatMap(({ key }) =>
      isPageKey(key)
        ? [
            {
              id: `today-page-${key}`,
              name: pageName(context.t, key),
              detail: context.t('panel.today.page'),
              icon: 'monitor' as const,
              does: {
                label: context.t('panel.today.open'),
                href: whole(websitePath(key), context),
              },
            },
          ]
        : [],
    ),
  materials: (rows, _count, context) =>
    rows.map(({ id, title }) => ({
      id: `today-${id}`,
      name: nameIn(title, context.locale),
      detail: context.t('panel.today.material'),
      icon: 'book',
      does: {
        label: context.t('panel.today.open'),
        href: whole((context.materials ?? MATERIALS).of(id), context),
      },
    })),
  jobs: (_part, count, context) => {
    const { t, locale } = context;
    return [
      {
        id: 'today-jobs',
        name: t(plural(locale, 'panel.today.jobs', count), { count: countText(locale, count) }),
        detail: t('panel.today.jobsWhen'),
        icon: 'server',
        does: { label: t('panel.today.open'), href: allOf('jobs', context) },
      },
    ];
  },
};

/** `view` in the season of the frame with the columns the table has then, so that its address names no column. */
const inSeason = (view: View, season: string | undefined): View =>
  season === undefined ? view : { ...view, season, columns: defaultColumns(true) };

/** The applications to answer in the season of the frame, in the order Today draws them: the longest waiting first. */
export const answerView = (season: string | undefined): View => ({
  ...inSeason(TO_DECIDE, season),
  sort: { column: 'submitted', descending: false },
});

/**
 * An application beside what waits: the record's own address with where it was opened from, and with the list it stands
 * in, so that the ones before and after it and the one that opens after an answer follow the order of Today.
 */
export function recordAddress(id: string, { url, season }: WaitingContext): string {
  return viewAddress(applicationPath(id), answerView(season?.id), url, { [FROM]: FROM_TODAY });
}

/** An expense beside what waits, as an application is: the one after it is the next of the reviewer's queue. */
function expenseAddress(id: string, context: WaitingContext): string {
  return withQuery(context.expenses.of(id), context.url, {
    ...(context.season?.carried === true ? of(context) : {}),
    [FROM]: FROM_TODAY,
  });
}

/** Where all of a kind stand. */
function allOf(kind: QueueKind, context: WaitingContext): string {
  const { url, season } = context;
  switch (kind) {
    case 'requests':
      return whole(DATA_PLACE, context);
    case 'applications':
      return viewAddress(PEOPLE_PATH, answerView(season?.id), url);
    case 'parents':
      return viewAddress(PEOPLE_PATH, inSeason(CONSENT_MISSING, season?.id), url);
    case 'expenses':
      return withQuery(context.expenses.list, url, { ...of(context), state: 'submitted' });
    case 'messages':
      return whole(INBOX_PATH, context);
    case 'cash':
      return seasonal(MONEY_PATH, context);
    case 'travel':
      return seasonal(ARRIVALS_PATH, context);
    case 'unplaced':
    case 'opening':
      return whole(TEAMS_PATH, context);
    case 'contributions':
      return seasonal(CONTRIBUTIONS_PATH, context);
    case 'tasks':
      return whole(TASKS_PATH, context);
    case 'testimonials':
      return whole(TESTIMONIALS_PATH, context);
    case 'pages':
      return whole(WEBSITE_PATH, context);
    case 'materials':
      return withQuery((context.materials ?? MATERIALS).list, url, { all: '1', published: 'no' });
    case 'jobs':
      return whole('/settings/server', context);
  }
}

/** The kinds that wait, in the order they were asked for. */
export function waitingKinds(
  queue: Queue,
  order: readonly QueueKind[],
  context: WaitingContext,
): WaitingKind[] {
  const { t, locale } = context;
  return order.flatMap((kind): WaitingKind[] => {
    const read = queue[kind];
    if (read === undefined) return [];
    const label = t(KIND_LABELS[kind]);
    if (read === 'failed') {
      const here = withQuery(
        DOOR_PATH,
        context.url,
        context.season?.carried === true ? { season: context.season.id } : {},
      );
      return [
        {
          kind,
          label,
          rows: [
            {
              id: `today-${kind}`,
              name: label,
              detail: t('panel.today.failed'),
              icon: 'alert',
              does: { label: t('panel.today.again'), href: here },
            },
          ],
        },
      ];
    }
    const { count, part } = read;
    const rows = (ROWS[kind] as Rows<QueueKind>)(part, count, context);
    // One row for all of a kind says how many they are; the others are counted when they are more than stand here.
    const here =
      kind === 'contributions' || (Array.isArray(part) && kind !== 'unplaced')
        ? rows.length
        : count;
    return [
      {
        kind,
        label,
        rows,
        all:
          count <= here
            ? undefined
            : {
                label: t('panel.today.all', { count: countText(locale, count) }),
                href: allOf(kind, context),
              },
        // Whoever reads this kind marks and reminds under one permission.
        reminds:
          kind === 'contributions'
            ? {
                label: t('applications.remind.action'),
                href: remindAddress(kind, context.url, context.season),
              }
            : undefined,
      },
    ];
  });
}
