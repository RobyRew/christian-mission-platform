/**
 * The name one person calls another by, for "Write to Dan": the first word of `name` that is no title ("Dr.", "Pr."),
 * which ends in a point. A name of titles alone is given whole.
 */
export function givenName(name: string): string {
  return name.split(/\s+/u).find((word) => word !== '' && !word.endsWith('.')) ?? name;
}
