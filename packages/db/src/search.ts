/**
 * How a name is looked for (docs/slices/P1-22.md, 3.2): the words of what was typed, and the conditions a reader
 * writes with them in its own statement. A name holds the words when each of them, without case or accents, is a part
 * of it, whichever comes first: "example nadia" finds Nadia Example. The database folds both sides (`fold_text`,
 * 0031); nothing is looked for by a pattern, so `%` and `_` stand for themselves.
 *
 * Who may read what a condition finds is not decided here: each reader names its own reach first, and these come
 * after it. The words are bound values, and the record of a reading says that a search was made (`search: true`),
 * never what for.
 */

/** The most code points a search holds. */
export const SEARCH_LONGEST = 100;
/** The most words of it that are looked for. */
export const SEARCH_WORDS = 6;

/** A text as `fold_text` gives it: lower case, without accents, its spaces single. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The words of what was typed, folded, or none: for a text of spaces or accents alone, and for one that is too long.
 * A control character parts two words, as a space does.
 */
export function searchWords(typed: unknown): string[] {
  if (typeof typed !== 'string' || Array.from(typed).length > SEARCH_LONGEST) return [];
  const words = foldText(typed.replace(/\p{Cc}/gu, ' ')).split(' ');
  return [...new Set(words.filter((word) => word !== ''))].slice(0, SEARCH_WORDS);
}

/** SQL: `text` holds every word of the `text[]` bound at `words` (`$1`). A word that folds to nothing is in no text. */
export function holdsWords(text: string, words: string): string {
  return `(cardinality(${words}::text[]) > 0 and not exists (
      select from unnest(${words}::text[]) as sought (word)
       where fold_text(sought.word) = '' or strpos(fold_text(${text}), fold_text(sought.word)) = 0))`;
}

/** SQL, for an order: whether every word stands at the start of a word of `text`: Nora before Eleanor for "nor". */
export function beginsWords(text: string, words: string): string {
  return `not exists (
      select from unnest(${words}::text[]) as sought (word)
       where strpos(' ' || fold_text(${text}), ' ' || fold_text(sought.word)) = 0)`;
}

/** How near a name has to be to be offered when none holds the words: 1 is the same word, 0 has nothing of it. */
export const NEAR_ENOUGH = 0.5;

/**
 * SQL: how near `text` is to the words, for "Nadja" and Nadia. Each word is set beside the word of the text it shares
 * the most pairs of letters with, counting the edge before the first letter and after the last, and the text is as
 * near as the word furthest from it. A word of one letter is near nothing.
 */
export function nearness(text: string, words: string): string {
  return `(select coalesce(min(each.near), 0) from (
      select max(2.0 * pairs.shared / (length(sought.word) + length(held.word) + 2)) as near
        from (select fold_text(typed.word) as word from unnest(${words}::text[]) as typed (word)) sought
        cross join unnest(string_to_array(fold_text(${text}), ' ')) as held (word)
        cross join lateral (
          select count(*) as shared from generate_series(1, length(sought.word) + 1) as at (n)
           where strpos(' ' || held.word || ' ', substr(' ' || sought.word || ' ', at.n, 2)) > 0
        ) pairs
       where length(sought.word) > 1
       group by sought.word) each)`;
}
