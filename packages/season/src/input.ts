/**
 * The input of the season's editor (docs/slices/P1-01.md, decision 20): one Zod schema per form, checked on
 * the server, with the table's lengths. Texts go through `normaliseText` (P-91); a calendar day is the text
 * `YYYY-MM-DD` and an hour the text `HH:MM`, never a JS `Date` (the lead's ruling L2). The refusals name the
 * columns the fields are stored in, never a value.
 */
import { ALT_MAX } from '@platform/content/limits';
import { isCalendarDate, translatedSchema } from '@platform/forms/definition';
import { charCount, normaliseText } from '@platform/forms/text';
import { isCountry } from '@platform/i18n/countries';
import { z } from 'zod';

/** A slug as `0004_base_tables.sql` checks it: lower-case words of letters and digits joined by `-`. */
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_MAX = 60;

/** A region's key as `0016_season.sql` checks it. */
export const REGION_KEY = /^[a-z][a-z0-9-]{0,29}$/;

/** An hour of the day as the store writes and reads it. */
export const HOUR = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export const NAME_MAX = 200;
/** The most characters of a season's place, as `0084_season_pictures.sql` checks it. */
export const PLACE_MAX = 60;
export const VENUE_MAX = 200;
export const ADDRESS_MAX = 300;
export const HEADLINE_MAX = 40;
export const SENTENCE_MAX = 120;
export const NOTE_MAX = 120;

/**
 * The time zones the input takes: the ones the engine lists, and `UTC`, which V8's list leaves out while
 * IANA and PostgreSQL name it. The store asks `pg_timezone_names` as well (the lead's ruling L7).
 */
const TIME_ZONES: ReadonlySet<string> = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);

/** The currencies a cost may be in (decision 5). */
const CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));

export function isTimeZone(value: unknown): value is string {
  return typeof value === 'string' && TIME_ZONES.has(value);
}

export function isCurrency(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value) && CURRENCIES.has(value);
}

/**
 * The first and last year a day of a season may fall in (the lead's ruling 14). PostgreSQL reads no year 0
 * and a year of more than four digits is no `YYYY-MM-DD`; a day before 1900 is no season's day. A day out of
 * these years is refused with its column here, before the database reads it.
 */
export const FIRST_YEAR = 1900;
export const LAST_YEAR = 9999;

