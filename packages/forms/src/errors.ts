// The refusals of the store and of the builder functions (docs/slices/P1-11.md, "src/errors.ts").

export type FormErrorCode =
  'not-found' | 'not-a-draft' | 'stale' | 'invalid' | 'type-change' | 'key-change';

/**
 * A refusal of the form engine. It carries a code and, for `invalid`, the places that failed (such as
 * `questions.2.label.en`). Its message names the code and the places, and never a question's text, an
 * option's text or an answer: this error can reach a log (docs/plan/04-security-privacy.md §7, point 3).
 */
export class FormError extends Error {
  readonly code: FormErrorCode;
  readonly paths: string[];

  constructor(code: FormErrorCode, paths: readonly string[] = []) {
    super(paths.length > 0 ? `Form ${code}: ${paths.join(', ')}` : `Form ${code}`);
    this.name = 'FormError';
    this.code = code;
    this.paths = [...paths];
  }
}
