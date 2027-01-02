/**
 * The words of the section Churches and regions of Settings (docs/slices/P1-23.md, section 5): the countries of a region,
 * what it is asked for in the season in hand, and what a post to either list did or was refused for.
 */
import type { PeopleErrorReason } from '@platform/apply/people/errors';
import { minorToAmount } from '@platform/core/season/variables';
import type { CountryName, Locale, MessageKey, Translate } from '@platform/i18n';
import type { Region, SeasonCost } from '@platform/season/store';

import { beyondFields } from '../lists/posts.ts';
import type { Refusal } from '../season-editor/refusal.ts';
import { textIn } from '../staff/words.ts';

/** How many countries a row names; a region with more says how many are left. */
const NAMED = 4;

/** The countries of a region in the reader's language, in its order: "Moldova, Romania, Spain and 5 more". */
export function countriesText(
  t: Translate,
  locale: Locale,
  region: Region,
  countries: readonly CountryName[],
): string {
  const names = countries.filter(({ code }) => region.countries.includes(code));
  const list = new Intl.ListFormat(locale, { type: 'conjunction' });
  if (names.length <= NAMED) return list.format(names.map(({ name }) => name));
  const said = names.slice(0, NAMED - 1).map(({ name }) => name);
  return list.format([...said, t('regions.more', { count: String(names.length - said.length) })]);
}

/** An amount as its currency is written in the reader's language, without its zeros when it is whole: "€100". */
function amountText(locale: Locale, amountMinor: number, currency: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    trailingZeroDisplay: 'stripIfInteger',
  }).format(minorToAmount(amountMinor, currency));
}

/** What a region is asked for: an amount, that it is voluntary, or that it is not set. */
export function priceText(t: Translate, locale: Locale, cost: SeasonCost | undefined): string {
  if (cost === undefined) return t('season.cost.none');
  if (cost.amountMinor !== null && cost.currency !== null) {
    return amountText(locale, cost.amountMinor, cost.currency);
  }
  return cost.note === null ? t('season.cost.isVoluntary') : textIn(cost.note, locale);
}

/** The status of a refused post to the list of churches. */
export const CHURCH_STATUS: Readonly<Record<PeopleErrorReason, number>> = {
  not_found: 404,
  same: 409,
  merge: 409,
  own: 409,
  state: 409,
  taken: 409,
  stale: 409,
  invalid: 422,
};

/** The fields of a region's form that say what is wrong with them. */
const REGION_FIELDS = ['name.en', 'name.ro', 'name.es', 'countries'];

/** The field a fault of a region stands beside: the store names a column, and a country by its place among them. */
export function regionField(field: string): string {
  if (field === 'name') return 'name.en';
  return field.startsWith('countries') ? 'countries' : field;
}

/** Why a region was not saved, where no field of its form says it. */
export function regionRefusal(t: Translate, refusal: Refusal): string | undefined {
  switch (refusal.kind) {
    case 'invalid':
      return beyondFields([...refusal.faults.keys()].map(regionField), REGION_FIELDS)
        ? t('churches.refused.state')
        : undefined;
    case 'form':
      return t('season.refused.form');
    case 'failed':
      return t('error.server.text');
    default:
      return t('churches.refused.state');
  }
}

const DONE: Readonly<Record<string, MessageKey>> = {
  'region.add': 'lists.done.add',
  'region.save': 'lists.done.save',
  add: 'lists.done.add',
  rename: 'lists.done.save',
  merge: 'churches.done.merged',
  unmerge: 'churches.done.unmerged',
};

/** What a post did, about `name`; nothing for an address that says no post. */
export function doneText(t: Translate, done: string, name: string): string | undefined {
  const key = Object.hasOwn(DONE, done) ? DONE[done] : undefined;
  return key === undefined ? undefined : t(key, { name });
}
