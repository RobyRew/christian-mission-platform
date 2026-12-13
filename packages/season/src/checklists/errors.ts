/**
 * The refusals of the checklists and of the acknowledgement of the rules (docs/slices/P2-06.md). A message
 * names its code, never a value a person sent: this error can reach a log.
 *
 * - `not_found`: no such season, or none the context reaches.
 * - `invalid`: the input does not pass (an item key, a state or a revision out of form).
 * - `no_rules`: the Rules page has no published revision, so there is nothing to read or tick.
 * - `stale`: the revision acknowledged is not the current one: another was published since the page was drawn.
 * - `not_on_list`: the item is not on the season's checklists of the current rules.
 * - `archived`: the checklists of an archived season do not change.
 */
export const CHECKLIST_ERROR_CODES = [
  'not_found',
  'invalid',
  'no_rules',
  'stale',
  'not_on_list',
  'archived',
] as const;

export type ChecklistErrorCode = (typeof CHECKLIST_ERROR_CODES)[number];

export class ChecklistError extends Error {
  readonly code: ChecklistErrorCode;

  constructor(code: ChecklistErrorCode) {
    super(`Checklists ${code}`);
    this.name = 'ChecklistError';
    this.code = code;
  }
}

/** True when `error` is a `ChecklistError`, of `code` when one is given. */
export function isChecklistError(
  error: unknown,
  code?: ChecklistErrorCode,
): error is ChecklistError {
  return error instanceof ChecklistError && (code === undefined || error.code === code);
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/** The refusal each named guard of 0037_checklists.sql stands for. */
const GUARDS: Readonly<Record<string, ChecklistErrorCode>> = {
  checklist_state_archived: 'archived',
  checklist_state_item: 'not_on_list',
  rules_ack_current: 'stale',
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named guard of
 * 0037 by its name, another check (`invalid`), a foreign key or row security (`not_found`: what the context
 * does not reach is not there for it), a value the database cannot read (`invalid`). The driver's message is
 * never passed on.
 */
export function checklistRefusalOf(error: unknown): ChecklistError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514':
      return new ChecklistError(GUARDS[name] ?? 'invalid');
    case '23503':
    case '42501':
      return new ChecklistError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new ChecklistError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into a `ChecklistError`; anything else is thrown on as it
 * came. The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw checklistRefusalOf(error) ?? error;
  }
}
