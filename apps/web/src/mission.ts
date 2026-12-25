/**
 * What the Mission page shows of the featured season above its blocks (docs/slices/P1-07.md, decision 7):
 * the season's name, its large facts, its dates as rows, the training's details and the contribution by
 * region.
 *
 * Every value comes from the values map of the page (`seasonValues`), so dates and money are written once and
 * alike in the season section and in the block texts (I18N-03). A day without a value is omitted, and so is
 * a cost without one.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { Values } from '@platform/content/values';
import { dayIn } from '@platform/core/season/time';
import { homeState } from '@platform/home/compose';
import { CONTRIBUTION_STATES, type SeasonFact, seasonFacts } from '@platform/home/facts';
import { type Locale, type MessageKey, translate } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

/** A date as `DateRows.astro` draws it. */
export interface DateRow {
  label: string;
  /** The date as written, short ("10 Jul"). */
  value: string;
  /** `YYYY-MM-DD`, for the element's `datetime`. */
  day?: string | undefined;
  /** A line under the label: the hour and the place, each a part. */
  detail?: readonly string[] | undefined;
  /** Earlier than today where the season is. */
  past?: boolean | undefined;
  /** The first date not yet past. */
  next?: boolean | undefined;
}

export interface MissionFacts {
  /** The season's name in the locale, else in English. */
  name: string;
  /** `en` when the name is the English one standing in for the locale's (the element's `lang`). */
  nameLang?: 'en';
  /** "When", the date an applicant needs now and who can come, as the home page has them. */
  large: SeasonFact[];
  /** Whether the contribution is still asked for: not once the mission has begun. */
  contributes: boolean;
  /** Every day in the order of the calendar, the training day with its hour and place under it. */
  rows: DateRow[];
  /** The days in the order of decision 7, each with its label; a day without a value is omitted. */
  dates: { label: MessageKey; value: string }[];
  /** The training's venue, address and hour, those that are given; null when none is. */
  training: { venue?: string; address?: string; hour?: string } | null;
  /** The contribution by region, in the regions' order; a cost without a value is omitted. */
  costs: {
    region: string;
    regionName: string;
    /** `en` when the region's name is the English one standing in for the locale's. */
    regionLang?: 'en';
    value: string;
    /** `en` when the value is the note (no amount) and the note is the English one. */
    valueLang?: 'en';
    note?: string;
    /** `en` when the note is the English one standing in for the locale's. */
    noteLang?: 'en';
  }[];
}

/** The fields of `PublicSeason` that hold a day of SEA-01. */
type SeasonDayField =
  | 'registrationOpensOn'
  | 'registrationClosesOn'
  | 'trainingDay'
  | 'startsOn'
  | 'endsOn'
  | 'evaluationDay'
  | 'answersOn'
  | 'contributionDueOn'
  | 'travelDueOn';

/** A day of a season: its variable, its label and its field. */
export interface SeasonDay {
  /** The variable whose value writes the day (`season.start`); its weekday is `<variable>.weekday`. */
  variable: string;
  label: MessageKey;
  /** The field of `PublicSeason` that holds the day as `YYYY-MM-DD`. */
  field: SeasonDayField;
}

/**
 * The six days of SEA-01 in the order of decision 7, then the three a season promises (docs/slices/P1-22.md,
 * P-297), with the labels this page gives them. The key dates of
 * `/calendar` (docs/slices/P1-S2.md, decision 5) read the same list, so the two pages name a day alike.
 */
export const SEASON_DAYS: readonly SeasonDay[] = [
  {
    variable: 'season.registration_opens',
    label: 'mission.date.registrationOpens',
    field: 'registrationOpensOn',
  },
  {
    variable: 'season.registration_closes',
    label: 'mission.date.registrationCloses',
    field: 'registrationClosesOn',
  },
  { variable: 'season.training_day', label: 'mission.date.trainingDay', field: 'trainingDay' },
  { variable: 'season.start', label: 'mission.date.start', field: 'startsOn' },
  { variable: 'season.end', label: 'mission.date.end', field: 'endsOn' },
  {
    variable: 'season.evaluation_day',
    label: 'mission.date.evaluationDay',
    field: 'evaluationDay',
  },
  { variable: 'season.answers_by', label: 'mission.date.answersBy', field: 'answersOn' },
  {
    variable: 'season.contribution_due',
    label: 'mission.date.contributionDue',
    field: 'contributionDueOn',
  },
  { variable: 'season.travel_due', label: 'mission.date.travelDue', field: 'travelDueOn' },
];

