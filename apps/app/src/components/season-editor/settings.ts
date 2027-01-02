/**
 * One save for the changes of a season's dates, ages and price (docs/slices/P1-22.md, 3.9; docs/slices/P1-23.md, section
 * 5). The form posts all of its fields with the version it was drawn from. They are read against the season as it is
 * stored, in the transaction that writes them: a field the form does not have keeps its value, every fault of every
 * part is found before anything is written, and what differs is written part by part, each with the version the part
 * before it gave back. The first refusal ends the transaction, so either all of it is stored or none.
 *
 * The lowest age is read from its own field and written by `setAges`, and stands in nothing else here: no fault, no
 * text and no address holds it (docs/slices/P1-22.md, P-297).
 */
import type { Queryable } from '@platform/db/context';
import { SeasonError } from '@platform/season/errors';
import { costNoteSchema, type SeasonInput } from '@platform/season/input';
import {
  getSeason,
  listCosts,
  readLowestAge,
  removeCost,
  type Season,
  type SeasonCost,
  setAges,
  setAutoAdvance,
  setCost,
  updateSeason,
} from '@platform/season/store';

import { FieldFaults, type Values, versionOf } from '../staff/form.ts';

import { DAY_FIELDS, type DayField, type Days, wrongDays } from './days.ts';
import {
  agesFaults,
  agesInputOf,
  costAmountOf,
  type FaultCode,
  optionalTranslatedOf,
  SEASON_COLUMNS,
  seasonFaults,
  seasonInputOf,
  textOf,
  translatedFaults,
  type TranslatedFields,
} from './form.ts';
import { agesValues, costValues, seasonValues } from './values.ts';

/** The name of a field of the price of one region: `cost.es.amount`, `cost.es.note.ro`. */
export const costField = (region: string, field: 'amount' | 'currency' | 'note'): string =>
  `cost.${region}.${field}`;

/** The region a field of the price names. */
const COST_FIELD = /^cost\.([a-z][a-z0-9-]{0,29})\.amount$/;

/** An amount without the fraction it does not have: "500" for "500.00". */
const whole = (amount: string): string => amount.replace(/\.0+$/, '');

/** The regions a post gives a price for. */
export function regionsOf(form: URLSearchParams): string[] {
  const regions = [...form.keys()].flatMap((name) => COST_FIELD.exec(name)?.[1] ?? []);
  return [...new Set(regions)];
}

/** The days a form holds, over those that are stored. */
export function daysOf(values: Values): Days {
  return Object.fromEntries(DAY_FIELDS.map((field) => [field, values[field] ?? '']));
}

/** What the form of the dates, the ages and the price is drawn with, by the names of its fields. */
export function settingsValues(
  season: Season,
  lowest: number | null,
  costs: readonly { region: string; cost: SeasonCost | undefined }[],
): Values {
  const values: Record<string, string> = {
    ...seasonValues(season),
    ...agesValues(season, lowest),
    auto_advance: String(season.autoAdvance),
  };
  for (const { region, cost } of costs) Object.assign(values, settingsCost(region, cost));
  return values;
}

/** The stored fields of the season with those of the post over them, as a form that has them all. */
function over(form: URLSearchParams, stored: Values): URLSearchParams {
  const all = new URLSearchParams();
  for (const column of SEASON_COLUMNS) {
    for (const name of [column, `${column}.en`, `${column}.ro`, `${column}.es`]) {
      const value = form.get(name) ?? stored[name];
      if (value !== undefined) all.set(name, value);
    }
  }
  return all;
}

const differs = (form: URLSearchParams, stored: Values, names: readonly string[]): boolean =>
  names.some((name) => {
    const given = form.get(name);
    return given !== null && given.trim() !== (stored[name] ?? '').trim();
  });

/**
 * The faults of the season's own fields as the post would leave them. A day out of order is told which rule it breaks
 * (./days.ts) where the store says only that it is out of order.
 */
export function mergedSeason(
  form: URLSearchParams,
  season: Season,
): { input: SeasonInput; changed: boolean; faults: Map<string, FaultCode> } {
  const stored = seasonValues(season);
  const all = over(form, stored);
  const input = seasonInputOf(all);
  const faults = seasonFaults(input);
  if ([...faults.values()].includes('order')) {
    const wrong = wrongDays(Object.fromEntries(all), daysOf(stored));
    for (const [field, code] of faults) {
      const rule = wrong.get(field as DayField)?.code;
      if (code === 'order' && rule !== undefined) faults.set(field, rule);
    }
  }
  return { input, changed: differs(form, stored, [...all.keys()]), faults };
}

/** A price as the post gives it, or that the region has none any more. */
type CostChange =
  | { region: string; remove: true }
  | {
      region: string;
      amountMinor: number | null;
      currency: string | null;
      note: TranslatedFields | null;
    };

