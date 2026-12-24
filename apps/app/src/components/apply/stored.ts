/**
 * An application's saved answers as the fields of the form hold them (docs/slices/P1-19.md), so that the page is
 * drawn the same way from what was saved and from what was typed: the birth date in its three fields, someone's
 * relationship as a chip or as `other` with its own text. The pastor's and the guardian's groups have no value
 * here: they are never read back (P1-12, decision 7).
 */
import { type OwnView, storedConsents } from '@platform/apply/application';
import { nationalOfPhone, countryOfPhone } from '@platform/apply/phone';
import { EMERGENCY_RELATIONSHIPS, isOption, OTHER } from '@platform/apply/options';

import { BIRTH_DAY, BIRTH_MONTH, BIRTH_YEAR } from './one.ts';
import { rowName, type Values } from './posted.ts';

type Entry = [string, readonly string[]];

/** One field, left out when it holds nothing. */
function entry(name: string, value: unknown): Entry[] {
  if (typeof value === 'string') return value === '' ? [] : [[name, [value]]];
  if (typeof value === 'boolean') return [[name, [value ? 'yes' : 'no']]];
  if (typeof value === 'number') return [[name, [String(value)]]];
  if (!Array.isArray(value)) return [];
  const texts = value.filter((item): item is string => typeof item === 'string');
  return texts.length === 0 ? [] : [[name, texts]];
}

/** A phone kept in E.164's form, as the selector and the national number beside it. */
function phone(prefix: string, kept: string | undefined, picked: string | undefined): Entry[] {
  const country = kept === undefined ? picked : (countryOfPhone(kept, picked) ?? picked);
  return [
    ...entry(`${prefix}phoneCountry`, country),
    ...entry(`${prefix}phone`, kept === undefined ? undefined : nationalOfPhone(kept)),
  ];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A box is drawn ticked by the value it posts, and unticked by having none. */
function box(name: string, given: boolean | undefined): Entry[] {
  return given === true ? [[name, ['yes']]] : [];
}

/** A birth date kept as `YYYY-MM-DD`, as its three fields. */
export function birthEntries(day: unknown): Entry[] {
  const parts = typeof day === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (parts === null) return [];
  const [, year = '', month = '', date = ''] = parts;
  return [
    [BIRTH_DAY, [String(Number(date))]],
    [BIRTH_MONTH, [String(Number(month))]],
    [BIRTH_YEAR, [year]],
  ];
}

/** Who someone is to the applicant: the chip of a key, else the chip `other` and the text. */
function relationship(prefix: string, kept: unknown): Entry[] {
  if (typeof kept !== 'string' || kept === '') return [];
  if (isOption(EMERGENCY_RELATIONSHIPS, kept)) return [[`${prefix}relationship`, [kept]]];
  return [
    [`${prefix}relationship`, [OTHER]],
    [`${prefix}relationshipOther`, [kept]],
  ];
}

type Kept = Readonly<Record<string, unknown>>;

/** The core answers, of an application or of what is known of a returning person, as the form's fields. */
function coreEntries(core: Kept): Entry[] {
  const picked = typeof core['phoneCountry'] === 'string' ? core['phoneCountry'] : undefined;
  const emergency = isPlainObject(core['emergency']) ? core['emergency'] : {};
  const named = (name: string): Entry[] => entry(name, core[name]);
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;
  return [
    ...named('givenName'),
    ...named('familyName'),
    ...birthEntries(core['birthDate']),
    ...named('languages'),
    ...named('otherLanguage'),
    ...named('tshirtSize'),
    ...named('tshirtFit'),
    ...phone('', text(core['phone']), picked),
    ...named('country'),
    ...named('city'),
    ...named('postalAddress'),
    ...named('church'),
    ...named('service'),
    ...named('experienceKinds'),
    ...named('experienceChildren'),
    ...named('tripsBefore'),
    ...named('earlierTrips'),
    ...named('helpDuring'),
    ...named('helpDuringOther'),
    ...named('helpBefore'),
    ...named('helpBeforeOther'),
    ...named('serveWith'),
    ...named('preferredLocation'),
    ...entry('emergency.name', emergency['name']),
    ...relationship('emergency.', emergency['relationship']),
    // The emergency contact most often lives where the applicant does, so its selector opens there.
    ...phone('emergency.', text(emergency['phone']), text(emergency['phoneCountry']) ?? picked),
  ];
}

/** What the form holds of an application: the answers saved, the medical ones as the read opened them. */
export function storedValues(own: OwnView): Values {
  const medical = isPlainObject(own.medical) ? own.medical : {};
  const consents = storedConsents(own.core.consents);
  return new Map([
    ...coreEntries(own.core),
    ...entry('medical.hasNeeds', medical['hasNeeds']),
    ...entry('medical.needs', medical['needs']),
    ...entry('medical.allergies', medical['allergies']),
    ...entry('medical.diet', medical['diet']),
    ...entry('hasDependents', own.core.hasDependents),
    ...own.dependents.flatMap((child, row) => [
      ...entry(rowName(row, 'name'), child.name),
      ...entry(rowName(row, 'age'), child.age),
      ...entry(rowName(row, 'tshirtSize'), child.tshirtSize),
    ]),
    ...box('consents.privacy', consents.privacy),
    ...box('consents.conduct', consents.conduct),
    ...entry('consents.photo', consents.photo),
    ...box('consents.newsletter', consents.newsletter),
  ]);
}

/**
 * What the form starts from for a returning person who has no application to this season yet: their profile and
 * last application (APL-20, `readPrefill` of packages/apply).
 */
export function prefilledValues(prefill: Kept): Values {
  return new Map(coreEntries(prefill));
}

/** The answers to the season's questions, the sensitive ones among them. */
export function storedAnswers(own: OwnView): Record<string, unknown> {
  return { ...own.extra, ...own.sensitive };
}
