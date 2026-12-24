/**
 * What the two form components share (docs/slices/P1-09.md, "apps/web — part 1"): the words of a field's
 * fault, the limits a field's `maxlength` and hint come from, and the attributes that tie a field to its
 * hint and its message. Pure: the components call it with the page's translator.
 *
 * A field's id is `<form>-<field>`, its hint `<id>-hint` and its message `<id>-error`; the summary links to
 * the id.
 */
import { type FieldError, LIMITS, OTHER_COUNTRY } from '@platform/contact/fields';
import type { PublicRoute } from '@platform/contact/submit';
import type { Locale, Translate } from '@platform/i18n';

import type { FormNotice } from '../../forms/post.ts';

/**
 * The sentence above a form drawn again (decision 8): `fields` has none, since the summary says it; every
 * other notice has one. A form refused for its token or its fill time asks to send again, as both are
 * cured by sending the form as it now stands. A body the site could not read has a sentence of its own:
 * nothing of it was read, so nothing typed is drawn back, and the sentence does not say it is.
 */
export function noticeText(notice: FormNotice | undefined, t: Translate): string | undefined {
  switch (notice) {
    case undefined:
    case 'fields':
      return undefined;
    case 'unreadable':
      return t('contact.unreadable');
    case 'send_again':
    case 'fill_time':
      return t('contact.resend');
    case 'limit':
      return t('contact.limit');
    case 'bot_check':
      return t('contact.botCheck');
    case 'bot_check_unavailable':
    case 'store':
      return t('contact.failed');
    case 'unavailable':
      return t('contact.unavailable');
  }
}

/** The bounds of a text field in code points, read from `LIMITS`; a field without one has none. */
export interface Bounds {
  min: number;
  max: number;
}

/** The bounds of `field`: a number in `LIMITS` is a maximum over a minimum of 1, a pair is both. */
export function boundsOf(field: string): Bounds | undefined {
  if (!Object.hasOwn(LIMITS, field)) return undefined;
  const limit: number | readonly [number, number] = LIMITS[field as keyof typeof LIMITS];
  return typeof limit === 'number' ? { min: 1, max: limit } : { min: limit[0], max: limit[1] };
}

/**
 * The longest an email address may be (`MAIL_ADDRESS`, P-152): the browser's `maxlength`, so that a
 * visitor cannot type past what the server takes.
 */
export const EMAIL_MAX = 254;

/** The fields answered by a choice among options (a list or radio buttons), not by typing. */
const CHOICE_FIELDS: ReadonlySet<string> = new Set(['route', 'country', 'site']);

/** The words of one fault, in the page's language, with the field's bounds where they say a length. */
export function faultText(error: FieldError, t: Translate): string {
  const { field, code } = error;
  // A phone number out of form is refused for its characters, and a missing description of a site for
  // the choice `other`: each has its own sentence.
  if (field === 'phone' && code === 'address') return t('proposal.error.phone');
  if (field === 'siteDetail' && code === 'blank') return t('proposal.error.siteDetail');
  // A choice left empty has nothing to fill in: its sentence asks for one of the options.
  if (CHOICE_FIELDS.has(field) && code === 'blank') return t('contact.error.choice');
  const bounds = boundsOf(field);
  switch (code) {
    case 'blank':
      return t('contact.error.blank');
    case 'too_short':
      return t('contact.error.too_short', { min: String(bounds?.min ?? 1) });
    case 'too_long':
      return t('contact.error.too_long', { max: String(bounds?.max ?? 0) });
    case 'markup':
      return t('contact.error.markup');
    case 'control_character':
      return t('contact.error.control_character');
    case 'address':
      return t('contact.error.address');
    case 'choice':
      return t('contact.error.choice');
  }
}

/** The faults of a form by field, the first of each, and the field that takes focus. */
export interface Faults {
  /** The first fault of each field. */
  byField: ReadonlyMap<string, FieldError>;
  /** The field of the first fault, in the order of the form; it takes focus when the page loads. */
  first: string | undefined;
}

/** The faults of `errors`, which `checkMessage` and `checkLocation` give in the order of the form. */
export function faultsOf(errors: readonly FieldError[]): Faults {
  const byField = new Map<string, FieldError>();
  for (const error of errors) {
    if (!byField.has(error.field)) byField.set(error.field, error);
  }
  return { byField, first: errors[0]?.field };
}

