/**
 * What a field that completes and the route it asks agree on (docs/slices/P1-23.md, section 9). It imports nothing, so
 * that the script of the page carries no more than this.
 */

/** One answer. */
export interface Answer {
  /** What the field posts when it is taken. */
  value: string;
  name: string;
  /** The line under the name that tells it from another of the same name. */
  detail?: string | undefined;
  /** The one or two letters of a person's picture. */
  initials?: string | undefined;
  /** What was asked for is there already: taking the answer opens it. */
  href?: string | undefined;
}

/** How many letters are a question. */
export const LEAST_LETTERS = 2;
