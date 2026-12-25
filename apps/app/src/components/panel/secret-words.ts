/**
 * The words of the question about a village, a team or a leader that is still a secret and stands in what somebody
 * typed (docs/slices/P1-24.md, rule 6; docs/panel.md, "Asking before it is done"): what was found and who would read
 * it. The server finds the names (`@platform/season/teams/secret`); the answer "yes" saves, and nothing is refused.
 */
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import { SECRET_KINDS, type SecretKind, type SecretName } from '@platform/season/teams/secret';

/** Who would read it: everybody who opens the site, the season, the region, or those it is for. */
export type SecretReaders = 'public' | 'season' | 'region' | 'people';

/** What was found in a form, and for whom the form is. */
export interface SecretWords {
  names: readonly SecretName[];
  readers: SecretReaders;
}

const TITLES: Readonly<Record<SecretKind, MessageKey>> = {
  place: 'secretWords.title.place',
  team: 'secretWords.title.team',
  leader: 'secretWords.title.leader',
};

const READERS: Readonly<Record<SecretReaders, MessageKey>> = {
  public: 'secretWords.readers.public',
  season: 'secretWords.readers.season',
  region: 'secretWords.readers.region',
  people: 'secretWords.readers.people',
};

/**
 * What was found, one sentence for each kind: the villages, then the teams called something else, then the leaders. A
 * leader's name does not stand among the villages.
 */
function found(t: Translate, locale: Locale, names: readonly SecretName[]): string[] {
  const list = new Intl.ListFormat(locale, { type: 'conjunction' });
  return SECRET_KINDS.flatMap((kind) => {
    const of = names.filter((name) => name.kind === kind).map(({ name }) => name);
    return of.length === 0 ? [] : [t(TITLES[kind], { names: list.format(of) })];
  });
}

/** The question that asks nothing else: its title says what was found first, its lines the rest and who reads it. */
export function secretQuestion(
  t: Translate,
  locale: Locale,
  { names, readers }: SecretWords,
): { title: string; lines: string[] } {
  const [title = '', ...others] = found(t, locale, names);
  return { title, lines: [...others.map((line) => `${line}.`), t(READERS[readers])] };
}

/** The lines of a question that asks before a send, which says itself who gets it; none with nothing found. */
export function secretLines(t: Translate, locale: Locale, names: readonly SecretName[]): string[] {
  return found(t, locale, names).map((line) => `${line}.`);
}
