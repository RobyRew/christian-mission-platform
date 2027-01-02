/**
 * The words of the teams' pages (docs/slices/P2-03.md): a function, a level, a language, a refusal and the
 * line after an action, each a message key of `@platform/i18n`.
 */
import type { TeamErrorCode } from '@platform/season/teams/errors';
import type { AgeGroup, Level, TeamFunction } from '@platform/season/teams/input';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

import { isMessageKey, textIn } from '../staff/words.ts';

const FUNCTION_WORDS: Readonly<Record<TeamFunction, MessageKey>> = {
  leader: 'teams.function.leader',
  assistant_leader: 'teams.function.assistant_leader',
  teacher: 'teams.function.teacher',
  helper: 'teams.function.helper',
  other: 'teams.function.other',
};

/** A function in words. */
export function functionText(t: Translate, value: TeamFunction): string {
  return t(FUNCTION_WORDS[value]);
}

/**
 * What each step of somebody's experience says: a number is read as an amount of something, and its scale is nowhere on
 * the page. The steps are kept as 1 to 3 (A-19).
 */
const LEVEL_WORDS: Readonly<Record<Level, MessageKey>> = {
  1: 'teams.level.1',
  2: 'teams.level.2',
  3: 'teams.level.3',
};

const LEVEL_COUNTS: Readonly<Record<Level, MessageKey>> = {
  1: 'teams.level.count.1',
  2: 'teams.level.count.2',
  3: 'teams.level.count.3',
};

/** A step of experience in words, to read beside "Experience": "None". */
export function levelText(t: Translate, level: Level): string {
  return t(LEVEL_WORDS[level]);
}

/** How many have that experience, to read beside "Experience" too: "4 with none". */
export function levelCount(t: Translate, level: Level, count: string): string {
  return t(LEVEL_COUNTS[level], { count });
}

/** A language of the application's list in words; a key the list does not know as it is. */
export function languageText(t: Translate, key: string): string {
  const word = `apply.option.languages.${key}`;
  return isMessageKey(word) ? t(word) : key;
}

/** A language inside a line: only English writes one with a capital there. */
export function languageWithin(t: Translate, locale: Locale, key: string): string {
  const word = languageText(t, key);
  return locale === 'en' ? word : word.toLocaleLowerCase(locale);
}

/** Age groups as a line: `4–6, 7–10`. */
export function ageGroupsLine(groups: readonly AgeGroup[]): string {
  return groups
    .map((group) =>
      group.from === group.to ? String(group.from) : `${String(group.from)}–${String(group.to)}`,
    )
    .join(', ');
}

/** A season's or a region's name in the reader's language. */
export function nameIn(name: Record<string, string>, locale: Locale): string {
  return textIn({ en: name['en'] ?? '', ...name }, locale);
}

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<TeamErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'teams.refused.not_found',
  invalid: 'teams.refused.invalid',
  stale: 'teams.refused.stale',
  taken: 'teams.refused.taken',
  not_candidate: 'teams.refused.not_candidate',
  self: 'teams.refused.self',
  archived: 'teams.refused.archived',
  in_use: 'teams.refused.in_use',
  known: 'teams.refused.known',
  form: 'teams.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: TeamErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  name: 'teams.field.name',
  place: 'teams.field.place',
  note: 'teams.field.note',
  location: 'teams.field.location',
  expectedChildren: 'teams.field.expectedChildren',
  ageGroups: 'teams.field.ageGroups',
  albumUrl: 'teams.field.albumUrl',
  places: 'teams.field.places',
  team: 'teams.field.team',
  function: 'teams.field.function',
  level: 'teams.field.level',
  person: 'teams.field.person',
  expected: 'teams.field.expected',
};

/** The fields of a refusal in words, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  return fields
    .map((field) => FIELDS[field])
    .filter((key): key is MessageKey => key !== undefined)
    .map((key) => t(key))
    .join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  'team.add': 'teams.done.teamAdd',
  'team.save': 'teams.done.teamSave',
  'team.remove': 'teams.done.teamRemove',
  open: 'teams.done.open',
  plan: 'teams.done.plan',
  close: 'teams.done.close',
  save: 'teams.done.save',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}
