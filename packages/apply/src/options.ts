/**
 * The option lists of the core fields (docs/slices/P1-12.md, decision 8a): keys stored in `application.core`
 * and in `dependent.tshirt_size`, words in the message files under `apply.option.<list>.<key>`. The lists
 * are the owner's to change (Open, 1). Pure: the browser and the server read the same lists. The `<list>`
 * of a message key is `helpDuring`, `helpBefore`, `tshirtSizes`, `tshirtFits`, `childSizes` or `languages`.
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

/** Adult T-shirt sizes. */
export const TSHIRT_SIZES = ['xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl'] as const;

/** The two cuts of an adult T-shirt. */
export const TSHIRT_FITS = ['fitted', 'straight'] as const;

/** Child T-shirt sizes, by age in years: the sizes `0021_application.sql` allows for a dependent. */
export const CHILD_SIZES = ['2-4', '5-6', '7-8', '9-11', '12-14'] as const;

/** The languages the applicant speaks; `other` asks for `otherLanguage`. */
export const LANGUAGES = ['ro', 'en', 'es', 'ru', 'uk', 'fr', 'de', 'it', 'hu', 'other'] as const;

/** The languages a guardian's messages are written in. */
export const GUARDIAN_LOCALES = ['en', 'ro', 'es'] as const;

export type HelpDuring = (typeof HELP_DURING)[number];
export type HelpBefore = (typeof HELP_BEFORE)[number];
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
