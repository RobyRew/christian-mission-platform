/**
 * What the email package refuses (docs/slices/P0-08.md). A message names the field at fault, never its
 * value: a recipient, a subject and a body are personal data, and a setting may be a secret.
 */

/**
 * - `invalid`: a message, an address or an action that is out of form.
 * - `config`: a setting of the mailer or of the layout that cannot be used.
 */
export type EmailErrorCode = 'invalid' | 'config';

export class EmailError extends Error {
  readonly code: EmailErrorCode;
  /** The name of the field or the setting at fault; undefined when there is none to name. */
  readonly field: string | undefined;

  constructor(code: EmailErrorCode, field?: string) {
    super(
      code === 'invalid'
        ? `The email is refused${field === undefined ? '' : ` at ${field}`}`
        : `The email settings cannot be used${field === undefined ? '' : `: ${field}`}`,
    );
    this.name = 'EmailError';
    this.code = code;
    this.field = field;
  }
}
