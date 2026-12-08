/**
 * What the season editor answers when an action is refused (docs/slices/P1-01.md, part 2, ruling 26): the
 * page is drawn again, without a redirect, with the status of the refusal. `invalid` is 422 with each
 * field's fault beside it and the values posted kept; `stale` is 409 with the page read again and nothing
 * of the post kept; `not_allowed` is 403; `not_found` is 404; `not_ready` (a blocking item of the
 * readiness check) is 409; `taken` (a region's key another region has, ruling 41) is 422 with the fault
 * beside the key. A form the page does not read keeps the status `readForm` gave it (400, 413 or
 * 415), and a post that names no action of the page is 400. Anything else is logged by its name and code,
 * never its message, and answered 500 with the frame's sentence.
 */
import { createLogger } from '@platform/core/log';
import type { ReadinessItem } from '@platform/season/errors';
import { SeasonError } from '@platform/season/errors';
import { seasonRefusal } from '@platform/season/store';

import { failureFields } from '../../database.ts';
import { FormRefusal } from '../../staff.ts';

import { type Faults, faultsOfColumns, FieldFaults, NO_FAULTS, UnknownAction } from './form.ts';

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'invalid'; status: 422; faults: Faults }
  | { kind: 'stale'; status: 409 }
  | { kind: 'not_ready'; status: 409; items: readonly ReadinessItem[] }
  | { kind: 'not_allowed'; status: 403 }
  | { kind: 'not_found'; status: 404 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** The refusal of faults the page found before it called the store. */
export function invalid(faults: Faults): Refusal {
  return { kind: 'invalid', status: 422, faults };
}

const log = createLogger({ service: 'app' });

/**
 * How `error`, thrown by an action, is drawn. A failure that is no refusal is logged here, with the id of
 * the request and the page it happened on.
 */
export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof FormRefusal) return { kind: 'form', status: error.status };
  if (error instanceof UnknownAction) return { kind: 'form', status: 400 };
  if (error instanceof FieldFaults) return invalid(error.faults);
  const refusal = error instanceof SeasonError ? error : seasonRefusal(error);
  if (refusal !== null) {
    switch (refusal.code) {
      case 'invalid':
        return { kind: 'invalid', status: 422, faults: faultsOfColumns(refusal.fields) };
      case 'not_candidate':
        return { kind: 'invalid', status: 422, faults: new Map([['person_id', 'candidate']]) };
      case 'taken':
        return { kind: 'invalid', status: 422, faults: new Map([['key', 'taken']]) };
      case 'stale':
        return { kind: 'stale', status: 409 };
      case 'not_ready':
        return { kind: 'not_ready', status: 409, items: refusal.items ?? [] };
      case 'not_allowed':
        return { kind: 'not_allowed', status: 403 };
      case 'not_found':
        return { kind: 'not_found', status: 404 };
      case 'in_transaction':
        break;
    }
  }
  log.error('season editor failure', {
    ...failureFields(error),
    requestId: where.requestId,
    page: where.page,
  });
  return { kind: 'failed', status: 500 };
}

/** The faults of a refusal, or none. */
export function faultsOfRefusal(refusal: Refusal | undefined): Faults {
  return refusal?.kind === 'invalid' ? refusal.faults : NO_FAULTS;
}