/** The prices that differ from what is stored, and the faults of all. */
function costChanges(
  form: URLSearchParams,
  costs: readonly SeasonCost[],
): { changes: CostChange[]; faults: Map<string, FaultCode> } {
  const faults = new Map<string, FaultCode>();
  const changes: CostChange[] = [];
  for (const region of regionsOf(form)) {
    const cost = costs.find((each) => each.region === region);
    const amountName = costField(region, 'amount');
    const currencyName = costField(region, 'currency');
    const noteName = costField(region, 'note');
    const languages = ['en', 'ro', 'es'].map((language) => `${noteName}.${language}`);
    const stored = settingsCost(region, cost);
    if (!differs(form, stored, [amountName, currencyName, ...languages])) continue;
    const written = textOf(form, amountName).trim();
    const note = optionalTranslatedOf(form, noteName);
    // The currency of a row without an amount says nothing: the menu always shows one that was chosen before.
    if (written === '' && note === null) {
      if (cost !== undefined) changes.push({ region, remove: true });
      continue;
    }
    for (const [field, code] of translatedFaults(costNoteSchema, noteName, note)) {
      faults.set(field, code);
    }
    const amount = costAmountOf(written, written === '' ? '' : textOf(form, currencyName));
    if ('faults' in amount) {
      const names: Readonly<Record<string, string>> = {
        amount_minor: amountName,
        currency: currencyName,
      };
      for (const [field, code] of amount.faults) faults.set(names[field] ?? field, code);
      continue;
    }
    changes.push({ region, ...amount, note });
  }
  return { changes, faults };
}

/** The fields of one price as they are stored. */
function settingsCost(region: string, cost: SeasonCost | undefined): Values {
  const stored = costValues(cost);
  return {
    [costField(region, 'amount')]: whole(stored['amount_minor'] ?? ''),
    [costField(region, 'currency')]: stored['currency'] ?? '',
    ...Object.fromEntries(
      ['en', 'ro', 'es'].map((language) => [
        `${costField(region, 'note')}.${language}`,
        stored[`note.${language}`] ?? '',
      ]),
    ),
  };
}

/** The season as the form was drawn from it, else `stale`; `not_found` when there is none. */
async function seasonAt(client: Queryable, id: string, expected: number): Promise<Season> {
  const season = await getSeason(client, id, { lock: true });
  if (season === null) throw new SeasonError('not_found');
  if (season.version !== expected) throw new SeasonError('stale');
  return season;
}

/**
 * Saves the post on season `id`, inside the caller's transaction. Throws `FieldFaults` with every fault of the form, by
 * the names of its fields, before anything is written.
 */
export async function saveSettings(
  client: Queryable,
  id: string,
  form: URLSearchParams,
): Promise<void> {
  const season = await seasonAt(client, id, versionOf(form) ?? 0);
  const own = mergedSeason(form, season);
  const lowest = await readLowestAge(client, id);
  const ages = agesValues(season, lowest);
  const agesChanged = differs(form, ages, Object.keys(ages));
  // A field the form did not have keeps its value, as it does for the season's own.
  const given = new URLSearchParams(
    Object.entries(ages).map(([name, value]) => [name, form.get(name) ?? value]),
  );
  const agesInput = agesInputOf(given);
  const costs = costChanges(form, await listCosts(client, id));
  // The switch is a box over a hidden field: the last of the two is what the person left.
  const advance = form.getAll('auto_advance').at(-1);
  const switched =
    advance === undefined || advance === 'true' || advance === 'false'
      ? new Map<string, FaultCode>()
      : new Map<string, FaultCode>([['auto_advance', 'format']]);
  const faults = new Map<string, FaultCode>([
    ...own.faults,
    ...(agesChanged ? agesFaults(agesInput) : []),
    ...costs.faults,
    ...switched,
  ]);
  if (faults.size > 0) throw new FieldFaults(faults);

  let expected = season.version;
  if (own.changed) {
    expected = (await updateSeason(client, { id, input: own.input, expected })).version;
  }
  if (agesChanged) {
    expected = (await setAges(client, { id, input: agesInput, expected })).version;
  }
  for (const cost of costs.changes) {
    const { region } = cost;
    expected = (
      'remove' in cost
        ? await removeCost(client, { season: id, region, expected })
        : await setCost(client, {
            season: id,
            region,
            amountMinor: cost.amountMinor,
            currency: cost.currency,
            note: cost.note,
            expected,
          })
    ).version;
  }
  if (advance !== undefined && (advance === 'true') !== season.autoAdvance) {
    await setAutoAdvance(client, { id, on: advance === 'true', expected });
  }
}

/** Saves the name, the place, the address and the time zone alone, over the season's other fields. */
export async function saveIdentity(
  client: Queryable,
  id: string,
  form: URLSearchParams,
): Promise<void> {
  const season = await seasonAt(client, id, versionOf(form) ?? 0);
  const own = mergedSeason(form, season);
  if (own.faults.size > 0) throw new FieldFaults(own.faults);
  await updateSeason(client, { id, input: own.input, expected: season.version });
}
