/**
 * The core fields of the application, checked one step at a time (docs/slices/P1-12.md, decisions 8, 9, 13
 * and 25). One Zod schema per step and mode, run in the browser and on the server (04 §3); it imports
 * nothing of Node, of a database or of a setting.
 *
 * Two modes, as answers have (P-92): `draft` refuses a value out of form and accepts what is missing;
 * `submit` also requires. Every text passes `normaliseText` (P-91: `\r\n` becomes `\n`, NFC, both ends
 * trimmed; a control character, a direction control or the start of a tag is refused, and a line break in a
 * one-line field is a control character); lengths are code points (P-94). A refusal names the field as the
 * form posts it (`givenName`, `pastor.name`, `dependents.2.age`) and a code, never a value: a refusal may
 * reach a log.
 *
 * The input of a step is the posted form: either nested objects (`{ pastor: { name } }`, `dependents` an
 * array) or the flat names a form posts (`pastor.name`, `dependents.0.name`), or both. A name the step does
 * not have is refused (`unknown_field`); the person, the season and the application are never read from it.
 *
 * The groups of a third person (the pastor's, the guardian's) are sealed and drawn empty once given
 * (decision 7): a group with every typed field empty keeps the row that stands, and a group with any field
 * typed is checked whole and replaces it. Their selects (a phone's country, the guardian's language) always
 * post a value, so they do not count as typed. `complete` says, for each sealed group a step gives, whether
 * it passes `submit` mode, as the row records it (decision 13).
 *
 * The one page (docs/slices/P1-19.md) posts some answers in another shape, read here into the same values: the
 * birth date as `birthDate.day`, `.month` and `.year`; the pastor's and the guardian's phone or email as one
 * text, `pastor.reach` and `guardian.reach`; a relationship as one of the chips' keys, or `other` with its own
 * text in `relationshipOther`. A national number of someone else without a country of its own is read in the
 * applicant's (`StepFacts.ownCountry`).
 */
import { isMailAddress } from '@platform/email/message';
import { isCalendarDate } from '@platform/forms/definition';
import { charCount, normaliseText } from '@platform/forms/text';
import { isCountry } from '@platform/i18n/countries';
import { z } from 'zod';

import {
  CHILD_SIZES,
  type DependentSize,
  EXPERIENCE_KINDS,
  type ExperienceKind,
  GUARDIAN_LOCALES,
  HELP_BEFORE,
  HELP_DURING,
  type HelpBefore,
  type HelpDuring,
  isOption,
  type Language,
  LANGUAGES,
  OTHER,
  sizeOfAge,
  sizesOfAge,
  TRIPS_BEFORE,
  type TripsBefore,
  TSHIRT_FITS,
  TSHIRT_SIZES,
  type TshirtFit,
  type TshirtSize,
} from './options.ts';
import { countryOfPhone, toE164 } from './phone.ts';
import { STEP_KEYS, type StepKey } from './steps.ts';

export type Mode = 'draft' | 'submit';

/** Why a field was refused; each code has its words under `apply.error.<code>`. */
export const FIELD_ERROR_CODES = [
  'required',
  'too_long',
  'control_character',
  'markup',
  'not_a_date',
  'out_of_range',
  'unknown_option',
  'too_few',
  'too_many',
  'not_a_phone',
  'not_an_email',
  'not_a_contact',
  'same_phone',
  // A name that holds what a mail program makes a link of (`personName` below).
  'not_a_name',
  'wrong_type',
  'unknown_field',
  // A birth date the season does not take (./age.ts): its sentence names the stated age alone.
  'too_young',
] as const;

export type FieldErrorCode = (typeof FIELD_ERROR_CODES)[number];

/** One fault of one field: the field as the form posts it, and why. */
export interface FieldError {
  field: string;
  code: FieldErrorCode;
}

/** The limits of the core fields in code points, and of the lists in entries (decisions 8 and 15). */
export const LIMITS = {
  givenName: 100,
  familyName: 100,
  otherLanguage: 60,
  languages: 10,
  city: 100,
  postalAddress: 300,
  church: 120,
  service: 2000,
  experienceChildren: 2000,
  earlierTrips: 2000,
  helpOther: 100,
  serveWith: 500,
  preferredLocation: 120,
  medicalText: 2000,
  personName: 100,
  relationship: 60,
  dependents: 6,
  dependentAge: 17,
} as const;

/** The first day a birth date may name (decision 8); the last is the season's `starts_on`. */
export const FIRST_BIRTH_DATE = '1900-01-01';

/** Someone to call in an emergency: class C2 (decision 7), in `core.emergency`. */
export interface Emergency {
  name: string;
  relationship: string;
  /** E.164. */
  phone: string;
  /** The country the phone's selector showed. */
  phoneCountry: string;
}

/** The answers of the step `consents` before sending (decision 18); the text references are added by the save. */
export interface Consents {
  privacy: boolean;
  conduct: boolean;
  photo: boolean;
  newsletter: boolean;
}

/**
 * The core answers of an application, as `application.core` holds them once every step passes `submit`. The
 * optional ones are what the page asks behind "Add more about you" (docs/slices/P1-19.md).
 */
export interface Core {
  givenName: string;
  familyName: string;
  /** `YYYY-MM-DD`. */
  birthDate: string;
  languages: Language[];
  /** Present when `languages` holds `other`. */
  otherLanguage?: string;
  tshirtSize: TshirtSize;
  tshirtFit: TshirtFit;
  /** E.164. */
  phone: string;
  /** The country the phone's selector showed, for a code several countries share (decision 9). */
  phoneCountry: string;
  /** ISO 3166-1 alpha-2, the country of residence. */
  country: string;
  city: string;
  postalAddress?: string;
  church: string;
  service?: string;
  experienceKinds?: ExperienceKind[];
  experienceChildren?: string;
  tripsBefore?: TripsBefore;
  earlierTrips?: string;
  helpDuring: HelpDuring[];
  helpDuringOther?: string;
  helpBefore?: HelpBefore[];
  helpBeforeOther?: string;
  serveWith?: string;
  preferredLocation?: string;
  emergency: Emergency;
  hasDependents: boolean;
  consents: Consents;
}

