/**
 * What both staff editors read from a post alike (docs/slices/P1-01.md, part 2, ruling 26;
 * docs/slices/P1-04.md, rulings 29, 31 and 47): the version a form carries, a post that names no action of
 * the page, the faults a page finds in the fields before it calls its store, and the values a refused form
 * is drawn again with.
 *
 * A post is read one way: a field posted twice is read by its first value, as `URLSearchParams.get` reads
 * it, both where a page checks a field and where it draws the field again.
 */

/** A line break as a text area sends it: `\r\n`, or a lone `\n` or `\r`. */
const LINE_BREAK = /\r\n|\n|\r/g;

/**
 * A one-line text of a store drawn in a text area (docs/slices/P1-01.md, ruling 47; docs/slices/P1-04.md,
 * ruling 50), with each line break turned into one space, so that a text wrapped or broken by the person is
 * kept as one line. Any other control character is left for the store's schema to refuse.
 */
export function oneLine(text: string): string {
  return text.replace(LINE_BREAK, ' ');
}

/** The values of a form, by the names of its fields. */
export type Values = Readonly<Record<string, string>>;

/** The faults of a post, by the name of the field in the form, each as a code of the editor's messages. */
export type Faults<Code extends string = string> = ReadonlyMap<string, Code>;

/** A post the page does not take: no action it knows, or a field of another form than its own. */
export class UnknownAction extends Error {
  constructor() {
    super('The post names no action of this page');
    this.name = 'UnknownAction';
  }
}

/** Faults the page found in a post before it called the store: the post is refused as `invalid`. */
export class FieldFaults extends Error {
  readonly faults: Faults;

  constructor(faults: Faults) {
    super('The post has faults in its fields');
    this.name = 'FieldFaults';
    this.faults = faults;
  }
}

/** A version the form carries (`expected`), or `null` for a text that is none. */
export function versionOf(form: URLSearchParams): number | null {
  const text = form.get('expected') ?? '';
  if (!/^[1-9][0-9]{0,9}$/.test(text)) return null;
  const value = Number(text);
  return value <= 2_147_483_647 ? value : null;
}

/**
 * The fields of a post, as it came, to draw its form again after a refusal: a field given twice keeps its
 * first value, the one the page read and refused.
 */
export function postedValues(form: URLSearchParams): Values {
  const values: Record<string, string> = {};
  for (const [name, value] of form) if (!Object.hasOwn(values, name)) values[name] = value;
  return values;
}
