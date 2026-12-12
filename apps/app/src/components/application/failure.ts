/**
 * The status of a failure that is no refusal (docs/slices/P1-12.md, part 3, rulings 43 and 72): 503 when the
 * keys or the database did not answer, which a later try may cure; 500 for anything else. Read from the
 * failure's code, and for the failures the driver makes itself, which carry none, from its own fixed words.
 * Nothing of a message goes further than this comparison: another one can quote a statement or an address.
 */
import { codeOf } from '../../database.ts';

/**
 * The codes of a database that does not answer: PostgreSQL's connection exceptions (08), its lack of
 * resources (53) and an operator's intervention (57P), and the system's own for a connection that failed.
 */
const UNANSWERED =
  /^(?:08[0-9A-Z]{3}|53[0-9A-Z]{3}|57P[0-9A-Z]{2}|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|EPIPE)$/;

/**
 * The driver's words (`pg`, `pg-pool`) when its own time limit ends a connection that is not answered, when no
 * connection of the pool came free in that time, and when a connection was lost. None has a code.
 */
const DRIVER_WORDS: ReadonlySet<string> = new Set([
  'timeout expired',
  'timeout exceeded when trying to connect',
  'Query read timeout',
  'Connection terminated',
  'Connection terminated unexpectedly',
  'Connection terminated due to connection timeout',
  'Client has encountered a connection error and is not queryable',
]);

export function failureStatus(error: unknown): 500 | 503 {
  const code = codeOf(error);
  if (code !== null) return UNANSWERED.test(code) ? 503 : 500;
  return error instanceof Error && DRIVER_WORDS.has(error.message) ? 503 : 500;
}
