/**
 * What a person wished for in their application, read against the teams (docs/slices/P1-22.md, 3.5): whom they want to
 * serve with and where they want to go are typed by hand, so the words are compared with the people accepted for the
 * season and with its teams, whole words, case and accents folded. Nothing is guessed: words that fit two people name
 * nobody. The board says where the wish leads, or in words why it leads nowhere yet.
 */
import { foldText } from '@platform/db/search';

import type { Board, BoardTeam, Candidate } from './board.ts';

/** Whom somebody wants to serve with. */
export interface WishWith {
  /** As they typed it. */
  text: string;
  /** The one person of the season it names, or null: nobody accepted is called so, or more than one is. */
  person: Candidate | null;
  /** Several accepted people fit the words. */
  several: boolean;
}

/** Where somebody wants to go. */
export interface WishPlace {
  text: string;
  /** The team of the season it names. */
  team: string | null;
}

export interface Wishes {
  with: WishWith | null;
  place: WishPlace | null;
  /**
   * The team that meets a wish: of the person they want to be with, else the place they want to go to. Null while there is
   * none, or when they are in it already.
   */
  team: string | null;
}

function wordsOf(text: string): string {
  return ` ${foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

/** The names of a person as `wordsOf` gives them, folded once a drawing: a season asks for them of everybody, for everybody. */
const NAMES = new WeakMap<Candidate, { given: string; family: string }>();

function namesOf(person: Candidate): { given: string; family: string } {
  let names = NAMES.get(person);
  if (names === undefined) {
    names = { given: wordsOf(person.givenName), family: wordsOf(person.familyName) };
    NAMES.set(person, names);
  }
  return names;
}

/** Whether the words of `name` stand together in `text`; both as `wordsOf` gives them. */
function holds(text: string, name: string): boolean {
  return name.trim() !== '' && text.includes(name);
}

/** The accepted people a text names: by both names in any order when anybody fits, else by the given name alone. */
function namedIn(text: string, people: readonly Candidate[]): Candidate[] {
  const typed = wordsOf(text);
  const whole = people.filter((person) => {
    const { given, family } = namesOf(person);
    return holds(typed, given) && holds(typed, family);
  });
  return whole.length > 0 ? whole : people.filter((person) => holds(typed, namesOf(person).given));
}

function teamNamedIn(text: string, teams: readonly BoardTeam[]): BoardTeam | undefined {
  const typed = wordsOf(text);
  const found = teams.filter(
    (team) => holds(typed, wordsOf(team.name)) || holds(typed, wordsOf(team.locationName)),
  );
  return found.length === 1 ? found[0] : undefined;
}

/** The wishes of a person of the board. */
export function wishesOf(board: Pick<Board, 'teams' | 'unassigned'>, candidate: Candidate): Wishes {
  const others = [...board.teams.flatMap((team) => team.members), ...board.unassigned].filter(
    (person) => person.person !== candidate.person,
  );
  const named = candidate.serveWith === null ? [] : namedIn(candidate.serveWith, others);
  const [one] = named;
  const person = named.length === 1 && one !== undefined ? one : null;
  const place =
    candidate.preferredLocation === null
      ? undefined
      : teamNamedIn(candidate.preferredLocation, board.teams);
  const wished = person?.member?.team ?? place?.id ?? null;
  return {
    with:
      candidate.serveWith === null
        ? null
        : { text: candidate.serveWith, person, several: named.length > 1 },
    place:
      candidate.preferredLocation === null
        ? null
        : { text: candidate.preferredLocation, team: place?.id ?? null },
    team: wished === candidate.member?.team ? null : wished,
  };
}
