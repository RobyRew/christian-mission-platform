/**
 * The fields of the season editor's forms, read from a post (docs/slices/P1-01.md, part 2, ruling 26). A
 * form names each field by the column it is stored in, and a translated text by the column and the
 * language (`name.en`, `name.ro`, `name.es`), so that a refusal of the store, which names columns, lands
 * beside the field it names.
 *
 * The faults are found with the store's own schemas (packages/season/src/input.ts) before the store is
 * called, so that each field is told what is wrong with it; the store checks the input again before it
 * writes, and a refusal it gives that names only columns is shown as `invalid` beside them.
 */
import { isCurrency, SeasonInput } from '@platform/season/input';
import type { z } from 'zod';

/** What is wrong with a field, as a message of `season.fault.*` says it. */
export type FaultCode =
  | 'blank'
  | 'too_long'
  | 'format'
  | 'order'
  | 'unknown'
  | 'repeated'
  | 'candidate'
  | 'invalid'
  // A region's key another region has (part 2, ruling 41).
  | 'taken'
  // The decorative box ticked with an alternative text written (part 2, ruling 46).
  | 'both';

/** The faults of a post, by the name of the field in the form. */
export type Faults = ReadonlyMap<string, FaultCode>;

export const NO_FAULTS: Faults = new Map();

/** Faults the page found in a post before it called the store: the post is refused as `invalid`. */
export class FieldFaults extends Error {
  readonly faults: Faults;

  constructor(faults: Faults) {
    super('The post has faults in its fields');
    this.name = 'FieldFaults';
    this.faults = faults;
  }
}

/** A post the page does not take: no action it knows, or a field of another form than its own. */
export class UnknownAction extends Error {
  constructor() {
    super('The post names no action of this page');
    this.name = 'UnknownAction';
  }
}

const FAULT_CODES: ReadonlySet<string> = new Set([
  'blank',
  'too_long',
  'format',
  'order',
  'unknown',
  'repeated',
  // The refusals of `normaliseText` (packages/forms/src/text.ts).
  'markup',
  'control_character',
]);

/** The three languages of a translated text, in the order the forms draw them. */
export const LANGUAGES = ['en', 'ro', 'es'] as const;

/** A translated text as a form posts it: the English text, and the others when given. */
export interface TranslatedFields {
  en: string;
  ro: string;
  es: string;
}

/** The text of a field, or the empty text when the post has none. */
export function textOf(form: URLSearchParams, name: string): string {
  return form.get(name) ?? '';
}

/** The three texts of the translated field `name`. */
export function translatedOf(form: URLSearchParams, name: string): TranslatedFields {
  return {
    en: textOf(form, `${name}.en`),
    ro: textOf(form, `${name}.ro`),
    es: textOf(form, `${name}.es`),
  };
}

/** Whether all three texts of a translated field are blank. */
export function isBlank(text: TranslatedFields): boolean {
  return text.en.trim() === '' && text.ro.trim() === '' && text.es.trim() === '';
}

/** The translated field `name`, or `null` when all three of its texts are blank. */
export function optionalTranslatedOf(form: URLSearchParams, name: string): TranslatedFields | null {
  const text = translatedOf(form, name);
  return isBlank(text) ? null : text;
}

/** A line break as a text area sends it: `\r\n`, or a lone `\n` or `\r`. */
const LINE_BREAK = /\r\n|\n|\r/g;

/**
 * A one-line text of the store drawn in a text area (part 2, ruling 47), with each line break turned into
 * one space, so that a text wrapped or broken by the person is kept as one line. Any other control
 * character is left for the store's schema to refuse.
 */
export function oneLine(text: string): string {
  return text.replace(LINE_BREAK, ' ');
}

/** The three texts of the translated field `name`, drawn in text areas, each made one line. */
export function translatedLineOf(form: URLSearchParams, name: string): TranslatedFields {
  const text = translatedOf(form, name);
  return { en: oneLine(text.en), ro: oneLine(text.ro), es: oneLine(text.es) };
}

/** The faults of a failed parse: the field the issue's path names, and the code its message gives. */
export function faultsOf(
  error: z.ZodError,
  name: (path: readonly PropertyKey[]) => string,
): Map<string, FaultCode> {
  const faults = new Map<string, FaultCode>();
  for (const issue of error.issues) {
    const field = name(issue.path);
    if (field === '' || faults.has(field)) continue;
    faults.set(field, FAULT_CODES.has(issue.message) ? (issue.message as FaultCode) : 'invalid');
  }
  return faults;
}

/** The faults of a refusal that names columns only: `invalid` beside each. */
export function faultsOfColumns(columns: readonly string[] | undefined): Map<string, FaultCode> {
  return new Map((columns ?? []).map((column) => [column, 'invalid']));
}