/** Whether `value` is a calendar day `YYYY-MM-DD` whose year is from `FIRST_YEAR` to `LAST_YEAR`. */
export function isSeasonDay(value: string): boolean {
  if (!isCalendarDate(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= FIRST_YEAR && year <= LAST_YEAR;
}

/** A day that may be absent: a blank text or nothing is `null`, anything else a day `isSeasonDay` takes. */
function optionalDay() {
  return z
    .string()
    .nullish()
    .transform((value, ctx): string | null => {
      if (value === undefined || value === null || value === '') return null;
      if (!isSeasonDay(value)) {
        ctx.addIssue({ code: 'custom', message: 'format' });
        return z.NEVER;
      }
      return value;
    });
}

/** An hour that may be absent: a blank text or nothing is `null`, anything else `HH:MM`. */
function optionalHour() {
  return z
    .string()
    .nullish()
    .transform((value, ctx): string | null => {
      if (value === undefined || value === null || value === '') return null;
      if (!HOUR.test(value)) {
        ctx.addIssue({ code: 'custom', message: 'format' });
        return z.NEVER;
      }
      return value;
    });
}

/** A line of text that may be absent, normalised, at most `max` characters; a blank one is `null`. */
function optionalLine(max: number) {
  return z
    .string()
    .nullish()
    .transform((value, ctx): string | null => {
      if (value === undefined || value === null) return null;
      const result = normaliseText(value, false);
      if ('error' in result) {
        ctx.addIssue({ code: 'custom', message: result.error });
        return z.NEVER;
      }
      if (result.text === '') return null;
      if (charCount(result.text) > max) {
        ctx.addIssue({ code: 'custom', message: 'too_long' });
        return z.NEVER;
      }
      return result.text;
    });
}

/**
 * The place of a season (docs/slices/P1-21.md, "The season's place"): the town or region as visitors read it,
 * never the address of a camp. Nothing given is `null`, since `updateSeason` writes every column.
 */
export const placeSchema = translatedSchema(PLACE_MAX, false)
  .nullish()
  .transform((value) => value ?? null);

/**
 * The identity, dates and training of a season (decision 20): what `createSeason` and `updateSeason` write.
 * The dates' order is the table's: registration closes on or after it opens and before the start, and the
 * end is on or after the start. The day of the answers is not before the last day to apply, or the promise would
 * be broken for whoever applies last, and before the start; the contribution is due by the last day and the
 * travel details by the first.
 */
export const SeasonInput = z
  .object({
    slug: z
      .string()
      .max(SLUG_MAX)
      .refine((value) => SLUG.test(value), { error: 'format' }),
    name: translatedSchema(NAME_MAX, false),
    place: placeSchema,
    kind: z.literal('mission').default('mission'),
    timeZone: z.string().refine(isTimeZone, { error: 'unknown' }),
    registrationOpensOn: optionalDay(),
    registrationClosesOn: optionalDay(),
    trainingDay: optionalDay(),
    startsOn: optionalDay(),
    endsOn: optionalDay(),
    evaluationDay: optionalDay(),
    answersOn: optionalDay(),
    contributionDueOn: optionalDay(),
    travelDueOn: optionalDay(),
    startHour: optionalHour(),
    trainingVenue: optionalLine(VENUE_MAX),
    trainingAddress: optionalLine(ADDRESS_MAX),
    trainingHour: optionalHour(),
  })
  .superRefine((value, ctx) => {
    const { registrationOpensOn, registrationClosesOn, startsOn, endsOn } = value;
    const { answersOn, contributionDueOn, travelDueOn } = value;
    // Days written YYYY-MM-DD compare as texts in the order of the calendar.
    if (
      registrationOpensOn !== null &&
      registrationClosesOn !== null &&
      registrationClosesOn < registrationOpensOn
    ) {
      ctx.addIssue({ code: 'custom', path: ['registrationClosesOn'], message: 'order' });
    }
    if (registrationClosesOn !== null && startsOn !== null && registrationClosesOn >= startsOn) {
      ctx.addIssue({ code: 'custom', path: ['registrationClosesOn'], message: 'order' });
    }
    if (startsOn !== null && endsOn !== null && endsOn < startsOn) {
      ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'order' });
    }
    if (
      answersOn !== null &&
      ((registrationClosesOn !== null && answersOn < registrationClosesOn) ||
        (startsOn !== null && answersOn >= startsOn))
    ) {
      ctx.addIssue({ code: 'custom', path: ['answersOn'], message: 'order' });
    }
    if (contributionDueOn !== null && endsOn !== null && contributionDueOn > endsOn) {
      ctx.addIssue({ code: 'custom', path: ['contributionDueOn'], message: 'order' });
    }
    if (travelDueOn !== null && startsOn !== null && travelDueOn > startsOn) {
      ctx.addIssue({ code: 'custom', path: ['travelDueOn'], message: 'order' });
    }
  });

/** What a caller gives `createSeason` and `updateSeason`. */
export type SeasonInput = z.input<typeof SeasonInput>;
/** The same, checked and normalised. */
export type SeasonValues = z.output<typeof SeasonInput>;

/** The ages a season may name: the table's own check. */
const AGE_MIN = 1;
const AGE_MAX = 99;

/** An age that may be absent: nothing or a blank text is `null`, anything else a whole number in range. */
function optionalAge() {
  return z
    .union([z.string(), z.number()])
    .nullish()
    .transform((value, ctx): number | null => {
      const text = typeof value === 'number' ? String(value) : (value ?? '').trim();
      if (text === '') return null;
      const age = /^\d{1,3}$/.test(text) ? Number(text) : 0;
      if (age < AGE_MIN || age > AGE_MAX) {
        ctx.addIssue({ code: 'custom', message: 'range' });
        return z.NEVER;
      }
      return age;
    });
}

/**
 * The two ages of a season (docs/slices/P1-22.md, P-297): the one that is said, and the lowest that is taken.
 * A lowest age stands only beside a stated one, which the refusal names, and never above it.
 */
