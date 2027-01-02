/**
 * What the template editor answers when an action is refused (docs/slices/P1-14.md, decision 26; drawn as
 * the season editor draws its refusals, docs/slices/P1-01.md, part 2, ruling 26): the page is drawn again,
 * without a redirect, with the status of the refusal. `invalid` is 422 with each field's fault beside it and
 * the values posted kept; `stale` is 409 with the page read again and what was typed beside it, to copy; a key or a
 * season that does not exist is 404, and the words of an archived season are kept as they are: 409. A form the page does
 * not read keeps the status `readForm` gave it (400, 413 or 415), and a post that names no action of the page is 400.
 * Anything else is logged by its name and code, never its message, and answered 500.
 */
import { EmailError } from '@platform/email/errors';

import { FieldFaults, type Faults } from '../staff/form.ts';
import { failure, formRefusalOf } from '../staff/refusal.ts';

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'invalid'; status: 422; faults: Faults }
  | { kind: 'stale'; status: 409 }
  | { kind: 'not_found'; status: 404 }
  /** The words of a season that is archived. */
  | { kind: 'archived'; status: 409 }
  /** "Send me one" pressed by somebody without a confirmed address of their own. */
  | { kind: 'no_address'; status: 409 }
  /** "Send me one" pressed more often than `TEST_LIMIT` of send.ts lets through. */
  | { kind: 'too_many'; status: 429; retryAfterSeconds: number }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** A key, or a season, the address names and that does not exist: the route's 404. */
export class TemplateNotFound extends Error {
  constructor() {
    super('The address names no template that may be edited here');
    this.name = 'TemplateNotFound';
  }
}

/** The season is archived: its emails keep the words they had. */
export class ArchivedSeason extends Error {
  constructor() {
    super('The season is archived');
    this.name = 'ArchivedSeason';
  }
}

/** The person who pressed "Send me one" has no confirmed address it could go to. */
export class NoAddress extends Error {
  constructor() {
    super('The person has no verified address');
    this.name = 'NoAddress';
  }
}

/** The person has had as many emails to try as they may for now. */
export class TooManyTests extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super('The person has had their emails to try for now');
    this.name = 'TooManyTests';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** No faults: the form of a page read without a refusal. */
export const NO_FAULTS: Faults = new Map();

/**
 * How `error`, thrown by an action or a reading, is drawn. A failure that is no refusal is logged here,
 * with the id of the request and the page it happened on.
 */
export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof TemplateNotFound) return { kind: 'not_found', status: 404 };
  if (error instanceof ArchivedSeason) return { kind: 'archived', status: 409 };
  if (error instanceof NoAddress) return { kind: 'no_address', status: 409 };
  if (error instanceof TooManyTests) {
    return { kind: 'too_many', status: 429, retryAfterSeconds: error.retryAfterSeconds };
  }
  if (error instanceof FieldFaults) return { kind: 'invalid', status: 422, faults: error.faults };
  if (error instanceof EmailError && error.code === 'invalid') {
    switch (error.field) {
      case 'stale':
        return { kind: 'stale', status: 409 };
      case 'key':
      case 'seasonId':
        return { kind: 'not_found', status: 404 };
      case undefined:
        break;
      default:
        // A part the store refused after the page's own check found nothing: named beside its field.
        return { kind: 'invalid', status: 422, faults: new Map([[error.field, 'invalid']]) };
    }
  }
  return failure(error, 'template editor failure', where);
}

/** The faults of a refusal, or none. */
export function faultsOf(refusal: Refusal | undefined): Faults {
  return refusal?.kind === 'invalid' ? refusal.faults : NO_FAULTS;
}
