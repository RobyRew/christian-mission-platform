/**
 * The inputs of the core fields, one entry per input (docs/slices/P1-12.md, decision 8), in the order each
 * step draws them, which the summary of its faults and the focus follow (ruling 79): the step each is on, its
 * input type and input mode, its autocomplete token, the message keys of its label and of the line under it
 * that says why it is asked (04 §4.1), its limit in code points, and whether its value is drawn back to the
 * applicant. Pure: the pages draw from it and the tests read it.
 *
 * A field of a third person (the pastor, the emergency contact, the guardian, a dependent) carries `off`:
 * the browser's own data would otherwise fill the applicant's name into the pastor's. The pastor's and the
 * guardian's fields are never drawn back (decision 7). A dependent's inputs are posted once per row as
 * `dependents.<position>.<name>`; their entry is named `dependent.<name>`, as their message keys are.
 */
import type { MessageKey } from '@platform/i18n';

import { LIMITS } from './core.ts';
import type { StepKey } from './steps.ts';

export interface FieldSpec {
  /** The name the form posts; a dependent's entry is `dependent.<name>`, posted as `dependents.<position>.<name>`. */
  name: string;
  step: StepKey;
  input: 'text' | 'textarea' | 'date' | 'tel' | 'email' | 'select' | 'radio' | 'checkbox';
  inputMode?: 'tel' | 'numeric' | 'email';
  autocomplete: string;
  labelKey: MessageKey;
  purposeKey: MessageKey;
  /** The most code points the field takes, for a text. */
  maxLength?: number;
  /** False for the pastor's and the guardian's fields, drawn empty once given. */
  drawnBack: boolean;
}

/** The names that have both a label and a purpose under `apply.field.<name>`. */
type Labelled = {
  [K in MessageKey]: K extends `apply.field.${infer N}.label`
    ? `apply.field.${N}.purpose` extends MessageKey
      ? N
      : never
    : never;
}[MessageKey];

/** One entry: its keys are made from its name, which must have both keys in the message files. */
function field(
  name: Labelled,
  step: StepKey,
  input: FieldSpec['input'],
  autocomplete: string,
  more: { inputMode?: FieldSpec['inputMode']; maxLength?: number; drawnBack?: boolean } = {},
): FieldSpec {
  const spec: FieldSpec = {
    name,
    step,
    input,
    autocomplete,
    // `Labelled` holds only names whose two keys exist, so the two texts are message keys.
    labelKey: `apply.field.${name}.label` as MessageKey,
    purposeKey: `apply.field.${name}.purpose` as MessageKey,
    drawnBack: more.drawnBack ?? true,
  };
  if (more.inputMode !== undefined) spec.inputMode = more.inputMode;
  if (more.maxLength !== undefined) spec.maxLength = more.maxLength;
  return spec;
}

const OFF = 'off';
const SEALED = { drawnBack: false } as const;