export const AgesInput = z
  .object({ statedAge: optionalAge(), lowestAge: optionalAge() })
  .superRefine(({ statedAge, lowestAge }, ctx) => {
    if (lowestAge === null) return;
    if (statedAge === null) {
      ctx.addIssue({ code: 'custom', path: ['statedAge'], message: 'blank' });
    } else if (lowestAge > statedAge) {
      ctx.addIssue({ code: 'custom', path: ['lowestAge'], message: 'above' });
    }
  });

/** What a caller gives `setAges`. */
export type AgesInput = z.input<typeof AgesInput>;

/** The name a refusal gives each age: the stated one's column, and the table of the lowest. */
export const AGE_FIELDS: Readonly<Record<keyof z.output<typeof AgesInput>, string>> = {
  statedAge: 'stated_age',
  lowestAge: 'lowest_age',
};

/** The note of a cost (decision 5). */
export const costNoteSchema = translatedSchema(NOTE_MAX, false).nullable();

/** The words of a public state (decision 11). */
export const headlineSchema = translatedSchema(HEADLINE_MAX, false);
export const sentenceSchema = translatedSchema(SENTENCE_MAX, false).nullable();

/** The alternative text of the hero, as a P1-04 picture's; `null` is a decorative picture (decision 16). */
export const heroAltSchema = translatedSchema(ALT_MAX, false).nullable();

/** The most characters of a region's name, as `0016_season.sql` checks it. */
const REGION_NAME_MAX = 60;
/** The highest position a region may take in the list. */
export const REGION_POSITION_MAX = 999;
/** The most countries one save may move to a region. */
const REGION_COUNTRIES_MAX = 60;

/**
 * A region as `saveRegion` writes it (docs/slices/P1-15.md, decision 7): its key, its name, its place in
 * the list, and the countries to move to it, each an ISO 3166-1 alpha-2 code as `isCountry` takes it, each
 * once. A refusal names `key`, `name`, `position` or `countries`.
 */
export const regionInput = z.object({
  key: z.string().refine((value) => REGION_KEY.test(value), { error: 'format' }),
  name: translatedSchema(REGION_NAME_MAX, false),
  position: z.number().int().min(0).max(REGION_POSITION_MAX),
  countries: z
    .array(z.string().refine(isCountry, { error: 'unknown' }))
    .max(REGION_COUNTRIES_MAX)
    .superRefine((countries, ctx) => {
      const seen = new Set<string>();
      countries.forEach((country, index) => {
        if (seen.has(country)) ctx.addIssue({ code: 'custom', path: [index], message: 'repeated' });
        seen.add(country);
      });
    }),
});

/** What a caller gives `saveRegion`. */
export type RegionInput = z.input<typeof regionInput>;
/** The same, checked and normalised. */
export type RegionValues = z.output<typeof regionInput>;

/** The column each field of `SeasonInput` is stored in: the name a refusal gives. */
export const COLUMN_OF: Readonly<Record<keyof SeasonValues, string>> = {
  slug: 'slug',
  name: 'name',
  place: 'place',
  kind: 'kind',
  timeZone: 'time_zone',
  registrationOpensOn: 'registration_opens_on',
  registrationClosesOn: 'registration_closes_on',
  trainingDay: 'training_day',
  startsOn: 'starts_on',
  endsOn: 'ends_on',
  evaluationDay: 'evaluation_day',
  answersOn: 'answers_on',
  contributionDueOn: 'contribution_due_on',
  travelDueOn: 'travel_due_on',
  startHour: 'start_hour',
  trainingVenue: 'training_venue',
  trainingAddress: 'training_address',
  trainingHour: 'training_hour',
};

/** The columns named by the issues of a failed parse, each once, in the order of the issues. */
export function fieldsOf(error: z.ZodError, columns: Readonly<Record<string, string>>): string[] {
  const fields: string[] = [];
  for (const issue of error.issues) {
    const [first] = issue.path;
    const key = typeof first === 'string' ? first : '';
    const field = columns[key] ?? key;
    if (field !== '' && !fields.includes(field)) fields.push(field);
  }
  return fields;
}
