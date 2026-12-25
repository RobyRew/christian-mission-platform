/**
 * The variables of a season's texts (docs/slices/P1-01.md, decision 13): the grammar, the names, their
 * values in a locale and the resolution of a text. Pure: the callers read the facts (the store, `web`'s
 * reader) and give them here, so `app`, the worker and `web` resolve by one rule.
 */
import { siteDateLocale, yearsText } from '@platform/i18n/dates';

/** A variable: `{name}` with the name of decision 13. Any other brace is text. Global: use with matchAll or replace. */
export const VARIABLE = /\{([a-z][a-z0-9_]*(?:\.[a-z0-9_-]+){0,2})\}/g;

export type Locale = 'en' | 'ro' | 'es';

export interface SeasonFacts {
  name: Record<string, string>;
  registrationOpensOn: string | null;
  registrationClosesOn: string | null;
  trainingDay: string | null;
  startsOn: string | null;
  endsOn: string | null;
  /** Calendar days as 'YYYY-MM-DD'. */
  evaluationDay: string | null;
  /** What the season promises, each empty when it promises nothing (docs/slices/P1-22.md, P-297). */
  answersOn: string | null;
  contributionDueOn: string | null;
  travelDueOn: string | null;
  /** The age that is said. The lowest one that is taken is no fact of a season and has no variable. */
  statedAge: number | null;
  startHour: string | null;
  /** Times as 'HH:MM' or 'HH:MM:SS'. */
  trainingHour: string | null;
  trainingVenue: string | null;
  trainingAddress: string | null;
  costs: readonly {
    region: string;
    amountMinor: number | null;
    currency: string | null;
    note: Record<string, string> | null;
  }[];
  /** Never given in `web` (decision 6): there the contact names resolve to nothing. */
  contacts?: readonly { region: string; name: string }[];
}

/** The hour a season starts at when it names none (decision 3, A-16), as the start instant counts it. */
const DEFAULT_START_HOUR = '10:00';

/** The names whose value is a calendar day, each with its `.weekday`, and the fact it is read from. */
const DAY_NAMES = [
  ['season.registration_opens', 'registrationOpensOn'],
  ['season.registration_closes', 'registrationClosesOn'],
  ['season.training_day', 'trainingDay'],
  ['season.start', 'startsOn'],
  ['season.end', 'endsOn'],
  ['season.evaluation_day', 'evaluationDay'],
  ['season.answers_by', 'answersOn'],
  ['season.contribution_due', 'contributionDueOn'],
  ['season.travel_due', 'travelDueOn'],
] as const satisfies readonly (readonly [string, keyof SeasonFacts])[];

/** The names that hold for every season, whatever its regions. */
const FIXED_NAMES: ReadonlySet<string> = new Set([
  'season.name',
  'season.year',
  'season.age',
  ...DAY_NAMES.flatMap(([name]) => [name, `${name}.weekday`]),
  'season.start_hour',
  'season.training_hour',
  'season.training_venue',
  'season.training_address',
  'cost',
  'cost.note',
  'contact',
]);

/** The variable names in `text`, in the order they first appear, each once. */
export function variablesIn(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(VARIABLE)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return [...names];
}

/** Whether `name` is a variable of decision 13 for a season with the region keys `regions`. */
export function isKnownVariable(name: string, regions: readonly string[]): boolean {
  if (FIXED_NAMES.has(name)) return true;
  return regions.some(
    (region) =>
      name === `cost.${region}` || name === `cost.${region}.note` || name === `contact.${region}`,
  );
}

/**
 * The value of every variable of decision 13 that has one for `facts` in `locale`. A name without a value
 * is absent from the map. `cost`, `cost.note` and `contact` are the values of `options.region`, and absent
 * without it. The days and the hours are written as everywhere (`siteDateLocale` of `@platform/i18n/dates`):
 * the day before the month and a 24-hour clock, in the emails as on the pages.
 */
