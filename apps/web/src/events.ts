/**
 * What the public site reads of the events (docs/slices/P2-07.md; PUB-06): the public events of no season or
 * of a public season, through `@platform/season/events/public` and the view `event_public` the role `web_ro`
 * may read, on the pool the readers of the pages and the seasons share. Without `DATABASE_WEB_URL` there is
 * no event.
 */
import type { Logger } from '@platform/core/log';
import { type PublicEvent, readPublicEvents } from '@platform/season/events/public';

import { codeOf, failureFields, type PoolSource, webDatabase } from './database.ts';

/**
 * A reading of the events that failed (P-185): the code of the failure, and nothing else. The driver's error
 * is not its `cause`: the framework logs a thrown error with its stack, message and cause, and the driver's
 * can name the database's host, port, user or a statement.
 */
export class EventReadError extends Error {
  override readonly name = 'EventReadError';
  /** A SQLSTATE from the server, a code of the system such as `ECONNREFUSED`, or `null`. */
  readonly code: string | null;

  constructor(code: string | null) {
    super(`events could not be read (${code ?? 'no code'})`);
    this.code = code;
  }
}

/** The span of instants a reading asks for: events that end at or after `from` and start before `to`. */
export interface EventSpan {
  from: Date | null;
  to: Date | null;
}

/** Reads what the public site shows of the events. */
export interface EventReader {
  publicEvents(span: EventSpan): Promise<PublicEvent[]>;
}

/** A reader on the pool `poolOf` hands out, or one that finds nothing without it. */
function readerOn(poolOf: PoolSource | undefined, log: Logger): EventReader {
  return {
    async publicEvents(span) {
      if (poolOf === undefined) return [];
      try {
        return await readPublicEvents(poolOf(), span);
      } catch (error) {
        log.error('event read failed', failureFields(error));
        throw new EventReadError(codeOf(error));
      }
    },
  };
}

let shared: EventReader | undefined;

/**
 * The public events that touch the span, soonest first, read with the settings of this process; none
 * without `DATABASE_WEB_URL`. A failure is logged by its name and code and thrown as an `EventReadError`.
 */
export function publicEvents(span: EventSpan): Promise<PublicEvent[]> {
  if (shared === undefined) {
    const database = webDatabase();
    shared = readerOn(database.pool, database.log);
  }
  return shared.publicEvents(span);
}
