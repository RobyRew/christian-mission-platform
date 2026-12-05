/**
 * Plural forms of a message (docs/slices/P1-06.md, decision 25). A counted text is three keys, the base
 * with `.one`, `.few` and `.other`, in every language: Romanian counts 1, 2 to 19 and 20 upwards apart
 * ("1 zi", "2 zile", "20 de zile"), and the Romanian and Spanish modules are typed against the English keys,
 * so English holds the three as well. `Intl.PluralRules` names the form; a form without a key of its own
 * (Spanish `many`, any `zero` or `two`) falls to `.other`.
 */
import type { Locale } from './locales.ts';
import { MESSAGES, type MessageKey } from './translate.ts';

/** The plural forms a counted text has a key for. */
const FORMS = ['one', 'few', 'other'] as const;

type Form = (typeof FORMS)[number];

const rules = new Map<Locale, Intl.PluralRules>();

function rulesOf(locale: Locale): Intl.PluralRules {
  const known = rules.get(locale);
  if (known !== undefined) return known;
  const made = new Intl.PluralRules(locale);
  rules.set(locale, made);
  return made;
}

function isKey(key: string): key is MessageKey {
  return Object.hasOwn(MESSAGES.en, key);
}

function isForm(value: string): value is Form {
  return (FORMS as readonly string[]).includes(value);
}

/**
 * The key of the plural form of `base` for `count` in `locale`: `<base>.one`, `<base>.few` or
 * `<base>.other`. Throws a RangeError when `base` has no `.other` key, which is a mistake in the caller.
 */
export function plural(locale: Locale, base: string, count: number): MessageKey {
  const category = rulesOf(locale).select(count);
  const form = isForm(category) ? category : 'other';
  const chosen = `${base}.${form}`;
  if (isKey(chosen)) return chosen;
  const other = `${base}.other`;
  if (isKey(other)) return other;
  throw new RangeError(`No plural forms for the message ${base}`);
}