/** A text in each language, as the season gives its name and its regions' names. */
type Translated = PublicSeason['name'];

/** `text` in `locale`, else in English: a blank spelling counts as none. */
function inLocale(text: Translated, locale: Locale): string {
  const own = text[locale];
  return own !== undefined && own !== '' ? own : text.en;
}

/** `{ [key]: 'en' }` when `inLocale` gives the English text in place of the locale's, otherwise nothing. */
function englishIn<K extends string>(
  key: K,
  text: Translated | null,
  locale: Locale,
): Partial<Record<K, 'en'>> {
  if (text === null || locale === 'en') return {};
  const own = text[locale];
  return own !== undefined && own !== '' ? {} : ({ [key]: 'en' } as Partial<Record<K, 'en'>>);
}

/**
 * The day `YYYY-MM-DD` written short in `locale`, without the year when it is `year`, the season's own, which
 * the season's name already says. Formatted in UTC from its UTC midnight, so no zone moves it.
 */
export function shortDay(day: string, locale: Locale, year?: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    ...(day.slice(0, 4) === year ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The season's days as rows, soonest first; days that fall on one date keep the order of `SEASON_DAYS`. */
export function seasonRows(
  season: PublicSeason,
  locale: Locale,
  values: Values,
  now: Date,
): DateRow[] {
  const today = dayIn(now, season.timeZone);
  const year = season.startsOn?.slice(0, 4);
  const training = [
    'season.training_hour',
    'season.training_venue',
    'season.training_address',
  ].flatMap((name) => values.get(name) ?? []);
  const days = SEASON_DAYS.flatMap(({ label, field }) => {
    const day = season[field];
    return day === null ? [] : [{ day, label, field }];
  }).sort((one, other) => one.day.localeCompare(other.day));
  const next = days.find(({ day }) => today !== null && day >= today);
  return days.map((entry) => ({
    // One date has one name on the page: while applications are open the large fact calls it "Apply by".
    label: translate(
      locale,
      entry.field === 'registrationClosesOn' && homeState(season, now) === 'registration_open'
        ? 'home.facts.applyBy'
        : entry.label,
    ),
    value: shortDay(entry.day, locale, year),
    day: entry.day,
    ...(entry.field === 'trainingDay' && training.length > 0 ? { detail: training } : {}),
    past: today !== null && entry.day < today,
    next: entry === next,
  }));
}

/**
 * The season section of the Mission page for `season`, with the page's `values` (decision 7), as it stands at
 * `now`.
 */
export function missionFacts(
  season: PublicSeason,
  locale: Locale,
  values: Values,
  now: Date = new Date(),
): MissionFacts {
  const dates = SEASON_DAYS.flatMap(({ variable, label }) => {
    const value = values.get(variable);
    return value === undefined ? [] : [{ label, value }];
  });

  const venue = values.get('season.training_venue');
  const address = values.get('season.training_address');
  const hour = values.get('season.training_hour');
  const training =
    venue === undefined && address === undefined && hour === undefined
      ? null
      : {
          ...(venue === undefined ? {} : { venue }),
          ...(address === undefined ? {} : { address }),
          ...(hour === undefined ? {} : { hour }),
        };

  const costs = season.costs.flatMap((cost) => {
    const value = values.get(`cost.${cost.region}`);
    if (value === undefined) return [];
    const note = values.get(`cost.${cost.region}.note`);
    // The note stands beneath an amount; a cost without an amount shows its note as its value.
    const beneath = cost.amountMinor !== null && note !== undefined && note !== value;
    return [
      {
        region: cost.region,
        regionName: inLocale(cost.regionName, locale),
        ...englishIn('regionLang', cost.regionName, locale),
        value,
        // A cost without an amount shows its note as its value, in the note's language.
        ...(cost.amountMinor === null ? englishIn('valueLang', cost.note, locale) : {}),
        ...(beneath ? { note, ...englishIn('noteLang', cost.note, locale) } : {}),
      },
    ];
  });

  return {
    name: inLocale(season.name, locale),
    ...englishIn('nameLang', season.name, locale),
    large: seasonFacts(season, homeState(season, now), locale),
    contributes: CONTRIBUTION_STATES.has(homeState(season, now)),
    rows: seasonRows(season, locale, values, now),
    dates,
    training,
    costs,
  };
}
