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
import { type CountryName, LANGUAGE_PARAMETER, type Locale, type Translate } from '@platform/i18n';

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

/**
 * The country a form drawn again shows. A form drawn while the countries near had chips and every other one a list
 * of its own posts `other` and the country of that list.
 */
export function chosenCountry(values: Readonly<Record<string, string>>): string {
  const posted = typed(values, 'country');
  return posted === OTHER_COUNTRY ? typed(values, 'countryOther') : posted;
}

/**
 * The countries in the order the form lists them: the ones of the organisation's regions, `near`, then every other
 * one by its name; each is offered once.
 */
export function listedCountries(
  countries: readonly CountryName[],
  near: readonly string[],
): { near: CountryName[]; others: CountryName[] } {
  const first = near.flatMap((code) => countries.filter((country) => country.code === code));
  return { near: first, others: countries.filter((country) => !first.includes(country)) };
}

/**
 * The send button: the theme's primary button, the one main action of a page that is a form. The page marks it, or
 * the box of its two forms (Write.astro), with `data-apply-anchor`, as a page marks an apply action of its own, so
 * that the bar's orange pill steps aside while it is on screen and one action is orange at a time
 * (docs/plan/05-design.md §9, item 6).
 */
export const SEND_BUTTON =
  'rw-btn rw-btn--primary rw-btn--lg cursor-pointer self-start rounded-full px-7 text-body whitespace-normal shadow-none max-sm:w-full';

/** The class of a text field and of a list. */
export const FIELD = 'rw-field min-h-13 w-full';

/** The class of a text area: four lines or so, and more as it is written in. */
export const TEXTAREA = 'rw-field rw-field--grow min-h-24 w-full';

/** A field with its label above it and its fault under it. */
export const FIELD_BOX = 'flex min-w-0 flex-col gap-1.5';

/** The label of a field, as bold as the legend of a choice (ChoiceChips.astro). */
export const LABEL = 'text-small font-bold text-ink';

/** Two short fields beside each other, under each other on a phone and with enlarged text. */
export const FIELD_PAIR =
  'grid min-w-0 gap-5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))]';

/** A form as a white card on the page's ground, its parts apart by the one distance. */
export const FORM_CARD = 'flex min-w-0 flex-col gap-6 rounded-card bg-panel p-5 sm:p-8';

/** A subject as the form offers it: the key it posts and its words in the page's language. */
export interface RouteChoice {
  key: string;
  label: string;
}

/**
 * The subject that opens the other form, the offer of a place: the key of the built-in route its messages go to,
 * which is listed for no message, so no route of the choice has it.
 */
export const PLACE = 'location';

/**
 * The listed routes as subjects: each label in `locale`, or in English when that language has none; the built-in
 * route `general` without a label is "A question" (docs/slices/P1-22.md, 3.14). Any other route without a label is
 * left out: a choice without words cannot be chosen.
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
          ? t('contact.subject.question')
          : undefined
        : (route.label[locale] ?? route.label.en);
    if (label !== undefined && label !== '') choices.push({ key: route.key, label });
  }
  return choices;
}

/**
 * What the form may be about: the listed routes, then "A place for a mission". Without a route (none listed, or
 * none that could be read) a message is "A question" and posts no route, which the server reads as `general`.
 */
export function subjectsOf(
  routes: readonly PublicRoute[],
  locale: Locale,
  t: Translate,
): RouteChoice[] {
  const choices = routeChoices(routes, locale, t);
  return [
    ...(choices.length === 0 ? [{ key: '', label: t('contact.subject.question') }] : choices),
    { key: PLACE, label: t('contact.subject.place') },
  ];
}

/** The most subjects drawn as chips; a longer list is a `select`. */
export const CHIP_ROUTES = 5;

/**
 * The subject an address asks for: `?subject=place`, or `?to=` and a route, as the links of the people write it.
 * Whether it is offered is the form's to say.
 */
export function askedSubject(parameters: URLSearchParams): string | undefined {
  return parameters.get('subject') === 'place' ? PLACE : (parameters.get('to') ?? undefined);
}

/** Where a form posts: the two addresses that take it, in the language the page's address names, if it names one. */
export function postAddress(path: string, requested: Locale | undefined): string {
  return requested === undefined ? path : `${path}?${LANGUAGE_PARAMETER}=${requested}`;
}
