/**
 * The key of a new record, out of the name it is given (docs/slices/P1-23.md, section 5): a region and a subject of the
 * contact form each keep a key for good, which nobody has to think of. It is the English name in small letters and
 * digits; one that is taken has a number after it.
 */
import { foldText } from '@platform/db/search';

export function keyOf(
  name: string,
  taken: Iterable<string>,
  { between, longest }: { between: '-' | '_'; longest: number },
): string {
  const words = foldText(name).match(/[a-z0-9]+/g) ?? [];
  while (words.length > 0 && !/^[a-z]/.test(words[0] ?? '')) words.shift();
  // Room for the number.
  const most = longest - 3;
  const whole = words.join(between).slice(0, most);
  const base = whole.endsWith(between) ? whole.slice(0, -1) : whole;
  const known = new Set(taken);
  const first = base === '' ? 'x' : base;
  for (let number = 1; number < 100; number += 1) {
    const key = number === 1 ? first : `${first}${between}${String(number)}`;
    if (!known.has(key)) return key;
  }
  return first;
}
