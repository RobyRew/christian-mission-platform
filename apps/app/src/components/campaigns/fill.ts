/** What stands in the place of each marker of a message, by the name of the marker. */
export type Values = Readonly<Record<string, string>>;

/**
 * A text with what is known in the place of its markers; one without a value stays as it was typed. It asks the values'
 * own names: `{constructor}` is a name every object has, and the page drew the text of a function for it.
 */
export function filled(text: string, values: Values): string {
  return text.replace(/\{([a-z0-9._]+)\}/g, (marker, name: string) =>
    Object.hasOwn(values, name) ? (values[name] ?? marker) : marker,
  );
}
