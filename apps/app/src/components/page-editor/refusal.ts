/**
 * What the page editor answers when an action is refused (docs/slices/P1-04.md, ruling 32): the page is
 * drawn again, without a redirect, with the status of the refusal.
 *
 * - `invalid`: 422, each fault drawn beside its field, a fault of the page as a whole above the blocks,
 *   the values posted kept.
 * - `clash`: 409, for a part that somebody else changed meanwhile: what was typed and what stands there now, to choose
 *   from (./Clash.astro).
 * - `stale`: 409, the editor drawn with the newer draft, nothing of the post kept.
 * - `no_draft`, `not_a_draft` and `not_ready`: 409; a `not_ready` names the blocks whose pictures are not
 *   ready.
 * - `not_found`: 404. A context that may not act (the database's refusal of a privilege): 403.
 * - A form the page does not read keeps the status `readForm` gave it (400, 413 or 415), and a post that
 *   names no action of the page is 400 (../staff/refusal.ts).
 * - Anything else is logged by its name and code, never its message, and answered 500.
 */
import type { Block } from '@platform/content/blocks';
import { ContentError } from '@platform/content/errors';
import { ScheduleError } from '@platform/content/schedule';

import { FieldFaults } from '../staff/form.ts';
import { type Failure, failure, formRefusalOf, type FormStatus } from '../staff/refusal.ts';

/** A fault of a block's field: the block's key (empty for the page as a whole), the field's path, the code. */
export interface Fault {
  block: string;
  field: string;
  code: string;
}

/**
 * Faults of one block found by the page or named by the store, their fields named as the post named them
 * (`postedPath` of ./form.ts).
 */
export class BlockFaults extends Error {
  readonly faults: readonly Fault[];

  constructor(faults: readonly Fault[]) {
    super('The post has faults in its fields');
    this.name = 'BlockFaults';
    this.faults = faults;
  }
}

/**
 * A part that somebody else changed since its form was drawn (docs/slices/P1-22.md, 3.8): `theirs` is the part as it is
 * now. Nothing was written; the editor shows both and one is chosen.
 */
export class Clash extends Error {
  readonly theirs: Block;

  constructor(theirs: Block) {
    super('The part changed since it was drawn');
    this.name = 'Clash';
    this.theirs = theirs;
  }
}

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'clash'; status: 409; theirs: Block }
  | { kind: 'invalid'; status: 422; faults: readonly Fault[] }
  | { kind: 'stale'; status: 409 }
  | { kind: 'no_draft'; status: 409 }
  | { kind: 'not_a_draft'; status: 409 }
  | { kind: 'not_ready'; status: 409; faults: readonly Fault[] }
  | { kind: 'not_found'; status: 404 }
  | { kind: 'not_allowed'; status: 403 }
  | FormStatus
  | Failure;

/** The code PostgreSQL gives a statement the role or its row security does not allow. */
const INSUFFICIENT_PRIVILEGE = '42501';

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null
    ? (error as { code?: unknown }).code
    : undefined;
}

/**
 * How `error`, thrown by an action or a read of the editor, is drawn. A failure that is no refusal is
 * logged here, with the id of the request and the page it happened on.
 */
export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof Clash) return { kind: 'clash', status: 409, theirs: error.theirs };
  if (error instanceof BlockFaults) return { kind: 'invalid', status: 422, faults: error.faults };
  if (error instanceof FieldFaults) {
    const faults = [...error.faults].map(([field, code]) => ({ block: '', field, code }));
    return { kind: 'invalid', status: 422, faults };
  }
  // A moment the database's clock finds past or too far (docs/slices/P2-10.md, choice 1): the field `at`.
  if (error instanceof ScheduleError) {
    return { kind: 'invalid', status: 422, faults: [{ block: '', field: 'at', code: error.code }] };
  }
  if (error instanceof ContentError) {
    switch (error.code) {
      case 'invalid':
        return { kind: 'invalid', status: 422, faults: error.errors ?? [] };
      case 'not_ready':
        return { kind: 'not_ready', status: 409, faults: error.errors ?? [] };
      case 'stale':
        return { kind: 'stale', status: 409 };
      case 'no_draft':
        return { kind: 'no_draft', status: 409 };
      case 'not_a_draft':
        return { kind: 'not_a_draft', status: 409 };
      case 'not_found':
        return { kind: 'not_found', status: 404 };
      case 'in_transaction':
        break;
    }
  }
  if (codeOf(error) === INSUFFICIENT_PRIVILEGE) return { kind: 'not_allowed', status: 403 };
  return failure(error, 'page editor failure', where);
}

/** The faults of a refusal beside the fields of the block `block`, by the field's path. */
export function faultsOfBlock(
  refusal: Refusal | undefined,
  block: string,
): ReadonlyMap<string, string> {
  if (refusal?.kind !== 'invalid' && refusal?.kind !== 'not_ready') return new Map();
  const faults = new Map<string, string>();
  for (const fault of refusal.faults) {
    if (fault.block !== block || fault.field === '') continue;
    // A picture's fault names its asset; it is drawn beside the picture.
    const field = fault.field.endsWith('.asset') ? fault.field.slice(0, -6) : fault.field;
    if (!faults.has(field)) faults.set(field, fault.code);
  }
  return faults;
}