export function seasonValues(
  facts: SeasonFacts,
  locale: Locale,
  options: { region?: string } = {},
): ReadonlyMap<string, string> {
  const dateLocale = siteDateLocale(locale);
  const values = new Map<string, string>();
  const put = (name: string, value: string | null | undefined): void => {
    if (value !== null && value !== undefined && value !== '') values.set(name, value);
  };

  put('season.name', translated(facts.name, locale));
  put('season.year', dayParts(facts.startsOn)?.year.toString());
  put('season.age', facts.statedAge === null ? null : yearsText(facts.statedAge, locale));

  for (const [name, field] of DAY_NAMES) {
    const day = dayDate(facts[field]);
    if (day === null) continue;
    put(
      name,
      new Intl.DateTimeFormat(dateLocale, { dateStyle: 'long', timeZone: 'UTC' }).format(day),
    );
    put(
      `${name}.weekday`,
      new Intl.DateTimeFormat(dateLocale, { weekday: 'long', timeZone: 'UTC' }).format(day),
    );
  }

  put('season.start_hour', formatHour(facts.startHour ?? DEFAULT_START_HOUR, dateLocale));
  put('season.training_hour', formatHour(facts.trainingHour, dateLocale));
  put('season.training_venue', facts.trainingVenue);
  put('season.training_address', facts.trainingAddress);

  for (const cost of facts.costs) {
    const note = cost.note === null ? undefined : translated(cost.note, locale);
    put(`cost.${cost.region}`, formatAmount(cost.amountMinor, cost.currency, locale) ?? note);
    put(`cost.${cost.region}.note`, note);
  }

  for (const contact of facts.contacts ?? []) {
    put(`contact.${contact.region}`, contact.name);
  }

  const region = options.region;
  if (region !== undefined) {
    put('cost', values.get(`cost.${region}`));
    put('cost.note', values.get(`cost.${region}.note`));
    put('contact', values.get(`contact.${region}`));
  }

  return values;
}

/**
 * `text` with each variable replaced by its value, in one pass: a value is written as given and never
 * scanned again. Null when any variable in it has no value.
 */
export function resolveText(text: string, values: ReadonlyMap<string, string>): string | null {
  const unresolved: string[] = [];
  const resolved = text.replace(VARIABLE, (whole: string, name: string) => {
    const value = values.get(name);
    if (value === undefined) {
      unresolved.push(name);
      return whole;
    }
    return value;
  });
  return unresolved.length > 0 ? null : resolved;
}

/** An amount in `currency` from its minor units, by the currency's fraction digits (USD 2, JPY 0, KWD 3). */
export function minorToAmount(minor: number, currency: string): number {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return minor / 10 ** digits;
}

/** The text in `locale`, else in English; nothing when neither is given. */
function translated(texts: Record<string, string>, locale: Locale): string | undefined {
  const own = texts[locale];
  if (own !== undefined && own !== '') return own;
  const english = texts['en'];
  return english !== undefined && english !== '' ? english : undefined;
}

/** The parts of a calendar day 'YYYY-MM-DD' with its midnight in UTC, or nothing when it is not one. */
function dayParts(day: string | null): { year: number; at: Date } | null {
  if (day === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const date = Number(match[3]);
  // setUTCFullYear keeps years 0 to 99 as written, which Date.UTC would move into the 1900s.
  const at = new Date(0);
  at.setUTCFullYear(year, month, date);
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month || at.getUTCDate() !== date) {
    return null;
  }
  return { year, at };
}

/** The calendar day as midnight UTC, to be formatted in UTC so no zone moves it to another day. */
function dayDate(day: string | null): Date | null {
  return dayParts(day)?.at ?? null;
}

/** A time 'HH:MM[:SS]' in the form of an `Intl` locale, read on a fixed day in UTC; nothing when it is not one. */
function formatHour(time: string | null, dateLocale: string): string | undefined {
  if (time === null) return undefined;
  const match = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(time);
  if (match === null) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return undefined;
  return new Intl.DateTimeFormat(dateLocale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2000, 0, 1, hour, minute)));
}

/**
 * The amount in the locale's currency form, or nothing when the cost has no amount or an unknown currency. A
 * whole amount is written without its zeros (€100, $300): the contribution is one, and "€100.00" read as a price.
 */
function formatAmount(
  minor: number | null,
  currency: string | null,
  locale: Locale,
): string | undefined {
  if (minor === null || currency === null) return undefined;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      trailingZeroDisplay: 'stripIfInteger',
    }).format(minorToAmount(minor, currency));
  } catch {
    return undefined;
  }
}