/** The core answers a step gives: in `draft` mode any of them may be missing, the nested ones in part. */
export type DraftCore = Partial<Omit<Core, 'emergency' | 'consents'>> & {
  emergency?: Partial<Emergency>;
  consents?: Partial<Consents>;
};

/** The medical answers: class C3, kind `medical`, drawn back to the applicant. */
export interface Medical {
  hasNeeds: boolean;
  needs?: string;
  allergies?: string;
  diet?: string;
}

/** The pastor's contact: class C3, kind `pastor`, never drawn back to the applicant. */
export interface Pastor {
  name: string;
  /** E.164. A phone or an email or both (Open, 2). */
  phone?: string;
  phoneCountry?: string;
  /** Lower case, in the form of `MAIL_ADDRESS`. */
  email?: string;
}

/** The guardian's details: class C3, kind `guardian`, never drawn back to the applicant. */
export interface GuardianDetails {
  name: string;
  relationship: string;
  /** E.164. A phone or an email or both. */
  phone?: string;
  phoneCountry?: string;
  /** Lower case, in the form of `MAIL_ADDRESS` (P-152). */
  email?: string;
  /** The language of the guardian's messages. */
  locale: (typeof GUARDIAN_LOCALES)[number];
}

/** One dependent: a row of `dependent`, its position being its place in the list. */
export interface Dependent {
  name: string;
  age: number;
  /** None for a child too young for one (`sizesOfAge`). */
  tshirtSize?: DependentSize;
}

/**
 * The parsed values of one step, split by class as decision 7 says. `core` holds the step's core keys that
 * have a value (`CORE_KEYS_OF` names the keys a step owns: a save replaces those keys whole, so that a
 * field emptied in `draft` mode is emptied in `core`). A sealed group is present only when typed: absent, the
 * row that stands is kept. `dependents` is present when the step `dependents` says yes or no or lists one;
 * an empty list removes every dependent.
 */
export interface StepValues {
  core: DraftCore;
  medical?: Partial<Medical>;
  pastor?: Partial<Pastor>;
  guardian?: Partial<GuardianDetails>;
  dependents?: Dependent[];
  /** For each sealed group present: whether it passes `submit` mode, as its row's `complete` records. */
  complete: { medical?: boolean; pastor?: boolean; guardian?: boolean };
}

/** What a step is checked against besides the input. */
export interface StepFacts {
  /** The season's first day, `YYYY-MM-DD`: the last day a birth date may name. */
  startsOn: string;
  /** The applicant's own phone in E.164, which the emergency contact's must differ from. */
  ownPhone?: string;
  /** The country of the applicant's own phone, in which a national number of someone else is read. */
  ownCountry?: string;
  /** Whether a complete group of each stands, so that an empty group keeps it (decision 8). */
  given: { pastor: boolean; guardian: boolean };
}

/** The keys of `core` each step owns; `season` and `review` own none. */
export const CORE_KEYS_OF: Readonly<Record<StepKey, readonly (keyof Core)[]>> = {
  about: [
    'givenName',
    'familyName',
    'birthDate',
    'languages',
    'otherLanguage',
    'tshirtSize',
    'tshirtFit',
  ],
  contact: ['phone', 'phoneCountry', 'country', 'city', 'postalAddress'],
  church: ['church', 'service'],
  help: [
    'experienceKinds',
    'experienceChildren',
    'tripsBefore',
    'earlierTrips',
    'helpDuring',
    'helpDuringOther',
    'helpBefore',
    'helpBeforeOther',
    'serveWith',
    'preferredLocation',
  ],
  health: ['emergency'],
  guardian: [],
  dependents: ['hasDependents'],
  season: [],
  consents: ['consents'],
  review: [],
};

/** The names each step takes at its top level; a group's own names are checked by the group. */
const TOP_NAMES: Readonly<Record<StepKey, readonly string[]>> = {
  about: CORE_KEYS_OF.about,
  contact: CORE_KEYS_OF.contact,
  church: ['church', 'service', 'pastor'],
  help: CORE_KEYS_OF.help,
  health: ['medical', 'emergency'],
  guardian: ['guardian'],
  dependents: ['hasDependents', 'dependents'],
  season: [],
  consents: ['consents'],
  review: [],
};

/** The step a posted name belongs to, by its first part, or `undefined` for a name no step has. */
export function stepOfName(name: string): StepKey | undefined {
  const [top = ''] = name.split('.');
  return STEP_KEYS.find((step) => TOP_NAMES[step].includes(top));
}

const PASTOR_NAMES = ['name', 'phoneCountry', 'phone', 'email', 'reach'] as const;
const GUARDIAN_NAMES = [
  'name',
  'relationship',
  'relationshipOther',
  'phoneCountry',
  'phone',
  'email',
  'reach',
  'locale',
] as const;
const MEDICAL_NAMES = ['hasNeeds', 'needs', 'allergies', 'diet'] as const;
const EMERGENCY_NAMES = [
  'name',
  'relationship',
  'relationshipOther',
  'phoneCountry',
  'phone',
] as const;
const BIRTH_NAMES = ['day', 'month', 'year'] as const;
const DEPENDENT_NAMES = ['name', 'age', 'tshirtSize'] as const;
const CONSENT_NAMES = ['privacy', 'conduct', 'photo', 'newsletter'] as const;

// ---------------------------------------------------------------------------------------------------------
// The input's shape
// ---------------------------------------------------------------------------------------------------------

