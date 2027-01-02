/**
 * The names of what is pressed, beside the words that stand on it. Whoever speaks to the page says the words they see,
 * so the name holds them (WCAG 2.5.3, Label in Name); a name put in their place is heard by nobody who reads it, and in
 * another language than the one it was written in it is easily another word.
 */
import { attributesOf, ATTRIBUTES, textOf } from './markup.ts';

const plain = (words: string): string =>
  words
    .replace(/\s+/g, ' ')
    .replace(/ (?=[.,:;!?])/g, '')
    .trim()
    .toLowerCase();

/** What is seen of the markup: no drawing, and none of the words that are only heard. */
function seenOf(markup: string): string {
  return plain(
    textOf(
      markup
        .replace(/<svg\b[\s\S]*?<\/svg>/g, ' ')
        .replace(
          /<(\w+)\b[^>]*(?:class="(?:app-sr|pn-hidden)"|aria-hidden="true")[^>]*>[\s\S]*?<\/\1>/g,
          ' ',
        ),
    ),
  );
}

/** The links and the buttons whose own name leaves out the words that stand on them, each with both. */
export function misnamed(markup: string): string[] {
  const pressed = markup.matchAll(
    new RegExp(`<(a|button|summary)\\b${ATTRIBUTES}>([\\s\\S]*?)</\\1>`, 'g'),
  );
  return [...pressed].flatMap(([, , source, within]) => {
    const attributes = attributesOf(source ?? '');
    const from = attributes.get('aria-labelledby')?.split(/\s+/) ?? [];
    const named =
      from.length > 0
        ? from
            .map((id) => new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</`).exec(markup)?.[1] ?? '')
            .join(' ')
        : attributes.get('aria-label');
    const seen = seenOf(within ?? '');
    if (named === undefined || seen === '') return [];
    const name = plain(textOf(named));
    return name.includes(seen) ? [] : [`"${seen}" is called "${name}"`];
  });
}
