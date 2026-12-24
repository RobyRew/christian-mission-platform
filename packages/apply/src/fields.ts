/**
 * The core fields by the step that holds them (docs/slices/P1-12.md, decision 8), in the order the pages of what
 * was sent list their answers: each with the message key of its label, and whether its value is drawn back to
 * the applicant. Pure. The form draws its own controls (docs/slices/P1-19.md).
 *
 * The pastor's and the guardian's fields are never drawn back (decision 7). A dependent's fields are posted once
 * per row as `dependents.<position>.<name>`; their entry is named `dependent.<name>`, as their message keys are.
 */
import type { MessageKey } from '@platform/i18n';

import type { StepKey } from './steps.ts';

export interface FieldSpec {
  /** The name the form posts; a dependent's entry is `dependent.<name>`, posted as `dependents.<position>.<name>`. */
  name: string;
  step: StepKey;
  labelKey: MessageKey;
  /** False for the pastor's and the guardian's fields, drawn empty once given. */
  drawnBack: boolean;
}

/** The names that have a label under `apply.field.<name>`. */
type Labelled = {
  [K in MessageKey]: K extends `apply.field.${infer N}.label` ? N : never;
}[MessageKey];

function field(name: Labelled, step: StepKey, drawnBack = true): FieldSpec {
  return { name, step, labelKey: `apply.field.${name}.label`, drawnBack };
}

/** A group that is sealed and never drawn back. */
const SEALED = false;

export const FIELDS: readonly FieldSpec[] = Object.freeze([
  // about
  field('givenName', 'about'),
  field('familyName', 'about'),
  field('birthDate', 'about'),
  field('languages', 'about'),
  field('otherLanguage', 'about'),
  field('tshirtSize', 'about'),
  field('tshirtFit', 'about'),
  // contact
  field('phoneCountry', 'contact'),
  field('phone', 'contact'),
  field('country', 'contact'),
  field('city', 'contact'),
  field('postalAddress', 'contact'),
  // church
  field('church', 'church'),
  field('service', 'church'),
  field('pastor.name', 'church', SEALED),
  field('pastor.phoneCountry', 'church', SEALED),
  field('pastor.phone', 'church', SEALED),
  field('pastor.email', 'church', SEALED),
  // help
  field('experienceKinds', 'help'),
  field('experienceChildren', 'help'),
  field('tripsBefore', 'help'),
  field('earlierTrips', 'help'),
  field('helpDuring', 'help'),
  field('helpDuringOther', 'help'),
  field('helpBefore', 'help'),
  field('helpBeforeOther', 'help'),
  field('serveWith', 'help'),
  field('preferredLocation', 'help'),
  // health
  field('medical.hasNeeds', 'health'),
  field('medical.needs', 'health'),
  field('medical.allergies', 'health'),
  field('medical.diet', 'health'),
  field('emergency.name', 'health'),
  field('emergency.relationship', 'health'),
  field('emergency.phoneCountry', 'health'),
  field('emergency.phone', 'health'),
  // guardian
  field('guardian.name', 'guardian', SEALED),
  field('guardian.relationship', 'guardian', SEALED),
  field('guardian.phoneCountry', 'guardian', SEALED),
  field('guardian.phone', 'guardian', SEALED),
  field('guardian.email', 'guardian', SEALED),
  field('guardian.locale', 'guardian', SEALED),
  // dependents
  field('hasDependents', 'dependents'),
  field('dependent.name', 'dependents'),
  field('dependent.age', 'dependents'),
  field('dependent.tshirtSize', 'dependents'),
  // consents
  field('consents.privacy', 'consents'),
  field('consents.conduct', 'consents'),
  field('consents.photo', 'consents'),
  field('consents.newsletter', 'consents'),
]);

/** The entries of one step, in their order. */
export function fieldsOf(step: StepKey): FieldSpec[] {
  return FIELDS.filter((spec) => spec.step === step);
}

/** The entry of the field a form posts as `name`; a dependent's row number is read past. */
export function fieldSpec(name: string): FieldSpec | undefined {
  const plain = name.replace(/^dependents\.[0-9]+\./, 'dependent.');
  return FIELDS.find((spec) => spec.name === plain);
}