/** An object made by this module: no prototype, so a posted `__proto__` is an own name like any other. */
type Tree = Record<string, unknown>;

function newTree(): Tree {
  return Object.create(null) as Tree;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The faults found while reading a step, one per field, in the order they were found. */
class Faults {
  readonly errors: FieldError[] = [];

  add(field: string, code: FieldErrorCode): void {
    if (!this.errors.some((error) => error.field === field)) this.errors.push({ field, code });
  }

  has(field: string): boolean {
    return this.errors.some((error) => error.field === field);
  }
}

/**
 * The input as a tree of names: nested objects are copied, and a flat name `a.b.c` is placed under `a`,
 * then `b`. A name that is both a value and a group (`pastor` and `pastor.name`), or that holds an empty
 * part, is refused, the first as `wrong_type`, the second as `unknown_field`.
 */
function readTree(input: Record<string, unknown>, faults: Faults): Tree {
  const tree = newTree();
  for (const [name, value] of Object.entries(input)) {
    const parts = name.split('.');
    if (parts.some((part) => part === '')) {
      faults.add(name, 'unknown_field');
      continue;
    }
    let node = tree;
    let path = '';
    for (const [index, part] of parts.entries()) {
      path = path === '' ? part : `${path}.${part}`;
      if (index === parts.length - 1) {
        const existing = node[part];
        if (existing !== undefined && (isPlainObject(existing) || isPlainObject(value))) {
          node[part] = merge(existing, value, path, faults);
        } else {
          node[part] = isPlainObject(value) ? copy(value) : value;
        }
        break;
      }
      const next = node[part];
      if (next === undefined) {
        const child = newTree();
        node[part] = child;
        node = child;
      } else if (isPlainObject(next)) {
        node = next;
      } else if (Array.isArray(next)) {
        // A list given whole and a flat name under it: the list becomes a tree keyed by position.
        const child = copy(
          Object.fromEntries(next.map((item, position) => [String(position), item])),
        );
        node[part] = child;
        node = child;
      } else {
        faults.add(path, 'wrong_type');
        break;
      }
    }
  }
  return tree;
}

/** A copy of a nested object as a `Tree`, every level of it. */
function copy(value: Record<string, unknown>): Tree {
  const tree = newTree();
  for (const [name, item] of Object.entries(value)) {
    tree[name] = isPlainObject(item) ? copy(item) : item;
  }
  return tree;
}

/** Two values given for one name: two groups merge, a group and a value are refused. */
function merge(existing: unknown, value: unknown, path: string, faults: Faults): unknown {
  if (isPlainObject(existing) && isPlainObject(value)) {
    const tree = copy(existing);
    for (const [name, item] of Object.entries(value)) {
      const prior = tree[name];
      tree[name] =
        prior === undefined
          ? isPlainObject(item)
            ? copy(item)
            : item
          : merge(prior, item, `${path}.${name}`, faults);
    }
    return tree;
  }
  faults.add(path, 'wrong_type');
  return existing;
}

/** Refuses each name of `group` outside `names`, under `prefix`. */
function refuseUnknown(
  group: Tree,
  names: readonly string[],
  prefix: string,
  faults: Faults,
): void {
  for (const name of Object.keys(group)) {
    if (!names.includes(name)) faults.add(`${prefix}${name}`, 'unknown_field');
  }
}

/** The group posted under `field`: an object, or an empty one when nothing was posted. */
function groupOf(tree: Tree, field: string, faults: Faults): Tree | undefined {
  const value = tree[field];
  if (value === undefined) return newTree();
  if (isPlainObject(value)) return value;
  faults.add(field, 'wrong_type');
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------
// The values of one field
// ---------------------------------------------------------------------------------------------------------

/** Whether a posted value counts as typed: anything but nothing, an empty text or one of spaces. */
function typed(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.some((item) => typed(item));
  return true;
}

/**
 * A text: normalised, then held to `max` code points. An empty one is `undefined`, and `required` when
 * `need` is set. A value that is not a text is `wrong_type`.
 */
function text(
  faults: Faults,
  field: string,
  raw: unknown,
  rule: { max: number; multiline: boolean; need: boolean },
): string | undefined {
  if (raw === undefined || raw === null) {
    if (rule.need) faults.add(field, 'required');
    return undefined;
  }
  if (typeof raw !== 'string') {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  const normalised = normaliseText(raw, rule.multiline);
  if ('error' in normalised) {
    faults.add(field, normalised.error);
    return undefined;
  }
  if (normalised.text === '') {
    if (rule.need) faults.add(field, 'required');
    return undefined;
  }
  if (charCount(normalised.text) > rule.max) {
    faults.add(field, 'too_long');
    return undefined;
  }
  return normalised.text;
}

/**
 * What a mail program makes a link of: the start of an address of the web, an email address, or a dot with a letter or a
 * digit before it and two letters after it. "Ma. Teresa", "M.ª Teresa" and "J.R. Example" hold none of these.
 */
const ADDRESS = /:\/\/|@|www\.|[\p{L}\p{M}\p{N}][.\u3002\uff0e\uff61]\p{L}{2}/iu;

/**
 * The name of a person, in one line: a text that holds no address. The names of the applicant and of their guardian begin
 * an email to an address nobody has proven, so an address typed as a name would be sent to it as a link, in the name of
 * the organisation. Characters that are not seen are passed over when it is looked for.
 */
function personName(
  faults: Faults,
  field: string,
  raw: unknown,
  rule: { max: number; need: boolean },
): string | undefined {
  const name = text(faults, field, raw, { ...rule, multiline: false });
  if (name === undefined || !ADDRESS.test(name.replace(/\p{Cf}/gu, ''))) return name;
  faults.add(field, 'not_a_name');
  return undefined;
}

/** One value of a list (a `select` or a radio group); trimmed, compared as it is. */
function choice<T extends string>(
  faults: Faults,
  field: string,
  raw: unknown,
  list: readonly T[] | ((value: string) => boolean),
  need: boolean,
): T | undefined {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    if (need) faults.add(field, 'required');
    return undefined;
  }
  if (typeof raw !== 'string') {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  const value = raw.trim();
  const known = typeof list === 'function' ? list(value) : isOption(list, value);
  if (!known) {
    faults.add(field, 'unknown_option');
    return undefined;
  }
  return value as T;
}

/**
 * The values of a checkbox group: one text or a list of texts, empty ones left out, each once, in the
 * list's order. A value outside the list is `unknown_option`; none, `required` when `need` is set.
 */
function choices<T extends string>(
  faults: Faults,
  field: string,
  raw: unknown,
  list: readonly T[],
  rule: { max: number; need: boolean },
): T[] | undefined {
  let values: unknown[];
  if (raw === undefined || raw === null) values = [];
  else if (typeof raw === 'string') values = [raw];
  else if (Array.isArray(raw)) values = raw;
  else {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  const picked = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string') {
      faults.add(field, 'wrong_type');
      return undefined;
    }
    const trimmed = value.trim();
    if (trimmed === '') continue;
    if (!isOption(list, trimmed)) {
      faults.add(field, 'unknown_option');
      return undefined;
    }
    picked.add(trimmed);
  }
  if (picked.size === 0) {
    if (rule.need) faults.add(field, 'required');
    return [];
  }
  if (picked.size > rule.max) {
    faults.add(field, 'too_many');
    return undefined;
  }
  return list.filter((option) => picked.has(option));
}

/** A yes/no answer: `true`, `false`, `yes`, `no`, `true` or `false` as texts. */
function yesNo(faults: Faults, field: string, raw: unknown, need: boolean): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    if (need) faults.add(field, 'required');
    return undefined;
  }
  if (typeof raw !== 'string') {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  const value = raw.trim();
  if (value === 'yes' || value === 'true') return true;
  if (value === 'no' || value === 'false') return false;
  faults.add(field, 'unknown_option');
  return undefined;
}

/** One checkbox: ticked is `true`, `on`, `yes` or `true`; nothing posted is unticked. */
function tick(faults: Faults, field: string, raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (raw === undefined || raw === null) return false;
  if (typeof raw !== 'string') {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  const value = raw.trim();
  if (value === 'on' || value === 'yes' || value === 'true') return true;
  if (value === '' || value === 'off' || value === 'no' || value === 'false') return false;
  faults.add(field, 'unknown_option');
  return undefined;
}

/**
 * The birth date as one text: as it was posted, or `YYYY-MM-DD` made of its three fields. Three empty fields
 * are none posted; a field that is missing or is no number gives a text that is no date.
 */
function birthText(faults: Faults, field: string, raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw;
  refuseUnknown(raw, BIRTH_NAMES, `${field}.`, faults);
  const part = (name: string): string => {
    const value = raw[name];
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  };
  const [day, month, year] = BIRTH_NAMES.map(part);
  if (day === '' && month === '' && year === '') return undefined;
  return `${(year ?? '').padStart(4, '0')}-${(month ?? '').padStart(2, '0')}-${(day ?? '').padStart(2, '0')}`;
}

/** A calendar day from `FIRST_BIRTH_DATE` to `last` (when `last` is a day). */
function birthDate(
  faults: Faults,
  field: string,
  raw: unknown,
  last: string,
  need: boolean,
): string | undefined {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    if (need) faults.add(field, 'required');
    return undefined;
  }
  if (typeof raw !== 'string') {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  const day = raw.trim();
  if (!isCalendarDate(day)) {
    faults.add(field, 'not_a_date');
    return undefined;
  }
  // Days written YYYY-MM-DD compare as texts in the order of the calendar.
  if (day < FIRST_BIRTH_DATE || (isCalendarDate(last) && day > last)) {
    faults.add(field, 'out_of_range');
    return undefined;
  }
  return day;
}

/**
 * A phone given as a country and a national number, under `prefix` (`''`, `pastor.`, `emergency.`,
 * `guardian.`). The number is kept in E.164's form, and the country is the one the selector showed: the
 * picked one, or for a number typed with a `+` the country of its code. A number that cannot be one is
 * `not_a_phone`; a country outside the list, `unknown_option`. A national number without a country says
 * nothing yet: its country is `required`, and the fault stands there and not at the number (ruling 78). `near`
 * is the country of a number whose selector shows none.
 */
function phone(
  faults: Faults,
  prefix: string,
  group: Tree,
  need: boolean,
  near?: string,
): { phone?: string; phoneCountry?: string } {
  const picked =
    choice(faults, `${prefix}phoneCountry`, group['phoneCountry'], isCountry, false) ?? near;
  const raw = group['phone'];
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    if (need) faults.add(`${prefix}phone`, 'required');
    return picked === undefined ? {} : { phoneCountry: picked };
  }
  if (typeof raw !== 'string') {
    faults.add(`${prefix}phone`, 'wrong_type');
    return {};
  }
  if (faults.has(`${prefix}phoneCountry`)) return {};
  const e164 = toE164(picked ?? '', raw);
  if (e164 === undefined) {
    if (picked === undefined && !raw.trim().startsWith('+')) {
      faults.add(`${prefix}phoneCountry`, 'required');
      return {};
    }
    faults.add(`${prefix}phone`, 'not_a_phone');
    return picked === undefined ? {} : { phoneCountry: picked };
  }
  const country = countryOfPhone(e164, picked) ?? picked;
  return country === undefined ? { phone: e164 } : { phone: e164, phoneCountry: country };
}

/**
 * The contact of someone else, in one text or in the two fields it had: `reach` is an email when it holds an
 * `@`, otherwise a phone, whose country is the group's own, or `near`. What is neither is `not_a_contact`. In
 * `required` mode one of them is asked for, under the name of the field the form has.
 */
function contactOf(
  faults: Faults,
  prefix: string,
  group: Tree,
  near: string | undefined,
  required: boolean,
): { phone?: string; phoneCountry?: string; email?: string } {
  const raw = group['reach'];
  if (!typed(raw)) {
    const found: { phone?: string; phoneCountry?: string; email?: string } = phone(
      faults,
      prefix,
      group,
      false,
      near,
    );
    put(found, 'email', email(faults, `${prefix}email`, group['email']));
    if (required && !typed(group['phone']) && !typed(group['email'])) {
      const old = 'phone' in group || 'email' in group;
      faults.add(`${prefix}${old && !('reach' in group) ? 'phone' : 'reach'}`, 'required');
    }
    return found;
  }
  const field = `${prefix}reach`;
  if (typeof raw !== 'string') {
    faults.add(field, 'wrong_type');
    return {};
  }
  if (raw.includes('@')) {
    const address = email(faults, field, raw);
    return address === undefined ? {} : { email: address };
  }
  const picked = choice(faults, `${prefix}phoneCountry`, group['phoneCountry'], isCountry, false);
  const country = picked ?? near;
  const number = toE164(country ?? '', raw);
  if (number === undefined) {
    faults.add(field, 'not_a_contact');
    return {};
  }
  const of = countryOfPhone(number, country) ?? country;
  return of === undefined ? { phone: number } : { phone: number, phoneCountry: of };
}

/**
 * Who someone is to the applicant: a key of the chips or a text, as posted; `other` is what is written beside
 * it, in `relationshipOther` or under the same name.
 */
function relationship(
  faults: Faults,
  prefix: string,
  group: Tree,
  required: boolean,
): string | undefined {
  const rule = { max: LIMITS.relationship, multiline: false, need: required };
  let raw = group['relationship'];
  if (Array.isArray(raw)) {
    const given: unknown[] = raw.filter(typed);
    raw = given.find((value) => value !== OTHER) ?? given[0];
  }
  if (typeof raw === 'string' && raw.trim() === OTHER && 'relationshipOther' in group) {
    return text(faults, `${prefix}relationshipOther`, group['relationshipOther'], rule);
  }
  return text(faults, `${prefix}relationship`, raw, rule);
}

/** An address trimmed and in lower case, in the form of `MAIL_ADDRESS` (P-152). */
function email(faults: Faults, field: string, raw: unknown): string | undefined {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  const trimmed = raw.trim();
  // A letter outside ASCII is not folded: lower-casing turns some into ASCII letters (U+212A into `k`).
  const address = /\P{ASCII}/u.test(trimmed) ? trimmed : trimmed.toLowerCase();
  if (!isMailAddress(address)) {
    faults.add(field, 'not_an_email');
    return undefined;
  }
  return address;
}

/** Sets `key` on `target` only when `value` is defined, as `exactOptionalPropertyTypes` asks. */
function put<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K] | undefined,
): void {
  if (value !== undefined) target[key] = value;
}

