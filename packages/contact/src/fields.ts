/**
 * The fields of the contact form and of the form that proposes a location (docs/slices/P1-09.md, decisions
 * 6 and 7), checked as `submit_contact_message` and its tables check them (0018_contact.sql), so that a
 * visitor hears of a fault under the field before the database refuses the row. Pure: `web` and the tests
 * call it, and it reads no setting and no database.
 *
 * Every text passes `normaliseText` (P-91): `\r\n` becomes `\n`, NFC, both ends trimmed; a control
 * character, a direction control or the start of a tag is refused. Lengths are counted in code points after
 * that, as PostgreSQL's `char_length` counts them. An email address is trimmed and lower-cased and held to
 * `MAIL_ADDRESS`, the rule the database's `is_mail_address` mirrors (P-152).
 */
import { EmailError } from '@platform/email/errors';
import { normalizeAddress } from '@platform/email/message';
import { charCount, normaliseText } from '@platform/forms/text';
import { isCountry } from '@platform/i18n/countries';

/** A contact message, or a proposal of a location: a message of its own kind (decision 2). */
export type ContactKind = 'message' | 'location';

/** The kinds of site a proposal names (decision 7). */
export const SITE_KINDS = ['school', 'church', 'yard', 'other'] as const;

export type SiteKind = (typeof SITE_KINDS)[number];

export interface MessageFields {
  name: string;
  /** Lower case, in the form of `MAIL_ADDRESS`. */
  email: string;
  /** The key of a listed route. */
  route: string;
  body: string;
}

export interface LocationFields {
  name: string;
  /** Lower case, in the form of `MAIL_ADDRESS`. */
  email: string;
  /** As typed, after trimming. */
  phone?: string;
  /** ISO 3166-1 alpha-2, one of `COUNTRIES`. */
  country: string;
  region?: string;
  place: string;
  site: SiteKind;
  /** Present whenever `site` is `other`. */
  siteDetail?: string;
  /** Who is there, and why this place. */
  aim: string;
  /** Only from a form drawn while the two were asked apart (0082_place_reason.sql). */
  reason?: string;
}

/**
 * Why a field was refused:
 * - `blank`: a required field is empty after trimming, or a description is missing where `site` is
 *   `other`.
 * - `too_short`, `too_long`: the text is outside its limits in code points (`LIMITS`).
 * - `markup`, `control_character`: as `normaliseText` refuses a text.
 * - `address`: an email address out of the form of `MAIL_ADDRESS`, or a phone number holding a character
 *   other than digits, spaces and `+ ( ) - .`: each is the way back to the sender, and neither holds its
 *   form.
 * - `choice`: a value a `select` does not offer (an unknown or unlisted route, a country outside
 *   `COUNTRIES`, a site kind outside `SITE_KINDS`).
 */
export type FieldErrorCode =
  'blank' | 'too_short' | 'too_long' | 'markup' | 'control_character' | 'address' | 'choice';

/** One fault of one field; `field` is the field's name as the form posts it and `MessageFields` names it. */
export interface FieldError {
  field: string;
  code: FieldErrorCode;
}

/** The limits in code points: a number is a maximum over a minimum of 1, a pair is `[minimum, maximum]`. */
export const LIMITS = {
  name: 80,
  body: [10, 4000],
  region: 80,
  place: 120,
  siteDetail: 200,
  aim: [10, 2000],
  reason: [10, 2000],
  phone: [6, 24],
} as const;

/**
 * What the form's chips post for a country they do not name: the country itself is then the value of the
 * list that opens, `countryOther`. No country has the code.
 */
export const OTHER_COUNTRY = 'other';

/** The route a message takes when the form shows no choice: one listed route or none, the built-in one. */
const DEFAULT_ROUTE = 'general';

/** What a phone number may hold (decision 7; `location_proposal.phone`). */
const PHONE = /^[0-9 +().-]+$/;

export type Checked = { value: string } | { error: FieldErrorCode };

/** The value a form posted for `field`; a field that was not posted is empty. */
function valueOf(input: Record<string, string>, field: string): string {
  const value = input[field];
  return typeof value === 'string' ? value : '';
}

/**
 * A text normalised and held to `[minimum, maximum]` code points. An empty text is `blank` (a required
 * field) or `{ value: '' }` (an optional one), and the caller reads `''` as absent.
 */
function checkText(
  raw: string,
  limits: { minimum: number; maximum: number; multiline: boolean; required: boolean },
): Checked {
  const normalised = normaliseText(raw, limits.multiline);
  if ('error' in normalised) return { error: normalised.error };
  const text = normalised.text;
  if (text === '') return limits.required ? { error: 'blank' } : { value: '' };
  const length = charCount(text);
  if (length < limits.minimum) return { error: 'too_short' };
  if (length > limits.maximum) return { error: 'too_long' };
  return { value: text };
}

/**
 * An address trimmed and in lower case, or `address` when it is out of form. A value with a letter outside
 * ASCII is not folded (`normalizeAddress`): lower-casing turns some of them into ASCII letters, and a
 * refused spelling would then pass as another.
 */
