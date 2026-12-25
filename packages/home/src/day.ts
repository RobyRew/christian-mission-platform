/**
 * The hour a scene of the day begins at (docs/slices/P1-22.md, 3.14). A story has no field for it: an editor writes it
 * before the words, "10:00 Games in the yard", and the page sets the two apart.
 */
export function hourOf(text: string): { hour: string | undefined; words: string } {
  const match = /^\s*(\d{1,2}[:.]\d{2})\s*(?:[,–-]\s*)?(\S.*)$/su.exec(text);
  return match === null
    ? { hour: undefined, words: text.trim() }
    : { hour: match[1], words: (match[2] ?? '').trim() };
}