/** The column of each field of `SeasonInput`, as the forms name them. */
const SEASON_FIELDS: Readonly<Record<string, string>> = {
  slug: 'slug',
  name: 'name',
  kind: 'kind',
  timeZone: 'time_zone',
  registrationOpensOn: 'registration_opens_on',
  registrationClosesOn: 'registration_closes_on',
  trainingDay: 'training_day',
  startsOn: 'starts_on',
  endsOn: 'ends_on',
  evaluationDay: 'evaluation_day',
  startHour: 'start_hour',
  trainingVenue: 'training_venue',
  trainingAddress: 'training_address',
  trainingHour: 'training_hour',
};

/** The fields of the identity, dates and training form, as the forms name them, in their order. */
export const SEASON_COLUMNS = Object.values(SEASON_FIELDS);

/** The name in the form of the field an issue of `SeasonInput` names: `name.en` for a language. */
function seasonFieldOf(path: readonly PropertyKey[]): string {
  const [first, second] = path;
  const column = typeof first === 'string' ? (SEASON_FIELDS[first] ?? first) : '';
  return column === 'name' && typeof second === 'string' ? `name.${second}` : column;
}

/** The identity, dates and training of a season as `createSeason` and `updateSeason` take them. */
export function seasonInputOf(form: URLSearchParams): SeasonInput {
  return {
    slug: textOf(form, 'slug'),
    name: translatedOf(form, 'name'),
    kind: 'mission',
    timeZone: textOf(form, 'time_zone'),
    registrationOpensOn: textOf(form, 'registration_opens_on'),
    registrationClosesOn: textOf(form, 'registration_closes_on'),
    trainingDay: textOf(form, 'training_day'),
    startsOn: textOf(form, 'starts_on'),
    endsOn: textOf(form, 'ends_on'),
    evaluationDay: textOf(form, 'evaluation_day'),
    startHour: textOf(form, 'start_hour'),
    trainingVenue: textOf(form, 'training_venue'),
    trainingAddress: textOf(form, 'training_address'),
    trainingHour: textOf(form, 'training_hour'),
  };
}

/** The faults `SeasonInput` finds in `input`, by the names of the form's fields. */
export function seasonFaults(input: SeasonInput): Map<string, FaultCode> {
  const parsed = SeasonInput.safeParse(input);
  return parsed.success ? new Map<string, FaultCode>() : faultsOf(parsed.error, seasonFieldOf);
}

/** The faults a translated text's schema finds, under `column.<language>`, or `column` alone. */
export function translatedFaults(
  schema: z.ZodType,
  column: string,
  value: unknown,
): Map<string, FaultCode> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return new Map<string, FaultCode>();
  return faultsOf(parsed.error, (path) => {
    const [language] = path;
    return typeof language === 'string' ? `${column}.${language}` : column;
  });
}

/** An amount as a person writes it: whole units, and a fraction after a point or a comma. */
const AMOUNT = /^([0-9]{1,12})(?:[.,]([0-9]{1,3}))?$/;

/** The digits after the point of a currency's minor unit, as `Intl` gives them. */
function minorDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/**
 * The amount and currency of a cost as `setCost` takes them: the amount written in units with its
 * fraction turned into minor units of the currency. Both blank is no amount; one without the other, an
 * unknown currency, or a fraction longer than the currency's minor unit is a fault.
 */
export function costAmountOf(
  amount: string,
  currency: string,
): { amountMinor: number | null; currency: string | null } | { faults: Map<string, FaultCode> } {
  const written = amount.trim();
  const code = currency.trim().toUpperCase();
  if (written === '' && code === '') return { amountMinor: null, currency: null };
  const faults = new Map<string, FaultCode>();
  if (written === '') faults.set('amount_minor', 'blank');
  if (code === '') faults.set('currency', 'blank');
  else if (!isCurrency(code)) faults.set('currency', 'unknown');
  const match = AMOUNT.exec(written);
  if (written !== '' && match === null) faults.set('amount_minor', 'format');
  if (faults.size > 0 || match === null) return { faults };
  const digits = minorDigits(code);
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return { faults: new Map([['amount_minor', 'format']]) };
  const minor = Number(`${match[1] ?? '0'}${fraction.padEnd(digits, '0')}`);
  if (!Number.isSafeInteger(minor)) return { faults: new Map([['amount_minor', 'format']]) };
  return { amountMinor: minor, currency: code };
}

/** An amount in minor units written back in units, as the cost form shows it: `150.50` for 15050. */
export function amountInUnits(amountMinor: number, currency: string): string {
  const digits = isCurrency(currency) ? minorDigits(currency) : 2;
  if (digits === 0) return String(amountMinor);
  const text = String(amountMinor).padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/** A version the form carries (`expected`), or `null` for a text that is none. */
export function versionOf(form: URLSearchParams): number | null {
  const text = form.get('expected') ?? '';
  if (!/^[1-9][0-9]{0,9}$/.test(text)) return null;
  const value = Number(text);
  return value <= 2_147_483_647 ? value : null;
}
