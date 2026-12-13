/**
 * An application's saved answers as the fields of a step hold them (docs/slices/P1-12.md, decision 8), so
 * that a step is drawn the same way from what was saved and from what was typed. The pastor's and the
 * guardian's groups have no value here: they are never read back (decision 7).
 */
import { type OwnView, storedConsents } from '@platform/apply/application';
import { nationalOfPhone, countryOfPhone } from '@platform/apply/phone';
import type { StepKey } from '@platform/apply/steps';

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

function entriesOf(step: StepKey, own: OwnView): Entry[] {
  const { core } = own;
  // The emergency contact, the pastor and the guardian most often live where the applicant does, so their
  // selectors open at the applicant's own country. A selector alone does not count as typed (core.ts).
  const near = core.phoneCountry;
  switch (step) {
    case 'about':
      return [
        ...entry('givenName', core.givenName),
        ...entry('familyName', core.familyName),
        ...entry('birthDate', core.birthDate),
        ...entry('languages', core.languages),
        ...entry('otherLanguage', core.otherLanguage),
        ...entry('tshirtSize', core.tshirtSize),
        ...entry('tshirtFit', core.tshirtFit),
      ];
    case 'contact':
      return [
        ...phone('', core.phone, core.phoneCountry),
        ...entry('country', core.country),
        ...entry('city', core.city),
        ...entry('postalAddress', core.postalAddress),
      ];
    case 'church':
      return [
        ...entry('church', core.church),
        ...entry('service', core.service),
        ...entry('pastor.phoneCountry', near),
      ];
    case 'help':
      return [
        ...entry('experienceChildren', core.experienceChildren),
        ...entry('earlierTrips', core.earlierTrips),
        ...entry('helpDuring', core.helpDuring),
        ...entry('helpDuringOther', core.helpDuringOther),
        ...entry('helpBefore', core.helpBefore),
        ...entry('helpBeforeOther', core.helpBeforeOther),
        ...entry('serveWith', core.serveWith),
        ...entry('preferredLocation', core.preferredLocation),
      ];
    case 'health': {
      const medical = isPlainObject(own.medical) ? own.medical : {};
      const { emergency } = core;
      return [
        ...entry('medical.hasNeeds', medical['hasNeeds']),
        ...entry('medical.needs', medical['needs']),
        ...entry('medical.allergies', medical['allergies']),
        ...entry('medical.diet', medical['diet']),
        ...entry('emergency.name', emergency?.name),
        ...entry('emergency.relationship', emergency?.relationship),
        ...phone('emergency.', emergency?.phone, emergency?.phoneCountry ?? near),
      ];
    }
    case 'guardian':
      return entry('guardian.phoneCountry', near);
    case 'dependents':
      return [
        ...entry('hasDependents', core.hasDependents),
        ...own.dependents.flatMap((child, row) => [
          ...entry(rowName(row, 'name'), child.name),
          ...entry(rowName(row, 'age'), child.age),
          ...entry(rowName(row, 'tshirtSize'), child.tshirtSize),
        ]),
      ];
    case 'consents': {
      const consents = storedConsents(core.consents);
      return [
        ...box('consents.privacy', consents.privacy),
        ...box('consents.conduct', consents.conduct),
        ...entry('consents.photo', consents.photo),
        ...box('consents.newsletter', consents.newsletter),
      ];
    }
    case 'season':
    case 'review':
      return [];
  }
}

/** The fields of `step` with the answers saved; the season's questions are drawn from the answers themselves. */
export function storedValues(step: StepKey, own: OwnView): Values {
  return new Map(entriesOf(step, own));
}

/**
 * The fields of the step `about` for a returning person who has no application to this season yet, from their
 * profile and last application (APL-20, `readPrefill` of packages/apply).
 */
export function prefilledValues(prefill: Readonly<Record<string, unknown>>): Values {
  return new Map([
    ...entry('givenName', prefill['givenName']),
    ...entry('familyName', prefill['familyName']),
    ...entry('birthDate', prefill['birthDate']),
    ...entry('languages', prefill['languages']),
    ...entry('otherLanguage', prefill['otherLanguage']),
    ...entry('tshirtSize', prefill['tshirtSize']),
    ...entry('tshirtFit', prefill['tshirtFit']),
  ]);
}

/** The answers to the season's questions, the sensitive ones among them. */
export function storedAnswers(own: OwnView): Record<string, unknown> {
  return { ...own.extra, ...own.sensitive };
}