// ---------------------------------------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------------------------------------

interface Run {
  tree: Tree;
  mode: Mode;
  facts: StepFacts;
  faults: Faults;
}

function need(run: Run): boolean {
  return run.mode === 'submit';
}

function about(run: Run): StepValues {
  const { tree, faults } = run;
  const core: DraftCore = {};
  const name = (field: 'givenName' | 'familyName') =>
    personName(faults, field, tree[field], { max: LIMITS[field], need: need(run) });
  put(core, 'givenName', name('givenName'));
  put(core, 'familyName', name('familyName'));
  put(
    core,
    'birthDate',
    birthDate(
      faults,
      'birthDate',
      birthText(faults, 'birthDate', tree['birthDate']),
      run.facts.startsOn,
      need(run),
    ),
  );
  const languages = choices(faults, 'languages', tree['languages'], LANGUAGES, {
    max: LIMITS.languages,
    need: need(run),
  });
  if (languages !== undefined && languages.length > 0) core.languages = languages;
  // The free text is checked whenever it is typed, required and kept only beside a ticked `other`.
  const other = languages?.includes(OTHER) === true;
  const otherLanguage = text(faults, 'otherLanguage', tree['otherLanguage'], {
    max: LIMITS.otherLanguage,
    multiline: false,
    need: need(run) && other,
  });
  if (other) put(core, 'otherLanguage', otherLanguage);
  put(
    core,
    'tshirtSize',
    choice(faults, 'tshirtSize', tree['tshirtSize'], TSHIRT_SIZES, need(run)),
  );
  put(core, 'tshirtFit', choice(faults, 'tshirtFit', tree['tshirtFit'], TSHIRT_FITS, need(run)));
  return { core, complete: {} };
}