export function checkAddress(raw: string): Checked {
  if (raw.trim() === '') return { error: 'blank' };
  try {
    return { value: normalizeAddress(raw) };
  } catch (error) {
    if (error instanceof EmailError) return { error: 'address' };
    throw error;
  }
}

/** An optional phone number as typed after trimming: the set of characters first, then the length. */
function checkPhone(raw: string): Checked {
  const normalised = normaliseText(raw, false);
  if ('error' in normalised) return { error: normalised.error };
  const text = normalised.text;
  if (text === '') return { value: '' };
  if (!PHONE.test(text)) return { error: 'address' };
  const [minimum, maximum] = LIMITS.phone;
  if (text.length < minimum) return { error: 'too_short' };
  if (text.length > maximum) return { error: 'too_long' };
  return { value: text };
}

/** A value one of `choices` offers, as posted after trimming. */
function checkChoice(raw: string, choices: (value: string) => boolean): Checked {
  const value = raw.trim();
  if (value === '') return { error: 'blank' };
  return choices(value) ? { value } : { error: 'choice' };
}

function isSiteKind(value: string): value is SiteKind {
  return (SITE_KINDS as readonly string[]).includes(value);
}

/** Collects the faults of the fields, one per field, in the order the form shows the fields. */
class Collector {
  readonly errors: FieldError[] = [];

  /** The checked value of `field`, or `''` after recording its fault. */
  take(field: string, checked: Checked): string {
    if ('error' in checked) {
      this.errors.push({ field, code: checked.error });
      return '';
    }
    return checked.value;
  }
}

function singleLine(maximum: number, required: boolean) {
  return { minimum: 1, maximum, multiline: false, required };
}

function severalLines([minimum, maximum]: readonly [number, number]) {
  return { minimum, maximum, multiline: true, required: true };
}

/** The country a proposal names: a chip's, or the list's when the chip says it is another one. */
function countryOf(input: Record<string, string>): string {
  const chosen = valueOf(input, 'country').trim();
  return chosen === OTHER_COUNTRY ? valueOf(input, 'countryOther') : chosen;
}

/**
 * The fields of the contact form (decision 6). `routes` are the keys of the listed routes, as `readRoutes`
 * gives them. A route that was not posted, or posted empty, is `general`, the route a form with no choice
 * takes; any route must be one of `routes`.
 */
export function checkMessage(
  input: Record<string, string>,
  routes: readonly string[],
): { fields: MessageFields } | { errors: FieldError[] } {
  const collector = new Collector();
  const name = collector.take(
    'name',
    checkText(valueOf(input, 'name'), singleLine(LIMITS.name, true)),
  );
  const email = collector.take('email', checkAddress(valueOf(input, 'email')));
  const posted = valueOf(input, 'route').trim();
  const route = collector.take(
    'route',
    checkChoice(posted === '' ? DEFAULT_ROUTE : posted, (value) => routes.includes(value)),
  );
  const body = collector.take('body', checkText(valueOf(input, 'body'), severalLines(LIMITS.body)));
  if (collector.errors.length > 0) return { errors: collector.errors };
  return { fields: { name, email, route, body } };
}

/**
 * The fields of the form that proposes a location (decision 7), in the order it asks them: the kind of place,
 * where it is, one text on who is there and why, then who proposes it. The description of the site is
 * required when the site is `other`; the phone is optional. The region and the reason are no longer asked:
 * they are still taken from a form drawn before, so that its answers arrive whole. An optional field left
 * empty is absent from the result.
 */
export function checkLocation(
  input: Record<string, string>,
): { fields: LocationFields } | { errors: FieldError[] } {
  const collector = new Collector();
  const site = collector.take('site', checkChoice(valueOf(input, 'site'), isSiteKind));
  const siteDetail = collector.take(
    'siteDetail',
    checkText(valueOf(input, 'siteDetail'), singleLine(LIMITS.siteDetail, site === 'other')),
  );
  const country = collector.take('country', checkChoice(countryOf(input), isCountry));
  const region = collector.take(
    'region',
    checkText(valueOf(input, 'region'), singleLine(LIMITS.region, false)),
  );
  const place = collector.take(
    'place',
    checkText(valueOf(input, 'place'), singleLine(LIMITS.place, true)),
  );
  const aim = collector.take('aim', checkText(valueOf(input, 'aim'), severalLines(LIMITS.aim)));
  const reason = collector.take(
    'reason',
    checkText(valueOf(input, 'reason'), { ...severalLines(LIMITS.reason), required: false }),
  );
  const name = collector.take(
    'name',
    checkText(valueOf(input, 'name'), singleLine(LIMITS.name, true)),
  );
  const email = collector.take('email', checkAddress(valueOf(input, 'email')));
  const phone = collector.take('phone', checkPhone(valueOf(input, 'phone')));
  if (collector.errors.length > 0) return { errors: collector.errors };
  // Holds for every `site` that passed `checkChoice`; the test narrows the type.
  if (!isSiteKind(site)) return { errors: [{ field: 'site', code: 'choice' }] };
  const fields: LocationFields = { name, email, country, place, site, aim };
  if (phone !== '') fields.phone = phone;
  if (region !== '') fields.region = region;
  if (siteDetail !== '') fields.siteDetail = siteDetail;
  if (reason !== '') fields.reason = reason;
  return { fields };
}
