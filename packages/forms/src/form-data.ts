// The answers of a posted form as `validateAnswers` takes them (docs/slices/P1-11.md, "src/form-data.ts").
// It shapes the entries and checks nothing: `validateAnswers` does.

import type { Definition } from './definition.ts';

/** A posted value: a string, or a file. Named from `FormData` since the package's types hold no DOM. */
type EntryValue = NonNullable<ReturnType<FormData['get']>>;

/**
 * Every entry of `data` whose name starts with `prefix`, under the rest of its name. A name ending in
 * `.file` is passed over: it is the upload step's (decision 26). A multiple-choice question gives the array
 * of all its values, empty strings left out. Any other question, and a name the definition lacks, gives its
 * value when posted once and the array of its values when posted more than once, which `validateAnswers`
 * refuses for a single answer. A yes/no value `yes` becomes `true` and `no` becomes `false`; any other
 * value, and a value that is not a string, stays as posted.
 */
export function readAnswers(
  definition: Definition,
  data: FormData,
  prefix = 'q.',
): Record<string, unknown> {
  const types = new Map(definition.questions.map((question) => [question.key, question.type]));
  const posted = new Map<string, EntryValue[]>();
  for (const [name, value] of data.entries()) {
    if (!name.startsWith(prefix)) continue;
    const key = name.slice(prefix.length);
    if (key.endsWith('.file')) continue;
    const values = posted.get(key);
    if (values === undefined) posted.set(key, [value]);
    else values.push(value);
  }

  // Built from entries, so a name such as `__proto__` lands as an own property and is refused by
  // `validateAnswers` as a name the definition lacks, rather than changing the object's prototype.
  const entries: [string, unknown][] = [];
  for (const [key, values] of posted) {
    const type = types.get(key);
    if (type === 'multiple_choice') {
      entries.push([key, values.filter((value) => value !== '')]);
      continue;
    }
    const read: unknown[] = type === 'yes_no' ? values.map((value) => yesNo(value)) : values;
    entries.push([key, read.length === 1 ? read[0] : read]);
  }
  return Object.fromEntries(entries);
}

function yesNo(value: EntryValue): unknown {
  if (value === 'yes') return true;
  if (value === 'no') return false;
  return value;
}