export const FIELDS: readonly FieldSpec[] = Object.freeze([
  // about
  field('givenName', 'about', 'text', 'given-name', { maxLength: LIMITS.givenName }),
  field('familyName', 'about', 'text', 'family-name', { maxLength: LIMITS.familyName }),
  field('birthDate', 'about', 'date', 'bday'),
  field('languages', 'about', 'checkbox', OFF),
  field('otherLanguage', 'about', 'text', OFF, { maxLength: LIMITS.otherLanguage }),
  field('tshirtSize', 'about', 'radio', OFF),
  field('tshirtFit', 'about', 'radio', OFF),
  // contact
  field('phoneCountry', 'contact', 'select', 'tel-country-code'),
  field('phone', 'contact', 'tel', 'tel-national', { inputMode: 'tel' }),
  field('country', 'contact', 'select', 'country'),
  field('city', 'contact', 'text', 'address-level2', { maxLength: LIMITS.city }),
  field('postalAddress', 'contact', 'textarea', 'street-address', {
    maxLength: LIMITS.postalAddress,
  }),
  // church
  field('church', 'church', 'text', OFF, { maxLength: LIMITS.church }),
  field('service', 'church', 'textarea', OFF, { maxLength: LIMITS.service }),
  field('pastor.name', 'church', 'text', OFF, { ...SEALED, maxLength: LIMITS.personName }),
  field('pastor.phoneCountry', 'church', 'select', OFF, SEALED),
  field('pastor.phone', 'church', 'tel', OFF, { ...SEALED, inputMode: 'tel' }),
  field('pastor.email', 'church', 'email', OFF, SEALED),
  // help
  field('experienceChildren', 'help', 'textarea', OFF, { maxLength: LIMITS.experienceChildren }),
  field('earlierTrips', 'help', 'textarea', OFF, { maxLength: LIMITS.earlierTrips }),
  field('helpDuring', 'help', 'checkbox', OFF),
  field('helpDuringOther', 'help', 'text', OFF, { maxLength: LIMITS.helpOther }),
  field('helpBefore', 'help', 'checkbox', OFF),
  field('helpBeforeOther', 'help', 'text', OFF, { maxLength: LIMITS.helpOther }),
  field('serveWith', 'help', 'textarea', OFF, { maxLength: LIMITS.serveWith }),
  field('preferredLocation', 'help', 'text', OFF, { maxLength: LIMITS.preferredLocation }),
  // health
  field('medical.hasNeeds', 'health', 'radio', OFF),
  field('medical.needs', 'health', 'textarea', OFF, { maxLength: LIMITS.medicalText }),
  field('medical.allergies', 'health', 'textarea', OFF, { maxLength: LIMITS.medicalText }),
  field('medical.diet', 'health', 'textarea', OFF, { maxLength: LIMITS.medicalText }),
  field('emergency.name', 'health', 'text', OFF, { maxLength: LIMITS.personName }),
  field('emergency.relationship', 'health', 'text', OFF, { maxLength: LIMITS.relationship }),
  field('emergency.phoneCountry', 'health', 'select', OFF),
  field('emergency.phone', 'health', 'tel', OFF, { inputMode: 'tel' }),
  // guardian
  field('guardian.name', 'guardian', 'text', OFF, { ...SEALED, maxLength: LIMITS.personName }),
  field('guardian.relationship', 'guardian', 'text', OFF, {
    ...SEALED,
    maxLength: LIMITS.relationship,
  }),
  field('guardian.phoneCountry', 'guardian', 'select', OFF, SEALED),
  field('guardian.phone', 'guardian', 'tel', OFF, { ...SEALED, inputMode: 'tel' }),
  field('guardian.email', 'guardian', 'email', OFF, SEALED),
  field('guardian.locale', 'guardian', 'select', OFF, SEALED),
  // dependents
  field('hasDependents', 'dependents', 'radio', OFF),
  field('dependent.name', 'dependents', 'text', OFF, { maxLength: LIMITS.personName }),
  field('dependent.age', 'dependents', 'text', OFF, { inputMode: 'numeric', maxLength: 2 }),
  field('dependent.tshirtSize', 'dependents', 'radio', OFF),
  // consents
  field('consents.privacy', 'consents', 'checkbox', OFF),
  field('consents.conduct', 'consents', 'checkbox', OFF),
  field('consents.photo', 'consents', 'radio', OFF),
  field('consents.newsletter', 'consents', 'checkbox', OFF),
]);

/** The entries of one step, in the order the step draws them. */
export function fieldsOf(step: StepKey): FieldSpec[] {
  return FIELDS.filter((spec) => spec.step === step);
}

/** The entry of the field a form posts as `name`; a dependent's row number is read past. */
export function fieldSpec(name: string): FieldSpec | undefined {
  const plain = name.replace(/^dependents\.[0-9]+\./, 'dependent.');
  return FIELDS.find((spec) => spec.name === plain);
}