function contact(run: Run): StepValues {
  const { tree, faults } = run;
  const core: DraftCore = {};
  const own = phone(faults, '', tree, need(run));
  put(core, 'phone', own.phone);
  put(core, 'phoneCountry', own.phoneCountry);
  put(core, 'country', choice(faults, 'country', tree['country'], isCountry, need(run)));
  put(
    core,
    'city',
    text(faults, 'city', tree['city'], { max: LIMITS.city, multiline: false, need: need(run) }),
  );
  put(
    core,
    'postalAddress',
    text(faults, 'postalAddress', tree['postalAddress'], {
      max: LIMITS.postalAddress,
      multiline: true,
      need: false,
    }),
  );
  return { core, complete: {} };
}

/** The pastor's group: checked whole when typed; in `submit` mode an empty one is required unless given. */
function pastorGroup(run: Run, values: StepValues): void {
  const { faults } = run;
  const group = groupOf(run.tree, 'pastor', faults);
  if (group === undefined) return;
  refuseUnknown(group, PASTOR_NAMES, 'pastor.', faults);
  const isTyped = ['name', 'phone', 'email', 'reach'].some((name) => typed(group[name]));
  if (!isTyped) {
    if (need(run) && !run.facts.given.pastor) {
      faults.add('pastor.name', 'required');
      contactOf(faults, 'pastor.', group, undefined, true);
    }
    return;
  }
  const near = run.facts.ownCountry;
  const value = readPastor(faults, group, need(run), near);
  if (value === undefined) return;
  values.pastor = value;
  values.complete.pastor = need(run) || readPastor(new Faults(), group, true, near) !== undefined;
}

