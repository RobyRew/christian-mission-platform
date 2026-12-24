/**
 * The form of a region (docs/slices/P1-01.md, part 2, rulings 24 and 41; docs/slices/P1-15.md, decision 7):
 * the action `region.save` with the hidden field `form`, the region's key, its name in the three languages,
 * its position and its countries, read into what `addRegion` and `saveRegion` take and checked with the
 * store's schema (`regionInput`) before the store is called, so that each field is told what is wrong with
 * it. The field `form` names the form posted: `NEW_REGION` for the form that adds a region, the region's
 * key for a region's own form, which edits that region and no other. A country is added by a choice of its
 * own, `country`, to those the form carries; the place is moved by the button pressed, `move`, after the save.
 */
import { type RegionInput, regionInput } from '@platform/season/input';
import type { Region } from '@platform/season/store';

import { FieldFaults, UnknownAction } from '../staff/form.ts';

import { type FaultCode, faultsOf, textOf, translatedOf } from './form.ts';

/** The value of the field `form` of the form that adds a region; no key has this form (`REGION_KEY`). */
export const NEW_REGION = '_new';

/**
 * The form a post names in its field `form`: `NEW_REGION`, or the key of the region whose own form it is.
 * Throws `UnknownAction` for a post of another action, and for one that names no form, which no form of the
 * page sends.
 */
export function regionFormOf(form: URLSearchParams): string {
  if (form.get('action') !== 'region.save') throw new UnknownAction();
  const named = form.get('form') ?? '';
  if (named === '') throw new UnknownAction();
  return named;
}

/** The countries as a person writes them: codes separated by spaces, commas or semicolons. */
export function countriesOf(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .filter((code) => code !== '')
    .map((code) => code.toUpperCase());
}

/** The countries of a form: those it carries, and the one chosen in its list. */
export function postedCountries(form: URLSearchParams): string[] {
  const countries = countriesOf(textOf(form, 'countries'));
  const chosen = textOf(form, 'country').trim().toUpperCase();
  return chosen === '' || countries.includes(chosen) ? countries : [...countries, chosen];
}

/** Where the button pressed moves the region, or `undefined` for a save alone. */
export function moveOf(form: URLSearchParams): 'up' | 'down' | undefined {
  const move = form.get('move');
  return move === 'up' || move === 'down' ? move : undefined;
}

/**
 * The regions whose position changes when the region `key` trades places with its neighbour in `regions`,
 * which are in their order: the two of them, or every region numbered anew when the two have one number.
 */
export function movedRegions(
  regions: readonly Region[],
  key: string,
  move: 'up' | 'down',
): RegionInput[] {
  const from = regions.findIndex((region) => region.key === key);
  const region = regions[from];
  const other = regions[move === 'up' ? from - 1 : from + 1];
  if (region === undefined || other === undefined) return [];
  const input = ({ key: name, name: words, countries }: Region, position: number): RegionInput => ({
    key: name,
    name: words,
    position,
    countries,
  });
  if (region.position !== other.position) {
    return [input(region, other.position), input(other, region.position)];
  }
  const order = regions.map((each) => (each === region ? other : each === other ? region : each));
  return order.map((each, index) => input(each, (index + 1) * 10));
}

/** The name in the form of the field an issue of `regionInput` names: `name.en` for a language. */
function regionFieldOf(path: readonly PropertyKey[]): string {
  const [first, second] = path;
  if (typeof first !== 'string') return '';
  return first === 'name' && typeof second === 'string' ? `name.${second}` : first;
}

/**
 * The region a form posts. Throws `UnknownAction` for a post of another action, and `FieldFaults` for
 * fields the schema refuses; a position that is no whole number is `format`. For a region's own form,
 * `own` is the key of that region, and a key in the body that differs from it is `invalid` on the key:
 * the form edits its own region under its own key (ruling 41).
 */
export function parseRegion(form: URLSearchParams, own?: string): RegionInput {
  if (form.get('action') !== 'region.save') throw new UnknownAction();
  const position = textOf(form, 'position').trim();
  const input: RegionInput = {
    key: textOf(form, 'key').trim(),
    name: translatedOf(form, 'name'),
    position: /^[0-9]{1,4}$/.test(position) ? Number(position) : Number.NaN,
    countries: postedCountries(form),
  };
  const parsed = regionInput.safeParse(input);
  const faults: Map<string, FaultCode> = parsed.success
    ? new Map<string, FaultCode>()
    : faultsOf(parsed.error, regionFieldOf);
  if (faults.has('position') && !/^[0-9]{1,4}$/.test(position)) faults.set('position', 'format');
  if (own !== undefined && input.key !== own) faults.set('key', 'invalid');
  if (faults.size > 0) throw new FieldFaults(faults);
  return input;
}
