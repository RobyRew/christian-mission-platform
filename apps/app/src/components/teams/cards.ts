/**
 * What the cards of the teams say of people (docs/slices/P1-23.md, sections 4 and 8; the drawing 04-teams-drag): the one
 * line under somebody without a team, the languages of a team, and what matters in each team for the one in hand
 * (docs/slices/P1-22.md, 3.5). Nothing here decides: who may be moved is the database's to say.
 */
import type { Locale, Translate } from '@platform/i18n';
import { plural } from '@platform/i18n';
import type { Board, BoardTeam, Candidate } from '@platform/season/teams/board';
import type { Wishes } from '@platform/season/teams/wish';

import { languageText, languageWithin } from './words.ts';

/** The most languages of a team its card names. */
const LANGUAGES = 3;

const numberText = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale).format(value);

/** "Ilinca Example". */
export function fullName(person: { givenName: string | null; familyName: string | null }): string {
  return [person.givenName, person.familyName].filter((part) => (part ?? '') !== '').join(' ');
}

/** The name somebody is called by, or the only one they gave. */
export function shortName(person: { givenName: string; familyName: string }): string {
  return person.givenName === '' ? person.familyName : person.givenName;
}

/** The languages of a person, the one typed by hand last. */
export function languagesOf(t: Translate, locale: Locale, person: Candidate): string[] {
  return [
    ...person.languages
      .filter((each) => each !== 'other')
      .map((each) => languageWithin(t, locale, each)),
    ...(person.otherLanguage === null ? [] : [person.otherLanguage]),
  ];
}

/** Words side by side: by commas in the three languages, and without the "y" that Spanish puts between two of a list. */
export function listed(words: readonly string[]): string {
  return words.join(', ');
}

/**
 * The line under somebody: their age and the one thing that weighs most: a parent's agreement for whoever is under 18,
 * whom they want to be with, that it is their first time, else the languages they speak. Whether a parent has agreed is
 * not known to whoever only reads the teams, and is not said to them.
 */
export function factsOf(t: Translate, locale: Locale, person: Candidate, wishes: Wishes): string {
  const wish = wishes.with;
  const [language] = languagesOf(t, locale, person);
  const matters =
    person.minor && person.consentMissing !== null
      ? t(person.consentMissing ? 'teams.fact.notAgreed' : 'teams.fact.agreed')
      : wish !== null
        ? t('teams.fact.with', { name: wish.person === null ? wish.text : shortName(wish.person) })
        : person.returning
          ? language
          : t('teams.fact.firstTime');
  return listed([
    ...(person.age === null ? [] : [numberText(locale, person.age)]),
    ...(matters === undefined ? [] : [matters]),
  ]);
}

/** The languages of a team, the most spoken first. */
export function teamLanguages(t: Translate, locale: Locale, team: BoardTeam): string {
  return listed(
    team.stats.languages
      .filter((each) => each.language !== 'other')
      .slice(0, LANGUAGES)
      .map(({ language }, at) =>
        at === 0 ? languageText(t, language) : languageWithin(t, locale, language),
      ),
  );
}

/** "7 of 8", or how many there are where nobody said how many places it has. */
export function countOf(t: Translate, locale: Locale, team: BoardTeam): string {
  const has = numberText(locale, team.stats.members);
  return team.places === null
    ? t(plural(locale, 'search.people', team.stats.members), { count: has })
    : t('drag.places', { count: has, of: numberText(locale, team.places) });
}

/**
 * The language of the person in hand that the fewest of the season speak: the one a team is chosen by. Everybody speaks
 * the common one, and a team that says so says nothing.
 */
export function rarestLanguage(board: Pick<Board, 'teams' | 'unassigned'>, person: Candidate) {
  const everybody = [...board.teams.flatMap((team) => team.members), ...board.unassigned];
  const speakers = (language: string): number =>
    everybody.filter((each) => each.languages.includes(language)).length;
  return person.languages
    .filter((language) => language !== 'other')
    .map((language) => ({ language, count: speakers(language) }))
    .sort((one, other) => one.count - other.count)[0]?.language;
}

/** What matters in `team` for the person in hand: their wish, and how many there speak their language. */
export function mattersIn(
  t: Translate,
  locale: Locale,
  team: BoardTeam,
  hand: { person: Candidate; wishes: Wishes; language: string | undefined },
): string[] {
  const { person, wishes, language } = hand;
  const wished = wishes.with?.person;
  const said: string[] = [];
  if (wished?.member?.team === team.id)
    said.push(t('teams.wish.here', { name: shortName(wished) }));
  else if (wishes.place?.team === team.id) {
    said.push(t('teams.wish.there', { name: shortName(person) }));
  }
  if (language !== undefined) {
    const count = team.members.filter(
      (each) => each.person !== person.person && each.languages.includes(language),
    ).length;
    const words = { count: numberText(locale, count), language: languageText(t, language) };
    said.push(
      count === 0 ? t('teams.speaks.none', words) : t(plural(locale, 'teams.speaks', count), words),
    );
  }
  return said;
}

/** The wishes of the person in hand in words, with why one leads nowhere yet. */
export function wishLines(
  t: Translate,
  wishes: Wishes,
): { text: string; why: string | undefined }[] {
  const { with: whom, place } = wishes;
  return [
    ...(whom === null
      ? []
      : [
          {
            text: t('teams.wish.with', {
              name: whom.person === null ? whom.text : fullName(whom.person),
            }),
            why:
              whom.person === null
                ? t(whom.several ? 'teams.wish.several' : 'teams.wish.nobody')
                : whom.person.member === null
                  ? t('teams.wish.unplaced', { name: shortName(whom.person) })
                  : undefined,
          },
        ]),
    ...(place === null
      ? []
      : [
          {
            text: t('teams.wish.place', { place: place.text }),
            why: place.team === null ? t('teams.wish.noTeam') : undefined,
          },
        ]),
  ];
}

/** Who may be placed out of those without a team: not whoever reads, and nobody under 18 without a parent's agreement. */
export function placeable(person: Candidate, reader: string): boolean {
  return person.person !== reader && !person.consentMissing;
}

/** Who comes after `person` among those who wait and may be placed: the next one in the list, else the first. */
export function nextAfter(
  waiting: readonly Candidate[],
  person: string,
  reader: string,
): Candidate | undefined {
  const at = waiting.findIndex((each) => each.person === person);
  const others = [...waiting.slice(at + 1), ...waiting.slice(0, Math.max(at, 0))];
  return others.find((each) => each.person !== person && placeable(each, reader));
}
