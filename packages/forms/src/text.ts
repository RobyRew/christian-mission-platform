// The normalisation and refusals every text of a form goes through: a question's label, hint and option
// labels, a text answer, and P1-12's core fields (docs/slices/P1-11.md, decision 11). It imports nothing, so
// the browser and the server run the same code.

/** How a tag, a comment or a declaration begins: `<` followed by a letter, `/`, `!` or `?`. */
export const MARKUP = /<[A-Za-z/!?]/;

/** Why `normaliseText` refused a text. */
export type TextError = 'control_character' | 'markup';

const LINE_FEED = 0x0a;
const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;

/**
 * True for a character of Unicode's category Cc (U+0000 to U+001F, U+007F to U+009F) and for one that turns
 * the direction of text: the embeddings and overrides (U+202A to U+202E), the isolates (U+2066 to U+2069) and
 * the marks (U+200E, U+200F, U+061C). A line feed and the two Unicode separators are left to the caller.
 */
function isRefusedCodePoint(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x061c ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** True for a character that breaks a line: a line feed, U+2028 (line separator) or U+2029 (paragraph separator). */
function isLineBreak(code: number): boolean {
  return code === LINE_FEED || code === LINE_SEPARATOR || code === PARAGRAPH_SEPARATOR;
}

/**
 * Turns `\r\n` and a lone `\r` into `\n`, applies NFC and trims both ends. The result is refused with
 * `control_character` when it holds a lone surrogate, a control character, a direction control or mark, or
 * a line break (a line feed, U+2028 or U+2029) in a text that is not `multiline`; otherwise with `markup`
 * when it holds the start of a tag, a comment or a declaration. The control check comes first, so a text
 * holding both gives `control_character`.
 */
export function normaliseText(
  value: string,
  multiline: boolean,
): { text: string } | { error: TextError } {
  const text = value.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  if (!text.isWellFormed()) return { error: 'control_character' };
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (isLineBreak(code)) {
      if (multiline) continue;
      return { error: 'control_character' };
    }
    if (isRefusedCodePoint(code)) return { error: 'control_character' };
  }
  if (MARKUP.test(text)) return { error: 'markup' };
  return { text };
}

/** The number of code points of a text, as PostgreSQL's `length` counts (decision 17). */
export function charCount(text: string): number {
  // A high surrogate followed by a low one is one code point; any other UTF-16 unit is one on its own.
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) index += 1;
    }
    count += 1;
  }
  return count;
}