function readPastor(
  faults: Faults,
  group: Tree,
  required: boolean,
  near: string | undefined,
): Partial<Pastor> | undefined {
  const before = faults.errors.length;
  const value: Partial<Pastor> = {};
  put(
    value,
    'name',
    personName(faults, 'pastor.name', group['name'], { max: LIMITS.personName, need: required }),
  );
  const reach = contactOf(faults, 'pastor.', group, near, required);
  put(value, 'phone', reach.phone);
  put(value, 'phoneCountry', reach.phoneCountry);
  put(value, 'email', reach.email);
  return faults.errors.length > before ? undefined : value;
}

function church(run: Run): StepValues {
  const { tree, faults } = run;
  const core: DraftCore = {};
  put(
    core,
    'church',
    text(faults, 'church', tree['church'], {
      max: LIMITS.church,
      multiline: false,
      need: need(run),
    }),
  );
  put(
    core,
    'service',
    text(faults, 'service', tree['service'], {
      max: LIMITS.service,
      multiline: true,
      need: false,
    }),
  );
  const values: StepValues = { core, complete: {} };
  pastorGroup(run, values);
  return values;
}

/**
 * A checkbox group of `options` (1 to all of them when `required`) and its free text, which is checked
 * whenever typed, asked for beside a ticked `other` of a required group, and kept only there.
 */
function listWithOther<T extends string>(
  run: Run,
  list: string,
  other: string,
  options: readonly T[],
  required: boolean,
): { picked?: T[]; other?: string } {
  const { tree, faults } = run;
  const picked = choices(faults, list, tree[list], options, {
    max: options.length,
    need: required,
  });
  const ticked = picked?.includes(OTHER as T) === true;
  const otherText = text(faults, other, tree[other], {
    max: LIMITS.helpOther,
    multiline: false,
    need: required && ticked,
  });
  const result: { picked?: T[]; other?: string } = {};
  if (picked !== undefined && picked.length > 0) result.picked = picked;
  if (ticked && otherText !== undefined) result.other = otherText;
  return result;
}

function help(run: Run): StepValues {
  const { tree, faults } = run;
  const core: DraftCore = {};
  const area = (max: number) => ({ max, multiline: true, need: false });
  const kinds = choices(faults, 'experienceKinds', tree['experienceKinds'], EXPERIENCE_KINDS, {
    max: EXPERIENCE_KINDS.length,
    need: false,
  });
  // `none` beside another answer says nothing: the others are kept.
  const some = kinds?.filter((kind) => kind !== 'none') ?? [];
  const told = some.length > 0 ? some : (kinds ?? []);
  if (told.length > 0) core.experienceKinds = told;
  put(
    core,
    'experienceChildren',
    text(faults, 'experienceChildren', tree['experienceChildren'], area(LIMITS.experienceChildren)),
  );
  put(core, 'tripsBefore', choice(faults, 'tripsBefore', tree['tripsBefore'], TRIPS_BEFORE, false));
  put(
    core,
    'earlierTrips',
    text(faults, 'earlierTrips', tree['earlierTrips'], area(LIMITS.earlierTrips)),
  );
  const during = listWithOther(run, 'helpDuring', 'helpDuringOther', HELP_DURING, need(run));
  put(core, 'helpDuring', during.picked);
  put(core, 'helpDuringOther', during.other);
  const before = listWithOther(run, 'helpBefore', 'helpBeforeOther', HELP_BEFORE, false);
  put(core, 'helpBefore', before.picked);
  put(core, 'helpBeforeOther', before.other);
  put(core, 'serveWith', text(faults, 'serveWith', tree['serveWith'], area(LIMITS.serveWith)));
  put(
    core,
    'preferredLocation',
    text(faults, 'preferredLocation', tree['preferredLocation'], {
      max: LIMITS.preferredLocation,
      multiline: false,
      need: false,
    }),
  );
  return { core, complete: {} };
}

/** The medical answers: `hasNeeds`, and when yes at least one of the three texts. */
function readMedical(faults: Faults, group: Tree, required: boolean): Partial<Medical> | undefined {
  const before = faults.errors.length;
  const value: Partial<Medical> = {};
  const hasNeeds = yesNo(faults, 'medical.hasNeeds', group['hasNeeds'], required);
  put(value, 'hasNeeds', hasNeeds);
  const texts = ['needs', 'allergies', 'diet'] as const;
  for (const name of texts) {
    const answer = text(faults, `medical.${name}`, group[name], {
      max: LIMITS.medicalText,
      multiline: true,
      need: false,
    });
    // A "no" keeps no text: what was typed under a yes that was then turned to no is not stored.
    if (hasNeeds !== false) put(value, name, answer);
  }
  if (required && hasNeeds === true && texts.every((name) => !typed(group[name]))) {
    faults.add('medical.needs', 'required');
  }
  return faults.errors.length > before ? undefined : value;
}

