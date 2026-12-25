/**
 * The actions of a season's page (docs/slices/P1-01.md, part 2, "The pieces"): one form per action, each
 * naming its action in the field `action` and carrying the version it was drawn with (`expected`). A post
 * is read in two steps: `parseAction` turns the form's fields into what the store takes, or refuses it with
 * the faults of each field, before any connection is taken; `performAction` then calls the store inside the
 * page's transaction (`asStaff`), where the store checks the input again and refuses what the database
 * refuses.
 */
import type { Queryable } from '@platform/db/context';
import { SeasonError } from '@platform/season/errors';
import {
  type AgesInput,
  costNoteSchema,
  headlineSchema,
  heroAltSchema,
  sentenceSchema,
} from '@platform/season/input';
import {
  getSeason,
  removeContact,
  removeCost,
  type SeasonInput,
  setAges,
  setAutoAdvance,
  setContact,
  setCost,
  setHeroAsset,
  setWords,
  updateSeason,
} from '@platform/season/store';
import type { SeasonState } from '@platform/core/season/states';

import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';

import {
  agesFaults,
  agesInputOf,
  costAmountOf,
  type FaultCode,
  isBlank,
  optionalTranslatedOf,
  seasonFaults,
  seasonInputOf,
  textOf,
  translatedFaults,
  type TranslatedFields,
  translatedLineOf,
  translatedOf,
} from './form.ts';

/** The actions of a season's page, in the order of its sections. */
export const SEASON_ACTIONS = [
  'save',
  'auto_advance',
  'ages.set',
  'cost.set',
  'cost.remove',
  'contact.set',
  'contact.remove',
  'words.set',
  'hero.alt',
  'hero.remove',
] as const;

export type SeasonAction = (typeof SEASON_ACTIONS)[number];

export function isSeasonAction(value: unknown): value is SeasonAction {
  return typeof value === 'string' && (SEASON_ACTIONS as readonly string[]).includes(value);
}

/** A post read into what the store takes. `expected` is 0 for a form without a version: `stale`. */
export type ParsedAction = { expected: number } & (
  | { action: 'save'; input: SeasonInput }
  | { action: 'ages.set'; input: AgesInput }
  | {
      action: 'cost.set';
      region: string;
      amountMinor: number | null;
      currency: string | null;
      note: TranslatedFields | null;
    }
  | { action: 'cost.remove'; region: string }
  | { action: 'contact.set'; region: string; person: string }
  | { action: 'contact.remove'; region: string }
  | {
      action: 'words.set';
      state: string;
      headline: TranslatedFields;
      sentence: TranslatedFields | null;
    }
  | { action: 'hero.alt'; alt: TranslatedFields | null }
  | { action: 'hero.remove' }
  | { action: 'auto_advance'; on: boolean }
);

/** The faults of several checks in one map, the first found for a field kept. */
function merged(...found: ReadonlyMap<string, FaultCode>[]): Map<string, FaultCode> {
  const faults = new Map<string, FaultCode>();
  for (const map of found)
    for (const [field, code] of map) if (!faults.has(field)) faults.set(field, code);
  return faults;
}

/** Throws the faults found, when there are any. */
function refuseFaults(...found: ReadonlyMap<string, FaultCode>[]): void {
  const faults = merged(...found);
  if (faults.size > 0) throw new FieldFaults(faults);
}

/**
 * The action a form posts, read into what the store takes. Throws `UnknownAction` for a post that names
 * no action of the page, and `FieldFaults` for fields the store's schemas refuse.
 */
