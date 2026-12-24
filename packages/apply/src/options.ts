/**
 * The option lists of the core fields (docs/slices/P1-12.md, decision 8a): keys stored in `application.core`
 * and in `dependent.tshirt_size`, words in the message files under `apply.option.<list>.<key>`. The lists
 * are the owner's to change (Open, 1). Pure: the browser and the server read the same lists. The `<list>`
 * of a message key is `helpDuring`, `helpBefore`, `tshirtSizes`, `tshirtFits`, `childSizes`, `languages`,
 * `experienceKinds`, `tripsBefore`, `emergencyRelationships` or `guardianRelationships`.
 */

/** What the applicant can help with during the mission; `other` asks for `helpDuringOther`. */
export const HELP_DURING = [
  'teach_lessons',
  'teach_verses',
  'crafts',
  'sports',
  'games',
  'songs',
  'counsel_children',
  'chapel',
  'other',
] as const;

/** What the applicant can help with before the mission; `other` asks for `helpBeforeOther`. */
export const HELP_BEFORE = [
  'prayer',
  'games',
  'skits',
  'training_others',
  'fundraising',
  'donations',
  'other',
] as const;

/** Where the applicant has worked with children (docs/slices/P1-19.md); `none` stands alone. */
export const EXPERIENCE_KINDS = ['none', 'church', 'camps', 'school', 'family'] as const;

/** How many missions the applicant has been on. */
export const TRIPS_BEFORE = ['none', 'one', 'several'] as const;

/** Who an emergency contact is to the applicant: one of these keys, or a text of their own beside `other`. */
export const EMERGENCY_RELATIONSHIPS = [
  'parent',
  'spouse',
  'sibling',
  'relative',
  'friend',
  'other',
] as const;

/** Who a guardian is to a minor: one of these keys, or a text of their own beside `other`. */
export const GUARDIAN_RELATIONSHIPS = [
  'mother',
  'father',
  'grandparent',
  'legal_guardian',
  'other',
] as const;

/** Adult T-shirt sizes. */
export const TSHIRT_SIZES = ['xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl'] as const;

/** The two cuts of an adult T-shirt. */
export const TSHIRT_FITS = ['fitted', 'straight'] as const;

/** Child T-shirt sizes, by age in years; `0081_one_page_application.sql` allows them and the adult ones. */
export const CHILD_SIZES = ['2-4', '5-6', '7-8', '9-11', '12-14'] as const;

/** The size of a child who comes along: one by age, or an adult one from 15 on. */
export type DependentSize = ChildSize | TshirtSize;

/**
 * The T-shirt sizes a child of this age is offered: none under 2, for whom none is made; the ones by age up to
 * 14; the adult ones from 15 on. A size was asked of every child before, which a baby and a teenager had none of.
 */
export function sizesOfAge(age: number): readonly DependentSize[] {
  if (age < 2) return [];
  return age < 15 ? CHILD_SIZES : TSHIRT_SIZES;
}

/** The size by age that holds this one, which a child is given unless another is chosen; none outside 2 to 14. */
export function sizeOfAge(age: number): ChildSize | undefined {
  return CHILD_SIZES.find((size) => {
    const [from = 0, to = 0] = size.split('-').map(Number);
    return age >= from && age <= to;
  });
}

/** The languages the applicant speaks; `other` asks for `otherLanguage`. */
export const LANGUAGES = ['ro', 'en', 'es', 'ru', 'uk', 'fr', 'de', 'it', 'hu', 'other'] as const;

/** The languages a guardian's messages are written in. */
export const GUARDIAN_LOCALES = ['en', 'ro', 'es'] as const;

export type HelpDuring = (typeof HELP_DURING)[number];
export type HelpBefore = (typeof HELP_BEFORE)[number];
export type ExperienceKind = (typeof EXPERIENCE_KINDS)[number];
export type TripsBefore = (typeof TRIPS_BEFORE)[number];
export type EmergencyRelationship = (typeof EMERGENCY_RELATIONSHIPS)[number];
export type GuardianRelationship = (typeof GUARDIAN_RELATIONSHIPS)[number];
export type TshirtSize = (typeof TSHIRT_SIZES)[number];
export type TshirtFit = (typeof TSHIRT_FITS)[number];
export type ChildSize = (typeof CHILD_SIZES)[number];
export type Language = (typeof LANGUAGES)[number];

/** The value that opens the free text beside a list. */
export const OTHER = 'other';

/** True when `value` is one of `list`, as it is. */
export function isOption<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}