/** The emergency contact: name, relationship and a phone that differs from the applicant's own. */
function readEmergency(run: Run, group: Tree): Partial<Emergency> {
  const { faults } = run;
  const value: Partial<Emergency> = {};
  put(
    value,
    'name',
    personName(faults, 'emergency.name', group['name'], {
      max: LIMITS.personName,
      need: need(run),
    }),
  );
  put(value, 'relationship', relationship(faults, 'emergency.', group, need(run)));
  const reach = phone(faults, 'emergency.', group, need(run), run.facts.ownCountry);
  if (reach.phone !== undefined && reach.phone === run.facts.ownPhone) {
    faults.add('emergency.phone', 'same_phone');
  } else {
    put(value, 'phone', reach.phone);
  }
  put(value, 'phoneCountry', reach.phoneCountry);
  return value;
}

function health(run: Run): StepValues {
  const { faults } = run;
  const values: StepValues = { core: {}, complete: {} };
  const medical = groupOf(run.tree, 'medical', faults);
  if (medical !== undefined) {
    refuseUnknown(medical, MEDICAL_NAMES, 'medical.', faults);
    const isTyped = MEDICAL_NAMES.some((name) => typed(medical[name]));
    if (isTyped || need(run)) {
      const value = readMedical(faults, medical, need(run));
      if (value !== undefined && isTyped) {
        values.medical = value;
        values.complete.medical =
          need(run) || readMedical(new Faults(), medical, true) !== undefined;
      }
    }
  }
  const emergency = groupOf(run.tree, 'emergency', faults);
  if (emergency !== undefined) {
    refuseUnknown(emergency, EMERGENCY_NAMES, 'emergency.', faults);
    const value = readEmergency(run, emergency);
    if (Object.keys(value).some((key) => key !== 'phoneCountry')) values.core.emergency = value;
  }
  return values;
}

function readGuardian(
  faults: Faults,
  group: Tree,
  required: boolean,
  near: string | undefined,
): Partial<GuardianDetails> | undefined {
  const before = faults.errors.length;
  const value: Partial<GuardianDetails> = {};
  put(
    value,
    'name',
    personName(faults, 'guardian.name', group['name'], { max: LIMITS.personName, need: required }),
  );
  put(value, 'relationship', relationship(faults, 'guardian.', group, required));
  const reach = contactOf(faults, 'guardian.', group, near, required);
  put(value, 'phone', reach.phone);
  put(value, 'phoneCountry', reach.phoneCountry);
  put(value, 'email', reach.email);
  put(
    value,
    'locale',
    choice(faults, 'guardian.locale', group['locale'], GUARDIAN_LOCALES, required),
  );
  return faults.errors.length > before ? undefined : value;
}

/** The guardian's group, as the pastor's: checked whole when typed, required in `submit` unless given. */
function guardian(run: Run): StepValues {
  const { faults } = run;
  const values: StepValues = { core: {}, complete: {} };
  const group = groupOf(run.tree, 'guardian', faults);
  if (group === undefined) return values;
  refuseUnknown(group, GUARDIAN_NAMES, 'guardian.', faults);
  const isTyped = ['name', 'relationship', 'phone', 'email', 'reach'].some((name) =>
    typed(group[name]),
  );
  if (!isTyped) {
    if (need(run) && !run.facts.given.guardian) {
      faults.add('guardian.name', 'required');
      faults.add('guardian.relationship', 'required');
      contactOf(faults, 'guardian.', group, undefined, true);
    }
    return values;
  }
  const near = run.facts.ownCountry;
  const value = readGuardian(faults, group, need(run), near);
  if (value === undefined) return values;
  values.guardian = value;
  values.complete.guardian =
    need(run) || readGuardian(new Faults(), group, true, near) !== undefined;
  return values;
}

/** The rows posted under `dependents`, with the position each was posted at. */
function dependentRows(run: Run): { position: string; row: Tree }[] | undefined {
  const { faults } = run;
  const raw = run.tree['dependents'];
  if (raw === undefined || raw === null) return [];
  let entries: [string, unknown][];
  if (Array.isArray(raw)) entries = raw.map((row, position) => [String(position), row]);
  else if (isPlainObject(raw)) {
    entries = [];
    for (const [position, row] of Object.entries(raw)) {
      if (!/^(0|[1-9][0-9]{0,2})$/.test(position))
        faults.add(`dependents.${position}`, 'unknown_field');
      else entries.push([position, row]);
    }
    entries.sort(([a], [b]) => Number(a) - Number(b));
  } else {
    faults.add('dependents', 'wrong_type');
    return undefined;
  }
  const rows: { position: string; row: Tree }[] = [];
  for (const [position, row] of entries) {
    if (!isPlainObject(row)) {
      faults.add(`dependents.${position}`, 'wrong_type');
      continue;
    }
    const tree = copy(row);
    refuseUnknown(tree, DEPENDENT_NAMES, `dependents.${position}.`, faults);
    // A row with nothing typed is a blank row the form draws: it is not a dependent.
    if (DEPENDENT_NAMES.some((name) => typed(tree[name]))) rows.push({ position, row: tree });
  }
  return rows;
}

/** A dependent's age as typed: whole years, 0 to 17. */
function age(faults: Faults, field: string, raw: unknown): number | undefined {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    faults.add(field, 'required');
    return undefined;
  }
  let years: number;
  if (typeof raw === 'number') years = raw;
  else if (typeof raw === 'string' && /^[0-9]{1,3}$/.test(raw.trim())) years = Number(raw.trim());
  else {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  if (!Number.isInteger(years)) {
    faults.add(field, 'wrong_type');
    return undefined;
  }
  if (years < 0 || years > LIMITS.dependentAge) {
    faults.add(field, 'out_of_range');
    return undefined;
  }
  return years;
}

/**
 * The step `dependents`: the yes/no, and when yes the dependents, at most 6. A row with any field typed is
 * checked whole in either mode, since a `dependent` row holds a name and an age or is none. The T-shirt size is
 * the one of the age when none is chosen; it is asked for from 15 on, where the age does not say it.
 */
