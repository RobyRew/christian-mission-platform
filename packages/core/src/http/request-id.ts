/**
 * The request id (docs/slices/P0-10.md, decision 9): the proxy's `X-Request-Id` when it is in form,
 * otherwise a new UUID. The form keeps a log line's id short and free of anything a sender could use to
 * break the line or carry text of its own.
 */

import { randomUUID } from 'node:crypto';

/** 8 to 64 ASCII letters, digits and hyphens. */
const ID_FORM = /^[A-Za-z0-9-]{8,64}$/;

/** The id of a request: `header` when in form, else a new UUID. */
export function requestId(header: string | null): string {
  return header !== null && ID_FORM.test(header) ? header : randomUUID();
}