export function parseAction(form: URLSearchParams): ParsedAction {
  const action = form.get('action');
  const expected = versionOf(form) ?? 0;
  if (!isSeasonAction(action)) throw new UnknownAction();
  switch (action) {
    case 'save': {
      const input = seasonInputOf(form);
      refuseFaults(seasonFaults(input));
      return { action, expected, input };
    }
    case 'ages.set': {
      const input = agesInputOf(form);
      refuseFaults(agesFaults(input));
      return { action, expected, input };
    }
    case 'cost.set': {
      const amount = costAmountOf(textOf(form, 'amount_minor'), textOf(form, 'currency'));
      const note = optionalTranslatedOf(form, 'note');
      const noteFaults = translatedFaults(costNoteSchema, 'note', note);
      if ('faults' in amount) throw new FieldFaults(merged(amount.faults, noteFaults));
      // A cost holds an amount or a note (decision 5): with neither, the amount is what is missing.
      const empty: Map<string, FaultCode> =
        amount.amountMinor === null && note === null
          ? new Map([['amount_minor', 'blank']])
          : new Map<string, FaultCode>();
      refuseFaults(empty, noteFaults);
      return { action, expected, region: textOf(form, 'region'), ...amount, note };
    }
    case 'cost.remove':
    case 'contact.remove':
      return { action, expected, region: textOf(form, 'region') };
    case 'contact.set': {
      const person = textOf(form, 'person_id');
      if (person === '') throw new FieldFaults(new Map([['person_id', 'blank']]));
      return { action, expected, region: textOf(form, 'region'), person };
    }
    case 'words.set': {
      const headline = translatedOf(form, 'headline');
      // The sentence is drawn in text areas (ruling 47): its line breaks become spaces before the check.
      const lines = translatedLineOf(form, 'sentence');
      const sentence = isBlank(lines) ? null : lines;
      refuseFaults(
        translatedFaults(headlineSchema, 'headline', headline),
        translatedFaults(sentenceSchema, 'sentence', sentence),
      );
      return { action, expected, state: textOf(form, 'state'), headline, sentence };
    }
    case 'hero.alt': {
      // The text is drawn in text areas (ruling 47): its line breaks become spaces before the check.
      const text = translatedLineOf(form, 'hero_alt');
      const decorative = form.get('decorative') === 'yes';
      // The box and the text are one choice (ruling 46): a text written under a ticked box is refused
      // rather than dropped, so that the person keeps what they typed.
      if (decorative && !isBlank(text)) {
        throw new FieldFaults(new Map<string, FaultCode>([['decorative', 'both']]));
      }
      const alt = decorative ? null : text;
      refuseFaults(translatedFaults(heroAltSchema, 'hero_alt', alt));
      return { action, expected, alt };
    }
    case 'hero.remove':
      return { action, expected };
    case 'auto_advance': {
      const on = form.get('auto_advance');
      // A value the switch does not draw is refused as the store refuses it: invalid, with its field
      // (ruling 26, 422).
      if (on !== 'true' && on !== 'false') {
        throw new FieldFaults(new Map<string, FaultCode>([['auto_advance', 'format']]));
      }
      return { action, expected, on: on === 'true' };
    }
  }
}

/** What an action did: the line it leads to, and the hero it stopped using, to be withdrawn after. */
export interface ActionOutcome {
  done: SeasonAction;
  removedHero?: string;
}

/** Runs a parsed action on season `id`, inside the caller's transaction. */
export async function performAction(
  client: Queryable,
  id: string,
  parsed: ParsedAction,
): Promise<ActionOutcome> {
  const { expected } = parsed;
  switch (parsed.action) {
    case 'save':
      await updateSeason(client, { id, input: parsed.input, expected });
      break;
    case 'ages.set':
      await setAges(client, { id, input: parsed.input, expected });
      break;
    case 'auto_advance':
      await setAutoAdvance(client, { id, on: parsed.on, expected });
      break;
    case 'cost.set':
      await setCost(client, {
        season: id,
        region: parsed.region,
        amountMinor: parsed.amountMinor,
        currency: parsed.currency,
        note: parsed.note,
        expected,
      });
      break;
    case 'cost.remove':
      await removeCost(client, { season: id, region: parsed.region, expected });
      break;
    case 'contact.set':
      await setContact(client, {
        season: id,
        region: parsed.region,
        person: parsed.person,
        expected,
      });
      break;
    case 'contact.remove':
      await removeContact(client, { season: id, region: parsed.region, expected });
      break;
    case 'words.set':
      await setWords(client, {
        season: id,
        // The store refuses a state that is not public as `invalid`, naming `state`.
        state: parsed.state as SeasonState,
        headline: parsed.headline,
        sentence: parsed.sentence,
        expected,
      });
      break;
    case 'hero.alt': {
      const season = await getSeason(client, id);
      if (season === null) throw new SeasonError('not_found');
      // The form is drawn for a season with a hero: one without is a season changed since (`stale`),
      // or a post of a form the page never drew (`invalid`).
      if (season.hero === null) {
        throw season.version === expected
          ? new SeasonError('invalid', { fields: ['hero_asset_id'] })
          : new SeasonError('stale');
      }
      await setHeroAsset(client, {
        season: id,
        asset: season.hero.asset,
        alt: parsed.alt,
        expected,
      });
      break;
    }
    case 'hero.remove': {
      const season = await getSeason(client, id);
      if (season === null) throw new SeasonError('not_found');
      await setHeroAsset(client, { season: id, asset: null, alt: null, expected });
      return season.hero === null
        ? { done: 'hero.remove' }
        : { done: 'hero.remove', removedHero: season.hero.asset };
    }
  }
  return { done: parsed.action };
}