function dependents(run: Run): StepValues {
  const { tree, faults } = run;
  const values: StepValues = { core: {}, complete: {} };
  const hasDependents = yesNo(faults, 'hasDependents', tree['hasDependents'], need(run));
  put(values.core, 'hasDependents', hasDependents);
  const rows = dependentRows(run);
  if (rows === undefined) return values;
  if (hasDependents === false) {
    values.dependents = [];
    return values;
  }
  if (rows.length > LIMITS.dependents) {
    faults.add('dependents', 'too_many');
    return values;
  }
  if (hasDependents === true && rows.length === 0 && need(run)) {
    faults.add('dependents', 'too_few');
    return values;
  }
  const list: Dependent[] = [];
  for (const { position, row } of rows) {
    const prefix = `dependents.${position}.`;
    const name = personName(faults, `${prefix}name`, row['name'], {
      max: LIMITS.personName,
      need: true,
    });
    const years = age(faults, `${prefix}age`, row['age']);
    // Without a readable age every size is one there is: the fault of the age says what to do.
    const offered = years === undefined ? [...CHILD_SIZES, ...TSHIRT_SIZES] : sizesOfAge(years);
    const byAge = years === undefined ? undefined : sizeOfAge(years);
    const need = years !== undefined && offered.length > 0 && byAge === undefined;
    // What is left of a size beside an age that has none is passed over, as what a "no" leaves behind is.
    const typedSize = offered.length === 0 ? undefined : row['tshirtSize'];
    const size =
      choice<DependentSize>(faults, `${prefix}tshirtSize`, typedSize, offered, need) ?? byAge;
    if (name !== undefined && years !== undefined) {
      list.push({ name, age: years, ...(size === undefined ? {} : { tshirtSize: size }) });
    }
  }
  if (hasDependents !== undefined || rows.length > 0) values.dependents = list;
  return values;
}

/** The applicant's consents: privacy and conduct ticked, photo answered, newsletter optional. */
function consents(run: Run): StepValues {
  const { faults } = run;
  const values: StepValues = { core: {}, complete: {} };
  const group = groupOf(run.tree, 'consents', faults);
  if (group === undefined) return values;
  refuseUnknown(group, CONSENT_NAMES, 'consents.', faults);
  const answers: Partial<Consents> = {};
  for (const kind of ['privacy', 'conduct'] as const) {
    const given = tick(faults, `consents.${kind}`, group[kind]);
    if (given === false && need(run)) faults.add(`consents.${kind}`, 'required');
    put(answers, kind, given);
  }
  put(answers, 'photo', yesNo(faults, 'consents.photo', group['photo'], need(run)));
  put(answers, 'newsletter', tick(faults, 'consents.newsletter', group['newsletter']));
  values.core.consents = answers;
  return values;
}

const STEPS: Readonly<Record<StepKey, (run: Run) => StepValues>> = {
  about,
  contact,
  church,
  help,
  health,
  guardian,
  dependents,
  season: () => ({ core: {}, complete: {} }),
  consents,
  review: () => ({ core: {}, complete: {} }),
};

/** The facts a schema made without them is checked against: no last birth date, no group given. */
const NO_FACTS: StepFacts = { startsOn: '', given: { pastor: false, guardian: false } };

/**
 * The schema of one step in one mode. It reads the posted input (an object; nothing posted is an empty
 * one) and gives the step's values split by class; each fault is an issue at the field's path with its code
 * in `params.code`. `facts` gives the season's first day, the applicant's own phone and the groups given;
 * without them no last birth date is held and no sealed group stands. `season` and `review` take no core
 * field: the season's questions are checked by `validateAnswers` against the recorded version.
 */
export function stepSchema(step: StepKey, mode: Mode, facts: StepFacts = NO_FACTS) {
  return z.unknown().transform((input, ctx): StepValues => {
    const faults = new Faults();
    let tree: Tree;
    if (input === undefined || input === null) tree = newTree();
    else if (isPlainObject(input)) tree = readTree(input, faults);
    else {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: 'wrong_type',
        params: { code: 'wrong_type' },
      });
      return z.NEVER;
    }
    for (const name of Object.keys(tree)) {
      if (!TOP_NAMES[step].includes(name)) faults.add(name, 'unknown_field');
    }
    const values = STEPS[step]({ tree, mode, facts, faults });
    if (faults.errors.length > 0) {
      for (const error of faults.errors) {
        ctx.addIssue({
          code: 'custom',
          path: error.field === '' ? [] : error.field.split('.'),
          message: error.code,
          params: { code: error.code },
        });
      }
      return z.NEVER;
    }
    return values;
  });
}

function isFieldErrorCode(value: unknown): value is FieldErrorCode {
  return typeof value === 'string' && (FIELD_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Checks the posted input of one step in one mode (decision 13) and gives its values, or every fault, one
 * per field. A field the step does not have is `unknown_field`. In `submit` mode an empty pastor's or
 * guardian's group passes when `facts.given` says a complete one stands, and is `required` when none does.
 */
export function checkStep(
  step: StepKey,
  input: unknown,
  mode: Mode,
  facts: StepFacts,
): { ok: true; values: StepValues } | { ok: false; errors: FieldError[] } {
  const result = stepSchema(step, mode, facts).safeParse(input);
  if (result.success) return { ok: true, values: result.data };
  const errors: FieldError[] = [];
  for (const issue of result.error.issues) {
    const field = issue.path.map(String).join('.');
    const params =
      'params' in issue ? (issue.params as Record<string, unknown> | undefined) : undefined;
    const code = params?.['code'];
    errors.push({ field, code: isFieldErrorCode(code) ? code : 'wrong_type' });
  }
  return { ok: false, errors };
}