/** The ids of a field of the form `form`. */
export function fieldIds(form: string, field: string): { id: string; hint: string; error: string } {
  const id = `${form}-${field}`;
  return { id, hint: `${id}-hint`, error: `${id}-error` };
}

/** The attributes of the control of `field` that say whether it is at fault and what describes it. */
export interface FieldAttributes {
  id: string;
  name: string;
  'aria-invalid': 'true' | undefined;
  'aria-describedby': string | undefined;
  autofocus: true | undefined;
}

/**
 * The attributes of the control of `field`: its id and name; `aria-invalid` while it is at fault;
 * `aria-describedby` naming its hint when it has one and its message while it has one; `autofocus` on the
 * first field at fault.
 */
export function fieldAttributes(
  form: string,
  field: string,
  faults: Faults,
  hinted: boolean,
): FieldAttributes {
  const ids = fieldIds(form, field);
  const faulty = faults.byField.has(field);
  const describedBy = [hinted ? ids.hint : '', faulty ? ids.error : '']
    .filter((part) => part !== '')
    .join(' ');
  return {
    id: ids.id,
    name: field,
    'aria-invalid': faulty ? 'true' : undefined,
    'aria-describedby': describedBy === '' ? undefined : describedBy,
    autofocus: faults.first === field ? true : undefined,
  };
}

/**
 * The value of `field` drawn back into the form after a refusal: what the visitor typed, as posted, or
 * empty.
 */
export function typed(values: Readonly<Record<string, string>>, field: string): string {
  return Object.hasOwn(values, field) ? (values[field] ?? '') : '';
}

/** The country a form drawn again shows: the chip chosen, and the country chosen in the list under it. */
export interface CountryChoice {
  /** One of the countries near, `OTHER_COUNTRY`, or empty while nothing is chosen. */
  chip: string;
  listed: string;
}

/** The choice `values` hold, `near` being the countries that have a chip. */
export function countryChoice(
  values: Readonly<Record<string, string>>,
  near: readonly string[],
): CountryChoice {
  const posted = typed(values, 'country');
  if (posted === '') return { chip: '', listed: '' };
  if (posted === OTHER_COUNTRY) return { chip: posted, listed: typed(values, 'countryOther') };
  return near.includes(posted)
    ? { chip: posted, listed: '' }
    : { chip: OTHER_COUNTRY, listed: posted };
}

/**
 * The send button: the theme's primary button, the one main action of a page that is a form. The form marks
 * it with `data-apply-anchor`, as a page marks an apply action of its own, so that the bar's orange pill steps
 * aside while it is on screen and one action is orange at a time (docs/plan/05-design.md §9, item 6).
 */
export const SEND_BUTTON =
  'rw-btn rw-btn--primary rw-btn--lg cursor-pointer self-start rounded-full px-7 text-body whitespace-normal shadow-none max-sm:w-full';

/** The class of a text field and of a list. */
export const FIELD = 'rw-field min-h-target w-full';

/** The class of a text area: four lines or so, and more as it is written in. */
export const TEXTAREA = 'rw-field rw-field--grow min-h-32 w-full';

/** A form as a white card on the page's ground, its parts apart by the one distance. */
export const FORM_CARD = 'flex min-w-0 flex-col gap-6 rounded-card bg-panel p-5 sm:p-8';

/** A route as the contact form offers it: its key and its label in the page's language. */
export interface RouteChoice {
  key: string;
  label: string;
}

/**
 * The listed routes as the form's choice: each label in `locale`, or in English when that language has
 * none; a built-in route without a label takes the words of `contact.route.<key>` (decision 3). A route
 * with neither is left out: a choice without words cannot be chosen.
 */
export function routeChoices(
  routes: readonly PublicRoute[],
  locale: Locale,
  t: Translate,
): RouteChoice[] {
  const choices: RouteChoice[] = [];
  for (const route of routes) {
    const label =
      route.label === null
        ? route.key === 'general'
          ? t('contact.route.general')
          : undefined
        : (route.label[locale] ?? route.label.en);
    if (label !== undefined && label !== '') choices.push({ key: route.key, label });
  }
  return choices;
}

/** The most routes drawn as chips; a longer list is a `select`. */
export const CHIP_ROUTES = 5;
